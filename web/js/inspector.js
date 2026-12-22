import { S, UI, curStep, findItem, operatorName, ensurePortraitData, portraitDataSync, setFirstPersonName } from "./state.js";
import { thumbUrl } from "./api.js";
import { syncBgm, stopBgm, playSe, syncSeLoops, stopSe, stopAllSe } from "./audio.js";
import { animationPresets } from "./richtext.js";
import { showModal, closeModal, escapeHtml as esc } from "./modal.js";
import { postJSON } from "./api.js";
import { applyPreset, presetsForMode } from "./presets.js";

const SLOTS = [["left", "左"], ["center", "中"], ["right", "右"], ["custom", "自定义"]];
const TRANSITIONS = [["cut", "硬切"], ["fade", "淡入淡出"], ["black", "黑屏"], ["flash", "白闪"]];

export function renderInspector() {
  const body = document.getElementById("insp-body");
  if (!body) return;
  const step = curStep();
  if (!step) {
    body.innerHTML = `<div class="empty">没有步骤</div>`;
    return;
  }
  body.innerHTML = "";

  // background / cg
  const picSec = section("画面", []);
  const picBody = picSec.querySelector(".sec-body");
  picBody.appendChild(rowAsset("背景", step.bg, () => { step.bg = null; UI.refresh(); }));
  if (step.bg && S.uiMode === "advanced") picBody.appendChild(animRow("背景动画", step.bgAnim, "bg", (a) => { step.bgAnim = a; }));
  picBody.appendChild(rowAsset("CG/插图", step.cg, () => { step.cg = null; UI.refresh(); }));
  if (step.cg && S.uiMode === "advanced") picBody.appendChild(animRow("插图动画", step.cgAnim, "cg", (a) => { step.cgAnim = a; }));
  body.appendChild(picSec);

  // portraits
  const pSec = section("立绘", []);
  if (!step.portraits.length) {
    pSec.querySelector(".sec-body").innerHTML = `<div class="empty">从左侧“剧情立绘”添加角色</div>`;
  } else {
    orderedPortraits(step).forEach((p, idx) => {
      pSec.querySelector(".sec-body").appendChild(portraitEditor(step, p, idx));
    });
  }
  pSec.querySelector(".sec-body").appendChild(speakerRow(step));
  body.appendChild(pSec);
  body.appendChild(interludeSection(step));
  body.appendChild(presetSection(step));

  // transition
  const tSec = section("转场", []);
  const tbody = tSec.querySelector(".sec-body");
  const select = document.createElement("select");
  for (const [v, label] of TRANSITIONS) {
    const o = document.createElement("option");
    o.value = v; o.textContent = label;
    if ((step.transition && step.transition.type) === v) o.selected = true;
    select.appendChild(o);
  }
  select.onchange = () => {
    step.transition = { type: select.value, duration: select.value === "cut" ? 0 : 0.5 };
    UI.refresh();
  };
  tbody.appendChild(select);
  body.appendChild(tSec);

  // audio
  const aSec = section("音频", []);
  const abody = aSec.querySelector(".sec-body");
  const bgm = step.audio && step.audio.bgm;
  const bgmRow = document.createElement("div");
  bgmRow.className = "row";
  bgmRow.innerHTML = `<label>BGM</label><span style="flex:1;font-size:12px;white-space:normal;overflow-wrap:anywhere;word-break:break-word;line-height:1.4;min-width:40px">${escapeHtml(bgm ? (bgm.display || bgm.logical) : "未设置")}</span>`;
  if (bgm) {
    const playBtn = document.createElement("button");
    playBtn.className = "small";
    playBtn.textContent = "试听";
    playBtn.onclick = () => syncBgm(bgm, step.audio.bgmVolume != null ? step.audio.bgmVolume : 1);
    bgmRow.appendChild(playBtn);
    const stopBtn = document.createElement("button");
    stopBtn.className = "small";
    stopBtn.textContent = "停止";
    stopBtn.onclick = () => stopBgm();
    bgmRow.appendChild(stopBtn);
    const clearBtn = document.createElement("button");
    clearBtn.className = "small";
    clearBtn.textContent = "清除";
    clearBtn.onclick = () => { step.audio.bgm = null; stopBgm(); UI.refresh(); };
    bgmRow.appendChild(clearBtn);
  }
  abody.appendChild(bgmRow);

  const se = (step.audio && step.audio.se) || [];
  if (se.length) {
    const seWrap = document.createElement("div");
    seWrap.style.cssText = "display:flex;flex-direction:column;gap:4px";
    se.forEach((s, i) => {
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML = `<span style="flex:1;font-size:12px;color:#9aa3b5;white-space:normal;overflow-wrap:anywhere;word-break:break-word;line-height:1.4;min-width:40px">${escapeHtml(s.clip)}</span>`;
      const loopLabel = document.createElement("label");
      loopLabel.style.cssText = "display:flex;align-items:center;gap:3px;font-size:11px;color:#9aa3b5";
      loopLabel.innerHTML = `<input type="checkbox" style="width:auto" ${s.loop ? "checked" : ""}>循环`;
      loopLabel.querySelector("input").onchange = (e) => {
        s.loop = e.target.checked;
        const fade = S.state && S.state.settings && S.state.settings.bgm_crossfade != null
          ? S.state.settings.bgm_crossfade : 1;
        syncSeLoops(step.audio.se, step.audio.seVolume != null ? step.audio.seVolume : 1, fade);
        UI.refresh();
      };
      const tryBtn = document.createElement("button");
      tryBtn.className = "small";
      tryBtn.textContent = "试听";
      tryBtn.onclick = () => playSe(s.id, s.clip, step.audio.seVolume != null ? step.audio.seVolume : 1);
      const stopBtn = document.createElement("button");
      stopBtn.className = "small";
      stopBtn.textContent = "停止";
      stopBtn.title = "立即停止这条 SE（循环和单次都会停）";
      stopBtn.onclick = () => {
        stopSe(s.id, s.clip);
        UI.status(`已停止 SE：${s.clip}`);
      };
      const delBtn = document.createElement("button");
      delBtn.className = "small danger";
      delBtn.textContent = "×";
      delBtn.onclick = () => {
        step.audio.se.splice(i, 1);
        UI.refresh();
      };
      row.appendChild(loopLabel);
      row.appendChild(tryBtn);
      row.appendChild(stopBtn);
      row.appendChild(delBtn);
      seWrap.appendChild(row);
    });
    const stopAll = document.createElement("button");
    stopAll.className = "small";
    stopAll.textContent = "停止全部 SE";
    stopAll.onclick = () => {
      stopAllSe();
      UI.status("已停止当前所有 SE");
    };
    abody.appendChild(seWrap);
    abody.appendChild(stopAll);
  } else {
    const hint = document.createElement("div");
    hint.className = "empty";
    hint.textContent = "在左侧“音频”面板添加 SE/语音";
    abody.appendChild(hint);
  }
  body.appendChild(aSec);
}

function addInterlude(step) {
  const source = step.portraits.find((p) => p.key === step.dialog.speaker) || step.portraits[0] || null;
  step.interlude = {
    assetId: source ? source.assetId : null,
    groupIndex: source ? source.groupIndex || 0 : 0,
    faceIndex: source ? source.faceIndex || 0 : 0,
    side: "right",
    width: 260,
    height: 440,
    offsetX: 390,
    offsetY: 20,
    fadeMs: 650,
    alpha: 0.94,
    dimOthers: true,
    enter: true,
  };
}

function cutinDefaults(assetId, groupIndex = 0, faceIndex = 0) {
  return {
    assetId: assetId || null,
    groupIndex,
    faceIndex,
    side: "right",
    width: 200,
    offsetX: 380,
    imgScale: 1.0,
    imgOffsetX: 40,
    imgOffsetY: 100,
    fadeMs: 550,
    enter: true,
  };
}

function addCutin(step) {
  const source = step.portraits.find((p) => p.key === step.dialog.speaker) || step.portraits[0] || null;
  step.cutin = cutinDefaults(
    source ? source.assetId : null,
    source ? source.groupIndex || 0 : 0,
    source ? source.faceIndex || 0 : 0,
  );
}

function appendPoseFaceControls(step, target, body) {
  const assetId = target.assetId;
  if (!assetId) return;
  const data = portraitDataSync(assetId);
  if (!data) {
    const loading = document.createElement("div");
    loading.className = "empty";
    loading.textContent = "正在解析姿态与表情…";
    body.appendChild(loading);
    ensurePortraitData(assetId).then(() => UI.refresh()).catch(() => {});
    return;
  }
  const groups = data.groups || [];
  if (!groups.length) return;
  let gi = target.groupIndex || 0;
  if (gi < 0 || gi >= groups.length) gi = 0;
  const g = groups[gi] || groups[0];

  const poseRow = document.createElement("div");
  poseRow.className = "row";
  poseRow.innerHTML = `<label>姿态</label>`;
  const poseSel = document.createElement("select");
  groups.forEach((grp, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `姿态 ${i + 1}`;
    if (gi === i) o.selected = true;
    poseSel.appendChild(o);
  });
  poseSel.onchange = () => {
    target.groupIndex = parseInt(poseSel.value, 10) || 0;
    const ng = groups[target.groupIndex] || groups[0];
    if (!ng || (target.faceIndex || 0) > (ng.faces || []).length) target.faceIndex = 0;
    UI.refresh();
  };
  poseRow.appendChild(poseSel);
  body.appendChild(poseRow);

  const faceRow = document.createElement("div");
  faceRow.className = "row";
  faceRow.innerHTML = `<label>表情</label>`;
  const faceSel = document.createElement("select");
  const opt0 = document.createElement("option");
  opt0.value = "0";
  opt0.textContent = "默认（原图）";
  faceSel.appendChild(opt0);
  const emoMap = (data.emotions && (data.emotions[String(gi)] || data.emotions[gi])) || {};
  (g.faces || []).forEach((f, i) => {
    const o = document.createElement("option");
    o.value = String(i + 1);
    o.textContent = emoMap[f.name] || `表情 ${i + 1}`;
    if (target.faceIndex === i + 1) o.selected = true;
    faceSel.appendChild(o);
  });
  faceSel.title = "表情名称来自上游 13 核心情绪标注；未标注的保留编号";
  faceSel.onchange = () => {
    target.faceIndex = parseInt(faceSel.value, 10) || 0;
    UI.refresh();
  };
  faceRow.appendChild(faceSel);
  body.appendChild(faceRow);
}

