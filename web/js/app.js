import { getJSON, postJSON } from "./api.js";
import { S, UI, newProject, blankStep, uid, curStep, ownText, normalizeProject, cutinAnimatesAt } from "./state.js";
import { Stage } from "./stage.js";
import { initLibrary, renderLibrary } from "./library.js";
import { renderTimeline } from "./timeline.js";
import { renderInspector } from "./inspector.js";
import { syncBgm, stopBgm, playSe, syncSeLoops, stopSeLoops } from "./audio.js";
import { exportMp4, buildTimeline } from "./export.js";
import { initInlineDialog, renderInlineDialog, hideInlineDialog } from "./inline.js";
import { openBatchModal } from "./batch.js";
import { initInlineLocation, renderInlineLocation, focusLocationTitle } from "./locinline.js";

const $ = (id) => document.getElementById(id);
let raf = null;
let previewRaf = null;
let lastTs = 0;

/* ---------------- undo / redo + auto-save ---------------- */

const MAX_HISTORY = 40;

function resetHistory(project) {
  const json = project ? JSON.stringify(project) : "";
  S.history = {
    undo: [],
    redo: [],
    lastJson: json,
    lastStep: S.stepIndex,
    muted: false,
  };
  updateUndoRedoButtons();
}

function captureHistoryAndSave() {
  if (!S.project || S.history.muted) return;
  const json = JSON.stringify(S.project);
  const step = S.stepIndex;
  const stateChanged = json !== S.history.lastJson;
  const stepChanged = step !== S.history.lastStep;
  if (!stateChanged && !stepChanged) return;
  if (S.history.lastJson) {
    S.history.undo.push({ json: S.history.lastJson, step: S.history.lastStep });
    if (S.history.undo.length > MAX_HISTORY) S.history.undo.shift();
    S.history.redo = [];
  }
  S.history.lastJson = json;
  S.history.lastStep = step;
  updateUndoRedoButtons();
  // 只切换选中步骤时工程内容没变，无需触发自动保存；但选择本身已进入撤销历史。
  if (stateChanged) scheduleAutoSave();
}

let textHistoryTimer = null;
function onTextChanged() {
  renderTimeline();
  clearTimeout(textHistoryTimer);
  textHistoryTimer = setTimeout(() => {
    captureHistoryAndSave();
  }, 500);
}

function updateUndoRedoButtons() {
  const u = $("btn-undo");
  const r = $("btn-redo");
  if (u) u.disabled = !S.history || !S.history.undo.length;
  if (r) r.disabled = !S.history || !S.history.redo.length;
}

function undoAction() {
  if (!S.project || !S.history.undo.length) return;
  if (S.playing) stopPreview();
  clearTimeout(textHistoryTimer);
  const current = JSON.stringify(S.project);
  S.history.redo.push({ json: current, step: S.stepIndex });
  const prev = S.history.undo.pop();
  S.history.muted = true;
  try {
    S.project = normalizeProject(JSON.parse(prev.json));
    S.stepIndex = Math.max(0, Math.min(prev.step || 0, S.project.steps.length - 1));
    S.history.lastJson = prev.json;
    S.history.lastStep = S.stepIndex;
    renderAll();
    scheduleAutoSave();
    setStatus("已撤销上一步操作");
  } finally {
    S.history.muted = false;
    updateUndoRedoButtons();
  }
}

function redoAction() {
  if (!S.project || !S.history.redo.length) return;
  if (S.playing) stopPreview();
  clearTimeout(textHistoryTimer);
  const current = JSON.stringify(S.project);
  S.history.undo.push({ json: current, step: S.stepIndex });
  const next = S.history.redo.pop();
  S.history.muted = true;
  try {
    S.project = normalizeProject(JSON.parse(next.json));
    S.stepIndex = Math.max(0, Math.min(next.step || 0, S.project.steps.length - 1));
    S.history.lastJson = next.json;
    S.history.lastStep = S.stepIndex;
    renderAll();
    scheduleAutoSave();
    setStatus("已恢复下一步操作");
  } finally {
    S.history.muted = false;
    updateUndoRedoButtons();
  }
}

function scheduleAutoSave(immediate = false) {
  if (!S.project || S.project._isDemo || !S.project.name || S.project.name === "未命名") return;
  S.autoSave.pending = true;
  clearTimeout(S.autoSave.timer);
  if (immediate) {
    flushAutoSave();
  } else {
    S.autoSave.timer = setTimeout(() => { flushAutoSave(); }, 600);
  }
}

async function flushAutoSave() {
  if (!S.project || S.project._isDemo || !S.project.name || S.project.name === "未命名") return;
  if (S.autoSave.saving) {
    S.autoSave.pending = true;
    return;
  }
  S.autoSave.pending = false;
  S.autoSave.saving = true;
  try {
    const res = await postJSON(`/api/project/${encodeURIComponent(S.project.name)}`, S.project);
    if (res && res.name) S.project.name = res.name;
    S.autoSave.lastSavedAt = Date.now();
    const st = $("status");
    if (st && (!st.textContent || st.textContent.startsWith("已自动保存") || st.textContent.startsWith("正在"))) {
      st.textContent = `已自动保存：${S.project.name}`;
    }
  } catch (e) {
    setStatus("自动保存失败：" + e.message);
  } finally {
    S.autoSave.saving = false;
    if (S.autoSave.pending) {
      S.autoSave.timer = setTimeout(() => { flushAutoSave(); }, 400);
    }
  }
}

function flushAutoSaveKeepalive() {
  if (!S.project || S.project._isDemo || !S.project.name || S.project.name === "未命名") return;
  if (!S.autoSave.pending && S.autoSave.lastSavedAt) return;
  try {
    const blob = new Blob([JSON.stringify(S.project)], { type: "application/json" });
    navigator.sendBeacon(`/api/project/${encodeURIComponent(S.project.name)}`, blob);
  } catch (e) { /* ignore */ }
}

