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
    card.onclick = () => {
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