function openCutinPicker(step) {
  const body = `
    <div class="hint">从剧情立绘素材库选择人物；不需要主舞台先放人。当前共 ${S.catalog.filter((i) => i.cat === "portrait").length} 个立绘。</div>
    <div class="row"><label>搜索</label><input id="cp-q" placeholder="角色名 / 内部名 / 英文名" style="flex:1"></div>
    <div id="cp-list" style="display:flex;flex-direction:column;gap:6px;max-height:52vh;overflow:auto"></div>
  `;
  const mask = showModal("选择单侧特写人物", body, [{ label: "取消", onclick: closeModal }]);
  const q = mask.querySelector("#cp-q");
  const list = mask.querySelector("#cp-list");
  const render = () => {
    const s = (q.value || "").trim().toLowerCase();
    let items = S.catalog.filter((i) => i.cat === "portrait");
    if (s) {
      items = items.filter((i) =>
        (i.display || "").toLowerCase().includes(s)
        || (i.operator || "").toLowerCase().includes(s)
        || (i.logical || "").toLowerCase().includes(s));
    }
    items.sort((a, b) => String(a.display || "").localeCompare(String(b.display || ""), "zh-CN"));
    list.innerHTML = "";
    if (!items.length) {
      list.innerHTML = `<div class="empty">没有匹配的剧情立绘</div>`;
      return;
    }
    for (const it of items.slice(0, 80)) {
      const row = document.createElement("button");
      row.className = "small";
      row.style.cssText = "display:flex;align-items:center;gap:8px;text-align:left;width:100%;justify-content:flex-start";
      row.innerHTML = `<img src="/api/thumb/${encodeURIComponent(it.id)}" style="width:42px;height:42px;object-fit:cover;border-radius:4px;background:#0a0b0d" loading="lazy">
        <span style="flex:1"><b>${esc(it.operator || it.display || "立绘")}</b><br><span class="hint">${esc(it.display || it.logical || "")}</span></span>`;
      row.onclick = () => {
        const base = step.cutin || cutinDefaults(it.id);
        step.cutin = {
          ...cutinDefaults(it.id, 0, 0),
          ...base,
          assetId: it.id,
          groupIndex: 0,
          faceIndex: 0,
          enter: true,
        };
        closeModal();
        UI.refresh();
      };
      list.appendChild(row);
    }
    if (items.length > 80) {
      const more = document.createElement("div");
      more.className = "hint";
      more.textContent = `只显示前 80 个，输入关键词继续筛选`;
      list.appendChild(more);
    }
  };
  q.addEventListener("input", render);
  render();
}

function appendCutinControls(step, body) {
  const head = document.createElement("div");
  head.className = "lib-sub";
  head.style.marginTop = "8px";
  head.innerHTML = "<span>单侧特写条</span>";
  body.appendChild(head);
  if (!step.cutin) {
    const hint = document.createElement("div");
    hint.className = "empty";
    hint.textContent = "窄幅单侧人物特写，可单独调位置/尺寸；不需要主舞台先放人";
    const btn = document.createElement("button");
    btn.className = "small";
    btn.textContent = "＋ 添加单侧特写";
    btn.onclick = () => {
      if (step.portraits.length) {
        addCutin(step);
        UI.refresh();
      } else {
        openCutinPicker(step);
      }
    };
    const pick = document.createElement("button");
    pick.className = "small";
    pick.textContent = "从素材库选人…";
    pick.onclick = () => openCutinPicker(step);
    const row = document.createElement("div");
    row.className = "row";
    row.style.flexWrap = "wrap";
    row.appendChild(btn);
    row.appendChild(pick);
    body.appendChild(hint);
    body.appendChild(row);
    return;
  }
  const c = step.cutin;
  const assetRow = document.createElement("div");
  assetRow.className = "row";
  assetRow.innerHTML = `<label>画面</label>`;
  const sel = document.createElement("select");
  const seen = new Set();
  for (const p of step.portraits) {
    if (seen.has(p.assetId)) continue;
    seen.add(p.assetId);
    const it = findItem(p.assetId);
    const o = document.createElement("option");
    o.value = p.assetId;
    o.textContent = it ? (it.operator || it.display) : "立绘";
    if (c.assetId === p.assetId) o.selected = true;
    sel.appendChild(o);
  }
  if (c.assetId && !seen.has(c.assetId)) {
    const it = findItem(c.assetId);
    const o = document.createElement("option");
    o.value = c.assetId;
    o.textContent = (it ? it.operator || it.display : "当前特写") + "（特写）";
    o.selected = true;
    sel.appendChild(o);
  }
  if (!sel.options.length) {
    const o = document.createElement("option");
    o.value = "";
    o.textContent = "先在左侧加入角色";
    sel.appendChild(o);
  }
  sel.onchange = () => {
    const nextId = sel.value || null;
    if (nextId !== c.assetId) {
      c.groupIndex = 0;
      c.faceIndex = 0;
    }
    c.assetId = nextId;
    c.enter = true;
    UI.refresh();
  };
  assetRow.appendChild(sel);
  const swap = document.createElement("button");
  swap.className = "small";
  swap.textContent = "换人…";
  swap.onclick = () => openCutinPicker(step);
  assetRow.appendChild(swap);
  body.appendChild(assetRow);
  appendPoseFaceControls(step, c, body);

  const sideRow = document.createElement("div");
  sideRow.className = "row";
  sideRow.innerHTML = `<label>方向</label>`;
  const sideSel = document.createElement("select");
  for (const [v, label] of [["left", "左侧"], ["right", "右侧"]]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = label;
    if ((c.side || "right") === v) o.selected = true;
    sideSel.appendChild(o);
  }
  sideSel.onchange = () => {
    c.side = sideSel.value;
    c.offsetX = c.side === "left" ? -380 : 380;
    c.enter = true;
    UI.refresh();
  };
  sideRow.appendChild(sideSel);
  body.appendChild(sideRow);

  const stripRow = document.createElement("div");
  stripRow.className = "row";
  stripRow.innerHTML = `<label>条距</label>`;
  const stripIn = document.createElement("input");
  stripIn.type = "number"; stripIn.min = "0"; stripIn.max = "640"; stripIn.step = "10";
  stripIn.value = String(Math.abs(c.offsetX != null ? c.offsetX : 380));
  stripIn.style.width = "62px";
  stripIn.title = "特写条距画面中心的距离";
  stripIn.oninput = () => {
    const v = Math.max(0, parseInt(stripIn.value, 10) || 0);
    c.offsetX = (c.side === "left" ? -1 : 1) * v;
    c.enter = true;
    UI.stage();
  };
  stripRow.appendChild(stripIn);
  stripRow.appendChild(document.createTextNode(" px"));
  body.appendChild(stripRow);

  const sizeRow = document.createElement("div");
  sizeRow.className = "row";
  sizeRow.style.flexWrap = "wrap";
  sizeRow.innerHTML = `<label>条宽</label>`;
  const widthIn = document.createElement("input");
  widthIn.type = "number"; widthIn.min = "40"; widthIn.max = "600"; widthIn.step = "10";
  widthIn.value = String(c.width || 200);
  widthIn.style.width = "62px";
  widthIn.oninput = () => { c.width = Math.max(40, parseInt(widthIn.value, 10) || 200); c.enter = true; UI.stage(); };
  sizeRow.appendChild(widthIn);
  body.appendChild(sizeRow);

  // 与主舞台立绘一致的「缩放」滑块（沿用已有 imgScale 字段，旧工程无需迁移）。
  const cutinScaleRow = document.createElement("div");
  cutinScaleRow.className = "row";
  cutinScaleRow.innerHTML = `<label>缩放</label>`;
  const cutinScale = document.createElement("input");
  cutinScale.type = "range"; cutinScale.min = "0.3"; cutinScale.max = "1.6"; cutinScale.step = "0.01";
  cutinScale.value = String(c.imgScale != null ? c.imgScale : 1.0);
  cutinScale.title = "特写条内立绘的缩放（同主舞台立绘的缩放）；1.00 = 100%";
  const cutinScaleVal = document.createElement("span");
  cutinScaleVal.style.cssText = "font-size:12px;color:#8b93a3;width:38px";
  cutinScaleVal.textContent = `${Math.round((Number(c.imgScale) || 1) * 100)}%`;
  cutinScale.oninput = () => {
    c.imgScale = Math.min(1.6, Math.max(0.3, parseFloat(cutinScale.value) || 1.0));
    cutinScaleVal.textContent = `${Math.round(c.imgScale * 100)}%`;
    c.enter = true;
    UI.stage();
  };
  cutinScaleRow.appendChild(cutinScale);
  cutinScaleRow.appendChild(cutinScaleVal);
  body.appendChild(cutinScaleRow);

  const posRow = document.createElement("div");
  posRow.className = "row";
  posRow.style.flexWrap = "wrap";
  posRow.innerHTML = `<label>图片位置</label>`;
  const mkNum = (value, min, max, onChange, title) => {
    const inp = document.createElement("input");
    inp.type = "number"; inp.min = String(min); inp.max = String(max); inp.step = "10";
    inp.value = String(value);
    inp.style.width = "62px";
    inp.title = title || "";
    inp.oninput = () => { onChange(parseInt(inp.value, 10) || 0); c.enter = true; UI.stage(); };
    return inp;
  };
  posRow.appendChild(mkNum(c.imgOffsetX != null ? c.imgOffsetX : 40, -400, 400,
    (v) => { c.imgOffsetX = v; }, "图片水平位移（正数向右）"));
  posRow.appendChild(document.createTextNode(" → "));
  posRow.appendChild(mkNum(c.imgOffsetY != null ? c.imgOffsetY : 100, -100, 600,
    (v) => { c.imgOffsetY = v; }, "图片垂直位移（正数向下）"));
  body.appendChild(posRow);

  const fadeRow = document.createElement("div");
  fadeRow.className = "row";
  fadeRow.innerHTML = `<label>展开</label>`;
  const fadeIn = document.createElement("input");
  fadeIn.type = "number"; fadeIn.min = "0"; fadeIn.max = "3000"; fadeIn.step = "50";
  fadeIn.value = String(c.fadeMs != null ? c.fadeMs : 550);
  fadeIn.style.width = "72px";
  fadeIn.oninput = () => { c.fadeMs = Math.max(0, parseInt(fadeIn.value, 10) || 0); c.enter = true; UI.stage(); };
  fadeRow.appendChild(fadeIn);
  fadeRow.appendChild(document.createTextNode(" ms"));
  body.appendChild(fadeRow);

  const actions = document.createElement("div");
  actions.className = "row";
  const replay = document.createElement("button");
  replay.className = "small";
  replay.textContent = "重播展开";
  replay.onclick = () => { c.enter = true; UI.previewAnim("cutin", { duration: Math.max(0.05, (c.fadeMs || 0) / 1000), keys: [] }); UI.stage(); };
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "移除";
  del.onclick = () => { step.cutin = null; UI.refresh(); };
  actions.appendChild(replay);
  actions.appendChild(del);
  body.appendChild(actions);
}