async function init() {
  S.stage = new Stage($("stage"));
  initInlineDialog();
  initInlineLocation();
  try {
    const savedMode = localStorage.getItem("arkstory_mode");
    if (savedMode === "advanced" || savedMode === "normal") S.uiMode = savedMode;
  } catch (e) { /* ignore */ }
  UI.refresh = () => {
    renderAll();
    captureHistoryAndSave();
  };
  UI.stage = () => {
    S.stage.render();
    clearTimeout(textHistoryTimer);
    textHistoryTimer = setTimeout(() => { captureHistoryAndSave(); }, 500);
  };
  UI.status = setStatus;
  UI.textChanged = onTextChanged;
  UI.openSettings = () => openSettings(false);
  UI.focusLocationTitle = focusLocationTitle;
  UI.openBatch = () => openBatchModal((msg) => {
    renderAll();
    captureHistoryAndSave();
    if (msg) setStatus(msg);
  });
  UI.previewAnim = (key, anim) => {
    if (previewRaf) cancelAnimationFrame(previewRaf);
    S.previewAnim = { key, anim, start: performance.now() };
    const until = performance.now() + Math.max(0.1, anim.duration || 1) * 1000;
    const tick = () => {
      S.stage.render();
      if (performance.now() < until) previewRaf = requestAnimationFrame(tick);
      else { S.previewAnim = null; previewRaf = null; S.stage.render(); }
    };
    previewRaf = requestAnimationFrame(tick);
  };
  initLibrary();
  bindButtons();
  $("stage").addEventListener("click", onStageClick);
  // 自定义站位立绘：编辑态在主舞台上直接拖动，松开后保存
  let portraitDrag = null;
  function onStagePointerDown(e) {
    if (S.playing || e.button !== 0) return;
    const el = $("stage");
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (el.width / Math.max(1, rect.width));
    const y = (e.clientY - rect.top) * (el.height / Math.max(1, rect.height));
    const p = S.stage.hitPortrait(x, y);
    if (!p) return;
    e.preventDefault();
    portraitDrag = {
      p,
      id: e.pointerId,
      el,
      startX: e.clientX,
      startY: e.clientY,
      baseX: p.x != null ? p.x : 960,
      baseOffset: p.offsetY || 0,
    };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    setStatus("拖动立绘调整位置，松开鼠标保存");
  }
  function onStagePointerMove(e) {
    if (!portraitDrag || e.pointerId !== portraitDrag.id) return;
    const d = portraitDrag;
    const rect = d.el.getBoundingClientRect();
    const dx = (e.clientX - d.startX) * (d.el.width / Math.max(1, rect.width));
    const dy = (e.clientY - d.startY) * (d.el.height / Math.max(1, rect.height));
    const k = d.el.width / 1280;
    d.p.x = Math.round(Math.max(0, Math.min(d.el.width, d.baseX + dx)));
    d.p.offsetY = Math.round((d.baseOffset + dy / k) * 10) / 10;
    S.stage.render();
  }
  function onStagePointerUp(e) {
    if (!portraitDrag) return;
    const d = portraitDrag;
    portraitDrag = null;
    try { d.el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    UI.refresh();
    setStatus(`已保存立绘位置：X ${Math.round(d.p.x)}，纵向 ${d.p.offsetY}`);
  }
  $("stage").addEventListener("pointerdown", onStagePointerDown);
  $("stage").addEventListener("pointermove", onStagePointerMove);
  $("stage").addEventListener("pointerup", onStagePointerUp);
  $("stage").addEventListener("pointercancel", onStagePointerUp);

  window.addEventListener("keydown", (e) => {
    const inText = e.target.matches("input,textarea,select,[contenteditable='true']");
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !inText) {
      e.preventDefault();
      undoAction();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z")) && !inText) {
      e.preventDefault();
      redoAction();
      return;
    }
    if (e.code === "Space" && !inText) {
      e.preventDefault();
      if (S.playing) onStageClick();
    }
    if (e.code === "Escape" && S.playing) stopPreview();
  });
  window.addEventListener("beforeunload", flushAutoSaveKeepalive);
  try {
    await loadState();
  } catch (e) {
    setStatus("连接后端失败：" + e.message);
    return;
  }
  const qs = new URLSearchParams(location.search);
  if (qs.get("tab")) S.libTab = qs.get("tab");
  let needStartupPicker = false;
  try {
    if (qs.get("demo")) {
      S.project = normalizeProject(await getJSON("/api/demo"));
      S.project._isDemo = true;
      S.stepIndex = Math.min(parseInt(qs.get("step") || "0", 10) || 0, S.project.steps.length - 1);
    } else if (qs.get("project")) {
      S.project = normalizeProject(await getJSON(`/api/project/${encodeURIComponent(qs.get("project"))}`));
      S.stepIndex = Math.min(parseInt(qs.get("step") || "0", 10) || 0, S.project.steps.length - 1);
    } else {
      newProject();
      needStartupPicker = true;
    }
  } catch (e) {
    newProject();
    needStartupPicker = true;
    setStatus("加载工程失败：" + e.message);
  }
  S.playing = false;
  try {
    await Promise.all([
      document.fonts.load('400 36px "SourceHanSC"'),
      document.fonts.load('700 38px "SourceHanSC"'),
    ]);
  } catch (e) {}
  window.__ARK = { S, UI, undoAction, redoAction };
  resetHistory(S.project);
  renderAll();
  document.fonts.ready.then(() => S.stage && S.stage.render());
  setStatus(`已加载素材库：${S.catalog.length} 项`);
  if (needStartupPicker && S.state && S.state.game_dir_valid) {
    openStartupProjectModal();
  }

  // debug/testing hook: ?animpreview=pt:<key>|bg|cg  plays that animation once
  const ap = qs.get("animpreview");
  if (ap) {
    setTimeout(() => {
      const step = curStep();
      if (!step) return;
      let anim = null;
      if (ap === "bg") anim = step.bgAnim;
      else if (ap === "cg") anim = step.cgAnim;
      else if (ap.startsWith("pt:")) {
        const p = step.portraits.find((x) => "pt:" + x.key === ap);
        anim = p && p.anim;
      }
      if (anim) UI.previewAnim(ap, anim);
    }, 200);
  }

  // debug/testing hook: ?autoexport=1&res=1080p&fps=30&trim=N
  if (qs.get("autoexport")) {
    const trim = parseInt(qs.get("trim") || "0", 10);
    const proj = JSON.parse(JSON.stringify(S.project));
    if (trim > 0) proj.steps = proj.steps.slice(0, trim);
    window.__exportState = { status: "starting" };
    setTimeout(async () => {
      try {
        window.__exportState = { status: "running", stage: "prepare" };
        const res = await exportMp4(
          proj,
          { resolution: qs.get("res") || "1080p", fps: parseInt(qs.get("fps") || "30", 10) },
          (p) => { window.__exportState = { status: "running", ...p }; }
        );
        window.__exportState = {
          status: "done", url: res.url, file: res.file, size: res.size,
          duration: res.duration, width: res.width, height: res.height, fps: res.fps, frames: res.frames,
        };
        setStatus("自动导出完成：" + res.url);
      } catch (e) {
        console.error(e);
        window.__exportState = { status: "error", error: String((e && e.stack) || e) };
        setStatus("自动导出失败：" + e.message);
      }
    }, 1500);
  }
  if (!S.state || !S.state.game_dir_valid) openSettings(true);
}

async function loadState() {
  S.state = await getJSON("/api/state");
  S.names = await getJSON("/api/names");
  const cat = await getJSON("/api/catalog");
  S.catalog = cat.items || [];
}

function updateModeButton() {
  const btn = $("btn-mode");
  if (!btn) return;
  btn.textContent = S.uiMode === "advanced" ? "高级模式" : "普通模式";
  btn.title = S.uiMode === "advanced"
    ? "当前显示全部预设与高级参数，点击切回普通模式"
    : "当前只显示常用预设，点击切换到高级模式";
}

function toggleEditorMode() {
  S.uiMode = S.uiMode === "advanced" ? "normal" : "advanced";
  try { localStorage.setItem("arkstory_mode", S.uiMode); } catch (e) { /* ignore */ }
  updateModeButton();
  renderAll();
  setStatus(S.uiMode === "advanced" ? "已切换到高级模式" : "已切换到普通模式");
}

function renderAll() {
  try {
    if (S.textSelection && S.textSelection.stepIndex !== S.stepIndex) S.textSelection = null;
    renderLibrary();
    renderTimeline();
    renderInspector();
    S.stage.render();
    renderInlineDialog();
    renderInlineLocation();
    updatePreviewUI();
    updateModeButton();
    updateLiveModeUI();
  } catch (e) {
    console.error(e);
    setStatus("渲染失败：" + e.message);
  }
}

function setStatus(msg) {
  const el = $("status");
  if (el) el.textContent = msg || "";
}

