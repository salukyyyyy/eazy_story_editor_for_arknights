// On-canvas dialogue editor: the dialogue block is drawn as a DOM overlay over
// the stage while editing; the canvas only renders dialogue during playback/export.
import { S, curStep, prefixOf, UI, setFirstPersonName } from "./state.js";
import { BASE_TEXT_STYLE, styleAt, adjustRanges } from "./richtext.js";

let root = null;
let nameEl = null;
let textEl = null;
let prefixEl = null;
let toolsEl = null;
let contEl = null;
let richEl = null;
let clearEl = null;
let stageEl = null;
let composing = false;

function hide() {
  if (!root) return;
  root.classList.add("hidden");
}

export function hideInlineDialog() {
  hide();
}

function setOverlayHidden(el, hidden) {
  el.classList.toggle("transparent", hidden);
  // 内联兜底：画布才是编辑态的可见文字层，覆盖层绝不能把文字画出来。
  // 浏览器/WebView 缓存了旧 app.css 时，class 规则可能不生效，这里直接写内联样式。
  el.style.color = hidden ? "transparent" : "";
  el.style.textShadow = hidden ? "none" : "";
  try {
    el.style.setProperty("-webkit-text-fill-color", hidden ? "transparent" : "");
  } catch (e) { /* ignore */ }
}

export function renderInlineDialog() {
  if (!root) initInlineDialog();
  const step = curStep();
  if (!S.project || !step || S.playing) {
    hide();
    return;
  }
  positionInline();
  root.classList.remove("hidden");
  const k = (stageEl.clientWidth || 1280) / 1280;
  nameEl.style.fontSize = `${30 * k}px`;
  nameEl.style.lineHeight = `${37.5 * k}px`;
  textEl.style.fontSize = `${24 * k}px`;
  textEl.style.lineHeight = `${34 * k}px`;
  textEl.style.minHeight = `${74.4 * k}px`;
  prefixEl.style.fontSize = `${24 * k}px`;
  prefixEl.style.lineHeight = `${34 * k}px`;

  const name = step.dialog.name || "";
  if (document.activeElement !== nameEl) nameEl.textContent = name;
  nameEl.classList.toggle("empty", !name.trim());
  // The canvas is the visible text layer in the editor (same geometry as
  // playback); the contenteditable layer only provides hit-testing/caret.
  // When the step hides the dialogue at runtime, the canvas draws nothing,
  // so keep the editor text visible instead of transparent.
  const hiddenRuntime = !!step.hideDialog;
  setOverlayHidden(nameEl, !!name.trim() && !hiddenRuntime);

  const prefix = step.dialog.continuePrev ? prefixOf(S.stepIndex) : "";
  prefixEl.textContent = prefix;
  prefixEl.classList.toggle("hidden", !prefix);
  setOverlayHidden(prefixEl, !!prefix && !hiddenRuntime);

  const own = step.dialog.text || "";
  if (document.activeElement !== textEl) {
    renderRichInto(textEl, own, step.dialog.rich || [], (stageEl.clientWidth || 1920) / 1920);
  }
  textEl.classList.toggle("empty", !own.trim());
  setOverlayHidden(textEl, !!own.trim() && !hiddenRuntime);

  contEl.checked = !!step.dialog.continuePrev;
  contEl.disabled = S.stepIndex === 0;
  const spans = step.dialog.rich || [];
  richEl.textContent = spans.length ? `已应用 ${spans.length} 段富文本` : "";
  clearEl.style.display = spans.length ? "" : "none";
  toolsVisible(true);
  positionTools();
  diagInline(step, hiddenRuntime);
}