function interludeSection(step) {
  const sec = section("远程通讯 / 单侧特写", []);
  const body = sec.querySelector(".sec-body");
  if (!step.interlude) {
    const hint = document.createElement("div");
    hint.className = "empty";
    hint.textContent = "画中画通讯窗：立绘自水平细线纵向展开，左右分屏，压暗现场";
    const btn = document.createElement("button");
    btn.className = "small";
    btn.textContent = "＋ 接通远程通讯";
    btn.onclick = () => { addInterlude(step); UI.refresh(); };
    body.appendChild(hint);
    body.appendChild(btn);
    appendCutinControls(step, body);
    return sec;
  }
  const il = step.interlude;
  const assetRow = document.createElement("div");
  assetRow.className = "row";
  assetRow.innerHTML = `<label>画面</label>`;
  const sel = document.createElement("select");
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "无画面（仅终端框）";
  sel.appendChild(none);
  const seenAssets = new Set();
  for (const p of step.portraits) {
    if (seenAssets.has(p.assetId)) continue;
    seenAssets.add(p.assetId);
    const it = findItem(p.assetId);
    const o = document.createElement("option");
    o.value = p.assetId;
    o.textContent = (it ? it.operator || it.display : "立绘");
    if (il.assetId === p.assetId) o.selected = true;
    sel.appendChild(o);
  }
  // imported comm window may show a character who is not on stage
  if (il.assetId && !seenAssets.has(il.assetId)) {
    const it = findItem(il.assetId);
    const o = document.createElement("option");
    o.value = il.assetId;
    o.textContent = (it ? it.operator || it.display : "当前通讯画面") + "（通讯画面）";
    o.selected = true;
    sel.appendChild(o);
  }
  sel.onchange = () => {
    const nextId = sel.value || null;
    if (nextId !== il.assetId) {
      il.groupIndex = 0;
      il.faceIndex = 0;
    }
    il.assetId = nextId;
    il.enter = true;
    UI.refresh();
  };
  assetRow.appendChild(sel);
  body.appendChild(assetRow);
  appendPoseFaceControls(step, il, body);

  const sideRow = document.createElement("div");
  sideRow.className = "row";
  sideRow.innerHTML = `<label>方向</label>`;
  const sideSel = document.createElement("select");
  for (const [v, label] of [["left", "左侧"], ["right", "右侧"]]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = label;
    if ((il.side || "right") === v) o.selected = true;
    sideSel.appendChild(o);
  }
  sideSel.onchange = () => {
    il.side = sideSel.value;
    il.offsetX = il.side === "left" ? -390 : 390;
    il.enter = true;
    UI.refresh();
  };
  sideRow.appendChild(sideSel);
  body.appendChild(sideRow);

  const sizeRow = document.createElement("div");
  sizeRow.className = "row";
  sizeRow.style.flexWrap = "wrap";
  sizeRow.innerHTML = `<label>尺寸</label>`;
  const widthIn = document.createElement("input");
  widthIn.type = "number"; widthIn.min = "120"; widthIn.max = "600"; widthIn.step = "10";
  widthIn.value = String(il.width || 260);
  widthIn.title = "宽（1280 基准）";
  widthIn.style.width = "62px";
  widthIn.oninput = () => { il.width = Math.max(80, parseInt(widthIn.value, 10) || 260); il.enter = true; UI.stage(); };
  const heightIn = document.createElement("input");
  heightIn.type = "number"; heightIn.min = "200"; heightIn.max = "720"; heightIn.step = "10";
  heightIn.value = String(il.height || 440);
  heightIn.title = "高（1280 基准）";
  heightIn.style.width = "62px";
  heightIn.oninput = () => { il.height = Math.max(120, parseInt(heightIn.value, 10) || 440); il.enter = true; UI.stage(); };
  sizeRow.appendChild(widthIn);
  sizeRow.appendChild(document.createTextNode(" × "));
  sizeRow.appendChild(heightIn);
  body.appendChild(sizeRow);

  const fadeRow = document.createElement("div");
  fadeRow.className = "row";
  fadeRow.innerHTML = `<label>展开</label>`;
  const fadeIn = document.createElement("input");
  fadeIn.type = "number"; fadeIn.min = "0"; fadeIn.max = "3000"; fadeIn.step = "50";
  fadeIn.value = String(il.fadeMs != null ? il.fadeMs : 650);
  fadeIn.style.width = "72px";
  fadeIn.oninput = () => { il.fadeMs = Math.max(0, parseInt(fadeIn.value, 10) || 0); il.enter = true; UI.stage(); };
  fadeRow.appendChild(fadeIn);
  fadeRow.appendChild(document.createTextNode(" ms（播放时点击锁定）"));
  body.appendChild(fadeRow);

  const dimRow = document.createElement("label");
  dimRow.className = "row";
  dimRow.style.cssText = "cursor:pointer;color:#9aa3b5;font-size:12px";
  dimRow.innerHTML = `<input type="checkbox" ${il.dimOthers !== false ? "checked" : ""} style="width:auto"> 压暗现场立绘`;
  dimRow.querySelector("input").onchange = (e) => { il.dimOthers = e.target.checked; UI.stage(); };
  body.appendChild(dimRow);

  const actions = document.createElement("div");
  actions.className = "row";
  const replay = document.createElement("button");
  replay.className = "small";
  replay.textContent = "重播展开";
  replay.onclick = () => { il.enter = true; UI.previewAnim("il", { duration: Math.max(0.05, (il.fadeMs || 0) / 1000), keys: [] }); UI.stage(); };
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "挂断";
  del.onclick = () => { step.interlude = null; UI.refresh(); };
  actions.appendChild(replay);
  actions.appendChild(del);
  body.appendChild(actions);
  appendCutinControls(step, body);
  return sec;
}

