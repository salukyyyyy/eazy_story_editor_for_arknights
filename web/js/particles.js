// Procedural Canvas 2D particle & combat effects ported from ST_Ark_StoryPlayer src/ui/effects.ts.
// Baseline coordinate system is 1280x720 scaled proportionally to the target canvas.

function hashSeed(text) {
  let h = 2166136261;
  const s = String(text || "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutExpo(t) {
  return t >= 1 ? 1 : 1 - 2 ** (-10 * Math.max(0, t));
}

const stampCache = new Map();
function getRadialStamp(key, size, stops) {
  const cached = stampCache.get(key);
  if (cached) return cached;
  try {
    const off = document.createElement("canvas");
    off.width = size;
    off.height = size;
    const octx = off.getContext("2d");
    if (!octx) return null;
    const half = size / 2;
    const grad = octx.createRadialGradient(half, half, 0.5, half, half, half);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
    stampCache.set(key, off);
    return off;
  } catch (e) {
    return null;
  }
}

export function classifyEffectName(rawName) {
  const lower = String(rawName || "").trim().toLowerCase().replace(/^\$/, "");
  if (!lower) return { archetype: null, variant: null };
  if (/signal|tvnoise|noise|glitch|hyper|interfere|static/.test(lower)) {
    return { archetype: "glitch", variant: lower.includes("tv") ? "tv" : "signal" };
  }
  if (/openeye|closeeye|eyelid/.test(lower)) {
    return { archetype: "eyelid", variant: lower.includes("close") ? "close" : "open" };
  }
  if (/blizzard|snow/.test(lower)) {
    return { archetype: "snow", variant: lower.includes("blizzard") ? "heavy" : "light" };
  }
  if (/rain|shuihua|water|splash/.test(lower)) {
    return { archetype: "rain", variant: lower.includes("shuihua") ? "splash" : "rain" };
  }
  if (/speedline/.test(lower)) return { archetype: "speedline", variant: "radial" };
  if (/spotlight|sunlight|golden_ray|light(?:_|$)|glow|ray/.test(lower)) {
    const variant = lower.includes("sunlight_r") ? "right"
      : lower.includes("sunlight_l") ? "left"
        : lower.includes("golden") ? "gold" : "spot";
    return { archetype: "light", variant };
  }
  if (/whitemask|blackmask/.test(lower)) {
    return { archetype: "mask", variant: lower.includes("white") ? "white" : "black" };
  }
  if (/burn|fire|scorch|flame|ember|lava/.test(lower)) {
    return { archetype: "embers", variant: lower.includes("purple") ? "purple" : lower.includes("magic") ? "burst" : "fire" };
  }
  if (/smoke|smog|smock|cloud|steam|mist|fog/.test(lower)) {
    return { archetype: "smoke", variant: lower.includes("black") ? "dark" : lower.includes("steam") ? "steam" : "light" };
  }
  if (/sand|dust|wind/.test(lower)) {
    return { archetype: "dust", variant: lower.includes("sand") ? "sand" : lower.includes("wind") ? "wind" : "dust" };
  }
  if (/slash|bladeline|daoguang|sword|cut/.test(lower)) {
    for (const c of ["red", "gold", "blue", "cross"]) {
      if (lower.includes(c)) return { archetype: "slash", variant: c };
    }
    return { archetype: "slash", variant: "white" };
  }
  if (/sparkles?|starlight|twinkle|glitter|firefly/.test(lower)) {
    return { archetype: "sparkle", variant: lower.includes("gold") ? "gold" : "starlight" };
  }
  if (/spark|fist|hammer|hit|impact|explo|bomb|boom/.test(lower)) {
    return { archetype: "spark", variant: lower.includes("large") ? "large" : "mid" };
  }
  if (/magic|lightning|thunder|amiya_atk|originium|vanish|arts|demon|infect|roar/.test(lower)) {
    const variant = /lightning|thunder/.test(lower) ? "lightning"
      : /amiya|originium/.test(lower) ? "arts" : "ring";
    return { archetype: "magic", variant };
  }
  return { archetype: null, variant: null };
}

export const PARTICLE_LABELS = {
  rain: "下雨",
  snow: "飘雪",
  embers: "火星余烬",
  smoke: "烟雾薄雾",
  dust: "尘埃风沙",
  sparkle: "星光浮尘",
  mask: "环境暗幕/光幕",
  glitch: "信号干扰",
  slash: "斩击刀光",
  spark: "冲击火花",
  magic: "源石技艺/雷电",
};

export function drawParticleArchetype(ctx, W, H, fx, timeSec, oneshot = false) {
  const arch = fx.archetype;
  if (!arch) return;
  const variant = fx.variant || "";
  const k = W / 1280;
  const STAGE_W = 1280;
  const STAGE_H = 720;
  const rng = mulberry32(hashSeed(fx.name || `${arch}:${variant}`));
  const cx = STAGE_W / 2 + (fx.x || 0);
  const cy = STAGE_H / 2 - (fx.y || 0);

  ctx.save();
  ctx.scale(k, k);

  switch (arch) {
    case "rain": {
      const count = 95;
      ctx.strokeStyle = "rgba(205, 225, 245, 0.48)";
      ctx.lineWidth = 1.4;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * (STAGE_W + 240) - 120;
        const by = rng() * STAGE_H;
        const speed = 560 + rng() * 340;
        const len = 26 + rng() * 26;
        const y = ((by + timeSec * speed) % (STAGE_H + 80)) - 40;
        const x = ((bx - timeSec * speed * 0.22 + STAGE_W * 4) % (STAGE_W + 120)) - 60;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.22, y + len);
        ctx.stroke();
      }
      break;
    }
    case "snow": {
      const heavy = variant === "heavy";
      const count = heavy ? 110 : 65;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * STAGE_W;
        const by = rng() * STAGE_H;
        const r = (heavy ? 1.8 : 1.4) + rng() * (heavy ? 3.2 : 2.2);
        const vy = (heavy ? 160 : 55) + rng() * (heavy ? 140 : 45);
        const vx = heavy ? -240 - rng() * 140 : Math.sin(timeSec * 1.4 + i) * 26;
        const x = (bx + vx * timeSec + STAGE_W * 8) % STAGE_W;
        const y = (by + vy * timeSec) % STAGE_H;
        ctx.fillStyle = `rgba(242, 248, 255, ${(0.35 + rng() * 0.55).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "embers": {
      const purple = variant === "purple";
      const glow = ctx.createLinearGradient(0, STAGE_H, 0, STAGE_H * 0.45);
      glow.addColorStop(0, purple ? "rgba(130, 38, 210, 0.34)" : "rgba(255, 86, 20, 0.32)");
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, STAGE_H * 0.45, STAGE_W, STAGE_H * 0.55);
      const count = 75;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * STAGE_W;
        const by = rng() * STAGE_H;
        const vy = 85 + rng() * 130;
        const sway = Math.sin(timeSec * 2.5 + i * 1.7) * 32;
        const x = (bx + sway + STAGE_W) % STAGE_W;
        const y = STAGE_H - ((by + timeSec * vy) % (STAGE_H + 40));
        const r = 1.5 + rng() * 3.4;
        ctx.fillStyle = purple
          ? `rgba(216, 120, 255, ${(0.55 + rng() * 0.4).toFixed(2)})`
          : `rgba(255, ${130 + Math.floor(rng() * 110)}, 40, ${(0.55 + rng() * 0.45).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "smoke": {
      const dark = variant === "dark";
      const rgb = dark ? "16, 18, 22" : "212, 218, 226";
      const stamp = getRadialStamp(dark ? "smoke:dark" : "smoke:light", 128, [
        [0, `rgba(${rgb}, ${dark ? 0.34 : 0.2})`],
        [1, `rgba(${rgb}, 0)`],
      ]);
      const count = 14;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * STAGE_W;
        const by = STAGE_H * (0.28 + rng() * 0.68);
        const rad = 110 + rng() * 150;
        const x = ((bx + timeSec * (18 + rng() * 24)) % (STAGE_W + rad * 2)) - rad;
        if (stamp) {
          ctx.drawImage(stamp, x - rad, by - rad, rad * 2, rad * 2);
        } else {
          const grad = ctx.createRadialGradient(x, by, 8, x, by, rad);
          grad.addColorStop(0, `rgba(${rgb}, ${dark ? 0.34 : 0.2})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, by, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
    case "dust": {
      const isSand = variant === "sand";
      const count = 80;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * STAGE_W;
        const by = rng() * STAGE_H;
        const vx = isSand ? 280 + rng() * 220 : 32 + rng() * 44;
        const x = (bx + vx * timeSec) % STAGE_W;
        const y = (by + Math.sin(timeSec * 1.6 + i) * 18 + STAGE_H) % STAGE_H;
        const r = 1.4 + rng() * 2.6;
        ctx.fillStyle = isSand
          ? `rgba(226, 186, 128, ${(0.35 + rng() * 0.45).toFixed(2)})`
          : `rgba(246, 232, 192, ${(0.3 + rng() * 0.45).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "sparkle": {
      const isGold = variant === "gold";
      const warmStamp = getRadialStamp("sparkle:warm", 48, [
        [0, "rgba(255, 255, 255, 0.85)"],
        [0.45, "rgba(255, 240, 196, 0.45)"],
        [1, "rgba(255, 240, 196, 0)"],
      ]);
      const coolStamp = getRadialStamp("sparkle:cool", 48, [
        [0, "rgba(255, 255, 255, 0.85)"],
        [0.45, "rgba(214, 240, 255, 0.45)"],
        [1, "rgba(214, 240, 255, 0)"],
      ]);
      const goldStamp = getRadialStamp("sparkle:gold", 48, [
        [0, "rgba(255, 255, 255, 0.85)"],
        [0.45, "rgba(255, 228, 152, 0.45)"],
        [1, "rgba(255, 228, 152, 0)"],
      ]);
      const count = 52;
      for (let i = 0; i < count; i += 1) {
        const bx = rng() * STAGE_W;
        const by = rng() * STAGE_H;
        const driftY = 14 + rng() * 24;
        const swayAmp = 10 + rng() * 18;
        const phase = rng() * Math.PI * 2;
        const freq = 1.6 + rng() * 2.4;
        const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(timeSec * freq + phase));
        const x = (bx + Math.sin(timeSec * 0.9 + phase) * swayAmp + STAGE_W) % STAGE_W;
        const y = (by - timeSec * driftY + STAGE_H * 4) % STAGE_H;
        const baseR = 1.8 + rng() * 3.2;
        const stamp = isGold ? goldStamp : i % 3 === 0 ? warmStamp : coolStamp;
        const haloR = baseR * 3.4;
        if (stamp) {
          ctx.globalAlpha = twinkle;
          ctx.drawImage(stamp, x - haloR, y - haloR, haloR * 2, haloR * 2);
          ctx.globalAlpha = 1;
        }
        if (i % 4 === 0 && twinkle > 0.5) {
          const ray = baseR * (2.6 + twinkle * 1.6);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(twinkle * 0.72).toFixed(2)})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(x - ray, y);
          ctx.lineTo(x + ray, y);
          ctx.moveTo(x, y - ray);
          ctx.lineTo(x, y + ray);
          ctx.stroke();
        }
      }
      break;
    }
    case "mask": {
      ctx.fillStyle = variant === "white" ? "rgba(255, 255, 255, 0.24)" : "rgba(0, 0, 0, 0.34)";
      ctx.fillRect(0, 0, STAGE_W, STAGE_H);
      break;
    }
    case "glitch": {
      const frameTick = Math.floor(timeSec * 14);
      const frameRng = mulberry32((hashSeed(fx.name || "glitch") ^ Math.imul(frameTick + 1, 2654435761)) >>> 0);
      const burst = oneshot || frameTick % 5 === 0 || frameTick % 7 === 2 || frameRng() > 0.55;
      ctx.fillStyle = "rgba(255, 255, 255, 0.032)";
      for (let y = 0; y < STAGE_H; y += 4) ctx.fillRect(0, y, STAGE_W, 1);
      const sliceCount = burst ? 7 + Math.floor(frameRng() * 5) : 2 + Math.floor(frameRng() * 2);
      for (let i = 0; i < sliceCount; i += 1) {
        const y = Math.floor(frameRng() * (STAGE_H - 18));
        const h = burst ? 2 + Math.floor(frameRng() * 14) : 1 + Math.floor(frameRng() * 4);
        const w = burst ? 240 + frameRng() * 980 : 120 + frameRng() * 380;
        const x = Math.max(0, Math.min(STAGE_W - w, frameRng() * STAGE_W - w * 0.25));
        const shift = (frameRng() > 0.5 ? 1 : -1) * (6 + frameRng() * 24);
        ctx.fillStyle = `rgba(8, 12, 18, ${(burst ? 0.42 : 0.22).toFixed(2)})`;
        ctx.fillRect(x, y, w, h);
        const chromaH = Math.max(1.5, h * 0.45);
        ctx.fillStyle = `rgba(0, 238, 255, ${(burst ? 0.34 : 0.16).toFixed(2)})`;
        ctx.fillRect(x + shift, y, w * 0.88, chromaH);
        ctx.fillStyle = `rgba(255, 42, 102, ${(burst ? 0.3 : 0.14).toFixed(2)})`;
        ctx.fillRect(x - shift * 0.85, y + h - chromaH, w * 0.82, chromaH);
      }
      break;
    }
    case "slash": {
      const life = Math.max(0.15, fx.duration || 0.32);
      const progress = Math.min(1, timeSec / life);
      const sweep = easeOutExpo(Math.min(1, progress / 0.24));
      const fade = progress < 0.18 ? 1 : Math.max(0, (1 - (progress - 0.18) / 0.82) ** 2.1);
      const bladeHalfLen = 380 * sweep;
      const thickness = Math.max(2, (24 - progress * 19) * (progress < 0.22 ? 1.15 : 1));
      const rgb = variant === "red" ? "255, 52, 58"
        : variant === "gold" ? "255, 214, 68"
          : variant === "blue" ? "84, 202, 255" : "238, 248, 255";
      ctx.translate(cx, cy);
      ctx.rotate((-(fx.roz || 0) * Math.PI) / 180);
      const drawBlade = (rotDeg) => {
        ctx.save();
        ctx.rotate((rotDeg * Math.PI) / 180);
        const startX = -380;
        const endX = -380 + bladeHalfLen * 2;
        const grad = ctx.createLinearGradient(startX, 0, endX, 0);
        grad.addColorStop(0, `rgba(${rgb}, 0)`);
        grad.addColorStop(0.45, `rgba(${rgb}, ${(fade * 0.96).toFixed(2)})`);
        grad.addColorStop(0.75, `rgba(255, 255, 255, ${(fade * 0.98).toFixed(2)})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(startX, 0);
        ctx.quadraticCurveTo((startX + endX) * 0.5, -thickness, endX, 0);
        ctx.quadraticCurveTo((startX + endX) * 0.5, thickness, startX, 0);
        ctx.fill();
        ctx.restore();
      };
      drawBlade(-22);
      if (variant === "cross") drawBlade(28);
      break;
    }
    case "spark": {
      const life = Math.max(0.15, fx.duration || 0.36);
      const progress = Math.min(1, timeSec / life);
      const burst = easeOutExpo(progress);
      const fade = Math.max(0, (1 - progress) ** 1.9);
      const scale = variant === "large" ? 1.55 : 1.08;
      ctx.translate(cx, cy);
      const coreR = (28 + burst * 64) * scale;
      const core = ctx.createRadialGradient(0, 0, 2, 0, 0, coreR);
      core.addColorStop(0, `rgba(255, 255, 245, ${fade.toFixed(2)})`);
      core.addColorStop(0.35, `rgba(255, 206, 78, ${(fade * 0.82).toFixed(2)})`);
      core.addColorStop(1, "rgba(255, 110, 20, 0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, coreR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 238, 170, ${fade.toFixed(2)})`;
      ctx.lineWidth = Math.max(1.2, 2.8 * fade);
      for (let i = 0; i < 18; i += 1) {
        const angle = (i / 18) * Math.PI * 2 + rng() * 0.25;
        const inner = (12 + burst * (34 + rng() * 28)) * scale;
        const outer = inner + (32 + rng() * 76) * scale * (1 - progress * 0.45);
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
        ctx.stroke();
      }
      break;
    }
    case "magic": {
      const life = Math.max(0.2, fx.duration || 0.42);
      const progress = Math.min(1, timeSec / life);
      const burst = easeOutExpo(progress);
      const alpha = Math.max(0, (1 - progress) ** 1.6);
      ctx.translate(cx, cy);
      if (variant === "lightning") {
        const flicker = Math.floor(timeSec * 28) % 2 === 0 ? 1 : 0.65;
        ctx.strokeStyle = `rgba(176, 236, 255, ${(alpha * flicker).toFixed(2)})`;
        ctx.lineWidth = 4.5 * alpha + 1;
        ctx.beginPath();
        let lx = 0;
        let ly = -320;
        ctx.moveTo(lx, ly);
        for (let seg = 1; seg <= 10; seg += 1) {
          lx += (rng() - 0.5) * 96;
          ly = -320 + seg * 64;
          ctx.lineTo(lx, ly);
        }
        ctx.stroke();
      } else {
        const radius = 40 + burst * 175;
        ctx.strokeStyle = variant === "arts"
          ? `rgba(72, 212, 255, ${alpha.toFixed(2)})`
          : `rgba(255, 165, 72, ${alpha.toFixed(2)})`;
        ctx.lineWidth = Math.max(1.5, 5.5 * alpha);
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.8).toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.72, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
}
