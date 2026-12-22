// 自定义图片素材导入后的「舞台摆放」预览：带剧情 UI 的 16:9 画面，
// 背景/CG 可左右、上下拖动；立绘可上下拖动；滚轮/滑块缩放；确认后保存为该素材的舞台默认摆放。
import { showModal, closeModal } from "./modal.js";
import { setCustomStage } from "./api.js";
import { S, UI } from "./state.js";

const PREVIEW_W = 960;
const PREVIEW_H = 540;
const STAGE_W = 1920;
const STAGE_H = 1080;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function drawPreview(ctx, img, scale, offsetX, offsetY, cat) {
  ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
  if (img && img.complete && img.naturalWidth) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (cat === "portrait") {
      // 与舞台一致：底部对齐的 1024×1024 框，按比例缩放
      const kp = PREVIEW_W / 1280;
      const boxW = 1024 * kp * scale;
      const boxH = 1024 * kp * scale;
      const centerX = PREVIEW_W / 2;
      const top = PREVIEW_H - boxH / 2 + offsetY / 2;
      const fit = Math.min(boxW / iw, boxH / ih);
      const dw = iw * fit;
      const dh = ih * fit;
      const dx = centerX - dw / 2;
      const dy = top + (boxH - dh);
      ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      const cover = Math.max(PREVIEW_W / iw, PREVIEW_H / ih) * scale;
      const dw = iw * cover;
      const dh = ih * cover;
      ctx.drawImage(img, (PREVIEW_W - dw) / 2 + (offsetX || 0) / 2, (PREVIEW_H - dh) / 2 + offsetY / 2, dw, dh);
    }
  }
  // 顶部剧情 UI
  const topGrad = ctx.createLinearGradient(0, 0, 0, 78);
  topGrad.addColorStop(0, "rgba(0,0,0,0.62)");
  topGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, PREVIEW_W, 78);
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  for (let i = 0; i < 3; i += 1) {
    ctx.beginPath();
    ctx.arc(34 + i * 42, 30, 11, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.font = "600 15px 'Microsoft YaHei',sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText("1X", 700, 36);
  ctx.fillText("自动 ▶", 750, 36);
  ctx.fillText("跳过 ▶", 850, 36);
  // 底部渐变与对话框
  const bottomGrad = ctx.createLinearGradient(0, PREVIEW_H, 0, PREVIEW_H - 230);
  bottomGrad.addColorStop(0, "rgba(0,0,0,0.78)");
  bottomGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = bottomGrad;
  ctx.fillRect(0, PREVIEW_H - 230, PREVIEW_W, 230);

  const bx = 48;
  const by = PREVIEW_H - 148;
  const bw = PREVIEW_W - 96;
  const bh = 108;
  ctx.fillStyle = "rgba(12,14,20,0.82)";
  ctx.strokeStyle = "rgba(220,225,235,0.30)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 8) : ctx.rect(bx, by, bw, bh);
  ctx.fill();
  ctx.stroke();
  ctx.font = "600 15px 'Microsoft YaHei',sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText("角色名", bx + 18, by + 28);
  ctx.font = "400 14px 'Microsoft YaHei',sans-serif";
  ctx.fillStyle = "rgba(235,240,250,0.88)";
  ctx.fillText("对白预览：检查图片是否被对话框、顶部 UI 遮挡。", bx + 18, by + 58);
  ctx.fillStyle = "rgba(170,180,200,0.75)";
  ctx.font = "400 12px 'Microsoft YaHei',sans-serif";
  ctx.fillText(cat === "portrait"
    ? "在此画面上上下拖动图片；滚轮或滑块缩放。此状态 = 100% 大小与默认高度。"
    : "在此画面上拖动图片调整左右/上下位置；滚轮或滑块缩放。", 24, PREVIEW_H - 12);
}

export function openImagePlacementModal(item, onDone) {
  let scale = Number(item.stage_scale) > 0 ? Number(item.stage_scale) : 1;
  let offsetX = Number(item.stage_x) || 0;
  let offsetY = Number(item.stage_y) || 0;
  const isPortrait = item.cat === "portrait";
  const body = `
    <div class="hint">带剧情 UI 的预览（1920×1080 等比缩小）：${isPortrait ? "拖动图片调整上下位置" : "拖动图片调整左右 / 上下位置"}，滚轮/滑块缩放。确认后这套位置与大小会成为该素材放到舞台上的默认状态（100%）。</div>
    <canvas id="cz-place" width="${PREVIEW_W}" height="${PREVIEW_H}"
      style="width:100%;max-width:${PREVIEW_W}px;border-radius:8px;background:#000;cursor:${isPortrait ? "ns-resize" : "move"};touch-action:none"></canvas>
    <div class="row"><label>缩放</label><input id="cz-scale" type="range" min="0.2" max="3" step="0.01" value="${scale}"><span id="cz-scale-val" class="hint" style="width:52px">${Math.round(scale * 100)}%</span></div>
    ${isPortrait ? "" : `<div class="row"><label>横向</label><input id="cz-x" type="range" min="-1920" max="1920" step="1" value="${offsetX}"><span id="cz-x-val" class="hint" style="width:70px">${Math.round(offsetX)}</span></div>`}
    <div class="row"><label>纵向</label><input id="cz-y" type="range" min="-1080" max="1080" step="1" value="${offsetY}"><span id="cz-y-val" class="hint" style="width:70px">${Math.round(offsetY)}</span></div>
    <div class="hint" id="cz-place-msg"></div>`;
  const mask = showModal(`摆放预览 · ${item.display || item.name || "自定义图片"}`, body, [
    { label: "重置", onclick: () => { scale = 1; offsetX = 0; offsetY = 0; sync(); draw(); } },
    { label: "取消", onclick: () => { closeModal(); onDone && onDone(); } },
    { label: "确定", cls: "primary", onclick: save },
  ]);
  const canvas = mask.querySelector("#cz-place");
  const ctx = canvas.getContext("2d");
  const scaleInput = mask.querySelector("#cz-scale");
  const xInput = mask.querySelector("#cz-x");
  const yInput = mask.querySelector("#cz-y");
  const scaleVal = mask.querySelector("#cz-scale-val");
  const xVal = mask.querySelector("#cz-x-val");
  const yVal = mask.querySelector("#cz-y-val");
  const msg = mask.querySelector("#cz-place-msg");
  const img = new Image();
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartOffsetX = 0;
  let dragStartOffsetY = 0;

  function sync() {
    scaleInput.value = String(scale);
    if (xInput) xInput.value = String(offsetX);
    yInput.value = String(offsetY);
    scaleVal.textContent = `${Math.round(scale * 100)}%`;
    if (xVal) xVal.textContent = String(Math.round(offsetX));
    yVal.textContent = String(Math.round(offsetY));
  }
  function draw() {
    drawPreview(ctx, img, scale, offsetX, offsetY, item.cat);
  }
  img.onload = () => draw();
  img.onerror = () => { if (msg) msg.textContent = "图片加载失败"; };
  img.src = `/api/custom/file/${item.id}`;
  scaleInput.oninput = () => { scale = clamp(parseFloat(scaleInput.value) || 1, 0.2, 3); sync(); draw(); };
  if (xInput) xInput.oninput = () => { offsetX = clamp(parseFloat(xInput.value) || 0, -1920, 1920); sync(); draw(); };
  yInput.oninput = () => { offsetY = clamp(parseFloat(yInput.value) || 0, -1080, 1080); sync(); draw(); };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartOffsetX = offsetX;
    dragStartOffsetY = offsetY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    if (!isPortrait) {
      const dx = (e.clientX - dragStartX) * (STAGE_W / Math.max(1, rect.width));
      offsetX = clamp(dragStartOffsetX + dx, -1920, 1920);
    }
    const dy = (e.clientY - dragStartY) * (STAGE_H / Math.max(1, rect.height));
    offsetY = clamp(dragStartOffsetY + dy, -1080, 1080);
    sync();
    draw();
  });
  const stopDrag = () => { dragging = false; };
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    scale = clamp(scale * (e.deltaY < 0 ? 1.06 : 0.94), 0.2, 3);
    sync();
    draw();
  }, { passive: false });
  sync();
  draw();

  async function save() {
    if (msg) msg.textContent = "正在保存…";
    try {
      const y = Math.round(offsetY * 10) / 10;
      const x = Math.round(offsetX * 10) / 10;
      await setCustomStage(item.id, y, scale, isPortrait ? undefined : x);
      item.stage_y = y;
      if (!isPortrait) item.stage_x = x;
      item.stage_scale = scale;
      // 同步到素材库缓存，后续「点击放到舞台」才能带上默认摆放
      const cached = (S.customItems || []).find((it) => it.id === item.id);
      if (cached) {
        cached.stage_y = y;
        if (!isPortrait) cached.stage_x = x;
        cached.stage_scale = scale;
      }
      if (msg) msg.textContent = "已保存";
      UI.status(`已保存摆放：${item.display || item.name}（${Math.round(scale * 100)}%）`);
      closeModal();
      onDone && onDone();
    } catch (e) {
      if (msg) msg.textContent = "保存失败：" + e.message;
    }
  }
}