function presetSection(step) {
  const sec = section("演出 / 镜头", []);
  const body = sec.querySelector(".sec-body");

  const modeRow = document.createElement("div");
  modeRow.className = "row";
  modeRow.style.gap = "4px";
  modeRow.innerHTML = `<label>模式</label>`;
  const normalBtn = document.createElement("button");
  normalBtn.className = "small" + (S.uiMode !== "advanced" ? " primary" : "");
  normalBtn.textContent = "普通";
  normalBtn.onclick = () => setEditorMode("normal");
  const advBtn = document.createElement("button");
  advBtn.className = "small" + (S.uiMode === "advanced" ? " primary" : "");
  advBtn.textContent = "高级";
  advBtn.onclick = () => setEditorMode("advanced");
  modeRow.appendChild(normalBtn);
  modeRow.appendChild(advBtn);
  body.appendChild(modeRow);

  if (!step.portraits.length) {
    const hint = document.createElement("div");
    hint.className = "empty";
    hint.textContent = "需要立绘的动作预设，先在左侧“剧情立绘”加入角色";
    body.appendChild(hint);
  } else {
    const targetRow = document.createElement("div");
    targetRow.className = "row";
    targetRow.innerHTML = `<label>作用立绘</label>`;
    const sel = document.createElement("select");
    if (!S.presetTarget || !step.portraits.some((p) => p.key === S.presetTarget)) {
      S.presetTarget = (step.dialog.speaker && step.portraits.some((p) => p.key === step.dialog.speaker))
        ? step.dialog.speaker
        : step.portraits[0].key;
    }
    step.portraits.forEach((p, i) => {
      const item = findItem(p.assetId);
      const o = document.createElement("option");
      o.value = p.key;
      o.textContent = `${item ? item.operator || item.display : "立绘"} #${i + 1}`;
      if (p.key === S.presetTarget) o.selected = true;
      sel.appendChild(o);
    });
    sel.onchange = () => { S.presetTarget = sel.value; };
    targetRow.appendChild(sel);
    body.appendChild(targetRow);
  }

  // 地点报幕：插入后直接在本步画面上编辑上下两行（与「人名/正文」一致的画布内编辑）。
  const locRow = document.createElement("div");
  locRow.className = "row";
  locRow.innerHTML = `<label>地点报幕</label>`;
  const locBtn = document.createElement("button");
  locBtn.className = "small" + (step.location && step.location.title ? " primary" : "");
  locBtn.textContent = step.location ? "编辑地点文字…" : "＋ 地点报幕";
  locBtn.title = "插入游戏原版左下角地点/时间报幕，直接在画面上编辑上下两行文字";
  locBtn.onclick = () => {
    if (!step.location) {
      step.location = { title: "新地点", subtitle: "" };
      UI.refresh();
      UI.status("已插入地点报幕：点击画面上的文字即可修改");
    } else {
      UI.refresh();
    }
    if (UI.focusLocationTitle) UI.focusLocationTitle();
  };
  locRow.appendChild(locBtn);
  if (step.location) {
    const rm = document.createElement("button");
    rm.className = "small danger";
    rm.textContent = "移除";
    rm.onclick = () => {
      step.location = null;
      if (UI.refresh) UI.refresh();
    };
    locRow.appendChild(rm);
  }
  body.appendChild(locRow);

  const grid = document.createElement("div");
  grid.className = "row";
  grid.style.cssText = "flex-wrap:wrap;gap:4px;align-items:flex-start";
  for (const preset of presetsForMode(S.uiMode)) {
    const btn = document.createElement("button");
    btn.className = "small";
    btn.textContent = preset.name;
    btn.title = `${preset.description}${preset.mode === "advanced" ? "（高级）" : ""}`;
    btn.onclick = () => openPresetModal(step, preset);
    grid.appendChild(btn);
  }
  body.appendChild(grid);

  const quickRow = document.createElement("div");
  quickRow.className = "row";
  quickRow.style.flexWrap = "wrap";
  quickRow.innerHTML = `<label>快捷</label>`;
  const shakeBtn = document.createElement("button");
  shakeBtn.className = "small";
  shakeBtn.textContent = "＋ 全屏震动";
  shakeBtn.onclick = () => {
    step.effects = step.effects || [];
    step.effects.push({ type: "shake", duration: 0.45, intensity: 7 });
    UI.refresh();
  };
  const flashBtn = document.createElement("button");
  flashBtn.className = "small";
  flashBtn.textContent = "＋ 闪白";
  flashBtn.onclick = () => {
    step.effects = step.effects || [];
    step.effects.push({ type: "flash", duration: 0.3, color: "#ffffff" });
    UI.refresh();
  };
  const bgFxSel = document.createElement("select");
  bgFxSel.style.width = "108px";
  bgFxSel.innerHTML = `<option value="">＋ 环境粒子…</option>
    <option value="rain">下雨 (rain)</option>
    <option value="snow">飘雪 (snow)</option>
    <option value="snowstorm">暴风雪 (blizzard)</option>
    <option value="embers">火星余烬 (embers)</option>
    <option value="smoke">薄雾烟尘 (smoke)</option>
    <option value="dust">浮尘沙尘 (dust)</option>
    <option value="sparkles">星光浮光 (sparkles)</option>`;
  bgFxSel.onchange = () => {
    const val = bgFxSel.value;
    if (!val) return;
    const map = {
      rain: { archetype: "rain", variant: "rain" },
      snow: { archetype: "snow", variant: "light" },
      snowstorm: { archetype: "snow", variant: "heavy" },
      embers: { archetype: "embers", variant: "fire" },
      smoke: { archetype: "smoke", variant: "light" },
      dust: { archetype: "dust", variant: "dust" },
      sparkles: { archetype: "sparkle", variant: "starlight" },
    };
    const spec = map[val];
    if (spec) {
      step.bgEffects = step.bgEffects || [];
      step.bgEffects = step.bgEffects.filter((b) => b.name !== val);
      step.bgEffects.push({ name: val, archetype: spec.archetype, variant: spec.variant, layer: 1, x: 0, y: 0 });
      UI.refresh();
    }
    bgFxSel.value = "";
  };
  quickRow.appendChild(shakeBtn);
  quickRow.appendChild(flashBtn);
  quickRow.appendChild(bgFxSel);
  body.appendChild(quickRow);

  const active = [];
  for (const fx of step.effects || []) {
    const label = fx.type === "shake" ? `震动 ${fx.duration}s / 强度${fx.intensity}`
      : fx.type === "flash" ? `闪白 ${fx.duration}s`
        : fx.type === "emoji" ? `情绪符号 ${fx.kind || ""}`
          : fx.type === "particle" ? `瞬时粒子 ${fx.name || fx.archetype}`
            : fx.type === "glitch" ? "信号干扰" : fx.type;
    active.push([label, () => { step.effects = step.effects.filter((x) => x !== fx); UI.refresh(); }]);
  }
  for (const bgfx of step.bgEffects || []) {
    active.push([`环境粒子 ${bgfx.name || bgfx.archetype}`, () => {
      step.bgEffects = (step.bgEffects || []).filter((x) => x !== bgfx);
      UI.refresh();
    }]);
  }
  for (const ov of step.overlays || []) {
    if (ov.type === "grayscale") active.push(["回忆灰度", () => removeOverlayRow(step, ov)]);
    else if (ov.type === "tint") active.push([`环境染色 ${ov.color || ""}`, () => removeOverlayRow(step, ov)]);
    else if (ov.type === "bars") active.push([`${(ov.side || "h") === "v" ? "左右" : "上下"}遮幅`, () => removeOverlayRow(step, ov)]);
    else if (ov.type === "lightray") active.push([`光束 ${ov.style || ""}`, () => removeOverlayRow(step, ov)]);
    else if (ov.type === "speedline") active.push(["速度线", () => removeOverlayRow(step, ov)]);
    else if (ov.type === "diagonal") active.push([`斜切幕 ${ov.corner || ""}`, () => removeOverlayRow(step, ov)]);
    else if (ov.type === "eyelid") active.push(["眼睑遮罩", () => removeOverlayRow(step, ov)]);
    else if (ov.type === "mindshock") active.push([`精神冲击 ${ov.mode || ""}`, () => removeOverlayRow(step, ov)]);
  }
  if (step.subtitle) active.push(["字幕卡", () => { step.subtitle = null; UI.refresh(); }]);
  if (step.sticker) active.push(["浮字", () => { step.sticker = null; UI.refresh(); }]);
  if (step.location && step.location.title) active.push([`地点 ${step.location.title}`, () => { step.location = null; UI.refresh(); }]);
  if (step.hideDialog) active.push(["隐藏对话框", () => { step.hideDialog = false; UI.refresh(); }]);
  if ((step.cameraZoom || 1) !== 1) active.push([`镜头 ${Math.round(step.cameraZoom * 100)}%`, () => { step.cameraZoom = 1; step.cameraZoomFrom = 1; step.cameraZoomFade = 0; step.cameraZoomEnter = false; UI.refresh(); }]);
  if (step.cutin) active.push(["单侧特写条", () => { step.cutin = null; UI.refresh(); }]);
  if (step.rumble) active.push([`持续震动 ${step.rumble}`, () => { step.rumble = 0; UI.refresh(); }]);
  if (step.bgBlur) active.push([`背景虚化 ${step.bgBlur}`, () => { step.bgBlur = 0; UI.refresh(); }]);
  if (step.audio && step.audio.bgmVolume != null && step.audio.bgmVolume !== 1) active.push([`BGM ${Math.round(step.audio.bgmVolume * 100)}%`, () => { step.audio.bgmVolume = 1; UI.refresh(); }]);
  if (active.length) {
    const head = document.createElement("div");
    head.className = "lib-sub";
    head.innerHTML = "<span>当前演出状态</span>";
    body.appendChild(head);
    for (const [label, remove] of active) {
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML = `<span style="flex:1;font-size:12px;color:#9aa3b5">${esc(label)}</span>`;
      const btn = document.createElement("button");
      btn.className = "small danger";
      btn.textContent = "移除";
      btn.onclick = remove;
      row.appendChild(btn);
      body.appendChild(row);
    }
    if (S.uiMode === "advanced") {
      const clear = document.createElement("button");
      clear.className = "small danger";
      clear.textContent = "清除本步全部演出";
      clear.onclick = () => {
        step.overlays = [];
        step.cameraZoom = 1;
        step.cameraZoomFrom = 1;
        step.cameraZoomFade = 0;
        step.cameraZoomEnter = false;
        step.rumble = 0;
        step.bgBlur = 0;
        step.cutin = null;
        step.effects = [];
        step.bgEffects = [];
        step.subtitle = null;
        step.sticker = null;
        step.hideDialog = false;
        if (step.audio) step.audio.bgmVolume = 1;
        UI.refresh();
      };
      body.appendChild(clear);
    }
  }

  if (S.uiMode === "advanced") {
    const custom = document.createElement("button");
    custom.className = "small";
    custom.textContent = "高级参数…";
    custom.onclick = () => openAdvancedParams(step);
    body.appendChild(custom);
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = "高级模式还可在对应立绘/背景/插图行里使用关键帧动画器；预设参数可在点击后调整。";
    body.appendChild(hint);
  }
  return sec;
}