function bindButtons() {
  $("btn-preview").onclick = togglePreview;
  $("btn-new").onclick = () => openNewProjectModal(false);
  $("btn-save").onclick = saveProject;
  $("btn-open").onclick = openProjectModal;
  $("btn-import").onclick = openImportModal;
  $("btn-undo").onclick = undoAction;
  $("btn-redo").onclick = redoAction;
  $("btn-mode").onclick = toggleEditorMode;
  $("btn-liveedit").onclick = toggleLiveEdit;
  $("btn-play-next").onclick = playNextStep;
  $("btn-replay").onclick = replayStep;
  $("btn-play-prev").onclick = prevStepEdit;
  $("btn-export").onclick = openExportModal;
  $("btn-help").onclick = openHelpModal;
  $("btn-settings").onclick = () => openSettings(false);
  $("btn-add-step").onclick = addStep;
  $("btn-batch").onclick = () => openBatchModal((msg) => {
    renderAll();
    captureHistoryAndSave();
    if (msg) setStatus(msg);
  });
  $("btn-batch-del").onclick = openBatchDelete;
  $("btn-del-step").onclick = deleteStep;
  $("btn-dup-step").onclick = duplicateStep;
}

function addStep() {
  const i = S.stepIndex;
  const prev = S.project.steps[i];
  const st = blankStep(prev);
  S.project.steps.splice(i + 1, 0, st);
  S.stepIndex = i + 1;
  S.playing = false;
  UI.refresh();
  setStatus(`已添加第 ${i + 2} 步（继承上一步画面）`);
}

function deleteStep() {
  const steps = S.project.steps;
  if (steps.length <= 1) {
    setStatus("至少保留一步");
    return;
  }
  const i = S.stepIndex;
  const st = steps[i];
  if (st.dialog.continuePrev && st.dialog.text && i > 0) {
    steps[i - 1].dialog.text = (steps[i - 1].dialog.text || "") + st.dialog.text;
  }
  steps.splice(i, 1);
  S.stepIndex = Math.max(0, i - 1);
  S.playing = false;
  UI.refresh();
  setStatus("已删除该步");
}

function openBatchDelete() {
  const total = S.project.steps.length;
  if (total <= 1) {
    setStatus("至少保留一步");
    return;
  }
  const cur = S.stepIndex + 1;
  const body = `
    <div class="hint">删除一个连续的步骤区间（包含首尾，按时间轴上的 1-based 编号）。当前工程共 ${total} 步。</div>
    <div class="row"><label>从第</label><input id="bd-start" type="number" min="1" max="${total}" step="1" value="${cur}" style="width:90px"><label>步 到第</label><input id="bd-end" type="number" min="1" max="${total}" step="1" value="${cur}" style="width:90px"><label>步</label></div>
    <div class="hint" id="bd-preview">将删除 1 步</div>
    <div class="hint" style="color:#e88">删除后可用顶部「撤销」恢复，但仍请核对区间。</div>
  `;
  const mask = showModal("批量删除步骤", body, [
    { label: "取消", onclick: closeModal },
    {
      label: "删除区间",
      cls: "danger",
      onclick: () => {
        const startEl = mask.querySelector("#bd-start");
        const endEl = mask.querySelector("#bd-end");
        const start = parseInt(startEl.value, 10);
        const end = parseInt(endEl.value, 10);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end > total || start > end) {
          mask.querySelector("#bd-preview").textContent = "区间无效：需要 1 ≤ 起始 ≤ 结束 ≤ 总步数";
          return;
        }
        if (S.playing) stopPreview();
        const steps = S.project.steps;
        const removeStart = start - 1;
        const removeEnd = end - 1;
        const count = end - start + 1;
        const oldIndex = S.stepIndex;
        steps.splice(removeStart, count);
        if (!steps.length) {
          steps.push(blankStep(null));
          S.stepIndex = 0;
        } else if (oldIndex < removeStart) {
          S.stepIndex = oldIndex;
        } else if (oldIndex > removeEnd) {
          S.stepIndex = oldIndex - count;
        } else {
          S.stepIndex = Math.min(removeStart, steps.length - 1);
        }
        S.stepIndex = Math.max(0, Math.min(S.stepIndex, steps.length - 1));
        S.playing = false;
        S.textSelection = null;
        stopSeLoops();
        closeModal();
        UI.refresh();
        setStatus(`已批量删除第 ${start}–${end} 步（共 ${count} 步）`);
      },
    },
  ]);
  const syncPreview = () => {
    const a = parseInt(mask.querySelector("#bd-start").value, 10);
    const b = parseInt(mask.querySelector("#bd-end").value, 10);
    const p = mask.querySelector("#bd-preview");
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b > total || a > b) {
      p.textContent = "区间无效：需要 1 ≤ 起始 ≤ 结束 ≤ 总步数";
    } else {
      p.textContent = `将删除第 ${a}–${b} 步，共 ${b - a + 1} 步`;
    }
  };
  mask.querySelector("#bd-start").addEventListener("input", syncPreview);
  mask.querySelector("#bd-end").addEventListener("input", syncPreview);
  syncPreview();
}

function duplicateStep() {
  const steps = S.project.steps;
  const i = S.stepIndex;
  const copy = JSON.parse(JSON.stringify(steps[i]));
  copy.id = uid("step");
  const keyMap = new Map();
  copy.portraits = copy.portraits.map((p) => {
    const nk = uid("pt");
    keyMap.set(p.key, nk);
    return { ...p, key: nk };
  });
  if (copy.dialog.speaker && keyMap.has(copy.dialog.speaker)) {
    copy.dialog.speaker = keyMap.get(copy.dialog.speaker);
  }
  copy.dialog.continuePrev = false;
  steps.splice(i + 1, 0, copy);
  S.stepIndex = i + 1;
  S.playing = false;
  UI.refresh();
  setStatus(`已复制为第 ${i + 2} 步`);
}

/* ---------------- preview / playback ---------------- */

function togglePreview() {
  if (S.playing) stopPreview();
  else startPreview();
}

function beginPlayback() {
  S.playing = true;
  hideInlineDialog();
  renderInlineLocation();
  $("stage-badge").classList.remove("hidden");
  $("btn-preview").textContent = "■ 停止";
  lastTs = performance.now();
  enterStep();
  if (!raf) raf = requestAnimationFrame(loop);
}

function startPreview() {
  S.oneShot = false;
  beginPlayback();
}

function stopPreview() {
  S.playing = false;
  S.oneShot = false;
  S.previewAnim = null;
  if (raf) { cancelAnimationFrame(raf); raf = null; }
  if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = null; }
  $("stage-badge").classList.add("hidden");
  $("btn-preview").textContent = "▶ 预览";
  stopBgm();
  stopSeLoops();
  S.stage.render();
  renderInlineDialog();
  renderInlineLocation();
}

function finishOneShot() {
  S.oneShot = false;
  S.playing = false;
  if (raf) { cancelAnimationFrame(raf); raf = null; }
  $("stage-badge").classList.add("hidden");
  $("btn-preview").textContent = "▶ 预览";
  S.stage.render();
  renderInlineDialog();
  renderInlineLocation();
  updateLiveModeUI();
  setStatus("本步播放完毕，可直接点击画面中的对话编辑");
}

function playStepOnce(index) {
  if (!S.project) return;
  if (index < 0 || index >= S.project.steps.length) {
    setStatus(index >= S.project.steps.length ? "已经是最后一步" : "没有上一步");
    return;
  }
  if (S.playing) stopPreview();
  S.stepIndex = index;
  S.oneShot = true;
  beginPlayback();
  renderTimeline();
}

function playNextStep() {
  if (!S.project) return;
  playStepOnce(Math.min(S.project.steps.length - 1, S.stepIndex + 1));
}

function replayStep() {
  if (!S.project) return;
  playStepOnce(S.stepIndex);
}