// 诊断：编辑层每次渲染时把真实状态回报给服务端（写入 cache/clientlog.txt），
// 用于定位“画布文字与编辑层文字叠加 / 位置不一致”这类只在本机出现的问题。
let _diagAttached = false;
function diagInline(step, hiddenRuntime) {
  if (!_diagAttached) {
    _diagAttached = true;
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
        e.preventDefault();
        const root = document.getElementById("inline-dialog");
        const hide = root.style.visibility !== "hidden";
        root.style.visibility = hide ? "hidden" : "";
        const t = document.getElementById("inline-text");
        fetch("/api/clientlog", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "hotkey", overlayHidden: hide, rect: t.getBoundingClientRect().toJSON() }),
        }).catch(() => {});
      }
    });
  }
  if (window.__diagTimer) return;
  window.__diagTimer = setTimeout(() => {
    window.__diagTimer = 0;
    try {
      const t = document.getElementById("inline-text");
      const c = document.getElementById("stage");
      const cs = getComputedStyle(t);
      const cr = c.getBoundingClientRect();
      const tr = t.getBoundingClientRect();
      const js = performance.getEntriesByType("resource")
        .map((r) => r.name).filter((n) => n.includes("/js/") || n.includes("/css/"));
      fetch("/api/clientlog", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "render", step: S.stepIndex, hideDialog: hiddenRuntime,
          cls: [...t.classList], color: cs.color, fill: cs.webkitTextFillColor, shadow: cs.textShadow,
          fs: cs.fontSize, inlineColor: t.style.color,
          rect: [Math.round(tr.left - cr.left), Math.round(tr.top - cr.top), Math.round(tr.width), Math.round(tr.height)],
          stage: [Math.round(cr.width), Math.round(cr.height)], canvas: [c.width, c.height],
          dpr: devicePixelRatio, resources: js,
        }),
      }).catch(() => {});
    } catch (e) { /* ignore */ }
  }, 300);
}

function positionTools() {
  if (!toolsEl || !root) return;
  const h = root.clientHeight || stageEl.clientHeight || 0;
  const textH = (textEl ? textEl.offsetHeight : 0) + (prefixEl && !prefixEl.classList.contains("hidden") ? prefixEl.offsetHeight : 0);
  toolsEl.style.bottom = `${Math.max(24, h * 0.0375 + textH + 8)}px`;
}

function toolsVisible(on) {
  if (!toolsEl) return;
  toolsEl.style.display = on ? "" : "none";
}

function positionInline() {
  if (!root || !stageEl) return;
  const wrap = stageEl.parentElement;
  const wr = wrap.getBoundingClientRect();
  const cr = stageEl.getBoundingClientRect();
  root.style.left = `${cr.left - wr.left}px`;
  root.style.top = `${cr.top - wr.top}px`;
  root.style.width = `${cr.width}px`;
  root.style.height = `${cr.height}px`;
}

export function initInlineDialog() {
  root = document.getElementById("inline-dialog");
  nameEl = document.getElementById("inline-name");
  textEl = document.getElementById("inline-text");
  prefixEl = document.getElementById("inline-prefix");
  toolsEl = document.getElementById("inline-tools");
  contEl = document.getElementById("inline-continue");
  richEl = document.getElementById("inline-rich");
  clearEl = document.getElementById("inline-clear-rich");
  stageEl = document.getElementById("stage");
  if (!root || !nameEl || !textEl) return;

  nameEl.addEventListener("input", () => {
    const step = curStep();
    if (!step) return;
    const raw = nameEl.textContent || "";
    if (step.dialog.firstPerson) {
      const value = raw.trim();
      if (value) {
        setFirstPersonName(value, null);
        step.dialog.name = value;
      } else {
        // Allow clearing while typing; the other first-person names are
        // synchronised as soon as a non-empty name is entered.
        step.dialog.name = "";
      }
    } else {
      step.dialog.name = raw;
    }
    nameEl.classList.toggle("empty", !step.dialog.name.trim());
    setOverlayHidden(nameEl, !!step.dialog.name.trim() && !step.hideDialog);
    UI.stage();
    if (UI.textChanged) UI.textChanged();
  });
  nameEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); textEl.focus(); }
  });

  textEl.addEventListener("compositionstart", () => { composing = true; });
  textEl.addEventListener("compositionend", () => {
    composing = false;
    commitText();
  });
  textEl.addEventListener("input", () => {
    if (!composing) commitText();
  });
  textEl.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  });
  textEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      document.execCommand("insertText", false, "\n");
    }
  });
  textEl.addEventListener("keyup", updateSelection);
  textEl.addEventListener("mouseup", updateSelection);
  textEl.addEventListener("focus", updateSelection);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === textEl) updateSelection();
  });

  contEl.addEventListener("change", () => {
    const step = curStep();
    if (!step) return;
    step.dialog.continuePrev = contEl.checked;
    UI.refresh();
  });
  clearEl.addEventListener("click", () => {
    const step = curStep();
    if (!step) return;
    step.dialog.rich = [];
    UI.refresh();
    UI.status("已清除本步富文本");
  });
  window.addEventListener("resize", () => {
    if (document.activeElement === nameEl || document.activeElement === textEl) {
      positionInline();
    } else {
      renderInlineDialog();
    }
  });
}

