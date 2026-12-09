// 1:1 port of ST_Ark_StoryPlayer's location banner (src/ui/location-banner.ts +
// the `.ark-sp-loc-*` rules in its style.css): a borderless 1280×720 lower-left
// emblem made of a ripple diamond, an outline diamond, a matte silver diamond and
// a three-stage core (white dot → 2×2 windmill → compass needle), followed by the
// title / subtitle lines whose backdrop is a horizontally fading glow.
//
// Timeline (ms): 0–180 fast enter, 180–3560 steady, 3560–4400 staggered exit.

const ENTER_MS = 180;
const OUTER_LAG_MS = 30;
const RIPPLE_DURATION_MS = 3000;
const STEADY_END_MS = 3560;
const EMBLEM_EXIT_MS = 420;
const TEXT_EXIT_MS = 800;
const TOTAL_MS = 4400;
const STEADY_SAMPLE_MS = 3100;

// Geometry measured from the upstream stylesheet (design space is 1280×720).
const BANNER_LEFT = 54;
const BANNER_CENTER_Y = 555;
const EMBLEM_SIZE = 76;
const TEXT_INSET = 16;
const TITLE_SIZE = 29;
const SUBTITLE_SIZE = 21;
const TITLE_LINE_H = TITLE_SIZE * 1.16;
const SUBTITLE_LINE_H = SUBTITLE_SIZE * 1.22;

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

// cubic-bezier(0.22, 1, 0.36, 1) solved with Newton iterations, matching upstream.
function bezierOut(x) {
  const t0 = clamp01(x);
  if (t0 === 0 || t0 === 1) return t0;
  const x1 = 0.22;
  const y1 = 1.0;
  const x2 = 0.36;
  const y2 = 1.0;
  const sampleX = (u) => 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  const sampleDX = (u) => 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2);
  const sampleY = (u) => 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
  let u = t0;
  for (let i = 0; i < 6; i += 1) {
    const err = sampleX(u) - t0;
    const dx = sampleDX(u);
    if (Math.abs(err) < 1e-4 || Math.abs(dx) < 1e-5) break;
    u = clamp01(u - err / dx);
  }
  return clamp01(sampleY(u));
}

function smoothstep(x) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

function evaluateRippleAndCore(t) {
  // Wide-bordered diamond ripple: one slow expansion over 0–3000ms.
  let rippleOpacity = 0;
  let rippleScale = 0.5;
  if (t > 0 && t < RIPPLE_DURATION_MS) {
    const rp = t / RIPPLE_DURATION_MS;
    rippleScale = 0.5 + 0.88 * (1 - (1 - rp) ** 3.2);
    if (t <= 220) {
      rippleOpacity = 0.86 * bezierOut(t / 220);
    } else {
      rippleOpacity = 0.86 * (1 - (t - 220) / (RIPPLE_DURATION_MS - 220)) ** 1.55;
    }
  }

  // Core stage 1: white dot 0→280ms.
  let coreDotOpacity = 0;
  let coreDotScale = 0.18;
  if (t > 0 && t < 280) {
    if (t <= 210) {
      const p = clamp01(t / 210);
      coreDotScale = 0.18 + 0.78 * (p * p * (3 - 2 * p));
      coreDotOpacity = 1;
    } else {
      const p = (t - 210) / 70;
      coreDotScale = 0.96 + 0.12 * p;
      coreDotOpacity = 1 - smoothstep(p);
    }
  }

  // Core stage 2: 2×2 windmill rotation 210→560ms.
  let coreGridOpacity = 0;
  let coreGridRotateDeg = 45;
  let coreGridScale = 0.86;
  if (t >= 210 && t < 560) {
    const gp = (t - 210) / 350;
    coreGridRotateDeg = 45 + 90 * bezierOut(gp);
    if (t < 280) {
      const p = (t - 210) / 70;
      coreGridOpacity = smoothstep(p);
      coreGridScale = 0.84 + 0.18 * bezierOut(p);
    } else if (t <= 470) {
      coreGridOpacity = 1;
      coreGridScale = 1.02 - 0.04 * ((t - 280) / 190);
    } else {
      const p = (t - 470) / 90;
      coreGridOpacity = 1 - smoothstep(p);
      coreGridScale = 0.98 - 0.16 * p;
    }
  }

  // Core stage 3: vertical compass needle from 480ms.
  let coreNeedleOpacity = 0;
  let coreNeedleScaleY = 0.55;
  if (t >= 480) {
    if (t < 620) {
      const np = bezierOut((t - 480) / 140);
      coreNeedleOpacity = np;
      coreNeedleScaleY = 0.55 + 0.45 * np;
    } else {
      coreNeedleOpacity = 1;
      coreNeedleScaleY = 1;
    }
  }

  return {
    rippleOpacity,
    rippleScale,
    coreDotOpacity,
    coreDotScale,
    coreGridOpacity,
    coreGridRotateDeg,
    coreGridScale,
    coreNeedleOpacity,
    coreNeedleScaleY,
  };
}

