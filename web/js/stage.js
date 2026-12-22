import { S, curStep, ownText, prefixOf, speakerPortrait, portraitDataSync, ensurePortraitData, findItem, cutinAnimatesAt } from "./state.js";
import { loadImage } from "./images.js";
import { drawNativeTop, drawBottomGradient } from "./ui.js";
import { styleAt, BASE_TEXT_STYLE } from "./richtext.js";
import { drawParticleArchetype } from "./particles.js";
import { drawLocationBanner as drawGameLocationBanner } from "./location.js";

const SLOT_X = { left: 0.344, center: 0.5, right: 0.656 };
const BASE_FONT = '"SourceHanSC","Microsoft YaHei","PingFang SC",sans-serif';

// 最近一次 drawDialog 的排版参数（画布坐标，1920×1080 基准）。编辑层用它把自己
// 摆到和画布/播放完全相同的位置，两边文字不会错位。
let _dialogMetrics = null;
export function dialogMetrics() {
  return _dialogMetrics;
}

function nowMs() {
  return typeof S.renderClock === "number" ? S.renderClock : performance.now();
}

// 对白排版（画布 1920×1080 坐标系）。编辑层与画布共用同一份计算，
// 因此「编辑时看到的文字」和「播放/导出时画布画的文字」位置完全一致。
function layoutDialog(ctx, W, H, step) {
  const k = W / 1280; // upstream stage design baseline 1280×720
  const s = W / 1920; // rich-text authoring scale
  S.renderScale = k;
  const left = Math.round(70 * k);
  const right = Math.round(173 * k);
  const bottom = Math.round(27 * k);
  const captionW = W - left - right;
  const nameW = captionW * 0.25;
  const gap = captionW * 0.05;
  const textX = left + nameW + gap;
  const textW = captionW - nameW - gap;
  const baseFont = 24 * k;
  const lineH = 34 * k;
  const padTop = 0.12 * baseFont;
  const minH = 3.1 * baseFont;
  const name = step.dialog ? step.dialog.name || "" : "";

  const prefix = prefixOf(S.stepIndex);
  const own = ownText(S.stepIndex);
  const shown = S.playing ? Math.floor(Math.min(S.playback.shown || 0, own.length)) : own.length;
  const visibleOwn = own.slice(0, shown);
  const rich = step.dialog.rich || [];
  const chars = [];
  for (const ch of prefix) {
    chars.push({
      ch,
      style: { ...BASE_TEXT_STYLE, size: baseFont, color: S.playing ? "#f0f0f2" : "#8b93a3", shadow: false },
    });
  }
  for (let i = 0; i < visibleOwn.length; i++) {
    const ov = styleAt(rich, i) || {};
    chars.push({
      ch: visibleOwn[i],
      style: {
        ...BASE_TEXT_STYLE,
        ...ov,
        size: (ov.size ?? 36) * s,
        letterSpacing: (ov.letterSpacing ?? 0) * s,
        outline: (ov.outline ?? 0) * s,
      },
    });
  }

  const lines = chars.length ? layoutStyledChars(ctx, chars, textW) : [];
  const drawLines = lines.slice(0, 6);
  const contentH = Math.max(minH, Math.max(1, drawLines.length) * lineH);
  const captionBottom = H - bottom;
  const captionTop = captionBottom - (contentH + padTop);
  const firstBaseline = captionTop + padTop + (lineH - baseFont) / 2 + baseFont * 0.8;

  ctx.save();
  ctx.font = `${Math.round(baseFont)}px ${BASE_FONT}`;
  const tm = ctx.measureText("国");
  ctx.restore();
  const metrics = {
    canvasW: W, canvasH: H, textX, textW, nameX: left, nameW, baseFont, lineH,
    padTop, minH, firstBaseline, captionTop, contentH, k, s,
    ascent: tm.actualBoundingBoxAscent || baseFont * 0.86,
    descent: tm.actualBoundingBoxDescent || baseFont * 0.12,
    lines: drawLines.length,
  };
  return { W, H, k, s, left, right, bottom, nameW, textX, textW, baseFont, lineH,
           padTop, minH, name, drawLines, contentH, captionTop, firstBaseline, metrics };
}

// 供编辑层同步调用：在独立离屏画布上算出与播放完全相同的排版参数。
export function computeDialogMetrics(step) {
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  return layoutDialog(ctx, canvas.width, canvas.height, step).metrics;
}

function fontForStyle(style) {
  const it = style.italic ? "italic " : "";
  const w = style.bold ? "700 " : "";
  return `${it}${w}${Math.max(1, style.size || 36)}px ${BASE_FONT}`;
}

function layoutStyledChars(ctx, chars, maxWidth) {
  const lines = [];
  let line = [];
  let width = 0;
  for (const c of chars) {
    if (c.ch === "\n") {
      lines.push({ chars: line, width });
      line = [];
      width = 0;
      continue;
    }
    ctx.font = fontForStyle(c.style);
    const w = ctx.measureText(c.ch).width + (c.style.letterSpacing || 0);
    if (width + w > maxWidth && line.length) {
      lines.push({ chars: line, width });
      line = [];
      width = 0;
    }
    line.push({ ...c, w });
    width += w;
  }
  if (line.length) lines.push({ chars: line, width });
  return lines;
}

function sampleAnim(anim, elapsed) {
  const base = { x: 0, y: 0, scale: 1, alpha: 1 };
  if (!anim || !Array.isArray(anim.keys) || !anim.keys.length) return base;
  const dur = Math.max(0.001, anim.duration || 1);
  let t = elapsed / dur;
  if (anim.loop) t = t % 1;
  else t = Math.min(1, Math.max(0, t));
  const keys = [...anim.keys].sort((a, b) => (a.t || 0) - (b.t || 0));
  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      a = keys[i];
      b = keys[i + 1];
      break;
    }
  }
  const span = (b.t || 0) - (a.t || 0);
  let k = span > 0 ? (t - (a.t || 0)) / span : 1;
  k = Math.min(1, Math.max(0, k));
  const ease = b.ease || a.ease || "linear";
  if (ease === "easeInOut") k = k * k * (3 - 2 * k);
  else if (ease === "easeOut") k = 1 - (1 - k) * (1 - k);
  const lerp = (pa, pb) => (pa ?? 0) + ((pb ?? 0) - (pa ?? 0)) * k;
  return {
    absolute: !!anim.absolute,
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    scale: lerp(a.scale ?? 1, b.scale ?? 1),
    alpha: lerp(a.alpha ?? 1, b.alpha ?? 1),
  };
}

