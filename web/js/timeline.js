import { S, UI, ownText } from "./state.js";

const CARD_W = 140; // 132px card + 8px gap

export function renderTimeline() {
  const body = document.getElementById("timeline-body");
  if (!body || !S.project) return;
  const steps = S.project.steps || [];
  const total = steps.length;
  const info = document.getElementById("step-counter");
  if (info) info.textContent = `第 ${S.stepIndex + 1} / ${total} 步`;

  // For large projects (>150 steps), render a windowed slice around scrollLeft
  // so every UI refresh stays instant even on 700+ step imports.
  if (total <= 150) {
    renderSlice(body, steps, 0, total);
  } else {
    if (!body._windowBound) {
      body._windowBound = true;
      let rafPending = false;
      body.addEventListener("scroll", () => {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          if (S.project && S.project.steps.length > 150) renderWindow(body, S.project.steps);
        });
      });
    }
    const targetLeft = Math.max(0, S.stepIndex * CARD_W - body.clientWidth / 2 + CARD_W / 2);
    if (Math.abs(body.scrollLeft - targetLeft) > body.clientWidth * 0.45) {
      body.scrollLeft = targetLeft;
    }
    renderWindow(body, steps);
  }
}

function renderWindow(body, steps) {
  const vw = body.clientWidth || 900;
  const vis = Math.ceil(vw / CARD_W) + 8;
  const first = Math.max(0, Math.floor(body.scrollLeft / CARD_W) - 4);
  const last = Math.min(steps.length, first + vis);
  renderSlice(body, steps, first, last, steps.length);
}

function renderSlice(body, steps, start, end, totalAll = steps.length) {
  body.innerHTML = "";
  if (start > 0) {
    const lead = document.createElement("div");
    lead.style.cssText = `flex:0 0 ${start * CARD_W - 8}px`;
    body.appendChild(lead);
  }
  for (let i = start; i < end; i++) {
    const st = steps[i];
    const card = document.createElement("div");
    card.className = "step-card" + (i === S.stepIndex ? " active" : "") + (st.dialog.continuePrev ? " chain" : "");
    const text = (ownText(i) || "").replace(/\s+/g, " ").trim();
    const preview = text ? (st.dialog.continuePrev ? "接续 · " : "") + text.slice(0, 40) : "（空对话）";
    const metaParts = [];
    if (st.bg) metaParts.push("背景");
    if (st.cg) metaParts.push("插图");
    if (st.portraits.length) metaParts.push(`${st.portraits.length}立绘`);
    if (st.audio && st.audio.bgm) metaParts.push("BGM");
    card.innerHTML = `<div class="idx">第 ${i + 1} 步</div>
      <div class="txt">${escapeHtml(preview)}</div>
      <div class="meta">${metaParts.join(" · ") || "—"}</div>`;
    const handle = document.createElement("div");
    handle.className = "drag-handle";
    handle.title = "按住拖动，可把这步插到其它步之间";
    handle.addEventListener("pointerdown", (e) => startDrag(e, body, steps, i));
    handle.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); });
    card.appendChild(handle);
    card.onclick = () => {
      if (body._suppressClick && Date.now() < body._suppressClick) return;
      S.stepIndex = i;
      S.playing = false;
      UI.refresh();
    };
    body.appendChild(card);
  }
  if (end < totalAll) {
    const tail = document.createElement("div");
    tail.style.cssText = `flex:0 0 ${(totalAll - end) * CARD_W - 8}px`;
    body.appendChild(tail);
  }
  if (totalAll <= 150) {
    const active = body.querySelector(".step-card.active");
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}


/* ---------------- 时间轴拖拽排序 ---------------- */

let dragState = null;

function startDrag(e, body, steps, index) {
  e.preventDefault();
  e.stopPropagation();
  if (dragState) return;
  const indicator = document.createElement("div");
  indicator.className = "tl-insert-line";
  document.body.appendChild(indicator);
  const st = {
    body, steps, from: index, to: index,
    x: e.clientX, y: e.clientY,
    indicator, raf: 0,
  };
  dragState = st;
  body.classList.add("tl-dragging");
  const onMove = (ev) => {
    st.x = ev.clientX;
    st.y = ev.clientY;
    updateTarget(st);
    ensureAutoScroll(st);
  };
  const onUp = () => finishDrag();
  const onCancel = () => cancelDrag();
  const onKey = (ev) => { if (ev.key === "Escape") cancelDrag(); };
  st.cleanup = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    if (st.raf) cancelAnimationFrame(st.raf);
    st.raf = 0;
    if (st.indicator) st.indicator.remove();
    st.body.classList.remove("tl-dragging");
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
  updateTarget(st);
}

function updateTarget(st) {
  const rect = st.body.getBoundingClientRect();
  const contentX = st.x - rect.left - 10 + st.body.scrollLeft;
  let to = Math.round(contentX / CARD_W);
  to = Math.max(0, Math.min(st.steps.length, to));
  st.to = to;
  const ind = st.indicator;
  let x = rect.left + 10 + to * CARD_W - 4 - st.body.scrollLeft;
  x = Math.max(rect.left + 2, Math.min(rect.right - 4, x));
  ind.style.left = `${x}px`;
  ind.style.top = `${rect.top + 4}px`;
  ind.style.height = `${Math.max(20, rect.height - 8)}px`;
}

function ensureAutoScroll(st) {
  if (st.raf) return;
  const tick = () => {
    st.raf = 0;
    if (dragState !== st) return;
    const rect = st.body.getBoundingClientRect();
    const edge = 56;
    let speed = 0;
    if (st.x < rect.left + edge) speed = -Math.min(40, (rect.left + edge - st.x) * 0.7 + 4);
    else if (st.x > rect.right - edge) speed = Math.min(40, (st.x - (rect.right - edge)) * 0.7 + 4);
    if (speed) {
      const before = st.body.scrollLeft;
      st.body.scrollLeft = before + speed;
      updateTarget(st);
      if (st.body.scrollLeft !== before) st.raf = requestAnimationFrame(tick);
    }
  };
  st.raf = requestAnimationFrame(tick);
}

function finishDrag() {
  const st = dragState;
  if (!st) return;
  dragState = null;
  st.cleanup();
  st.body._suppressClick = Date.now() + 300;
  const from = st.from;
  const to = st.to;
  if (to === from || to === from + 1) return;
  const steps = st.steps;
  const [moved] = steps.splice(from, 1);
  const ins = to > from ? to - 1 : to;
  steps.splice(ins, 0, moved);
  S.stepIndex = ins;
  S.playing = false;
  UI.refresh();
  UI.status(`已把第 ${from + 1} 步移动到第 ${ins + 1} 步`);
}

function cancelDrag() {
  const st = dragState;
  if (!st) return;
  dragState = null;
  st.cleanup();
  st.body._suppressClick = Date.now() + 300;
}