function prevStepEdit() {
  if (!S.project) return;
  if (S.playing) stopPreview();
  if (S.stepIndex > 0) {
    S.stepIndex -= 1;
    S.playing = false;
    renderAll();
    captureHistoryAndSave();
  } else {
    setStatus("已经是第一步");
  }
}

function updateLiveModeUI() {
  const btn = $("btn-liveedit");
  if (btn) {
    btn.textContent = S.liveEdit ? "退出边预览" : "边预览边编辑";
    btn.classList.toggle("primary", S.liveEdit);
  }
  const nav = $("stage-nav");
  if (nav) nav.classList.toggle("hidden", !S.liveEdit);
}

function toggleLiveEdit() {
  if (S.playing) stopPreview();
  S.liveEdit = !S.liveEdit;
  updateLiveModeUI();
  renderInlineDialog();
  setStatus(S.liveEdit ? "边预览边编辑：用「▶ 播放下一步」完整播放，播放完直接改画面里的对话" : "已退出边预览模式");
}

function animMaxDuration(st) {
  let d = 0;
  const add = (a) => { if (a && a.duration > 0) d = Math.max(d, a.duration); };
  add(st.bgAnim);
  add(st.cgAnim);
  for (const p of st.portraits || []) add(p.anim);
  for (const e of st.effects || []) add(e);
  if (st.interlude && st.interlude.enter) add({ duration: (st.interlude.fadeMs || 0) / 1000 });
  if (st.cutin && st.cutin.enter && cutinAnimatesAt(S.project && S.project.steps, S.stepIndex)) add({ duration: (st.cutin.fadeMs || 0) / 1000 });
  if (st.cameraZoomEnter) add({ duration: (st.cameraZoomFade || 0) / 1000 });
  for (const ov of st.overlays || []) if (ov.enter) add({ duration: (ov.fadeMs || 0) / 1000 });
  // 地点/时间跳转报幕走完整 4.4s 时间轴，但它不参与 animUntil 阻塞。
  return d;
}

function enterStep() {
  const st = curStep();
  if (!st) return stopPreview();
  const full = ownText(S.stepIndex);
  S.playback = {
    typing: !!full,
    shown: 0,
    full,
    transition: null,
    animStart: null,
    animUntil: 0,
    // 地点/时间跳转报幕走独立时钟，不阻塞点击推进（对齐上游非阻塞报幕）。
    bannerStart: performance.now(),
    bannerSkipped: false,
  };
  if (S.playing) {
    const tr = st.transition || { type: "cut" };
    if (tr.type && tr.type !== "cut") {
      S.playback.transition = { type: tr.type, start: performance.now(), duration: tr.duration || 0.5 };
    }
    const d = animMaxDuration(st);
    if (d > 0) {
      S.playback.animStart = performance.now();
      S.playback.animUntil = S.playback.animStart + d * 1000;
    }
    const bgmFade = S.state && S.state.settings && S.state.settings.bgm_crossfade != null
      ? S.state.settings.bgm_crossfade : 1;
    if (st.audio && st.audio.bgm) {
      syncBgm(st.audio.bgm, st.audio.bgmVolume != null ? st.audio.bgmVolume : 1, bgmFade);
    } else {
      stopBgm();
    }
    if (st.audio) {
      // Looping SE behaves like a small stateful layer: it keeps its playback
      // position across steps and fades out when it is no longer present.
      syncSeLoops(st.audio.se, st.audio.seVolume != null ? st.audio.seVolume : 1, bgmFade);
      for (const se of st.audio.se || []) {
        if (se.loop) continue;
        playSe(se.id, se.clip, st.audio.seVolume != null ? st.audio.seVolume : 1);
      }
    } else {
      syncSeLoops([], 1, bgmFade);
    }
  }
  S.stage.render();
  lastTs = performance.now();
  if (S.playing && !raf) raf = requestAnimationFrame(loop);
}

function loop(ts) {
  if (!S.playing) { raf = null; return; }
  const now = ts || performance.now();
  const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
  lastTs = now;
  let needRender = false;
  const tr = S.playback.transition;
  if (tr) {
    if (performance.now() - tr.start >= (tr.duration || 0.5) * 1000) {
      S.playback.transition = null;
    }
    needRender = true;
  }
  if (S.playback.animStart) {
    if (performance.now() >= S.playback.animUntil) {
      S.playback.animStart = null;
      needRender = true;
    } else {
      needRender = true;
    }
  }
  if (S.playback.typing) {
    const cps = (S.state && S.state.settings && S.state.settings.typewriter_cps) || 30;
    S.playback.shown += dt * cps;
    if (S.playback.shown >= S.playback.full.length) {
      S.playback.shown = S.playback.full.length;
      S.playback.typing = false;
    }
    needRender = true;
  }
  const cs = curStep();
  if (cs && (cs.rumble > 0 || (cs.bgEffects && cs.bgEffects.length))) needRender = true;
  if (
    cs && cs.location && cs.location.title &&
    S.playback && !S.playback.bannerSkipped && S.playback.bannerStart != null &&
    now - S.playback.bannerStart < (cs.location.durationMs || 4400)
  ) {
    needRender = true;
  }
  if (needRender) S.stage.render();
  if (S.oneShot && !S.playback.typing && !S.playback.transition && !S.playback.animStart) {
    finishOneShot();
    return;
  }
  raf = requestAnimationFrame(loop);
}

function onStageClick() {
  if (!S.playing) return;
  if (S.oneShot) {
    finishOneShot();
    return;
  }
  const tr = S.playback.transition;
  if (tr && performance.now() - tr.start < (tr.duration || 0.5) * 1000) return;
  // 地点/时间跳转报幕可点击跳过：跳过时不再挡住本步的「补完打字机 → 进入下一步」。
  const bannerStep = curStep();
  if (
    bannerStep && bannerStep.location && bannerStep.location.title &&
    S.playback.bannerStart != null && !S.playback.bannerSkipped &&
    performance.now() - S.playback.bannerStart < (bannerStep.location.durationMs || 4400)
  ) {
    S.playback.bannerSkipped = true;
    S.stage.render();
  }
  if (S.playback.animStart && performance.now() < S.playback.animUntil) return;
  if (S.playback.typing) {
    S.playback.shown = S.playback.full.length;
    S.playback.typing = false;
    S.stage.render();
    return;
  }
  if (S.stepIndex < S.project.steps.length - 1) {
    S.stepIndex += 1;
    enterStep();
    renderTimeline();
  } else {
    stopPreview();
    setStatus("播放结束");
  }
}

function updatePreviewUI() {
  const btn = $("btn-preview");
  if (btn) btn.textContent = S.playing ? "■ 停止" : "▶ 预览";
}

/* ---------------- save / open / startup ---------------- */