function shakeOffset(effects, elapsed, rumble, time) {
  let dx = 0;
  let dy = 0;
  for (const e of effects || []) {
    if (e.type !== "shake") continue;
    const d = Math.max(0.05, e.duration || 0.45);
    if (elapsed > d) continue;
    const k = 1 - elapsed / d;
    const amp = (e.intensity || 7) * k;
    dx += Math.sin(elapsed * 95) * amp;
    dy += Math.cos(elapsed * 77) * amp;
  }
  if (rumble > 0) {
    const t = time || 0;
    dx += Math.sin(t * 91) * rumble + Math.sin(t * 137) * rumble * 0.35;
    dy += Math.cos(t * 73) * rumble + Math.cos(t * 113) * rumble * 0.3;
  }
  return { x: dx, y: dy };
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.token = 0;
    this.bgImg = null;
    this.bgId = null;
    this.cgImg = null;
    this.cgId = null;
  }

  elapsed() {
    if (!S.playing || !S.playback || !S.playback.animStart) return null;
    return (nowMs() - S.playback.animStart) / 1000;
  }

  previewAnimFor(key) {
    const p = S.previewAnim;
    if (!p || p.key !== key) return null;
    return sampleAnim(p.anim, (nowMs() - p.start) / 1000);
  }

  async render() {
    const token = ++this.token;
    this._activeToken = token;
    const step = curStep();
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!step) {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      return;
    }

    // Preload async images before wiping/mutating canvas so overlapping async renders never leave a clipped/half-drawn frame.
    const preload = [];
    if (step.bg && step.bg.id) {
      const bgUrl = step.bg.tex
        ? `/api/tex/${step.bg.id}?${new URLSearchParams({ name: step.bg.tex, ...(step.bg.alpha ? { alpha: step.bg.alpha } : {}) })}`
        : `/api/full/${step.bg.id}`;
      preload.push(loadImage(bgUrl).catch(() => {}));
    }
    if (step.cg && step.cg.id) {
      const cgUrl = step.cg.tex
        ? `/api/tex/${step.cg.id}?${new URLSearchParams({ name: step.cg.tex, ...(step.cg.alpha ? { alpha: step.cg.alpha } : {}) })}`
        : `/api/full/${step.cg.id}`;
      preload.push(loadImage(cgUrl).catch(() => {}));
    }
    for (const p of step.portraits || []) {
      preload.push(ensurePortraitData(p.assetId).then((d) => {
        const g = d && d.groups && d.groups[p.groupIndex || 0];
        if (!g) return;
        const ps = [loadImage(g.body.url).catch(() => {})];
        if (p.faceIndex > 0 && g.faces[p.faceIndex - 1]) ps.push(loadImage(g.faces[p.faceIndex - 1].url).catch(() => {}));
        return Promise.all(ps);
      }).catch(() => {}));
    }
    if (step.interlude && step.interlude.assetId) {
      const il = step.interlude;
      preload.push(ensurePortraitData(il.assetId).then((d) => {
        const g = d && d.groups && (d.groups[il.groupIndex || 0] || d.groups[0]);
        if (!g) return;
        const ps = [loadImage(g.body.url).catch(() => {})];
        if (il.faceIndex > 0 && g.faces[il.faceIndex - 1]) ps.push(loadImage(g.faces[il.faceIndex - 1].url).catch(() => {}));
        return Promise.all(ps);
      }).catch(() => {}));
    }
    if (step.cutin && step.cutin.assetId) {
      const c = step.cutin;
      preload.push(ensurePortraitData(c.assetId).then((d) => {
        const g = d && d.groups && (d.groups[c.groupIndex || 0] || d.groups[0]);
        if (!g) return;
        const ps = [loadImage(g.body.url).catch(() => {})];
        if (c.faceIndex > 0 && g.faces[c.faceIndex - 1]) ps.push(loadImage(g.faces[c.faceIndex - 1].url).catch(() => {}));
        return Promise.all(ps);
      }).catch(() => {}));
    }
    if (preload.length) {
      await Promise.all(preload);
      if (token !== this.token) return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    const elapsed = this.elapsed();
    const shake = (elapsed !== null || step.rumble) ? shakeOffset(step.effects, elapsed, step.rumble, nowMs() / 1000) : { x: 0, y: 0 };
    ctx.save();
    if (shake.x || shake.y) ctx.translate(shake.x, shake.y);

    const gray = this.grayscaleAmount(step);
    const fx = [];
    if (gray > 0) fx.push(`grayscale(${gray})`);
    for (const ov of step.overlays || []) {
      if (ov.type !== "mindshock") continue;
      const amount = Math.min(1, Math.max(0, ov.amount != null ? ov.amount : 0.6));
      if (ov.mode === "invert") fx.push(`invert(${amount})`);
      else if (ov.mode === "chaos") fx.push(`hue-rotate(${Math.round(amount * 90)}deg) saturate(${1 + amount * 1.5})`);
    }
    this._worldFx = fx.join(" ");
    const zoom = this.cameraScale(step, elapsed);
    ctx.save();
    if (zoom !== 1) {
      ctx.translate(W / 2, H / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-W / 2, -H / 2);
    }
    this._worldGray = gray;
    try {
      await this.drawBackground(step, elapsed, gray);
      if (token !== this.token) return;
      this.drawBgEffects(step, elapsed, 1);
      await this.drawCg(step, elapsed, gray);
      if (token !== this.token) return;
      await this.drawPortraits(step, elapsed, gray);
      if (token !== this.token) return;
      this.drawBgEffects(step, elapsed, 2);
    } finally {
      ctx.restore();
    }
    try {
      await this.drawInterlude(step, elapsed);
      if (token !== this.token) return;
      await this.drawCutin(step, elapsed);
      if (token !== this.token) return;
      this.drawOverlays(step, elapsed);
      if (token !== this.token) return;

      await drawBottomGradient(ctx, W, H);
      if (token !== this.token) return;
      this.drawDialog(step);
      this.drawFloatingText(step, elapsed);
      this.drawLocationBanner(step, elapsed);

      await drawNativeTop(ctx, W, H, nowMs());
      if (token !== this.token) return;
      this.drawEffectsOverlay(step, elapsed);
    } finally {
      ctx.restore();
    }
    this.drawTransition();
  }

  grayscaleAmount(step) {
    let amount = 0;
    for (const ov of step.overlays || []) {
      if (ov.type === "grayscale") amount = Math.max(amount, ov.amount != null ? ov.amount : 1);
    }
    return Math.min(1, Math.max(0, amount));
  }

  cameraScale(step, elapsed) {
    const target = step.cameraZoom != null ? step.cameraZoom : 1;
    if (step.cameraZoomEnter && (step.cameraZoomFade || 0) > 0 && elapsed !== null) {
      const from = step.cameraZoomFrom != null ? step.cameraZoomFrom : 1;
      const p = Math.min(1, Math.max(0, (elapsed * 1000) / Math.max(1, step.cameraZoomFade)));
      const k = 1 - (1 - p) * (1 - p);
      return from + (target - from) * k;
    }
    return target;
  }

  overlayProgress(ov, elapsed) {
    if (elapsed === null || ov.enter === false || !(ov.fadeMs > 0)) return 1;
    const p = Math.min(1, Math.max(0, (elapsed * 1000) / Math.max(1, ov.fadeMs)));
    return 1 - (1 - p) * (1 - p);
  }

  async drawBackground(step, elapsed, gray = 0) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!step.bg || !step.bg.id) {
      this.bgImg = null;
      this.bgId = null;
      return;
    }
    const bgKey = step.bg.tex ? `${step.bg.id}|${step.bg.tex}` : step.bg.id;
    if (this.bgId !== bgKey) {
      try {
        let url;
        if (step.bg.tex) {
          const q = new URLSearchParams({ name: step.bg.tex });
          if (step.bg.alpha) q.set("alpha", step.bg.alpha);
          url = `/api/tex/${step.bg.id}?${q.toString()}`;
        } else {
          url = `/api/full/${step.bg.id}`;
        }
        this.bgImg = await loadImage(url);
        this.bgId = bgKey;
      } catch (e) {
        this.bgImg = null;
      }
    }
    if (!this.bgImg) return;
    const anim = this.previewAnimFor("bg") || (elapsed !== null ? sampleAnim(step.bgAnim, elapsed) : null);
    const k = W / 1280;
    const filters = [];
    if (step.bgBlur > 0) filters.push(`blur(${(step.bgBlur * k).toFixed(2)}px)`);
    if (gray > 0) filters.push(`grayscale(${gray})`);
    if (this._worldFx) filters.push(this._worldFx);
    ctx.save();
    if (filters.length) ctx.filter = filters.join(" ");
    const sx = W / 1920;
    if (anim) {
      ctx.globalAlpha = anim.alpha ?? 1;
      ctx.translate(W / 2 + (anim.x || 0) * sx, H / 2 + (anim.y || 0) * sx);
      ctx.scale(anim.scale || 1, anim.scale || 1);
      ctx.translate(-W / 2, -H / 2);
    }
    drawCover(ctx, this.bgImg, W, H, (step.bg.scale || 1) * (step.bg.baseScale || 1),
      ((step.bg.y || 0) + (step.bg.baseY || 0)) * sx,
      ((step.bg.x || 0) + (step.bg.baseX || 0)) * sx);
    ctx.restore();
  }

  async drawCg(step, elapsed, gray = 0) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!step.cg || !step.cg.id) {
      this.cgImg = null;
      this.cgId = null;
      return;
    }
    const cgKey = step.cg.tex ? `${step.cg.id}|${step.cg.tex}` : step.cg.id;
    if (this.cgId !== cgKey) {
      try {
        let url;
        if (step.cg.tex) {
          const q = new URLSearchParams({ name: step.cg.tex });
          if (step.cg.alpha) q.set("alpha", step.cg.alpha);
          url = `/api/tex/${step.cg.id}?${q.toString()}`;
        } else {
          url = `/api/full/${step.cg.id}`;
        }
        this.cgImg = await loadImage(url);
        this.cgId = cgKey;
      } catch (e) {
        this.cgImg = null;
      }
    }
    if (!this.cgImg) return;
    const anim = this.previewAnimFor("cg") || (elapsed !== null ? sampleAnim(step.cgAnim, elapsed) : null);
    ctx.save();
    const cgFilters = [];
    if (gray > 0) cgFilters.push(`grayscale(${gray})`);
    if (this._worldFx) cgFilters.push(this._worldFx);
    if (cgFilters.length) ctx.filter = cgFilters.join(" ");
    const sx = W / 1920;
    if (anim) {
      ctx.globalAlpha = anim.alpha ?? 1;
      ctx.translate(W / 2 + (anim.x || 0) * sx, H / 2 + (anim.y || 0) * sx);
      ctx.scale(anim.scale || 1, anim.scale || 1);
      ctx.translate(-W / 2, -H / 2);
    }
    drawCover(ctx, this.cgImg, W, H, (step.cg.scale || 1) * (step.cg.baseScale || 1),
      ((step.cg.y || 0) + (step.cg.baseY || 0)) * sx,
      ((step.cg.x || 0) + (step.cg.baseX || 0)) * sx);
    ctx.restore();
  }

  /** 主舞台命中测试：返回鼠标位置下最上层的自定义站位立绘。 */
  hitPortrait(cx, cy) {
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280;
    const sx = W / 1920;
    const step = curStep();
    if (!step) return null;
    const sorted = step.portraits.map((p, i) => ({ p, i })).sort((a, b) => (b.p.layer || 0) - (a.p.layer || 0) || (b.i - a.i)).map((x) => x.p);
    for (const p of sorted) {
      const isCustomImage = String(p.assetId || "").startsWith("cz") || (S.customItems || []).some((i) => i.id === p.assetId);
      if (p.slot !== "custom" && !isCustomImage) continue;
      const data = portraitDataSync(p.assetId);
      if (!data) continue;
      const g = data.groups[p.groupIndex || 0];
      if (!g) continue;
      const item = findItem(p.assetId);
      const layout = item && item.layout ? item.layout : null;
      const scale = (p.scale || 1) * (p.baseScale || 1);
      const boxW = (layout && layout.size ? layout.size.x : 1024) * k * scale;
      const boxH = (layout && layout.size ? layout.size.y : 1024) * k * scale;
      const centerX = (p.slot || "center") === "custom" && p.x != null
        ? p.x * sx
        : W / 2 + ((p.slot || "center") === "left" ? -200 : (p.slot || "center") === "right" ? 200 : 0) * k;
      const left = centerX - boxW / 2 + ((layout && layout.pos ? layout.pos.x : 0) || 0) * k;
      const top = H - boxH / 2 - ((layout && layout.pos ? layout.pos.y : 0) || 0) * k + ((p.offsetY || 0) + (p.baseOffsetY || 0)) * k;
      const iw = (g.body && g.body.width) || 1024;
      const ih = (g.body && g.body.height) || 1024;
      const fit = Math.min(boxW / iw, boxH / ih);
      const dw = iw * fit;
      const dh = ih * fit;
      const dx = left + (boxW - dw) / 2;
      const dy = top + (boxH - dh);
      if (cx >= dx && cx <= dx + dw && cy >= dy && cy <= dy + dh) return p;
    }
    return null;
  }

  async drawPortraits(step, elapsed, gray = 0) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280; // upstream stage design baseline 1280×720
    const sx = W / 1920; // 自定义坐标/关键帧按 1920 基准保存
    const speaker = speakerPortrait(step);
    const hasExplicitFocus = Array.isArray(step.focusSlots);
    const focusSet = hasExplicitFocus ? new Set(step.focusSlots) : null;
    const dimOthers = hasExplicitFocus
      ? (step.dimOthers !== false)
      : (step.portraits.length > 1 && !!step.dialog.speaker);
    const sorted = step.portraits.map((p, i) => ({ p, i })).sort((a, b) => (a.p.layer || 0) - (b.p.layer || 0) || (a.i - b.i)).map((x) => x.p);
    for (const p of sorted) {
      let data = portraitDataSync(p.assetId);
      if (!data) {
        ensurePortraitData(p.assetId).then(() => this.render()).catch(() => {});
        continue;
      }
      if (this.token !== this._activeToken) return;
      const g = data.groups[p.groupIndex || 0];
      if (!g) continue;
      const anim =
        this.previewAnimFor("pt:" + p.key) || (elapsed !== null ? sampleAnim(p.anim, elapsed) : null);
      // 默认压暗规则（可按立绘单独覆盖）：
      //  - 通讯/特写等预设显式要求时：全部压暗
      //  - 有显式聚焦（focusSlots）时：非聚焦压暗
      //  - 第一人称发言：主舞台全部压暗
      //  - 旁白 / 无说话者在场：主舞台全部压暗
      //  - 普通发言：除说话者外全部压暗
      let autoDim;
      if (step.interlude && step.interlude.dimOthers) {
        autoDim = true;
      } else if (hasExplicitFocus) {
        autoDim = dimOthers && !focusSet.has(p.key);
      } else if (step.dialog && step.dialog.firstPerson) {
        autoDim = true;
      } else if (!speaker) {
        autoDim = true;
      } else {
        autoDim = speaker.key !== p.key;
      }
      // 手动覆盖：p.dim === true 强制暗色，false 强制亮色，未设置则跟随默认
      const dim = p.dim === true ? true : p.dim === false ? false : autoDim;
      // absolute=true 的关键帧记录的是画布绝对状态（x=中心、y=纵向像素、scale=倍率）
      const absolute = !!(anim && anim.absolute);
      const animX = absolute ? 0 : (anim ? (anim.x || 0) * sx : 0);
      const animY = anim ? (anim.y || 0) * sx : 0;
      let alpha = absolute ? (anim.alpha != null ? anim.alpha : 1) : (p.alpha != null ? p.alpha : 1);
      if (!absolute && anim) alpha *= anim.alpha ?? 1;
      const item = findItem(p.assetId);
      const layout = item && item.layout ? item.layout : null;
      const baseScale = p.baseScale || 1;
      const scale = absolute ? (anim.scale != null ? anim.scale : 1)
        : (p.scale || 1) * baseScale * (anim ? anim.scale || 1 : 1);
      const centerX = absolute
        ? (anim.x != null ? anim.x * sx : W / 2)
        : (p.slot === "custom" && p.x
          ? p.x * sx
          : W / 2 + (p.slot === "left" ? -200 : p.slot === "right" ? 200 : 0) * k);
      let boxW;
      let boxH;
      let left;
      let top;
      if (layout && layout.size && layout.pos) {
        boxW = layout.size.x * k * scale;
        boxH = layout.size.y * k * scale;
        left = centerX - boxW / 2 + (layout.pos.x || 0) * k + animX;
        top = H - boxH / 2 - (layout.pos.y || 0) * k + animY;
      } else {
        // upstream FALLBACK_GEOMETRY: 1024×1024, pos 0,0
        boxW = 1024 * k * scale;
        boxH = 1024 * k * scale;
        left = centerX - boxW / 2 + animX;
        top = H - boxH / 2 + animY;
      }
      if (!absolute) {
        left += (p.offsetX || 0) * k;
        top += ((p.offsetY || 0) + (p.baseOffsetY || 0)) * k;
      }
      let bodyImg = null;
      let faceImg = null;
      try {
        bodyImg = await loadImage(g.body.url);
        if (p.faceIndex > 0 && g.faces[p.faceIndex - 1]) {
          faceImg = await loadImage(g.faces[p.faceIndex - 1].url);
        }
      } catch (e) {
        continue;
      }
      if (this.token !== this._activeToken) return;
      const iw = bodyImg.naturalWidth || g.body.width || 1024;
      const ih = bodyImg.naturalHeight || g.body.height || 1024;
      // upstream image: object-fit: contain; object-position: bottom center
      const fit = Math.min(boxW / iw, boxH / ih);
      const dw = iw * fit;
      const dh = ih * fit;
      const dx = left + (boxW - dw) / 2;
      const dy = top + (boxH - dh);
      ctx.save();
      const filters = [];
      if (gray > 0) filters.push(`grayscale(${gray})`);
      if (this._worldFx) filters.push(this._worldFx);
      if (p.silhouette) filters.push("brightness(0.06) contrast(1.1)");
      else if (dim) filters.push("brightness(0.5)");
      ctx.globalAlpha = alpha;
      ctx.filter = filters.length ? filters.join(" ") : "none";
      ctx.translate(centerX, 0);
      ctx.scale(p.flip ? -1 : 1, 1);
      ctx.translate(-centerX, 0);
      ctx.drawImage(bodyImg, dx, dy, dw, dh);
      if (faceImg) {
        const f = g.faces[p.faceIndex - 1];
        if (f.wholeBody || ((f.width > 512 || f.height > 512) && (!g.face_size || (!g.face_size.x && !g.face_size.y)))) {
          ctx.drawImage(faceImg, dx, dy, dw, dh);
        } else {
          const bodyW = g.body.width || iw;
          const bodyH = g.body.height || ih;
          const fx = dx + ((g.face_pos.x || 0) / bodyW) * dw;
          const fy = dy + ((g.face_pos.y || 0) / bodyH) * dh;
          const fw = ((g.face_size.x || f.width) / bodyW) * dw;
          const fh = ((g.face_size.y || f.height) / bodyH) * dh;
          ctx.drawImage(faceImg, fx, fy, fw, fh);
        }
      }
      ctx.restore();
    }
  }

  async drawInterlude(step, elapsed) {
    const il = step.interlude;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (!il) return;
    const k = W / 1280;
    const w = Math.max(80, (il.width || 260) * k);
    const h = Math.max(120, (il.height || 440) * k);
    const side = il.side || (Number(il.offsetX) < 0 ? "left" : "right");
    const offX = (side === "left" ? -1 : 1) * (il.offsetX != null ? Math.abs(il.offsetX) : 390) * k;
    const cx = W / 2 + offX;
    const cy = H / 2 - (il.offsetY != null ? il.offsetY : 20) * k;
    const x = cx - w / 2;
    const y = cy - h / 2;
    let p = 1;
    if (il.enter && (il.fadeMs || 0) > 0) {
      if (S.previewAnim && S.previewAnim.key === "il") {
        const pa = S.previewAnim;
        p = Math.min(1, Math.max(0, (nowMs() - pa.start) / Math.max(1, pa.anim.duration * 1000)));
      } else if (elapsed !== null) {
        p = Math.min(1, Math.max(0, (elapsed * 1000) / Math.max(1, il.fadeMs)));
      }
    }
    const ease = 1 - (1 - p) * (1 - p);
    const scaleY = 0.04 + 0.96 * ease;
    const scaleX = 0.92 + 0.08 * ease;
    const alpha = (il.alpha != null ? il.alpha : 0.94) * (p >= 1 ? 1 : 0.35 + 0.65 * Math.min(1, p / 0.7));
    let body = null;
    let face = null;
    if (il.assetId) {
      let data = portraitDataSync(il.assetId);
      if (!data) {
        ensurePortraitData(il.assetId).then(() => this.render()).catch(() => {});
      } else {
        const g = data.groups[il.groupIndex || 0] || data.groups[0];
        if (g) {
          try {
            body = await loadImage(g.body.url);
            if (il.faceIndex > 0 && g.faces[il.faceIndex - 1]) {
              face = await loadImage(g.faces[il.faceIndex - 1].url);
            }
          } catch (e) {
            // keep the frame even if the portrait fails
          }
        }
      }
    }
    if (this.token !== this._activeToken) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(scaleX, scaleY);
    ctx.translate(-cx, -cy);

    // terminal window background + glow
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = 14 * k;
    ctx.shadowOffsetY = 14 * k;
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, "rgba(16,26,36,0.92)");
    grad.addColorStop(0.55, "rgba(22,34,46,0.9)");
    grad.addColorStop(1, "rgba(12,18,26,0.94)");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (il.assetId && body) {
      const data = portraitDataSync(il.assetId);
      const g = data && (data.groups[il.groupIndex || 0] || data.groups[0]);
      if (g) {
        const imgSize = 680 * k;
        const drawW = imgSize;
        const drawH = imgSize * ((g.body.height || 1024) / (g.body.width || 1024));
        const imgX = x + (w - drawW) / 2;
        const imgY = y - 16 * k;
        ctx.drawImage(body, imgX, imgY, drawW, drawH);
        if (face) {
          const f = g.faces[il.faceIndex - 1];
          if (f.wholeBody || ((f.width > 512 || f.height > 512) && (!g.face_size || (!g.face_size.x && !g.face_size.y)))) {
            ctx.drawImage(face, imgX, imgY, drawW, drawH);
          } else {
            const bw = g.body.width || 1024;
            const bh = g.body.height || 1024;
            const fx = imgX + ((g.face_pos.x || 0) / bw) * drawW;
            const fy = imgY + ((g.face_pos.y || 0) / bh) * drawH;
            const fw = ((g.face_size.x || f.width) / bw) * drawW;
            const fh = ((g.face_size.y || f.height) / bh) * drawH;
            ctx.drawImage(face, fx, fy, fw, fh);
          }
        }
      }
    } else if (!il.assetId) {
      // no portrait configured: quiet "no signal" terminal
      ctx.fillStyle = "rgba(90,140,170,0.10)";
      ctx.fillRect(x, y, w, h);
      for (let i = 0; i < 14; i++) {
        const by = y + ((i * 61 + Math.floor((elapsed || 0) * 120)) % Math.max(1, h));
        ctx.fillStyle = `rgba(168,224,248,${0.04 + (i % 3) * 0.02})`;
        ctx.fillRect(x, by, w, Math.max(1, 2 * k));
      }
      ctx.fillStyle = "rgba(190,228,246,0.6)";
      ctx.font = `${Math.round(15 * k)}px ${BASE_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("无信号", cx, cy);
      ctx.textAlign = "left";
    }

    // CRT scanlines
    ctx.fillStyle = "rgba(196,236,255,0.06)";
    for (let sy = y; sy < y + h; sy += 4 * k) {
      ctx.fillRect(x, sy, w, Math.max(1, k));
    }
    // signal interference while the window is opening
    if (p < 1) {
      const t = elapsed || 0;
      for (let i = 0; i < 5; i++) {
        const by = y + ((i * 0.19 * h + t * 260) % Math.max(1, h));
        ctx.fillStyle = i % 2 ? "rgba(140,220,255,0.18)" : "rgba(255,255,255,0.08)";
        ctx.fillRect(x, by, w, Math.max(1, (1 + (i % 3)) * k));
      }
    }
    ctx.restore();

    ctx.strokeStyle = "rgba(168,224,248,0.68)";
    ctx.lineWidth = Math.max(1, 2 * k);
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = "rgba(84,196,240,0.16)";
    ctx.lineWidth = Math.max(1, 6 * k);
    ctx.strokeRect(x - 3 * k, y - 3 * k, w + 6 * k, h + 6 * k);
    ctx.restore();
  }

  async drawCutin(step, elapsed) {
    const c = step.cutin;
    if (!c || !c.assetId) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280;
    let data = portraitDataSync(c.assetId);
    if (!data) {
      ensurePortraitData(c.assetId).then(() => this.render()).catch(() => {});
      return;
    }
    const g = data.groups[c.groupIndex || 0] || data.groups[0];
    if (!g) return;
    const width = Math.max(40, (c.width || 200) * k);
    const side = c.side || (Number(c.offsetX) < 0 ? "left" : "right");
    const offset = (side === "left" ? -1 : 1) * Math.abs(c.offsetX != null ? c.offsetX : 380) * k;
    const left = W / 2 + offset - width / 2;
    let p = 1;
    const steps = (S.project && S.project.steps) || [];
    let stepIdx = steps.indexOf(step);
    if (stepIdx < 0) stepIdx = S.stepIndex;
    if (S.previewAnim && S.previewAnim.key === "cutin") {
      // 「重播展开」显式预览：即使本步是同侧连续段的后续步也允许重播。
      const pa = S.previewAnim;
      const dur = Math.max(0.05, Number(pa.anim && pa.anim.duration) || 0.05);
      p = Math.min(1, Math.max(0, ((nowMs() - pa.start) / 1000) / dur));
    } else if (cutinAnimatesAt(steps, stepIdx) && (c.fadeMs || 0) > 0 && elapsed !== null) {
      p = Math.min(1, Math.max(0, (elapsed * 1000) / Math.max(1, c.fadeMs)));
    }
    const ease = 1 - (1 - p) * (1 - p);
    const clipW = width * (0.02 + 0.98 * ease);
    const cx = left + width / 2;
    let body = null;
    let face = null;
    try {
      body = await loadImage(g.body.url);
      if (c.faceIndex > 0 && g.faces[c.faceIndex - 1]) {
        face = await loadImage(g.faces[c.faceIndex - 1].url);
      }
    } catch (e) {
      // keep the panel even if portrait texture fails
    }
    if (this.token !== this._activeToken) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - clipW / 2, 0, clipW, H);
    ctx.clip();
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "rgba(16,18,22,0.88)");
    grad.addColorStop(1, "rgba(6,8,12,0.94)");
    ctx.fillStyle = grad;
    ctx.fillRect(left, 0, width, H);
    if (body) {
      const imgScale = c.imgScale != null ? Math.max(0.3, c.imgScale) : 1.0;
      const imgSize = 960 * k * imgScale;
      const shiftX = (c.imgOffsetX != null ? c.imgOffsetX : 40) * k;
      const shiftY = (c.imgOffsetY != null ? c.imgOffsetY : 100) * k;
      const imgX = cx - imgSize / 2 + shiftX;
      const imgY = shiftY;
      ctx.drawImage(body, imgX, imgY, imgSize, imgSize);
      if (face) {
        const f = g.faces[c.faceIndex - 1];
        if (f.wholeBody || ((f.width > 512 || f.height > 512) && (!g.face_size || (!g.face_size.x && !g.face_size.y)))) {
          ctx.drawImage(face, imgX, imgY, imgSize, imgSize);
        } else {
          const bodyW = g.body.width || 1024;
          const bodyH = g.body.height || 1024;
          const fx = imgX + ((g.face_pos.x || 0) / bodyW) * imgSize;
          const fy = imgY + ((g.face_pos.y || 0) / bodyH) * imgSize;
          const fw = ((g.face_size.x || f.width) / bodyW) * imgSize;
          const fh = ((g.face_size.y || f.height) / bodyH) * imgSize;
          ctx.drawImage(face, fx, fy, fw, fh);
        }
      }
    }
    const shade = ctx.createLinearGradient(left, 0, left + width, 0);
    shade.addColorStop(0, "rgba(0,0,0,0.55)");
    shade.addColorStop(0.18, "rgba(0,0,0,0)");
    shade.addColorStop(0.82, "rgba(0,0,0,0)");
    shade.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = shade;
    ctx.fillRect(left, 0, width, H);
    ctx.restore();
    ctx.strokeStyle = "rgba(180,200,220,0.35)";
    ctx.lineWidth = Math.max(1, k);
    ctx.strokeRect(left, 0, width, H);
  }

  drawBgEffects(step, elapsed, targetLayer) {
    const list = step.bgEffects || [];
    if (!list.length) return;
    const t = elapsed !== null ? elapsed : (S.playing ? nowMs() / 1000 : 0.45);
    const W = this.canvas.width;
    const H = this.canvas.height;
    for (const fx of list) {
      const layer = fx.layer != null ? fx.layer : 1;
      const isFg = layer >= 2;
      if ((targetLayer >= 2) !== isFg) continue;
      drawParticleArchetype(this.ctx, W, H, fx, t, false);
    }
  }

  drawOverlays(step, elapsed) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280;
    for (const ov of step.overlays || []) {
      if (ov.type === "grayscale") continue;
      const p = this.overlayProgress(ov, elapsed);
      if (p <= 0) continue;
      const alpha = (ov.alpha != null ? ov.alpha : 1) * p;
      ctx.save();
      if (ov.type === "tint") {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = ov.color || "#ff3030";
        ctx.fillRect(0, 0, W, H);
      } else if (ov.type === "bars") {
        const amount = Math.min(0.45, Math.max(0.01, ov.amount != null ? ov.amount : 0.11));
        ctx.globalAlpha = Math.min(1, alpha * 1.1);
        ctx.fillStyle = ov.color || "#000000";
        if ((ov.side || "h") === "v") {
          const w = W * amount;
          ctx.fillRect(0, 0, w, H);
          ctx.fillRect(W - w, 0, w, H);
        } else {
          const h = H * amount;
          ctx.fillRect(0, 0, W, h);
          ctx.fillRect(0, H - h, W, h);
        }
      } else if (ov.type === "speedline") {
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = ov.color || "rgba(255,255,255,0.72)";
        ctx.lineWidth = Math.max(1, 2 * k);
        const count = 56;
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + (ov.phase || 0);
          const r0 = Math.min(W, H) * 0.34;
          const r1 = Math.max(W, H) * 0.82;
          ctx.beginPath();
          ctx.moveTo(W / 2 + Math.cos(a) * r0, H / 2 + Math.sin(a) * r0);
          ctx.lineTo(W / 2 + Math.cos(a) * r1, H / 2 + Math.sin(a) * r1);
          ctx.stroke();
        }
      } else if (ov.type === "diagonal") {
        const amount = Math.min(0.4, Math.max(0.03, ov.amount != null ? ov.amount : 0.18));
        const corner = ov.corner || "bottom_left";
        ctx.globalAlpha = Math.min(1, alpha * 1.1);
        ctx.fillStyle = "#000000";
        ctx.beginPath();
        if (corner === "top_right") {
          ctx.moveTo(W * (1 - amount), 0); ctx.lineTo(W, 0); ctx.lineTo(W, H * amount);
        } else if (corner === "bottom_right") {
          ctx.moveTo(W, H * (1 - amount)); ctx.lineTo(W, H); ctx.lineTo(W * (1 - amount), H);
        } else if (corner === "top_left") {
          ctx.moveTo(0, 0); ctx.lineTo(W * amount, 0); ctx.lineTo(0, H * amount);
        } else {
          ctx.moveTo(0, H * (1 - amount)); ctx.lineTo(W * amount, H); ctx.lineTo(0, H);
        }
        ctx.closePath();
        ctx.fill();
      } else if (ov.type === "eyelid") {
        const amount = Math.min(0.55, Math.max(0.04, ov.amount != null ? ov.amount : 0.22));
        ctx.globalAlpha = alpha;
        const top = ctx.createLinearGradient(0, 0, 0, H * amount);
        top.addColorStop(0, "rgba(0,0,0,0.98)");
        top.addColorStop(0.75, "rgba(0,0,0,0.9)");
        top.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = top;
        ctx.fillRect(0, 0, W, H * amount);
        const bot = ctx.createLinearGradient(0, H, 0, H * (1 - amount));
        bot.addColorStop(0, "rgba(0,0,0,0.98)");
        bot.addColorStop(0.75, "rgba(0,0,0,0.9)");
        bot.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = bot;
        ctx.fillRect(0, H * (1 - amount), W, H * amount);
      } else if (ov.type === "lightray") {
        const style = ov.style || "sunlight_l";
        const strength = ov.strength != null ? ov.strength : 0.28;
        ctx.globalAlpha = alpha;
        const grad = ctx.createLinearGradient(0, 0, W, H);
        const color = style === "gold"
          ? "rgba(255,214,140,"
          : style === "spot"
            ? "rgba(235,245,255,"
            : "rgba(200,230,255,";
        grad.addColorStop(0, color + strength + ")");
        grad.addColorStop(0.55, color + strength * 0.25 + ")");
        grad.addColorStop(1, color + "0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        if (style === "sunlight_r") {
          ctx.moveTo(W, 0);
          ctx.lineTo(W * 0.55, 0);
          ctx.lineTo(W * 0.8, H);
          ctx.lineTo(W, H);
        } else if (style === "spot") {
          ctx.moveTo(W * 0.5, 0);
          ctx.lineTo(W * 0.68, 0);
          ctx.lineTo(W * 0.86, H);
          ctx.lineTo(W * 0.32, H);
        } else {
          ctx.moveTo(0, 0);
          ctx.lineTo(W * 0.45, 0);
          ctx.lineTo(W * 0.2, H);
          ctx.lineTo(0, H);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawFloatingText(step, elapsed) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280;
    const items = [];
    if (step.sticker && step.sticker.text) items.push(step.sticker);
    if (step.subtitle && step.subtitle.text) items.push(step.subtitle);
    if (!items.length) return;
    for (const item of items) {
      let p = 1;
      if (item.enter && (item.fadeMs || 0) > 0 && elapsed !== null) {
        p = Math.min(1, Math.max(0, (elapsed * 1000) / Math.max(1, item.fadeMs)));
      }
      const size = (item.size || 24) * k;
      const x = (item.x != null ? item.x : 290) * k;
      const y = (item.y != null ? item.y : 260) * k;
      const width = (item.width != null ? item.width : 700) * k;
      const align = item.align || "center";
      const text = String(item.text);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.font = `${Math.round(size)}px ${BASE_FONT}`;
      ctx.fillStyle = item.color || "#f4f4f5";
      ctx.textBaseline = "top";
      ctx.textAlign = align;
      ctx.shadowColor = "rgba(0,0,0,0.95)";
      ctx.shadowBlur = 8 * k;
      ctx.shadowOffsetY = 2 * k;
      const lines = wrapText(ctx, text, width);
      let yy = y;
      for (const line of lines) {
        const cx = align === "center" ? x + width / 2 : align === "right" ? x + width : x;
        ctx.fillText(line, cx, yy);
        yy += size * 1.55;
      }
      ctx.restore();
    }
  }

  drawLocationBanner(step, elapsed) {
    const loc = step.location;
    if (!loc || !loc.title) return;
    // 1:1 game-style banner (ripple / outline / silver diamond + compass needle core).
    // It runs on its own clock so it never blocks click-to-advance; `null` means the
    // editor is paused, which shows the steady frame for editing.
    let t = null;
    if (S.playing && S.playback && S.playback.bannerStart != null) {
      if (S.playback.bannerSkipped) return;
      t = nowMs() - S.playback.bannerStart;
    }
    drawGameLocationBanner(this.ctx, this.canvas.width, this.canvas.height, loc, t);
  }

  drawDialog(step) {
    const ctx = this.ctx;
    const L = layoutDialog(ctx, this.canvas.width, this.canvas.height, step);
    this._dialogMetrics = L.metrics;
    _dialogMetrics = L.metrics;
    // 编辑态：画布不画对白（文字由 DOM 可编辑层负责，两者坐标一致）。
    if (!S.playing) return;
    // 运行时隐藏对白的步骤：只记录排版参数，不画。
    if (step.hideDialog) return;

    const { k, s, left, nameW, textX, lineH, captionTop, contentH, padTop, firstBaseline, name, drawLines } = L;
    if (name) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, captionTop - 4 * k, nameW, contentH + padTop + 8 * k);
      ctx.clip();
      ctx.font = `500 ${Math.round(30 * k)}px ${BASE_FONT}`;
      ctx.fillStyle = "#a4a4aa";
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.shadowColor = "rgba(0,0,0,0.95)";
      ctx.shadowBlur = 6 * k;
      ctx.shadowOffsetY = 3 * k;
      ctx.fillText(name, left + nameW, firstBaseline);
      ctx.restore();
    }
    if (!drawLines.length) return;

    ctx.save();
    for (let li = 0; li < drawLines.length; li++) {
      const line = drawLines[li];
      const baseline = firstBaseline + li * lineH;
      let cx = textX;
      for (const c of line.chars) {
        const st = c.style;
        ctx.font = fontForStyle(st);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        if (st.shadow) {
          ctx.shadowColor = "rgba(0,0,0,0.92)";
          ctx.shadowBlur = 6 * k;
          ctx.shadowOffsetY = 2 * k;
        } else {
          ctx.shadowColor = "rgba(0,0,0,0)";
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
        }
        if (st.outline > 0) {
          ctx.lineWidth = st.outline * 2;
          ctx.strokeStyle = st.outlineColor || "#000";
          ctx.strokeText(c.ch, cx, baseline);
        }
        ctx.fillStyle = st.color || "#f0f0f2";
        ctx.fillText(c.ch, cx, baseline);
        if (st.underline) {
          ctx.fillRect(cx, baseline + 6 * s, c.w, 2 * s);
        }
        cx += c.w;
      }
    }
    ctx.restore();
  }

  drawEffectsOverlay(step, elapsed) {
    if (elapsed === null) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = W / 1280;
    for (const e of step.effects || []) {
      if (e.type === "flash") {
        const d = Math.max(0.05, e.duration || 0.3);
        if (elapsed > d) continue;
        const a = 1 - elapsed / d;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 0.9 * a);
        ctx.fillStyle = e.color || "#ffffff";
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        continue;
      }
      if (e.type === "glitch") {
        const d = Math.max(0.1, e.duration || 0.8);
        if (elapsed > d) continue;
        const a = 1 - elapsed / d;
        ctx.save();
        ctx.globalAlpha = Math.max(0, a * 0.85);
        for (let i = 0; i < 18; i++) {
          const yy = ((i * 73 + Math.floor(elapsed * 900)) % H);
          const hh = Math.max(1, (i % 4 + 1) * 2 * k);
          ctx.fillStyle = i % 3 === 0 ? "rgba(120,220,255,0.35)" : "rgba(255,255,255,0.18)";
          ctx.fillRect(0, yy, W, hh);
        }
        for (let i = 0; i < 8; i++) {
          const bx = ((i * 241 + Math.floor(elapsed * 380)) % W);
          const by = ((i * 97 + Math.floor(elapsed * 150)) % H);
          ctx.fillStyle = i % 2 ? "rgba(0,0,0,0.45)" : "rgba(120,220,255,0.18)";
          ctx.fillRect(bx, by, (30 + i * 17) * k, (8 + i * 3) * k);
        }
        ctx.restore();
        continue;
      }
      if (e.type === "particle") {
        if (elapsed === null) continue;
        drawParticleArchetype(ctx, W, H, e, elapsed, true);
        continue;
      }
      if (e.type === "emoji") {
        const d = Math.max(0.2, e.duration || 1.2);
        if (elapsed > d) continue;
        const inP = Math.min(1, elapsed / 0.18);
        const outP = elapsed > d - 0.2 ? Math.max(0, (d - elapsed) / 0.2) : 1;
        const alpha = Math.min(inP, outP) * (e.alpha != null ? e.alpha : 1);
        const cx = W / 2 + (e.x || 0) * k;
        const cy = H / 2 - (e.y || 0) * k;
        const kind = e.kind || "question";
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = "rgba(0,0,0,0.7)";
        ctx.shadowBlur = 8 * k;
        ctx.fillStyle = "#ffffff";
        if (kind === "gloom") {
          ctx.strokeStyle = "#20242c";
          ctx.lineWidth = Math.max(2, 4 * k);
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(cx - 22 * k + i * 16 * k, cy - 14 * k);
            ctx.lineTo(cx - 10 * k + i * 16 * k, cy + 14 * k);
            ctx.stroke();
          }
        } else {
          ctx.font = `700 ${Math.round((kind === "sparkle" ? 64 : 54) * k)}px ${BASE_FONT}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(kind === "sparkle" ? "✦" : "?", cx, cy);
        }
        ctx.restore();
        continue;
      }
    }
  }

  drawTransition() {
    if (!S.playing || !S.playback || !S.playback.transition) return;
    const tr = S.playback.transition;
    const dur = Math.max(1, (tr.duration || 0.5) * 1000);
    const t = Math.min(1, Math.max(0, (nowMs() - tr.start) / dur));
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    if (tr.type === "fade") {
      ctx.fillStyle = `rgba(0,0,0,${1 - t})`;
      ctx.fillRect(0, 0, W, H);
    } else if (tr.type === "black") {
      const a = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.45);
      ctx.fillStyle = `rgba(0,0,0,${a})`;
      ctx.fillRect(0, 0, W, H);
    } else if (tr.type === "flash") {
      ctx.fillStyle = `rgba(255,255,255,${Math.max(0, 0.85 * (1 - t))})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const ch of para) {
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawCover(ctx, img, W, H, scale = 1, offsetY = 0, offsetX = 0) {
  const s = Math.max(W / img.width, H / img.height) * (scale || 1);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.drawImage(img, (W - dw) / 2 + (offsetX || 0), (H - dh) / 2 + (offsetY || 0), dw, dh);
}