export function evaluateLocationFrame(rawElapsedMs, totalDurationMs = TOTAL_MS) {
  const totalMs = Math.max(600, totalDurationMs);
  const t = rawElapsedMs / (totalMs / TOTAL_MS);

  const hidden = {
    visible: false,
    glowOpacity: 0,
    midCoreOpacity: 0,
    outerOpacity: 0,
    outerScale: 0.96,
    rippleOpacity: 0,
    rippleScale: 1.38,
    coreDotOpacity: 0,
    coreDotScale: 1,
    coreGridOpacity: 0,
    coreGridRotateDeg: 135,
    coreGridScale: 0.82,
    coreNeedleOpacity: 0,
    coreNeedleScaleY: 1,
    textOpacity: 0,
    textTranslateX: 0,
  };

  if (t <= 0) {
    return {
      ...hidden,
      visible: true,
      outerScale: 0.86,
      rippleScale: 0.5,
      coreDotScale: 0.25,
      coreGridRotateDeg: 45,
      coreGridScale: 0.86,
      coreNeedleScaleY: 0.55,
      textTranslateX: -4,
    };
  }
  if (t >= TOTAL_MS) return hidden;

  const extra = evaluateRippleAndCore(t);

  if (t < ENTER_MS) {
    const rapidOpacity =
      t <= 100 ? 0.9 * bezierOut(t / 100) : 0.9 + 0.1 * clamp01((t - 100) / (ENTER_MS - 100));
    const enterEase = bezierOut(t / ENTER_MS);
    const outerEase = bezierOut(
      clamp01((t - OUTER_LAG_MS) / (ENTER_MS - OUTER_LAG_MS)),
    );
    return {
      visible: true,
      glowOpacity: enterEase,
      midCoreOpacity: rapidOpacity,
      outerOpacity: outerEase,
      outerScale: 0.86 + 0.14 * outerEase,
      ...extra,
      textOpacity: rapidOpacity,
      textTranslateX: -4 * (1 - enterEase),
    };
  }

  if (t <= STEADY_END_MS) {
    return {
      visible: true,
      glowOpacity: 1,
      midCoreOpacity: 1,
      outerOpacity: 1,
      outerScale: 1,
      ...extra,
      textOpacity: 1,
      textTranslateX: 0,
    };
  }

  const exitElapsed = t - STEADY_END_MS;
  const emblemP = smoothstep(exitElapsed / EMBLEM_EXIT_MS);
  const textP = smoothstep(exitElapsed / TEXT_EXIT_MS);
  return {
    visible: true,
    glowOpacity: 1 - textP,
    midCoreOpacity: 1 - emblemP,
    outerOpacity: 1 - emblemP,
    outerScale: 1 - 0.04 * emblemP,
    ...extra,
    rippleOpacity: 0,
    textOpacity: 1 - textP,
    textTranslateX: 0,
  };
}

function fillDiamond(ctx, cx, cy, size, scale, rotateDeg, fillStyle) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.fillStyle = fillStyle;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.restore();
}

function strokeDiamond(ctx, cx, cy, size, scale, rotateDeg, color, lineWidth) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth / Math.max(0.0001, scale);
  const inset = lineWidth / 2;
  ctx.strokeRect(-size / 2 + inset, -size / 2 + inset, size - lineWidth, size - lineWidth);
  ctx.restore();
}

