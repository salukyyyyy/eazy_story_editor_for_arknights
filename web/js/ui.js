import { S } from "./state.js";
import { loadImage } from "./images.js";

// Native AVG UI layout measured from the game prefab (design resolution 1280x720).
const DESIGN_W = 1280;
const DESIGN_H = 720;

const TOP_BUTTONS = [
  { img: "btn_setting", cx: 52.5, cy: 50.7, w: 50, h: 48 },
  { img: "btn_exit_reader", cx: 130.6, cy: 50.7, w: 50, h: 42 },
  { img: "btn_hide", cx: 212.2, cy: 50.7, w: 56, h: 54 },
  { img: "btn_skip", cx: 1183.0, cy: 53.0, w: 77, h: 29 },
];

export function uiEnabled() {
  const s = (S.state && S.state.settings) || {};
  return s.show_native_ui !== false;
}

export async function drawBottomGradient(ctx, W, H) {
  if (!uiEnabled()) return;
  const scale = W / DESIGN_W;
  try {
    const img = await loadImage("/api/ui/top_gradient");
    ctx.save();
    ctx.translate(0, H);
    ctx.scale(1, -1);
    ctx.drawImage(img, 0, 0, W, 186 * scale);
    ctx.restore();
  } catch (e) {}
}

export async function drawNativeTop(ctx, W, H, timeMs = 0) {
  if (!uiEnabled()) return;
  const scale = W / DESIGN_W;
  try {
    const grad = await loadImage("/api/ui/top_gradient");
    ctx.drawImage(grad, 0, 0, W, 186 * scale);
  } catch (e) {}
  for (const b of TOP_BUTTONS) {
    try {
      const img = await loadImage(`/api/ui/${b.img}`);
      const cx = b.cx * scale;
      const cy = b.cy * scale;
      const w = b.w * scale;
      const h = b.h * scale;
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    } catch (e) {}
  }
  // 倍速框 + 1×（按 prefab：btn_autospeed / btn_auto1x 均挂在自动按钮下，
  // 1× 位于自动按钮左侧，原先缺少外框）。
  try {
    const frame = await loadImage("/api/ui/btn_autospeed");
    const cx = 964.5 * scale;
    const cy = 53.0 * scale;
    const w = 84 * scale;
    const h = 28 * scale;
    ctx.drawImage(frame, cx - w / 2, cy - h / 2, w, h);
  } catch (e) {}
  try {
    const speed = await loadImage("/api/ui/btn_auto1x");
    const cx = 964.5 * scale;
    const cy = 53.0 * scale;
    const w = 30 * scale;
    const h = 20 * scale;
    ctx.drawImage(speed, cx - w / 2, cy - h / 2, w, h);
  } catch (e) {}
  // 「自动」+ 三个循环闪烁的三角。文本与三角都来自游戏 btn_auto 贴图：
  // 文本区 x 0..55；三角区 x 59..74 / y 6..25；三个三角间隔 19（1280 设计基准）。
  try {
    const autoImg = await loadImage("/api/ui/btn_auto");
    const cx = 1058.5 * scale;
    const cy = 53.0 * scale;
    const w = 75 * scale;
    const h = 31 * scale;
    const left = cx - w / 2;
    const top = cy - h / 2;
    const iw = autoImg.naturalWidth || 75;
    const ih = autoImg.naturalHeight || 31;
    const sx = (v) => (v / 75) * iw;
    const sy = (v) => (v / 31) * ih;
    // 自动二字
    ctx.drawImage(autoImg, sx(0), sy(0), sx(55), sy(31), left, top, 55 * scale, 31 * scale);
    // 三个三角：每 1.2s 循环，从左到右依次亮起，再整体回到第一个。
    const period = 1.2;
    const phase = (((timeMs || 0) / 1000) % period) / period;
    // 编辑态静态预览时直接显示三个三角；播放/预览/导出时按 phase 循环闪烁。
    const animateArrows = S.playing || typeof S.renderClock === "number";
    for (let i = 0; i < 3; i++) {
      const start = i === 0 ? -0.1 : i * 0.18;
      const local = animateArrows
        ? Math.max(0, Math.min(1, (phase - start) / 0.1))
        : 1;
      if (local <= 0) continue;
      ctx.save();
      ctx.globalAlpha = local;
      ctx.drawImage(
        autoImg,
        sx(59), sy(6), sx(15), sy(19),
        left + (59 + i * 19) * scale, top + 6 * scale, 15 * scale, 19 * scale
      );
      ctx.restore();
    }
  } catch (e) {}
}