function openAdvancedParams(step) {
  const tint = (step.overlays || []).find((o) => o.type === "tint");
  const bars = (step.overlays || []).find((o) => o.type === "bars");
  const cutin = step.cutin;
  const body = `
    <div class="hint">直接编辑当前步骤的演出状态；留空/0 表示不使用。</div>
    <div class="row"><label>镜头倍率</label><input id="ap-zoom" type="number" min="1" max="2" step="0.01" value="${step.cameraZoom != null ? step.cameraZoom : 1}" style="width:80px"><label>过渡</label><input id="ap-zoomfade" type="number" min="0" max="3000" step="50" value="${step.cameraZoomFade || 0}" style="width:80px"> ms</div>
    <div class="row"><label>背景虚化</label><input id="ap-blur" type="number" min="0" max="30" step="1" value="${step.bgBlur || 0}" style="width:80px"><label>持续震动</label><input id="ap-rumble" type="number" min="0" max="30" step="1" value="${step.rumble || 0}" style="width:80px"></div>
    ${tint ? `<div class="row"><label>染色</label><input id="ap-tintcolor" type="color" value="${esc(tint.color || "#ff3030")}"><input id="ap-tintalpha" type="number" min="0" max="0.6" step="0.01" value="${tint.alpha != null ? tint.alpha : 0.22}" style="width:70px"><span class="hint">透明度</span></div>` : ""}
    ${bars ? `<div class="row"><label>遮幅</label><select id="ap-barsside"><option value="h"${(bars.side || "h") === "h" ? " selected" : ""}>上下</option><option value="v"${bars.side === "v" ? " selected" : ""}>左右</option></select><input id="ap-barsamount" type="number" min="0.01" max="0.4" step="0.01" value="${bars.amount != null ? bars.amount : 0.11}" style="width:70px"><span class="hint">占画面比例</span></div>` : ""}
    ${cutin ? `<div class="row"><label>特写条</label><input id="ap-cutinwidth" type="number" min="60" max="400" step="10" value="${cutin.width || 200}" style="width:70px"><label>展开</label><input id="ap-cutinfade" type="number" min="0" max="2000" step="50" value="${cutin.fadeMs || 550}" style="width:80px"> ms</div>` : ""}
    <div class="row"><label>BGM 音量</label><input id="ap-bgmvol" type="number" min="0" max="1" step="0.05" value="${step.audio && step.audio.bgmVolume != null ? step.audio.bgmVolume : 1}" style="width:70px"><label>SE 音量</label><input id="ap-sevol" type="number" min="0" max="1" step="0.05" value="${step.audio && step.audio.seVolume != null ? step.audio.seVolume : 1}" style="width:70px"></div>
  `;
  const mask = showModal("高级演出参数", body, [
    { label: "取消", onclick: closeModal },
    {
      label: "应用",
      cls: "primary",
      onclick: () => {
        const num = (id, def) => {
          const el = mask.querySelector(id);
          return el ? parseFloat(el.value) : def;
        };
        const zoom = Math.max(1, num("#ap-zoom", 1));
        if (zoom !== (step.cameraZoom || 1)) {
          step.cameraZoomFrom = step.cameraZoom != null ? step.cameraZoom : 1;
          step.cameraZoom = zoom;
          step.cameraZoomFade = Math.max(0, num("#ap-zoomfade", 0));
          step.cameraZoomEnter = true;
        }
        step.bgBlur = Math.max(0, num("#ap-blur", 0));
        step.rumble = Math.max(0, num("#ap-rumble", 0));
        if (tint) {
          const colorEl = mask.querySelector("#ap-tintcolor");
          if (colorEl) tint.color = colorEl.value;
          tint.alpha = clampRange(num("#ap-tintalpha", tint.alpha != null ? tint.alpha : 0.22), 0, 0.6);
        }
        if (bars) {
          const sideEl = mask.querySelector("#ap-barsside");
          if (sideEl) bars.side = sideEl.value;
          bars.amount = clampRange(num("#ap-barsamount", bars.amount != null ? bars.amount : 0.11), 0.01, 0.4);
        }
        if (cutin) {
          cutin.width = clampRange(num("#ap-cutinwidth", cutin.width || 200), 60, 400);
          cutin.fadeMs = Math.max(0, num("#ap-cutinfade", cutin.fadeMs || 0));
        }
        if (step.audio) {
          step.audio.bgmVolume = clampRange(num("#ap-bgmvol", 1), 0, 1);
          step.audio.seVolume = clampRange(num("#ap-sevol", 1), 0, 1);
        }
        closeModal();
        UI.refresh();
        UI.status("高级演出参数已更新");
      },
    },
  ]);
}

function clampRange(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function setEditorMode(mode) {
  S.uiMode = mode;
  try { localStorage.setItem("arkstory_mode", mode); } catch (e) { /* ignore */ }
  UI.refresh();
}

function removeOverlayRow(step, ov) {
  step.overlays = (step.overlays || []).filter((x) => x !== ov);
  UI.refresh();
}

function openPresetModal(step, preset) {
  if (preset.requiresPortrait && !step.portraits.length) {
    UI.status("该预设需要先在当前步加入立绘");
    return;
  }
  const rows = preset.params.map((f) => {
    if (f.kind === "text") {
      return `<div class="row"><label>${esc(f.label)}</label><input data-param="${esc(f.key)}" value="${esc(f.default || "")}" placeholder="留空则使用当前步正文" style="flex:1"></div>`;
    }
    const opts = f.options.map(([value, label]) => {
      const v = typeof value === "boolean" ? String(value) : value;
      const def = typeof f.default === "boolean" ? String(f.default) : f.default;
      return `<option value="${esc(v)}"${String(def) === v ? " selected" : ""}>${esc(label)}</option>`;
    }).join("");
    return `<div class="row"><label>${esc(f.label)}</label><select data-param="${esc(f.key)}">${opts}</select></div>`;
  }).join("");
  const desc = `<div class="hint">${esc(preset.description)}</div>`;
  const mask = showModal(`演出预设 · ${preset.name}`, desc + rows, [
    { label: "取消", onclick: closeModal },
    {
      label: "应用",
      cls: "primary",
      onclick: () => {
        const params = {};
        mask.querySelectorAll("[data-param]").forEach((el) => {
          const raw = el.value;
          params[el.dataset.param] = raw === "true" ? true : raw === "false" ? false : raw;
        });
        const targetKey = S.presetTarget ||
          (step.dialog.speaker && step.portraits.some((p) => p.key === step.dialog.speaker)
            ? step.dialog.speaker
            : step.portraits[0] && step.portraits[0].key);
        const res = applyPreset(step, preset, params, { targetKey, findItem });
        if (res && res.error) {
          UI.status(res.error);
          return;
        }
        closeModal();
        UI.refresh();
        UI.status(`已应用演出预设：${preset.name}`);
      },
    },
  ]);
}

function section(title, rows) {
  const sec = document.createElement("div");
  sec.className = "insp-section";
  sec.innerHTML = `<div class="sec-title">${title}</div><div class="sec-body"></div>`;
  if (rows && rows.length) {
    for (const r of rows) sec.querySelector(".sec-body").appendChild(r);
  }
  return sec;
}

function rowAsset(label, asset, onClear) {
  const value = asset ? asset.display || asset.logical : "未设置";
  const row = document.createElement("div");
  row.className = "row";
  row.innerHTML = `<label>${label}</label><span style="flex:1;font-size:12px;white-space:normal;overflow-wrap:anywhere;word-break:break-word;line-height:1.4;min-width:40px" title="${escapeAttr(value)}">${escapeHtml(value)}</span>`;
  if (asset) {
    const item = findItem(asset.id);
    if (item) {
      const rename = document.createElement("button");
      rename.className = "small";
      rename.textContent = "改名";
      rename.title = "为这个素材设置中文显示名（保存在 cache/namemap.json）";
      rename.onclick = () => renameAsset(item);
      row.appendChild(rename);
    }
    if (onClear) {
      const btn = document.createElement("button");
      btn.className = "small";
      btn.textContent = "清除";
      btn.onclick = onClear;
      row.appendChild(btn);
    }
  }
  return row;
}

async function renameAsset(item) {
  const current = item.display_cn || "";
  const name = prompt(`「${item.logical}」的中文显示名（留空恢复英文名）`, current);
  if (name === null) return;
  try {
    const res = await postJSON("/api/rename", { cat: item.cat, logical: item.logical, name: name.trim() });
    if (res.item) {
      const idx = S.catalog.findIndex((i) => i.id === res.item.id);
      if (idx >= 0) S.catalog[idx] = res.item;
      for (const st of S.project.steps) {
        if (st.bg && st.bg.id === res.item.id) st.bg.display = res.item.display;
        if (st.cg && st.cg.id === res.item.id) st.cg.display = res.item.display;
      }
    }
    UI.refresh();
    UI.status("素材名称已更新");
  } catch (e) {
    UI.status("改名失败：" + e.message);
  }
}

function speakerRow(step) {
  const wrap = document.createElement("div");
  wrap.className = "row";
  wrap.style.flexWrap = "wrap";
  wrap.innerHTML = `<label>说话者</label>`;
  const onstage = (step.portraits || []).find((p) => p.key === step.dialog.speaker);
  const current = document.createElement("span");
  current.style.cssText = "flex:1;min-width:90px;font-size:12px;color:#9aa3b5;white-space:normal;overflow-wrap:anywhere;word-break:break-word;line-height:1.4;min-width:40px";
  const nm = step.dialog.name || "旁白";
  current.textContent = step.dialog.firstPerson
    ? `${nm}（第一人称）`
    : onstage ? nm : (step.dialog.name ? `${nm}（不在场上）` : "旁白");
  wrap.appendChild(current);
  const you = document.createElement("button");
  you.className = "small";
  you.textContent = "第一人称…";
  you.title = "只设置人名，不要求主舞台有立绘；名字可自定义";
  you.onclick = () => {
    const name = (S.project.firstPersonName || "你").trim() || "你";
    step.dialog.firstPerson = true;
    step.dialog.name = name;
    step.dialog.speaker = null;
    step.dialog.speakerAssetId = null;
    UI.refresh();
    UI.status(`第 ${S.stepIndex + 1} 步已设为第一人称：${name}`);
  };
  const narrator = document.createElement("button");
  narrator.className = "small";
  narrator.textContent = "旁白";
  narrator.onclick = () => {
    step.dialog.name = "";
    step.dialog.speaker = null;
    step.dialog.speakerAssetId = null;
    step.dialog.firstPerson = false;
    UI.refresh();
  };
  const pick = document.createElement("button");
  pick.className = "small";
  pick.textContent = "素材库选说话者…";
  pick.title = "可以从素材库选择角色作为说话者，不要求该角色出现在主舞台";
  pick.onclick = () => openSpeakerPicker(step);
  wrap.appendChild(you);
  wrap.appendChild(narrator);
  wrap.appendChild(pick);

  const globalRow = document.createElement("div");
  globalRow.className = "row";
  globalRow.innerHTML = `<label>第一人称称呼</label>`;
  const globalName = document.createElement("input");
  globalName.value = S.project.firstPersonName || "你";
  globalName.style.width = "90px";
  globalName.title = "修改后会同步到所有已标记为第一人称的步骤";
  globalName.onchange = () => {
    const n = setFirstPersonName(globalName.value, null);
    UI.refresh();
    UI.status(n ? `已同步第一人称称呼到 ${n} 步` : "已保存第一人称称呼；当前工程还没有第一人称步骤");
  };
  globalRow.appendChild(globalName);
  const hint = document.createElement("span");
  hint.className = "hint";
  hint.textContent = "仅同步第一人称步骤";
  globalRow.appendChild(hint);
  wrap.appendChild(globalRow);
  return wrap;
}

function openFirstNameModal(step) {
  const current = S.project.firstPersonName || "你";
  const body = `
    <div class="hint">第一人称只设置人名，不会添加主舞台立绘，也不会参与场上聚焦；名字可以自定义，例如「你」「我」「博士」。保存后会把本步标记为第一人称，并同步所有已标记的第一人称步骤。</div>
    <div class="row"><label>名字</label><input id="fp-name" style="flex:1" value="${esc(current)}" placeholder="例如：你 / 我 / 博士"></div>
  `;
  const mask = showModal("第一人称称呼", body, [
    { label: "取消", onclick: closeModal },
    {
      label: "应用并同步",
      cls: "primary",
      onclick: () => {
        const input = mask.querySelector("#fp-name");
        const count = setFirstPersonName(input ? input.value : "", S.stepIndex);
        closeModal();
        UI.refresh();
        UI.status(`已更新 ${count} 个第一人称步骤`);
      },
    },
  ]);
  const input = mask.querySelector("#fp-name");
  if (input) { input.focus(); input.select(); }
}

function openSpeakerPicker(step) {
  const body = `
    <div class="hint">选择说话者；只设置人名，不会把角色加入主舞台。当前共 ${S.catalog.filter((i) => i.cat === "portrait").length} 个剧情立绘。</div>
    <div class="row"><label>搜索</label><input id="sp-q" placeholder="角色名 / 内部名 / 英文名" style="flex:1"></div>
    <div id="sp-list" style="display:flex;flex-direction:column;gap:6px;max-height:52vh;overflow:auto"></div>
  `;
  const mask = showModal("选择说话者（可不在场上）", body, [{ label: "取消", onclick: closeModal }]);
  const q = mask.querySelector("#sp-q");
  const list = mask.querySelector("#sp-list");
  const render = () => {
    const s = (q.value || "").trim().toLowerCase();
    let items = S.catalog.filter((i) => i.cat === "portrait");
    if (s) {
      items = items.filter((i) =>
        (i.display || "").toLowerCase().includes(s)
        || (i.operator || "").toLowerCase().includes(s)
        || (i.logical || "").toLowerCase().includes(s));
    }
    items.sort((a, b) => String(a.display || "").localeCompare(String(b.display || ""), "zh-CN"));
    list.innerHTML = "";
    if (!items.length) {
      list.innerHTML = `<div class="empty">没有匹配的剧情立绘</div>`;
      return;
    }
    for (const it of items.slice(0, 80)) {
      const row = document.createElement("button");
      row.className = "small";
      row.style.cssText = "display:flex;align-items:center;gap:8px;text-align:left;width:100%;justify-content:flex-start";
      row.innerHTML = `<img src="/api/thumb/${encodeURIComponent(it.id)}" style="width:42px;height:42px;object-fit:cover;border-radius:4px;background:#0a0b0d" loading="lazy">
        <span style="flex:1"><b>${esc(it.operator || it.display || "立绘")}</b><br><span class="hint">${esc(it.display || it.logical || "")}</span></span>`;
      row.onclick = () => {
        const placed = (step.portraits || []).find((p) => p.assetId === it.id);
        step.dialog.speaker = placed ? placed.key : null;
        step.dialog.speakerAssetId = it.id;
        step.dialog.firstPerson = false;
        step.dialog.name = operatorName(it.char_id) || it.operator || it.display || "";
        closeModal();
        UI.refresh();
      };
      list.appendChild(row);
    }
    if (items.length > 80) {
      const more = document.createElement("div");
      more.className = "hint";
      more.textContent = "只显示前 80 个，输入关键词继续筛选";
      list.appendChild(more);
    }
  };
  q.addEventListener("input", render);
  render();
}

function orderedPortraits(step) {
  return (step.portraits || [])
    .map((p, i) => ({ p, i }))
    .sort((a, b) => ((Number(b.p.layer) || 0) - (Number(a.p.layer) || 0)) || (b.i - a.i))
    .map((x) => x.p);
}

let portraitDragState = null;

function updatePortraitTarget(st) {
  const others = st.others;
  if (!others.length) return;
  let to = others.length;
  for (let i = 0; i < others.length; i++) {
    const r = others[i].getBoundingClientRect();
    if (st.y < r.top + r.height / 2) { to = i; break; }
  }
  st.to = to;
  let y;
  if (to === 0) y = others[0].getBoundingClientRect().top - 2;
  else if (to >= others.length) y = others[others.length - 1].getBoundingClientRect().bottom + 1;
  else {
    const a = others[to - 1].getBoundingClientRect();
    const b = others[to].getBoundingClientRect();
    y = (a.bottom + b.top) / 2;
  }
  const rect = st.body.getBoundingClientRect();
  st.indicator.style.left = `${rect.left + 6}px`;
  st.indicator.style.width = `${Math.max(20, rect.width - 12)}px`;
  st.indicator.style.top = `${y}px`;
}

function ensurePortraitAutoScroll(st) {
  if (st.raf || !st.scroller) return;
  const tick = () => {
    st.raf = 0;
    if (portraitDragState !== st) return;
    const r = st.scroller.getBoundingClientRect();
    const edge = 44;
    let d = 0;
    if (st.y < r.top + edge) d = -Math.min(28, (r.top + edge - st.y) * 0.6 + 3);
    else if (st.y > r.bottom - edge) d = Math.min(28, (st.y - (r.bottom - edge)) * 0.6 + 3);
    if (d) {
      const before = st.scroller.scrollTop;
      st.scroller.scrollTop += d;
      updatePortraitTarget(st);
      if (st.scroller.scrollTop !== before) st.raf = requestAnimationFrame(tick);
    }
  };
  st.raf = requestAnimationFrame(tick);
}

function cancelPortraitDrag() {
  if (portraitDragState) portraitDragState.cleanup();
}

function finishPortraitDrag() {
  const st = portraitDragState;
  if (!st) return;
  const order = [...st.others];
  order.splice(st.to, 0, st.itemEl);
  const keys = order.map((el) => el.dataset.key);
  const oldKeys = [...st.body.querySelectorAll(".portrait-item")].map((el) => el.dataset.key);
  st.cleanup();
  if (keys.join("|") === oldKeys.join("|")) return;
  const byKey = new Map((st.step.portraits || []).map((p) => [p.key, p]));
  const next = keys.map((k) => byKey.get(k)).filter(Boolean);
  for (const p of st.step.portraits || []) if (!next.includes(p)) next.push(p);
  // 右栏从上到下 = 图层从高到低，最上方最后绘制、位于最前。
  next.forEach((p, i) => { p.layer = next.length - 1 - i; });
  st.step.portraits = next;
  UI.refresh();
  UI.status("已调整立绘图层：越靠上越靠前");
}

function startPortraitDrag(e, step, itemEl) {
  if (e.button !== 0 || portraitDragState) return;
  e.preventDefault();
  e.stopPropagation();
  const body = itemEl.parentElement;
  if (!body) return;
  const items = [...body.querySelectorAll(".portrait-item")];
  if (items.length < 2) return;
  const others = items.filter((el) => el !== itemEl);
  const scroller = body.closest(".insp-body");
  const indicator = document.createElement("div");
  indicator.className = "portrait-insert-line";
  document.body.appendChild(indicator);
  const st = {
    body, step, itemEl, others, scroller, indicator,
    x: e.clientX, y: e.clientY, to: others.length, raf: 0,
  };
  portraitDragState = st;
  itemEl.classList.add("dragging");
  const onMove = (ev) => {
    st.x = ev.clientX;
    st.y = ev.clientY;
    updatePortraitTarget(st);
    ensurePortraitAutoScroll(st);
  };
  const onUp = () => finishPortraitDrag();
  const onCancel = () => cancelPortraitDrag();
  const onKey = (ev) => { if (ev.key === "Escape") cancelPortraitDrag(); };
  st.cleanup = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    if (st.raf) cancelAnimationFrame(st.raf);
    st.raf = 0;
    if (st.indicator) st.indicator.remove();
    itemEl.classList.remove("dragging");
    if (portraitDragState === st) portraitDragState = null;
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
  updatePortraitTarget(st);
}

function portraitEditor(step, p, idx) {
  const item = itemById(p.assetId);
  const wrap = document.createElement("div");
  wrap.className = "portrait-item";
  wrap.dataset.key = p.key;
  const dragHandle = document.createElement("div");
  dragHandle.className = "drag-handle";
  dragHandle.title = "按住拖动调整立绘图层（越靠上越靠前）";
  dragHandle.addEventListener("pointerdown", (e) => startPortraitDrag(e, step, wrap));
  dragHandle.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); });
  wrap.appendChild(dragHandle);
  const data = portraitDataSync(p.assetId);
  if (!data) {
    ensurePortraitData(p.assetId).then(() => UI.refresh()).catch(() => {});
  }
  const speaker = step.dialog.speaker === p.key;
  const head = document.createElement("div");
  head.className = "pi-head";
  head.innerHTML = `<div style="display:flex;align-items:center;gap:6px;min-width:0">
      <img class="pi-thumb" src="${thumbUrl(p.assetId)}" alt="">
      <div style="min-width:0">
        <div class="pi-name" title="${escapeAttr(item ? (item.logical || p.assetId) : p.assetId)}">${escapeHtml(item ? (item.display || item.operator || item.logical) : (p.assetId || "立绘"))} · ${idx + 1}</div>
        <div class="cc-sub">${speaker ? '<span class="speaker-flag">● 当前说话者</span>' : "未设为说话者"}</div>
      </div>
    </div>`;
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "移除";
  del.onclick = () => {
    step.portraits = step.portraits.filter((x) => x.key !== p.key);
    if (step.dialog.speaker === p.key) {
      step.dialog.speaker = step.portraits.length ? step.portraits[0].key : null;
      if (!step.dialog.speaker) step.dialog.speakerAssetId = null;
      if (step.dialog.speaker) {
        const it = findItem(step.portraits[0].assetId);
        step.dialog.name = it ? operatorName(it.char_id) || it.operator || step.dialog.name : step.dialog.name;
      }
    }
    UI.refresh();
  };
  const change = document.createElement("button");
  change.className = "small";
  change.textContent = "更换";
  change.title = "换成另一个立绘：保留站位 / 姿态 / 表情 / 缩放 / 镜像 / 动画";
  change.onclick = () => openPortraitReplaceModal(step, p);
  head.appendChild(change);
  head.appendChild(del);
  wrap.appendChild(head);

  const setSpeaker = document.createElement("button");
  setSpeaker.className = "small" + (speaker ? " primary" : "");
  setSpeaker.textContent = speaker ? "当前说话者" : "设为说话者";
  setSpeaker.disabled = speaker;
  setSpeaker.onclick = () => {
    step.dialog.speaker = p.key;
    step.dialog.speakerAssetId = p.assetId;
    step.dialog.firstPerson = false;
    const name = item ? operatorName(item.char_id) || item.operator || "" : "";
    if (name) step.dialog.name = name;
    UI.refresh();
  };
  wrap.appendChild(setSpeaker);

  if (!data) {
    const loading = document.createElement("div");
    loading.className = "empty";
    loading.textContent = "正在解析姿态与表情…";
    wrap.appendChild(loading);
    return wrap;
  }

  const g = data.groups[p.groupIndex || 0] || data.groups[0];
  const poseRow = document.createElement("div");
  poseRow.className = "row";
  poseRow.innerHTML = `<label>姿态</label>`;
  const poseSel = document.createElement("select");
  data.groups.forEach((grp, i) => {
    const o = document.createElement("option");
    o.value = i; o.textContent = `姿态 ${i + 1}`;
    if ((p.groupIndex || 0) === i) o.selected = true;
    poseSel.appendChild(o);
  });
  poseSel.onchange = () => {
    p.groupIndex = parseInt(poseSel.value, 10);
    if (p.faceIndex > data.groups[p.groupIndex].faces.length) p.faceIndex = 0;
    UI.refresh();
  };
  poseRow.appendChild(poseSel);
  wrap.appendChild(poseRow);

  const faceRow = document.createElement("div");
  faceRow.className = "row";
  faceRow.innerHTML = `<label>表情</label>`;
  const faceSel = document.createElement("select");
  const opt0 = document.createElement("option");
  opt0.value = "0"; opt0.textContent = "默认（原图）";
  faceSel.appendChild(opt0);
  const emoMap = (data.emotions && (data.emotions[String(p.groupIndex || 0)] || data.emotions[p.groupIndex || 0])) || {};
  (g ? g.faces : []).forEach((f, i) => {
    const o = document.createElement("option");
    o.value = String(i + 1);
    o.textContent = emoMap[f.name] || `表情 ${i + 1}`;
    if (p.faceIndex === i + 1) o.selected = true;
    faceSel.appendChild(o);
  });
  faceSel.title = "表情名称来自上游 13 核心情绪标注；未标注的保留编号";
  faceSel.onchange = () => {
    p.faceIndex = parseInt(faceSel.value, 10);
    UI.refresh();
  };
  faceRow.appendChild(faceSel);
  wrap.appendChild(faceRow);

  const slotRow = document.createElement("div");
  slotRow.className = "row";
  slotRow.innerHTML = `<label>位置</label>`;
  const slotSel = document.createElement("select");
  for (const [v, label] of SLOTS) {
    const o = document.createElement("option");
    o.value = v; o.textContent = label;
    if ((p.slot || "center") === v) o.selected = true;
    slotSel.appendChild(o);
  }
  slotSel.onchange = () => {
    p.slot = slotSel.value;
    if (p.slot === "custom" && !p.x) p.x = 960;
    UI.refresh();
  };
  slotRow.appendChild(slotSel);
  wrap.appendChild(slotRow);

  if ((p.slot || "center") === "custom") {
    const xRow = document.createElement("div");
    xRow.className = "row";
    xRow.style.flexWrap = "wrap";
    xRow.innerHTML = `<label>自定义 X</label>`;
    const xInp = document.createElement("input");
    xInp.type = "text";
    xInp.inputMode = "decimal";
    xInp.setAttribute("aria-label", "自定义 X（0–1920）");
    xInp.value = String(Math.round(p.x != null ? p.x : 960));
    xInp.style.width = "150px";
    xInp.style.flex = "0 0 150px";
    xInp.oninput = () => {
      p.x = Math.max(0, Math.min(1920, Number(xInp.value) || 0));
      UI.stage();
    };
    xRow.appendChild(xInp);
    const xHint = document.createElement("span");
    xHint.className = "hint";
    xHint.textContent = "舞台横向坐标 0–1920（960 为正中央）；可直接在主舞台拖动立绘";
    xRow.appendChild(xHint);
    wrap.appendChild(xRow);

    const yRow = document.createElement("div");
    yRow.className = "row";
    yRow.style.flexWrap = "wrap";
    yRow.innerHTML = `<label>自定义 Y</label>`;
    const yInp = document.createElement("input");
    yInp.type = "text";
    yInp.inputMode = "decimal";
    yInp.setAttribute("aria-label", "自定义 Y（舞台纵向中心坐标）");
    yInp.style.width = "150px";
    yInp.style.flex = "0 0 150px";
    // Y 用 1920×1080 舞台纵向中心坐标（与自定义 X 的 1920 基准一致）。
    // 实际写入仍使用旧工程的 offsetY（1280 设计基准），已有工程无需迁移。
    const fY = 1920 / 1280;
    const layoutY = item && item.layout && item.layout.pos ? item.layout.pos.y || 0 : 0;
    const baseCenterY = 1080 - layoutY * fY;
    const currentY = baseCenterY + ((p.offsetY || 0) + (p.baseOffsetY || 0)) * fY;
    yInp.value = String(Math.round(currentY));
    yInp.title = "舞台纵向中心坐标（1920×1080 基准；0 顶部，1080 底部）；可直接输入数字";
    yInp.oninput = () => {
      const v = Number(yInp.value);
      if (!Number.isFinite(v) || yInp.value === "") return;
      const clamped = Math.max(-1080, Math.min(2160, v));
      p.offsetY = (clamped - baseCenterY) / fY - (p.baseOffsetY || 0);
      UI.stage();
    };
    yRow.appendChild(yInp);
    const yHint = document.createElement("span");
    yHint.className = "hint";
    yHint.textContent = "舞台纵向中心坐标（1920×1080 基准；0 顶部 / 1080 底部）；可直接输入数字，也可在舞台拖动";
    yRow.appendChild(yHint);
    wrap.appendChild(yRow);
  }
  const dimRow = document.createElement("div");
  dimRow.className = "row";
  dimRow.innerHTML = `<label>明暗</label>`;
  const dimSel = document.createElement("select");
  const dimOpts = [["auto", "自动（按默认规则）"], ["bright", "亮色（不压暗）"], ["dim", "暗色（压暗）"]];
  const curDim = p.dim === true ? "dim" : p.dim === false ? "bright" : "auto";
  for (const [v, label] of dimOpts) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = label;
    if (curDim === v) o.selected = true;
    dimSel.appendChild(o);
  }
  dimSel.onchange = () => {
    if (dimSel.value === "dim") p.dim = true;
    else if (dimSel.value === "bright") p.dim = false;
    else delete p.dim;
    UI.stage();
  };
  dimRow.appendChild(dimSel);
  const dimHint = document.createElement("span");
  dimHint.className = "hint";
  dimHint.textContent = "自动：第一人称/旁白全暗，普通发言只亮说话者";
  dimRow.appendChild(dimHint);
  wrap.appendChild(dimRow);

  const flip = document.createElement("label");
  flip.style.cssText = "font-size:12px;color:#9aa3b5;display:flex;gap:4px;align-items:center";
  flip.innerHTML = `<input type="checkbox" ${p.flip ? "checked" : ""} style="width:auto"> 镜像`;
  flip.querySelector("input").onchange = (e) => {
    p.flip = e.target.checked;
    UI.refresh();
  };
  wrap.appendChild(flip);

  const scaleRow = document.createElement("div");
  scaleRow.className = "row";
  scaleRow.innerHTML = `<label>缩放</label>`;
  const scale = document.createElement("input");
  scale.type = "range"; scale.min = "0.4"; scale.max = "1.6"; scale.step = "0.01";
  scale.value = String(p.scale || 1);
  scale.oninput = () => {
    p.scale = parseFloat(scale.value);
    UI.stage();
  };
  const scaleVal = document.createElement("span");
  scaleVal.style.cssText = "font-size:12px;color:#8b93a3;width:38px";
  scaleVal.textContent = `${Math.round((p.scale || 1) * 100)}%`;
  scale.oninput = () => {
    p.scale = parseFloat(scale.value);
    scaleVal.textContent = `${Math.round(p.scale * 100)}%`;
    UI.stage();
  };
  scaleRow.appendChild(scale);
  scaleRow.appendChild(scaleVal);
  wrap.appendChild(scaleRow);
  if (S.uiMode === "advanced") {
    // 关键帧的绝对坐标统一用 1920 基准；舞台绘制时再按 W/1920 缩放。
    // 所有站位（包括左/中/右的自定义图片）都允许“记录当前状态”，
    // 这样自定义图片设置过高度后，上下移动也能基于当前高度记录。
    const f = 1920 / 1280; // 1280 设计基准 -> 1920 基准
    const baseXOf = () => {
      if ((p.slot || "center") === "custom") return p.x != null ? p.x : 960;
      return 960 + ((p.slot || "center") === "left" ? -200 : (p.slot || "center") === "right" ? 200 : 0) * f;
    };
    const captureState = () => ({
      x: baseXOf(),
      y: ((p.offsetY || 0) + (p.baseOffsetY || 0)) * f,
      scale: (p.scale || 1) * (p.baseScale || 1),
      alpha: p.alpha != null ? p.alpha : 1,
    });
    const animOpts = {
      base: captureState(),
      capture: captureState,
    };
    wrap.appendChild(animRow("动画（关键帧）", p.anim, "pt:" + p.key, (a) => { p.anim = a; }, animOpts));
  }

  return wrap;
}

function itemById(id) {
  return findItem(id) || (S.customItems || []).find((i) => i.id === id) || null;
}

function faceKeyOf(name) {
  const str = String(name || "");
  const i = str.indexOf("$");
  return i >= 0 ? str.slice(0, i) : str;
}

function openPortraitReplaceModal(step, p) {
  const all = (S.catalog || []).filter((i) => i.cat === "portrait")
    .concat((S.customItems || []).filter((i) => i.cat === "portrait"));
  const body = `
    <div class="hint">选择要换成的立绘。当前立绘的站位、姿态、表情、缩放、镜像、动画都会保留，并平移到新立绘上。</div>
    <div class="row"><input id="pr-search" placeholder="搜索角色 / 立绘名" style="flex:1"></div>
    <div id="pr-list" class="batch-list"></div>`;
  const mask = showModal("更换立绘", body, [{ label: "取消", onclick: closeModal }]);
  const list = mask.querySelector("#pr-list");
  const search = mask.querySelector("#pr-search");
  const draw = () => {
    const q = (search.value || "").trim().toLowerCase();
    const items = all.filter((i) => !q || `${i.display || ""} ${i.logical || ""} ${i.operator || ""}`.toLowerCase().includes(q)).slice(0, 120);
    list.innerHTML = items.map((i) => `<button class="batch-item" data-id="${i.id}"><img loading="lazy" src="${thumbUrl(i.id)}" alt=""><span>${escapeHtml(i.display || i.logical)}</span></button>`).join("")
      || `<div class="empty">没有匹配的立绘</div>`;
    list.querySelectorAll(".batch-item").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        closeModal();
        await replacePortraitAsset(step, p, id);
      };
    });
  };
  search.oninput = draw;
  draw();
}

async function replacePortraitAsset(step, p, newId) {
  if (!step || !p || !newId) return;
  const oldItem = itemById(p.assetId);
  const newItem = itemById(newId);
  let oldData = portraitDataSync(p.assetId);
  if (!oldData) oldData = await ensurePortraitData(p.assetId).catch(() => null);
  const newData = await ensurePortraitData(newId).catch(() => null);
  let gi = p.groupIndex || 0;
  if (newData && Array.isArray(newData.groups) && gi >= newData.groups.length) gi = 0;
  let fi = 0;
  if (oldData && newData && Array.isArray(oldData.groups) && Array.isArray(newData.groups)) {
    const og = oldData.groups[p.groupIndex || 0] || oldData.groups[0];
    const of = og && p.faceIndex > 0 ? og.faces[p.faceIndex - 1] : null;
    const ng = newData.groups[gi] || newData.groups[0];
    if (of && ng) {
      const key = faceKeyOf(of.name);
      const idx = (ng.faces || []).findIndex((f) => faceKeyOf(f.name) === key);
      fi = idx >= 0 ? idx + 1 : 0;
    }
  }
  p.assetId = newId;
  p.groupIndex = gi;
  p.faceIndex = fi;
  // 换成带「重新摆放」默认值的自定义立绘时，沿用它的默认高度/大小；
  // 否则保留当前立绘已有的高度偏移，避免一换立绘就跳回默认位置。
  const kReplace = (S.stage && S.stage.canvas ? S.stage.canvas.width : 1920) / 1280;
  if (newItem && newItem.stage_scale != null) {
    p.baseScale = Number(newItem.stage_scale) || 1;
    p.baseOffsetY = (Number(newItem.stage_y) || 0) / kReplace;
  }
  if (step.dialog && step.dialog.speaker === p.key) {
    step.dialog.speakerAssetId = newId;
    const oldName = oldItem ? (operatorName(oldItem.char_id) || oldItem.operator || "") : "";
    const newName = newItem ? (operatorName(newItem.char_id) || newItem.operator || "") : "";
    if (newName && (!step.dialog.name || step.dialog.name === oldName)) step.dialog.name = newName;
  }
  UI.refresh();
  const label = newItem ? (newItem.operator || newItem.display) : newId;
  UI.status(`已更换立绘：${label}（保留站位/姿态/表情/动画）`);
}

function animRow(label, anim, targetKey, save, opts) {
  const row = document.createElement("div");
  row.className = "row";
  const btn = document.createElement("button");
  btn.className = "small" + (anim ? " primary" : "");
  btn.textContent = anim ? `${label}（已设置）…` : `${label}…`;
  btn.onclick = () => openAnimEditor(targetKey, anim, label, (a) => { save(a); UI.refresh(); }, opts || {});
  row.appendChild(btn);
  if (anim) {
    const del = document.createElement("button");
    del.className = "small danger";
    del.textContent = "清除";
    del.onclick = () => { save(null); UI.refresh(); };
    row.appendChild(del);
  }
  return row;
}

let animPanelEl = null;

function closeAnimPanel() {
  if (animPanelEl) {
    animPanelEl.remove();
    animPanelEl = null;
  }
}

function openAnimEditor(targetKey, current, label, onSave, opts = {}) {
  closeAnimPanel();
  const anim = current
    ? JSON.parse(JSON.stringify(current))
    : (opts.capture
      ? { duration: 1, absolute: false, keys: [] }
      : { duration: 1, keys: [{ t: 0, x: 0, y: 0, scale: 1, alpha: 1 }, { t: 1, x: 0, y: 0, scale: 1, alpha: 1 }] });
  const panel = document.createElement("div");
  panel.className = "anim-panel";
  panel.id = "anim-panel";
  panel.innerHTML = `
    <div class="ap-head">
      <span class="ap-title">动画制作 · ${escapeHtml(label)}</span>
      <span class="ap-tip">${opts.capture ? "可在舞台上拖动立绘" : ""}</span>
      <button class="ap-x" type="button" title="关闭">×</button>
    </div>
    <div class="ap-body">
      <div class="row"><label>时长</label><input id="an-dur" type="number" min="0.1" max="10" step="0.1" value="${anim.duration}"><span class="hint">秒</span></div>
      ${opts.capture ? `<div class="row"><label>记录</label><button id="an-record" class="small primary" type="button">记录当前状态</button></div>
      <div class="hint">每点一次「记录当前状态」就新增一个关键帧，时间按关键帧数量自动均分（0、…、1）；保存前可手动微调每行的 t / X / Y / 缩放 / 透明度。</div>` : ""}
      <div id="an-keys" style="display:flex;flex-direction:column;gap:6px"></div>
      <div class="row">${opts.capture ? "" : '<button id="an-add" class="small" type="button">＋ 关键帧</button>'}<span id="an-count" class="hint"></span></div>
      <div class="row" style="flex-wrap:wrap"><label>预设</label><button class="small" type="button" data-anpreset="shake">震动</button><button class="small" type="button" data-anpreset="zoom">缓慢推近</button><button class="small" type="button" data-anpreset="fade">淡入</button></div>
      <div class="hint">时间 0~1；X/Y 为画布像素；缩放/透明度为倍率。</div>
    </div>
    <div class="ap-foot">
      <button id="ap-preview" type="button">预览</button>
      <button id="ap-save" class="primary" type="button">保存</button>
      <button id="ap-close" type="button">关闭</button>
    </div>`;
  document.body.appendChild(panel);
  animPanelEl = panel;
  const pr = panel.getBoundingClientRect();
  panel.style.left = `${Math.max(12, window.innerWidth - pr.width - 24)}px`;
  panel.style.top = "84px";

  panel.querySelector(".ap-x").onclick = closeAnimPanel;
  panel.querySelector("#ap-close").onclick = closeAnimPanel;
  panel.querySelector("#ap-save").onclick = () => {
    onSave(JSON.parse(JSON.stringify(anim)));
    closeAnimPanel();
  };
  panel.querySelector("#ap-preview").onclick = () => {
    UI.previewAnim(targetKey, JSON.parse(JSON.stringify(anim)));
  };

  const dur = panel.querySelector("#an-dur");
  dur.oninput = () => { anim.duration = Math.max(0.1, parseFloat(dur.value) || 1); };
  const keysBox = panel.querySelector("#an-keys");
  const count = panel.querySelector("#an-count");
  function renderKeys() {
    keysBox.innerHTML = "";
    anim.keys.sort((a, b) => (a.t || 0) - (b.t || 0));
    anim.keys.forEach((k, i) => {
      const row = document.createElement("div");
      row.className = "row";
      row.style.gap = "4px";
      const tag = document.createElement("span");
      tag.style.cssText = "flex:0 0 30px;font-size:11px;color:#8b93a3";
      tag.textContent = `#${i + 1}`;
      row.appendChild(tag);
      const fields = [
        ["t", "t", 0, 1, 0.01, k.t ?? 0],
        ["x", "X", 0, 1920, 1, k.x ?? 0],
        ["y", "Y", -1080, 1080, 1, k.y ?? 0],
        ["scale", "缩放", 0.05, 8, 0.01, k.scale ?? 1],
        ["alpha", "透明", 0, 1, 0.01, k.alpha ?? 1],
      ];
      for (const [prop, ph, min, max, step, val] of fields) {
        const inp = document.createElement("input");
        inp.type = "number";
        inp.title = ph;
        inp.placeholder = ph;
        inp.min = min;
        inp.max = max;
        inp.step = step;
        inp.value = val;
        inp.style.width = "52px";
        inp.style.padding = "3px 4px";
        inp.oninput = () => { k[prop] = parseFloat(inp.value) || 0; };
        row.appendChild(inp);
      }
      const del = document.createElement("button");
      del.className = "small danger";
      del.type = "button";
      del.textContent = "×";
      del.onclick = () => { anim.keys.splice(i, 1); renderKeys(); };
      row.appendChild(del);
      keysBox.appendChild(row);
    });
    count.textContent = `${anim.keys.length} 个关键帧（${anim.duration}s）`;
  }
  renderKeys();
  const addBtn = panel.querySelector("#an-add");
  if (addBtn) {
    addBtn.onclick = () => {
      anim.keys.push({ t: 1, x: 0, y: 0, scale: 1, alpha: 1 });
      renderKeys();
    };
  }
  panel.querySelectorAll("[data-anpreset]").forEach((b) => {
    b.onclick = () => { applyAnimPreset(b.dataset.anpreset, anim); dur.value = anim.duration; renderKeys(); };
  });
  const recBtn = panel.querySelector("#an-record");
  if (recBtn && typeof opts.capture === "function") {
    recBtn.onclick = () => {
      const state = opts.capture() || {};
      if (!anim.absolute && opts.base) {
        anim.keys = (anim.keys || []).map((k) => ({
          t: k.t || 0,
          x: (opts.base.x || 0) + (k.x || 0),
          y: (opts.base.y || 0) + (k.y || 0),
          scale: (opts.base.scale != null ? opts.base.scale : 1) * (k.scale != null ? k.scale : 1),
          alpha: k.alpha != null ? k.alpha : 1,
        }));
      }
      anim.absolute = true;
      anim.keys = anim.keys || [];
      anim.keys.sort((a, b) => (a.t || 0) - (b.t || 0));
      anim.keys.push({
        t: 0,
        x: Number(state.x) || 0,
        y: Number(state.y) || 0,
        scale: state.scale != null ? Number(state.scale) : 1,
        alpha: state.alpha != null ? Number(state.alpha) : 1,
      });
      // 每记录一次，所有关键帧的 t 按数量重新均分：0, 1/(n-1), ..., 1。
      const n = anim.keys.length;
      anim.keys.forEach((k, i) => { k.t = n <= 1 ? 0 : i / (n - 1); });
      renderKeys();
    };
  }

  // 面板可拖动
  const head = panel.querySelector(".ap-head");
  let drag = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    try { head.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  head.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const r = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(0, Math.min(window.innerWidth - r.width, e.clientX - drag.dx))}px`;
    panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.dy))}px`;
  });
  head.addEventListener("pointerup", () => { drag = null; });
  head.addEventListener("pointercancel", () => { drag = null; });
}

function applyAnimPreset(kind, anim) {
  anim.absolute = false;
  if (kind === "shake") {
    anim.duration = 0.5;
    anim.keys = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const k = 1 - t;
      anim.keys.push({ t, x: Math.sin(i * 1.7) * 9 * k, y: Math.cos(i * 2.3) * 6 * k, scale: 1, alpha: 1 });
    }
  } else if (kind === "zoom") {
    anim.duration = 2;
    anim.keys = [{ t: 0, x: 0, y: 0, scale: 1, alpha: 1, ease: "easeOut" }, { t: 1, x: 0, y: 0, scale: 1.08, alpha: 1 }];
  } else if (kind === "fade") {
    anim.duration = 0.8;
    anim.keys = [{ t: 0, x: 0, y: 0, scale: 1, alpha: 0 }, { t: 1, x: 0, y: 0, scale: 1, alpha: 1 }];
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(s) { return escapeHtml(s).replace(/"/g, "&quot;"); }