function drawNeedle(ctx, cx, cy, scaleY, opacity, k) {
  if (opacity <= 0.001) return;
  const s = Math.max(0.0001, k || 1);
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(cx, cy);
  ctx.scale(1, scaleY);
  ctx.shadowColor = "rgba(0,0,0,0.3)";
  ctx.shadowBlur = 2 * s;
  ctx.shadowOffsetY = 1 * s;
  // Upper half: hollow triangle with a white outline.
  ctx.beginPath();
  ctx.moveTo(0, -18 * s);
  ctx.lineTo(7.6 * s, 0);
  ctx.lineTo(-7.6 * s, 0);
  ctx.closePath();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.4 * s;
  ctx.lineJoin = "miter";
  ctx.stroke();
  // Lower half: solid white triangle.
  ctx.beginPath();
  ctx.moveTo(0, 18 * s);
  ctx.lineTo(8.8 * s, 0);
  ctx.lineTo(-8.8 * s, 0);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();
}

/**
 * Draw the game's location / time-jump banner.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} W canvas width (design baseline is 1280)
 * @param {number} H canvas height (design baseline is 720)
 * @param {{title?: string, subtitle?: string, durationMs?: number}} loc
 * @param {number|null} elapsedMs null means "editor preview" → show the steady frame.
 */