function openNewProjectModal(required = false) {
  const defaultName = `新剧情-${new Date().toISOString().slice(5, 16).replace(/[-T:]/g, "")}`;
  const body = `
    <div class="hint">给新工程起一个名称，创建后立即保存到 <code>projects/</code>，后续每一步修改都会自动保存。</div>
    <div class="row"><label>工程名称</label><input id="np-name" style="flex:1" value="${escAttr(defaultName)}" placeholder="输入工程名称"></div>
    <div class="hint" id="np-err" style="color:#e88"></div>
  `;
  const buttons = [];
  if (!required) buttons.push({ label: "取消", onclick: closeModal });
  buttons.push({
    label: "创建并进入",
    cls: "primary",
    onclick: async () => {
      const name = ($("np-name") && $("np-name").value.trim()) || "";
      if (!name) {
        if ($("np-err")) $("np-err").textContent = "请输入工程名称";
        return;
      }
      newProject();
      S.project.name = name;
      try {
        const res = await postJSON(`/api/project/${encodeURIComponent(name)}`, S.project);
        if (res && res.name) S.project.name = res.name;
        S.state = await getJSON("/api/state");
        resetHistory(S.project);
        closeModal();
        renderAll();
        setStatus(`已创建并进入工程：${S.project.name}`);
      } catch (e) {
        if ($("np-err")) $("np-err").textContent = "创建失败：" + e.message;
      }
    },
  });
  showModal("新建工程", body, buttons);
  const inp = $("np-name");
  if (inp) { inp.focus(); inp.select(); }
}

async function openStartupProjectModal() {
  let projects = [];
  try {
    const data = await getJSON("/api/projects");
    projects = data.projects || [];
  } catch (e) {
    projects = [];
  }
  const rows = projects.length
    ? projects.map((p) => `<div class="project-row"><div><div class="pr-name">${esc(p.name)}</div>
        <div class="pr-meta">${new Date(p.mtime * 1000).toLocaleString()} · ${Math.round(p.size / 1024)} KB</div></div>
        <button class="small primary" data-open-start="${esc(p.name)}">打开</button></div>`).join("")
    : `<div class="empty">还没有保存过工程，请先新建或导入一个工程</div>`;
  const body = `
    <div class="hint">请选择要继续编辑的工程，或新建 / 导入一个工程。选定后，在工程里的每一步修改都会自动保存。</div>
    <div style="display:flex;flex-direction:column;gap:6px;max-height:44vh;overflow:auto">${rows}</div>
  `;
  const mask = showModal("选择或新建工程", body, [
    { label: "新建工程…", cls: "primary", onclick: () => { closeModal(); openNewProjectModal(true); } },
    { label: "导入插件 JSON…", onclick: () => { closeModal(); openImportModal(); } },
  ]);
  mask.querySelectorAll("[data-open-start]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        const data = normalizeProject(await getJSON(`/api/project/${encodeURIComponent(btn.dataset.openStart)}`));
        S.stepIndex = 0;
        S.playing = false;
        resetHistory(data);
        closeModal();
        renderAll();
        setStatus(`已进入工程：${data.name}（自动保存已开启）`);
      } catch (e) {
        setStatus("打开失败：" + e.message);
      }
    };
  });
}

async function saveProject() {
  const name = prompt("另存为 / 工程名称", S.project.name || "未命名");
  if (!name) return;
  S.project.name = name.trim() || "未命名";
  delete S.project._isDemo;
  try {
    const res = await postJSON(`/api/project/${encodeURIComponent(S.project.name)}`, S.project);
    if (res && res.name) S.project.name = res.name;
    S.state = await getJSON("/api/state");
    S.autoSave.pending = false;
    S.autoSave.lastSavedAt = Date.now();
    setStatus(`已保存工程：${S.project.name}`);
  } catch (e) {
    setStatus("保存失败：" + e.message);
  }
}

async function openProjectModal() {
  let projects = [];
  try {
    const data = await getJSON("/api/projects");
    projects = data.projects || [];
  } catch (e) {
    return setStatus("读取工程列表失败：" + e.message);
  }
  const rows = projects.length
    ? projects.map((p) => `<div class="project-row"><div><div class="pr-name">${esc(p.name)}</div>
        <div class="pr-meta">${new Date(p.mtime * 1000).toLocaleString()} · ${Math.round(p.size / 1024)} KB</div></div>
        <button class="small primary" data-open="${esc(p.name)}">打开</button></div>`).join("")
    : `<div class="empty">还没有保存过工程</div>`;
  showModal("打开 / 切换工程", rows, [{ label: "关闭", onclick: closeModal }]);
  document.querySelectorAll("[data-open]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        await flushAutoSave();
        const data = normalizeProject(await getJSON(`/api/project/${encodeURIComponent(btn.dataset.open)}`));
        S.stepIndex = 0;
        S.playing = false;
        resetHistory(data);
        closeModal();
        renderAll();
        setStatus(`已打开：${data.name}（自动保存已开启）`);
      } catch (e) {
        setStatus("打开失败：" + e.message);
      }
    };
  });
}

/* ---------------- import plugin project ---------------- */

function openImportModal() {
  const body = `
    <div class="hint">支持 <b>ST_Ark_StoryPlayer</b> 导出的 JSON：完整导出包（含 records）、单条标注记录（含 ops）、StageScript（<code>{"ops":[...]}</code>）或裸 ops 数组。导入会生成可精修的步骤工程，并保存到 projects/。</div>
    <div class="row"><label>文件</label><input id="import-file" type="file" accept=".json,application/json" style="flex:1"></div>
    <div class="row"><label>名称</label><input id="import-name" placeholder="留空自动生成" style="flex:1"></div>
    <div class="row" style="align-items:flex-start"><label>JSON</label><textarea id="import-text" rows="9" style="flex:1" placeholder='粘贴插件导出的 JSON，例如 {"ops":[{"op":"stage.background","id":"..."}]}'></textarea></div>
    <div class="hint">转换规则：文本指令拆成步骤；背景/立绘/CG/BGM/SE 按游戏逻辑名匹配本地素材；画中画通讯窗转成「远程通讯」；转场/震动/闪白转成对应预设。匹配不到的素材与暂不支持的指令会列在导入警告里。</div>`;
  const mask = showModal("导入插件工程", body, [
    { label: "取消", onclick: closeModal },
    { label: "导入", cls: "primary", onclick: () => doImport() },
  ]);
  const fileInput = mask.querySelector("#import-file");
  const nameInput = mask.querySelector("#import-name");
  const textInput = mask.querySelector("#import-text");
  fileInput.onchange = async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    try {
      textInput.value = await f.text();
      if (!nameInput.value.trim()) nameInput.value = f.name.replace(/\.json$/i, "");
    } catch (e) {
      setStatus("读取文件失败：" + e.message);
    }
  };

  async function doImport() {
    const raw = textInput.value.trim();
    if (!raw) return setStatus("请选择文件或粘贴插件导出的 JSON");
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return setStatus("JSON 解析失败：" + e.message);
    }
    try {
      const res = await postJSON("/api/import-ir", { data, name: nameInput.value.trim(), save: true });
      if (!res.ok || !res.project) throw new Error(res.error || "转换失败");
      const proj = normalizeProject(res.project);
      proj.name = res.name;
      if (!res.saved) {
        await postJSON(`/api/project/${encodeURIComponent(res.name)}`, proj);
      }
      S.state = await getJSON("/api/state");
      S.stepIndex = 0;
      S.playing = false;
      resetHistory(proj);
      closeModal();
      renderAll();
      const st = res.stats || {};
      setStatus(`已导入「${res.name}」：${st.steps || proj.steps.length} 步 / ${st.portraits || 0} 个立绘${res.warnings && res.warnings.length ? ` / ${res.warnings.length} 条警告` : ""}`);
      if (res.warnings && res.warnings.length) showImportWarnings(res.warnings);
    } catch (e) {
      setStatus("导入失败：" + e.message);
    }
  }
}

function showImportWarnings(warnings) {
  const rows = warnings.slice(0, 25).map((w) => `<div class="hint">· ${esc(w)}</div>`).join("");
  const more = warnings.length > 25 ? `<div class="hint">…另有 ${warnings.length - 25} 条</div>` : "";
  showModal("导入完成，但有需要检查的项", `${rows}${more}`, [{ label: "知道了", cls: "primary", onclick: closeModal }]);
}

