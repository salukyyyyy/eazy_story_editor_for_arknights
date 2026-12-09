import { S } from "./state.js";
import { loadImage } from "./images.js";

// Native AVG UI layout measured from the game prefab (design resolution 1280x720).
const DESIGN_W = 1280;
const DESIGN_H = 720;

const TOP_BUTTONS = [
  { img: "btn_setting", cx: 52.5, cy: 50.7, w: 50, h: 48 },
  { img: "btn_exit_reader", cx: 130.6, cy: 50.7, w: 50, h: 42 },
  { img: "btn_hide", cx: 212.2, cy: 50.7, w: 56, h: 54 },
  { img: "btn_top", cx: 658.4, cy: 43.2, w: 42, h: 34 },
  { img: "btn_auto1x", cx: 963.5, cy: 53.0, w: 30, h: 20 },
  { img: "btn_auto", cx: 1058.5, cy: 53.0, w: 75, h: 31 },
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

export async function drawNativeTop(ctx, W, H) {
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
}
