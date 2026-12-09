// On-canvas editor for the location / time-jump banner (地点报幕).
// Mirrors the dialogue inline editor: the canvas renders the real banner text,
// while two transparent contenteditable lines on top only provide hit-testing
// and the caret, so what you type is exactly what playback / export shows.
import { S, curStep, UI } from "./state.js";
import { locationTextBoxes } from "./location.js";

let root = null;
let titleEl = null;
let subEl = null;
let stageEl = null;

function hide() {
  if (root) root.classList.add("hidden");
}

function commit(which) {
  const step = curStep();
  if (!step || !step.location) return;
  const el = which === "title" ? titleEl : subEl;
  if (!el) return;
  const value = (el.textContent || "").replace(/\u00a0/g, " ");
  step.location[which] = value;
  if (which === "title") {
    el.classList.toggle("empty", !value.trim());
    el.classList.toggle("transparent", !!value.trim());
  } else {
    const hasTitle = !!(step.location.title || "").trim();
    el.classList.toggle("empty", !value.trim());
    el.classList.toggle("transparent", hasTitle && !!value.trim());
  }
  UI.stage();
  if (UI.textChanged) UI.textChanged();
  // 单行/双行切换会改变整块文字的垂直位置，输入后立即把编辑框对齐到画布。
  renderInlineLocation();
}

function place(el, boxes, top, height, scale, cr) {
  el.style.left = `${boxes.textX * scale + 2}px`;
  el.style.top = `${top * scale}px`;
  el.style.height = `${height * scale}px`;
  el.style.width = `${Math.max(120, cr.width - boxes.textX * scale - 28)}px`;
}

export function initInlineLocation() {
  root = document.getElementById("inline-location");
  titleEl = document.getElementById("inline-loc-title");
  subEl = document.getElementById("inline-loc-subtitle");
  stageEl = document.getElementById("stage");
  if (!root || !titleEl || !subEl || !stageEl) return;

  const bind = (el, which) => {
    el.addEventListener("input", () => commit(which));
    el.addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text/plain");
      document.execCommand("insertText", false, text.replace(/\r?\n/g, " "));
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (which === "title") subEl.focus();
        else el.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        el.blur();
      } else if (e.key === "ArrowDown" && which === "title") {
        e.preventDefault();
        subEl.focus();
      } else if (e.key === "ArrowUp" && which === "subtitle") {
        e.preventDefault();
        titleEl.focus();
      }
    });
  };
  bind(titleEl, "title");
  bind(subEl, "subtitle");

  window.addEventListener("resize", () => renderInlineLocation());
}

export function renderInlineLocation() {
  if (!root) initInlineLocation();
  if (!root) return;
  const step = curStep();
  if (!S.project || !step || S.playing || !step.location) {
    hide();
    return;
  }
  const wrap = stageEl.parentElement;
  const wr = wrap.getBoundingClientRect();
  const cr = stageEl.getBoundingClientRect();
  if (!cr.width) {
    hide();
    return;
  }
  root.style.left = `${cr.left - wr.left}px`;
  root.style.top = `${cr.top - wr.top}px`;
  root.style.width = `${cr.width}px`;
  root.style.height = `${cr.height}px`;
  root.classList.remove("hidden");

  const scale = cr.width / 1280;
  const boxes = locationTextBoxes(!!(step.location.subtitle || "").trim());
  titleEl.style.fontSize = `${boxes.titleSize * scale}px`;
  titleEl.style.lineHeight = `${boxes.titleH * scale}px`;
  subEl.style.fontSize = `${boxes.subtitleSize * scale}px`;
  subEl.style.lineHeight = `${boxes.subtitleH * scale}px`;
  place(titleEl, boxes, boxes.titleTop, boxes.titleH, scale, cr);
  place(subEl, boxes, boxes.subtitleTop, boxes.subtitleH, scale, cr);

  const title = step.location.title || "";
  const subtitle = step.location.subtitle || "";
  if (document.activeElement !== titleEl) titleEl.textContent = title;
  if (document.activeElement !== subEl) subEl.textContent = subtitle;
  titleEl.classList.toggle("empty", !title.trim());
  // Canvas only paints the banner when the title is non-empty; keep the editor
  // text visible in that case so the placeholder is still readable.
  titleEl.classList.toggle("transparent", !!title.trim());
  subEl.classList.toggle("empty", !subtitle.trim());
  subEl.classList.toggle("transparent", !!title.trim() && !!subtitle.trim());
}

/** Focus + select the title line so inserting the banner can be typed immediately. */
export function focusLocationTitle() {
  if (!root) initInlineLocation();
  renderInlineLocation();
  if (!titleEl || root.classList.contains("hidden")) return false;
  titleEl.focus();
  const range = document.createRange();
  range.selectNodeContents(titleEl);
  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
  return true;
}