/* ---------------- help ---------------- */

function openHelpModal() {
  const body = `
    <h4 style="margin:0;color:#e8b34b;font-size:13px">素材分类</h4>
    <div class="hint">背景（avg/backgrounds/bg）、剧情立绘（角色→立绘包→姿态→表情差分，均来自游戏剧情演出立绘包）、剧情 CG/插图、特效/转场、BGM（含活动中文名）、SE/语音、富文本预设。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">原生 UI（默认内置）</h4>
    <div class="hint">顶栏图标、1X / 自动 / 跳过、顶部与底部渐变均取自游戏 <code>avg/[uc]common</code> prefab 的原生 Sprite，按游戏设计稿坐标（1280×720）放置。用户可以：设置 → “显示原生 UI” 关闭；设置 → “恢复默认 UI” 一键还原。注意：不要直接修改游戏目录，软件只读取游戏文件。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">舞台 / 场景</h4>
    <div class="hint">舞台固定 16:9（1080p 编辑，导出可 1080p/1440p/2160p），图层顺序：背景 &lt; CG/插图 &lt; 立绘 &lt; 远程通讯窗 &lt; 特效 &lt; 原生 UI。立绘按游戏 <code>portrait_layouts</code> 的 size/pos 定位（contain 贴底、非焦点亮度 0.5）；对话框底部锚定，姓名右对齐 25% 栏、与正文第一行基线齐平。修改画面尺寸/比例会影响文字换行与导出字体缩放，建议保持默认。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">远程通讯</h4>
    <div class="hint">在属性面板「远程通讯 → 接通远程通讯」加入画中画通讯窗：横向细线纵向展开、左右分屏、压暗现场立绘；可设画面、方向、尺寸、展开时长。展开动画会锁定点击并计入导出时长；继承到下一步时保持展开，不会重复播放。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">导入插件工程</h4>
    <div class="hint">工具栏「导入工程」支持 ST_Ark_StoryPlayer 的 StageScript（{"ops":[...]}）、导出包 ExportBundle（records[].ops）、单条标注记录、裸 ops 数组，以及插件设置里「导出本聊独立归档」得到的 <code>ark_stage_*.json</code> 侧挂归档（读取 floors.*.expandedJsonl）。转换后自动保存为普通工程。文本拆步、背景/立绘/CG/BGM/SE 按游戏逻辑名匹配，通讯窗/转场/震动/闪白转为对应预设；未匹配与暂不支持的项会列在导入警告里。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">普通 / 高级模式与演出预设</h4>
    <div class="hint">顶部「普通模式 / 高级模式」切换。原「特效」栏已合并进「演出 / 镜头」：常用预设、快捷震动/闪白、当前演出状态都在这里。普通模式：常用立绘反应、剪影、情绪符号、冲击/斩击/爆炸/雷鸣/源石爆发/红闪、回忆闪回、黑/白/叠化切场、通讯信号干扰、电影黑边/左右收窄、镜头推近/复位、背景横移/虚化、环境染色/光束、BGM 压低/恢复/停乐。高级模式额外提供淡入淡出/滑入滑出/走近/后撤/贴近/归位/全息、持续震动、速度线/斜切幕、独白暗幕/浮字/字幕卡、眼睑/精神冲击、单侧特写条、SE 音量/淡出、自定义演出参数，以及立绘/背景/插图的关键帧动画器。预设参数可在点击后选择；人物类预设需先在当前步加入立绘。</div>
    <div class="hint">BGM 音量：每一步可设不同音量；设置里「BGM渐变」控制步与步之间的渐变时长（默认 1.0 秒），设为 0 时即分段电平。预览与导出共用该设置；循环 SE 的淡出也使用该时长。音频列表勾选「循环」后，同一条 SE 会跨步骤继续播放，不重新起播，下一步不再列出时淡出；每条 SE 右侧有「停止」，音频区底部有「停止全部 SE」。</div>
    <div class="hint">对话播放/编辑：播放时保留游戏原来的逐字换行；编辑态的对话也由画布绘制，透明可编辑层只负责点击/光标。因此播放结束回到编辑不会换文本框位置。说话者行允许第一人称自定义名字（默认「你」，可改「我」「博士」等）、旁白，或从素材库选一个“不在舞台上的说话者”。</div>
    <div class="hint">画面内对话的「接续上一步」会让上一步文字以灰色冻结形式显示在正文上方；富文本统计/清除在同一条工具条。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">主舞台立绘 / 单侧特写</h4>
    <div class="hint">主舞台立绘使用官方 portrait_layouts 的原始尺寸与位置。单侧特写条在右侧「远程通讯 / 单侧特写」里添加：可调方向、条距、条宽、图片缩放、图片 X/Y 位移和展开时间；默认缩放 1.0、右移 40、下移 100。主舞台没有角色时也能用「从素材库选人…」直接添加特写。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">工程选择、自动保存与撤销/恢复</h4>
    <div class="hint">每次进入程序会弹出「选择或新建工程」窗，选定或新建工程后，在工程里进行的每一步操作都会自动防抖保存；顶部「撤销 / 恢复」（快捷键 <code>Ctrl+Z</code> / <code>Ctrl+Y</code>）可回退或恢复最近操作。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">批量删除步骤</h4>
    <div class="hint">时间轴「删除本步」左侧新增「批量删除…」，输入起始/结束步骤编号（1-based，包含首尾）即可一次删除连续区间，适合清理大型导入工程。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">第一人称 / 说话者</h4>
    <div class="hint">导入时，不在主舞台的具名发言会标记为第一人称；空名人名仍按旁白。立绘栏「第一人称称呼」是工程级设置，修改后同步所有第一人称步骤；「第一人称…」会把当前步标记为第一人称，也可以从素材库选一个不在舞台上的角色只作为说话者。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">画面内对话 / 边预览边编辑</h4>
    <div class="hint">人名和正文现在直接叠在舞台的对话位置上，点击即可选中/编辑；空内容显示虚线框和半透明占位提示，但预览与导出留空时不显示文字。开启顶部「边预览边编辑」后，用「▶ 播放下一步」完整播放该步的转场、打字机、动画和演出展开，播放结束自动回到可编辑画面；也支持重播本步/上一步。接续上一步、富文本数量/清除在画面内工具条；左侧「富文本」仍可对框选文字应用样式。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">时间轴与插件</h4>
    <div class="hint">本编辑器一步=一次点击/一屏；插件内部是 StageOp 序列（带 delay/block）。导入时每条文本拍转一步、视觉指令并入下一步，导出使用本编辑器的打字/停顿/动画节奏，因此不会改写插件存档，也不保证与插件播放逐拍一致；两套时间轴互不冲突。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">转场 / 特效 / 着色器</h4>
    <div class="hint">转场：硬切、淡入淡出、黑屏、白闪；特效：全屏震动、闪白。它们都计入该步“阅读时间”之外的等待，播放/导出期间会锁定点击。当前渲染使用 Canvas2D 复刻游戏效果，不是游戏本身的 Unity Shader；如需像素级一致需改为 Unity 内核实现在当前方案中不做。所有参数可改，出问题可用“恢复默认 UI”或重新导出。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">一键还原</h4>
    <div class="hint">设置 → “恢复默认 UI”（恢复内置原生 UI 开关）；设置 → “重新索引素材”（游戏更新后重建素材库）；富文本/动画预设可单独删除，不影响其它工程数据。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">导出 MP4</h4>
    <div class="hint">需要 Edge/Chrome（WebCodecs）。导出节奏按游戏 1× 自动播放：打字速度（默认 30 字/秒）+ 读完停顿（1.4s + 0.03s/字）+ 转场 + 动画；导出为逐帧渲染，不依赖屏幕录制。完成后可在弹窗下载，文件位于 cache/exports/。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">名称与索引</h4>
    <div class="hint">干员/皮肤/章节/活动中文名来自国服数据表；背景、CG、SE 等没有官方中文名，保留英文逻辑名。可在属性面板对当前背景/CG 点「改名」录入中文名（保存在 <code>cache/namemap.json</code>），或直接编辑该文件（格式：{"background":{"逻辑名":"中文名"}}）。素材逻辑名去掉内容哈希，游戏更新后依然稳定。</div>
    <h4 style="margin:6px 0 0;color:#e8b34b;font-size:13px">版权</h4>
    <div class="hint">软件仅在本机运行，素材从本机游戏目录只读提取，不随软件分发；导出的视频请遵守游戏与平台的相关规定。</div>
  `;
  showModal("帮助 · 使用说明与注意事项", body, [{ label: "知道了", cls: "primary", onclick: closeModal }]);
}