function commitText() {
  const step = curStep();
  if (!step || !textEl) return;
  const own = (textEl.textContent || "").replace(/\u00a0/g, " ");
  const caret = getCaretOffset(textEl);
  const old = step.dialog.text || "";
  step.dialog.rich = adjustRanges(old, own, step.dialog.rich || []);
  step.dialog.text = own;
  textEl.classList.toggle("empty", !own.trim());
  setOverlayHidden(textEl, !!own.trim() && !step.hideDialog);
  UI.stage();
  if (!composing) {
    renderRichInto(textEl, own, step.dialog.rich || [], (stageEl.clientWidth || 1920) / 1920);
    if (caret != null) setCaretOffset(textEl, caret);
  }
  const spans = step.dialog.rich || [];
  richEl.textContent = spans.length ? `已应用 ${spans.length} 段富文本` : "";
  clearEl.style.display = spans.length ? "" : "none";
  positionTools();
  UI.stage();
  if (UI.textChanged) UI.textChanged();
  updateSelection();
}

function renderRichInto(el, text, spans, s) {
  el.textContent = "";
  if (!text) return;
  let buffer = "";
  const flush = () => {
    if (buffer) {
      el.appendChild(document.createTextNode(buffer));
      buffer = "";
    }
  };
  for (let i = 0; i < text.length; i++) {
    const ov = styleAt(spans, i);
    if (!ov) {
      buffer += text[i];
      continue;
    }
    flush();
    const style = { ...BASE_TEXT_STYLE, ...ov };
    const span = document.createElement("span");
    span.textContent = text[i];
    span.style.color = style.color || "#f0f0f2";
    if (style.bold) span.style.fontWeight = "700";
    if (style.italic) span.style.fontStyle = "italic";
    if (style.underline) span.style.textDecoration = "underline";
    span.style.fontSize = `${(style.size || 36) * s}px`;
    if (style.letterSpacing) span.style.letterSpacing = `${style.letterSpacing * s}px`;
    if (style.outline > 0) {
      span.style.webkitTextStroke = `${style.outline * s}px ${style.outlineColor || "#000"}`;
    }
    if (style.shadow) span.style.textShadow = "0 1px 5px rgba(0,0,0,.96)";
    el.appendChild(span);
  }
  flush();
}

function getCaretOffset(el) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  const pre = range.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

function setCaretOffset(el, offset) {
  const sel = window.getSelection();
  if (!sel) return;
  let remaining = Math.max(0, offset);
  let node = null;
  let nodeOffset = 0;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let current;
  while ((current = walk.nextNode())) {
    if (remaining <= current.textContent.length) {
      node = current;
      nodeOffset = remaining;
      break;
    }
    remaining -= current.textContent.length;
  }
  if (!node) {
    node = el;
    nodeOffset = el.childNodes.length;
  }
  try {
    const range = document.createRange();
    range.setStart(node, Math.min(nodeOffset, node.textContent ? node.textContent.length : 0));
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (e) {
    // ignore
  }
}

function updateSelection() {
  const step = curStep();
  if (!step || document.activeElement !== textEl) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!textEl.contains(range.startContainer) || !textEl.contains(range.endContainer)) return;
  const preStart = range.cloneRange();
  preStart.selectNodeContents(textEl);
  preStart.setEnd(range.startContainer, range.startOffset);
  const start = preStart.toString().length;
  const preEnd = range.cloneRange();
  preEnd.selectNodeContents(textEl);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const end = preEnd.toString().length;
  S.textSelection = { stepIndex: S.stepIndex, start: Math.min(start, end), end: Math.max(start, end) };
}