export function drawLocationBanner(ctx, W, H, loc, elapsedMs) {
  const title = String((loc && loc.title) || "").trim();
  if (!title) return;
  const subtitle = String((loc && loc.subtitle) || "").trim();
  const totalMs = loc && loc.durationMs > 0 ? loc.durationMs : TOTAL_MS;
  const t = elapsedMs === null ? STEADY_SAMPLE_MS : elapsedMs;
  const frame = evaluateLocationFrame(t, totalMs);
  if (!frame.visible) return;

  const k = W / 1280;
  const cx = (BANNER_LEFT + EMBLEM_SIZE / 2) * k;
  const cy = BANNER_CENTER_Y * k;
  const textX = (BANNER_LEFT + EMBLEM_SIZE + 3 + TEXT_INSET) * k;

  const titleFont = `700 ${(TITLE_SIZE * k).toFixed(2)}px "SourceHanSC","Microsoft YaHei","PingFang SC",sans-serif`;
  const subtitleFont = `500 ${(SUBTITLE_SIZE * k).toFixed(2)}px "SourceHanSC","Microsoft YaHei","PingFang SC",sans-serif`;

  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Backdrop glow: dark on the left, transparent on the right, with a soft
  // vertical feather (CSS mask 18% → 82%).
  if (frame.glowOpacity > 0.001) {
    ctx.save();
    ctx.font = titleFont;
    let textW = ctx.measureText(title).width;
    if (subtitle) {
      ctx.font = subtitleFont;
      textW = Math.max(textW, ctx.measureText(subtitle).width);
    }
    const glowH = 86 * k;
    const glowTop = cy - glowH / 2;
    const glowRight = textX + textW + 136 * k;
    const grad = ctx.createLinearGradient(0, 0, glowRight, 0);
    grad.addColorStop(0, "rgba(0,0,0,0.30)");
    grad.addColorStop(0.44, "rgba(0,0,0,0.22)");
    grad.addColorStop(0.76, "rgba(0,0,0,0.09)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    // Slice the fill vertically so the top / bottom edges feather softly
    // (CSS mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 82%, transparent 100%)).
    const slices = 24;
    const sliceH = glowH / slices;
    for (let i = 0; i < slices; i += 1) {
      const p = (i + 0.5) / slices;
      const feather = p <= 0.18 ? p / 0.18 : p >= 0.82 ? (1 - p) / 0.18 : 1;
      ctx.globalAlpha = frame.glowOpacity * feather;
      ctx.fillRect(0, glowTop + i * sliceH, glowRight, sliceH + 1);
    }
    ctx.restore();
  }

  // Emblem: ripple → outline diamond → matte silver diamond.
  if (frame.rippleOpacity > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.rippleOpacity;
    strokeDiamond(ctx, cx, cy, 116 * k, frame.rippleScale, 45, "rgba(255,255,255,0.46)", 8 * k);
    ctx.restore();
  }
  if (frame.outerOpacity > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.outerOpacity;
    strokeDiamond(ctx, cx, cy, 54 * k, frame.outerScale, 45, "rgba(255,255,255,0.88)", 1.5 * k);
    ctx.restore();
  }
  if (frame.midCoreOpacity > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.midCoreOpacity;
    const half = (39 * k) / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    const mid = ctx.createLinearGradient(-half, -half, half, half);
    mid.addColorStop(0, "rgba(160,166,174,0.92)");
    mid.addColorStop(1, "rgba(126,132,140,0.92)");
    ctx.fillStyle = mid;
    ctx.fillRect(-half, -half, half * 2, half * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.34)";
    ctx.lineWidth = 1 * k;
    ctx.strokeRect(-half, -half, half * 2, half * 2);
    ctx.restore();
    ctx.restore();
  }

  // Core stage 1: white dot.
  const coreAlpha = Math.min(1, frame.midCoreOpacity);
  if (frame.coreDotOpacity * coreAlpha > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.coreDotOpacity * coreAlpha;
    fillDiamond(ctx, cx, cy, 18 * k, frame.coreDotScale, 45, "#ffffff");
    ctx.restore();
  }

  // Core stage 2: 2×2 white windmill.
  if (frame.coreGridOpacity * coreAlpha > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.coreGridOpacity * coreAlpha;
    ctx.translate(cx, cy);
    ctx.rotate((frame.coreGridRotateDeg * Math.PI) / 180);
    ctx.scale(frame.coreGridScale, frame.coreGridScale);
    const cell = 9.5 * k;
    const gap = 3 * k;
    const total = cell * 2 + gap;
    ctx.fillStyle = "#ffffff";
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 2; c += 1) {
        ctx.fillRect(-total / 2 + c * (cell + gap), -total / 2 + r * (cell + gap), cell, cell);
      }
    }
    ctx.restore();
  }

  // Core stage 3: vertical compass needle.
  if (frame.coreNeedleOpacity * coreAlpha > 0.001) {
    ctx.save();
    ctx.globalAlpha *= coreAlpha;
    drawNeedle(ctx, cx, cy, frame.coreNeedleScaleY, frame.coreNeedleOpacity, k);
    ctx.restore();
  }

  // Title / subtitle text, vertically centered on the emblem.
  if (frame.textOpacity > 0.001) {
    ctx.save();
    ctx.globalAlpha *= frame.textOpacity;
    ctx.translate(frame.textTranslateX * k, 0);
    ctx.shadowColor = "rgba(0,0,0,0.62)";
    ctx.shadowBlur = 5 * k;
    ctx.shadowOffsetY = 1 * k;
    ctx.fillStyle = "#ffffff";

    // 设计基准是 1280×720，所有行高/行距都必须乘 k，否则在 1920×1080
    // （k=1.5）及更高分辨率下标题与副标题会挤在一起。
    const titleLineH = TITLE_LINE_H * k;
    const subtitleLineH = SUBTITLE_LINE_H * k;
    const lineGap = 4 * k;
    const blockH = subtitle ? titleLineH + lineGap + subtitleLineH : titleLineH + 6 * k;
    const blockTop = cy - blockH / 2;
    ctx.font = titleFont;
    // CSS uses letter-spacing: 0.03em / 0.02em; supported by Chromium canvas.
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${(TITLE_SIZE * k * 0.03).toFixed(2)}px`;
    ctx.fillText(title, textX, blockTop + titleLineH * 0.82);
    if (subtitle) {
      ctx.font = subtitleFont;
      if ("letterSpacing" in ctx) ctx.letterSpacing = `${(SUBTITLE_SIZE * k * 0.02).toFixed(2)}px`;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillText(subtitle, textX, blockTop + titleLineH + lineGap + subtitleLineH * 0.8);
    }
    ctx.restore();
  }

  ctx.restore();
}

export const LOCATION_BANNER_TOTAL_MS = TOTAL_MS;

/**
 * Design-space (1280×720) text boxes of the banner, shared with the on-canvas
 * editor overlay so typing lines up with what the canvas draws.
 */
export function locationTextBoxes(hasSubtitle) {
  const blockH = hasSubtitle ? TITLE_LINE_H + 2 + 2 + SUBTITLE_LINE_H : TITLE_LINE_H + 6;
  const blockTop = BANNER_CENTER_Y - blockH / 2;
  return {
    textX: BANNER_LEFT + EMBLEM_SIZE + 3 + TEXT_INSET,
    titleTop: blockTop,
    titleH: TITLE_LINE_H,
    titleSize: TITLE_SIZE,
    subtitleTop: blockTop + TITLE_LINE_H + 4,
    subtitleH: SUBTITLE_LINE_H,
    subtitleSize: SUBTITLE_SIZE,
  };
}