/* ---------------- export ---------------- */

function openExportModal() {
  if (typeof VideoEncoder === "undefined" || typeof Mp4Muxer === "undefined") {
    setStatus("当前浏览器不支持 WebCodecs，请用新版 Edge/Chrome 打开");
    return;
  }
  const s = (S.state && S.state.settings) || {};
  const ex = s.export || {};
  const total = S.project.steps.length;
  const dims = { "1080p": [1920, 1080], "1440p": [2560, 1440], "2160p": [3840, 2160] };
  const body = `
    <div class="row"><label>分辨率</label><select id="ex-res">${["1080p", "1440p", "2160p"].map((r) => `<option value="${r}"${r === (ex.resolution || "1080p") ? " selected" : ""}>${r}</option>`).join("")}</select></div>
    <div class="row"><label>帧率</label><select id="ex-fps">${[30, 45, 60, 90].map((f) => `<option value="${f}"${f === (ex.fps || 60) ? " selected" : ""}>${f} fps</option>`).join("")}</select></div>
    <div class="row"><label>编码方式</label>
      <select id="ex-mode">
        <option value="fast"${(ex.encodeMode || "fast") === "fast" ? " selected" : ""}>快速（不重编码，推荐）</option>
        <option value="vbr"${ex.encodeMode === "vbr" ? " selected" : ""}>高画质 VBR（码率作为上限）</option>
        <option value="cbr"${ex.encodeMode === "cbr" ? " selected" : ""}>固定码率 CBR（体积≈码率×时长，最慢）</option>
      </select>
    </div>
    <div class="row"><label>比特率</label>
      <input id="ex-bitrate" type="number" min="5" max="300" step="5" value="${ex.bitrateMbps != null ? ex.bitrateMbps : 90}" style="width:90px">
      <span class="hint">Mbps（仅 VBR/CBR 模式生效，默认 90；CBR 体积≈码率×时长，VBR 为上限）</span>
    </div>
    <div class="row"><label>导出范围</label>
      <input id="ex-from" type="number" min="1" max="${total}" value="1" style="width:80px">
      <span>到</span>
      <input id="ex-to" type="number" min="1" max="${total}" value="${total}" style="width:80px">
      <span class="hint">共 ${total} 步 · 含首尾</span>
      <button class="small" id="ex-cur">仅当前步</button>
      <button class="small" id="ex-all">全部</button>
    </div>
    <div class="hint" id="ex-est"></div>
    <div class="progress"><div class="progress-bar" id="ex-bar"></div></div>
    <div class="hint" id="ex-status">逐帧渲染 + ffmpeg 编码，导出期间请勿关闭页面。</div>
    <div id="ex-result"></div>`;
  showModal("导出 MP4", body, [
    { label: "关闭", onclick: closeModal },
    { label: "开始导出", cls: "primary", onclick: startExport },
  ]);
  function getRange() {
    const t = S.project.steps.length;
    let a = Math.max(1, Math.min(t, parseInt($("ex-from").value, 10) || 1));
    let b = Math.max(1, Math.min(t, parseInt($("ex-to").value, 10) || t));
    if (a > b) { const tmp = a; a = b; b = tmp; }
    return { from: a, to: b };
  }
  function getBitrate() {
    const v = parseFloat($("ex-bitrate").value);
    return Math.min(300, Math.max(1, Number.isFinite(v) ? v : 90));
  }
  function getMode() {
    const el = $("ex-mode");
    return el ? el.value : "fast";
  }
  function updateEst() {
    const res = $("ex-res").value;
    const fps = parseInt($("ex-fps").value, 10);
    const bitrateMbps = getBitrate();
    const mode = getMode();
    const range = getRange();
    const est = buildTimeline(S.project, { ...s, resolution: res, fps }, { from: range.from - 1, to: range.to - 1 });
    const d = dims[res] || dims["1080p"];
    const brEl = $("ex-bitrate");
    if (brEl) brEl.disabled = mode === "fast";
    let sizeHint = "文件较小（取决于画面复杂度）";
    if (mode === "cbr") sizeHint = `约 ${(bitrateMbps * est.duration / 8).toFixed(0)} MB`;
    else if (mode === "vbr") sizeHint = `≤ ${(bitrateMbps * est.duration / 8).toFixed(0)} MB`;
    const frameCount = Math.ceil(est.duration * fps);
    const longTip = frameCount > 60000 ? "；长视频建议分 2–4 段导出（每段 ≤150 步）" : "";
    $("ex-est").textContent = `导出第 ${range.from}–${range.to} 步 · 预计时长 ${est.duration.toFixed(1)} 秒，共 ${frameCount} 帧（${d[0]}×${d[1]} @ ${fps}fps · ${mode === "fast" ? "不重编码" : bitrateMbps + " Mbps"} · ${sizeHint}${longTip}）`;
  }
  $("ex-res").onchange = updateEst;
  $("ex-fps").onchange = updateEst;
  $("ex-mode").onchange = updateEst;
  $("ex-bitrate").oninput = updateEst;
  $("ex-from").oninput = updateEst;
  $("ex-to").oninput = updateEst;
  $("ex-cur").onclick = () => {
    $("ex-from").value = S.stepIndex + 1;
    $("ex-to").value = S.stepIndex + 1;
    updateEst();
  };
  $("ex-all").onclick = () => {
    $("ex-from").value = 1;
    $("ex-to").value = total;
    updateEst();
  };
  updateEst();

  let running = false;
  async function startExport() {
    if (running) return;
    running = true;
    const res = $("ex-res").value;
    const fps = parseInt($("ex-fps").value, 10);
    const bitrateMbps = getBitrate();
    const encodeMode = getMode();
    const range = getRange();
    if (S.state && S.state.settings) S.state.settings.export = { resolution: res, fps, bitrateMbps, encodeMode };
    const bar = $("ex-bar");
    const status = $("ex-status");
    const result = $("ex-result");
    if (status) status.textContent = "准备中…";
    try {
      if (status) status.textContent = `准备导出第 ${range.from}–${range.to} 步…`;
      const out = await exportMp4(S.project, { resolution: res, fps, bitrateMbps, encodeMode, range }, (p) => {
        let pct = 0.02;
        if (p.stage === "audio") pct = 0.05 + 0.3 * (p.pct || 0);
        else if (p.stage === "video") pct = 0.38 + 0.52 * (p.pct || 0);
        else if (p.stage === "upload") pct = 0.36;
        else if (p.stage === "mux") pct = 0.95;
        else if (p.stage === "done") pct = 1;
        if (bar) bar.style.width = Math.round(Math.min(1, Math.max(0, pct)) * 100) + "%";
        if (status) status.textContent = `${p.detail || p.stage || ""}${p.stage === "video" && p.total ? ` ${p.frame}/${p.total}` : ""}`;
      });
      if (status) status.textContent = "导出完成";
      if (bar) bar.style.width = "100%";
      if (result) {
        result.innerHTML = `
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px">
            <button class="small primary" id="ex-play">▶ 播放 MP4</button>
            <button class="small" id="ex-folder">打开所在文件夹</button>
            <a class="btn-link" href="${out.url}">下载 MP4</a>
            <span class="hint">${(out.size / 1024 / 1024).toFixed(1)} MB · ${(out.duration || 0).toFixed(1)}s · ${out.width}×${out.height}@${out.fps}${out.bit_rate ? " · " + (out.bit_rate / 1e6).toFixed(1) + " Mbps" : ""}</span>
          </div>
          <div class="hint">文件位置：${esc(out.file || "")}</div>`;
        const exportId = out.id || String(out.url || "").split("/").pop();
        const playBtn = result.querySelector("#ex-play");
        const folderBtn = result.querySelector("#ex-folder");
        if (playBtn) {
          playBtn.onclick = () => postJSON(`/api/export/play/${exportId}`, {})
            .then(() => setStatus("已用系统默认播放器打开 MP4"))
            .catch((e) => setStatus("打开失败：" + e.message));
        }
        if (folderBtn) {
          folderBtn.onclick = () => postJSON(`/api/export/reveal/${exportId}`, {})
            .then(() => setStatus("已在资源管理器打开导出文件所在位置"))
            .catch((e) => setStatus("打开失败：" + e.message));
        }
      }
      setStatus("MP4 导出完成：" + out.url);
      renderAll();
    } catch (e) {
      console.error(e);
      if (status) status.textContent = "导出失败：" + e.message;
      setStatus("导出失败：" + e.message);
    } finally {
      running = false;
    }
  }
}

/* ---------------- settings ---------------- */

function openSettings(firstRun) {
  const st = S.state || { settings: {} };
  const s = st.settings || {};
  const body = `
    <div class="hint">${firstRun ? "首次运行：请确认游戏目录（官方 PC 客户端根目录，含 Arknights_Data）。" : "修改游戏目录后请点击“重新索引”。"}</div>
    <div class="row"><label>游戏目录</label><input id="set-dir" style="flex:1" value="${escAttr(st.game_dir || "")}" placeholder="D:\\Hypergryph Launcher\\games\\Arknights"></div>
    <div class="row"><label>打字速度</label><input id="set-cps" type="number" step="1" min="5" max="120" value="${s.typewriter_cps ?? 30}"><span class="hint">字/秒</span></div>
    <div class="row"><label>打完停顿</label><input id="set-pause" type="number" step="0.1" min="0" max="10" value="${s.pause_base ?? 1.4}"><span class="hint">秒</span></div>
    <div class="row"><label>每字追加</label><input id="set-perchar" type="number" step="0.01" min="0" max="1" value="${s.pause_per_char ?? 0.03}"><span class="hint">秒/字（贴近游戏自动模式）</span></div>
    <div class="row"><label>BGM 切换淡变</label><input id="set-bgmswitch" type="number" step="0.1" min="0" max="6" value="${s.bgm_switch_fade ?? 1}"><span class="hint">秒；整首 BGM 切换时的交叉淡出/淡入（0 = 硬切，导出生效）</span></div>
    <div class="row"><label>BGM/循环SE渐变</label><input id="set-bgmfade" type="number" step="0.1" min="0" max="10" value="${s.bgm_crossfade ?? 1}"><span class="hint">秒；0 = 分段电平，不做渐变</span></div>
    <div class="row"><label>原生UI</label><label style="display:flex;gap:6px;align-items:center;font-size:12px;color:#9aa3b5"><input id="set-nativeui" type="checkbox" ${s.show_native_ui !== false ? "checked" : ""} style="width:auto"> 显示游戏原生 UI（顶栏图标 / 1X / 自动 / 跳过）</label></div>
    <div class="row"><button id="btn-reset-ui">恢复默认 UI</button><span class="hint">恢复内置原生 UI 与默认位置（保存后生效）</span></div>
    <div class="row"><button id="btn-reindex">重新索引素材</button><button id="btn-rebuild-names">重建名称库</button></div>
  `;
  showModal("设置", body, [
    { label: "关闭", onclick: closeModal },
    { label: "保存", cls: "primary", onclick: async () => {
        const dir = $("set-dir").value.trim();
        const settings = {
          typewriter_cps: parseFloat($("set-cps").value) || 30,
          pause_base: parseFloat($("set-pause").value) || 0,
          pause_per_char: parseFloat($("set-perchar").value) || 0,
          bgm_crossfade: Math.max(0, parseFloat($("set-bgmfade").value) || 0),
          bgm_switch_fade: Math.max(0, parseFloat($("set-bgmswitch").value) || 0),
          show_native_ui: $("set-nativeui").checked,
        };
        try {
          const resp = await postJSON("/api/config", { game_dir: dir, settings, reindex: true });
          if (resp && resp.settings) S.state = resp;
          await loadState();
          closeModal();
          renderAll();
          setStatus("设置已保存，素材索引已更新");
        } catch (e) {
          setStatus("保存设置失败：" + e.message);
        }
      } },
  ]);
  const resetUi = $("btn-reset-ui");
  if (resetUi) resetUi.onclick = () => {
    const cb = $("set-nativeui");
    if (cb) cb.checked = true;
    setStatus("已恢复默认 UI（点击保存生效）");
  };
  const reindex = $("btn-reindex");
  if (reindex) reindex.onclick = async () => {
    try {
      setStatus("正在重新索引…");
      await postJSON("/api/reindex", {});
      await loadState();
      closeModal();
      renderAll();
      setStatus(`重新索引完成：${S.catalog.length} 项素材`);
    } catch (e) {
      setStatus("索引失败：" + e.message);
    }
  };
  const rebuild = $("btn-rebuild-names");
  if (rebuild) rebuild.onclick = async () => {
    try {
      setStatus("正在重建名称库…");
      await postJSON("/api/rebuild-names", {});
      await loadState();
      closeModal();
      renderAll();
      setStatus("名称库已重建");
    } catch (e) {
      setStatus("名称库重建失败：" + e.message);
    }
  };
}

/* ---------------- modal helpers ---------------- */

function showModal(title, bodyHtml, buttons) {
  const root = $("modal-root");
  const mask = document.createElement("div");
  mask.className = "modal-mask";
  mask.innerHTML = `<div class="modal"><h3>${esc(title)}</h3><div class="m-body">${bodyHtml}</div><div class="m-foot"></div></div>`;
  const foot = mask.querySelector(".m-foot");
  for (const b of buttons || []) {
    const btn = document.createElement("button");
    btn.textContent = b.label;
    if (b.cls) btn.className = b.cls;
    btn.onclick = b.onclick;
    foot.appendChild(btn);
  }
  root.appendChild(mask);
  return mask;
}

function closeModal() {
  $("modal-root").innerHTML = "";
}

window.addEventListener("DOMContentLoaded", init);

function esc(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escAttr(s) { return esc(s).replace(/"/g, "&quot;"); }
