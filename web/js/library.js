import { S, UI, itemsOf, operatorName, nextFreeSlot, uid, curStep } from "./state.js";
import { thumbUrl, getJSON } from "./api.js";
import { syncBgm, playSe, getAudioInfo } from "./audio.js";
import { BASE_TEXT_STYLE } from "./richtext.js";

const TABS = [
  ["background", "背景"],
  ["portrait", "剧情立绘"],
  ["cg", "剧情CG/插图"],
  ["effect", "特效/转场"],
  ["audio", "音频"],
  ["richtext", "富文本"],
];

const EFFECTS = [
  { type: "cut", name: "硬切", desc: "无过渡，直接进入本步" },
  { type: "fade", name: "淡入淡出", desc: "0.5 秒黑场渐变" },
  { type: "black", name: "黑屏", desc: "全黑后显示本步" },
  { type: "flash", name: "白闪", desc: "瞬时闪光" },
];

let elTabs, elBody, elSearch;
let expandedChar = null;

export function expandCharacter(charId) {
  expandedChar = charId;
  renderLibrary();
}
let expandedSe = null;
let currentItems = [];
let currentCat = "";

export function initLibrary() {
  elTabs = document.getElementById("lib-tabs");
  elBody = document.getElementById("lib-body");
  elSearch = document.getElementById("lib-search");
  elTabs.innerHTML = TABS.map(
    ([cat, label]) => `<button data-cat="${cat}">${label}</button>`
  ).join("");
  elTabs.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => {
      S.libTab = btn.dataset.cat;
      expandedChar = null;
      currentCat = "";
      renderLibrary();
    };
  });
  elSearch.oninput = () => {
    S.libQuery = elSearch.value.trim().toLowerCase();
    renderLibrary();
  };
}

function renderTabs() {
  elTabs.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("active", b.dataset.cat === S.libTab);
  });
}

function filtered(items) {
  const q = S.libQuery;
  if (!q) return items;
  return items.filter(
    (i) =>
      (i.display || "").toLowerCase().includes(q) ||
      (i.logical || "").toLowerCase().includes(q) ||
      (i.operator || "").toLowerCase().includes(q)
  );
}

export function renderLibrary() {
  if (!S.project) return;
  renderTabs();
  elTabs.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.cat === S.libTab));
  elBody.scrollTop = elBody.scrollTop;
  const scroll = elBody.scrollTop;
  elBody.innerHTML = "";
  try {
    if (S.libTab === "background") renderGrid(filtered(itemsOf("background")), "bg");
    else if (S.libTab === "portrait") renderPortraits();
    else if (S.libTab === "cg") renderGrid(filtered(itemsOf("cg")), "cg");
    else if (S.libTab === "effect") renderEffects();
    else if (S.libTab === "audio") renderAudio();
    else if (S.libTab === "richtext") renderRichText();
  } catch (e) {
    elBody.innerHTML = `<div class="empty">加载失败：${e.message}</div>`;
  }
  elBody.scrollTop = scroll;
}

function renderGrid(items, target) {
  if (!items.length) {
    elBody.innerHTML = `<div class="empty">没有匹配的素材</div>`;
    return;
  }
  const grid = document.createElement("div");
  grid.className = "grid";
  for (const item of items) {
    const card = document.createElement("div");
    card.className = "card";
    card.title = `${item.display}\n${item.logical}`;
    card.innerHTML = `
      <img loading="lazy" src="${thumbUrl(item.id)}" alt="">
      <div class="cap">${escapeHtml(item.display || item.logical)}</div>`;
    card.onclick = () => applyToStep(item, target);
    grid.appendChild(card);
  }
  elBody.appendChild(grid);
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>共 ${items.length} 项</span><span>点击即可放到舞台</span>`;
  elBody.prepend(info);
}

function renderPortraits() {
  const items = filtered(itemsOf("portrait"));
  if (!items.length) {
    elBody.innerHTML = `<div class="empty">没有匹配的剧情立绘</div>`;
    return;
  }
  if (expandedChar) return renderPortraitVariants(items, expandedChar);

  const groups = new Map();
  for (const item of items) {
    const key = item.char_id || "other";
    if (!groups.has(key)) groups.set(key, { char_id: key, operator: item.operator || item.logical, items: [] });
    groups.get(key).items.push(item);
  }
  const list = [...groups.values()].sort((a, b) => (a.operator || "").localeCompare(b.operator || "", "zh"));
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>${list.length} 位角色</span><span>点击角色查看着装/立绘</span>`;
  elBody.appendChild(info);
  for (const g of list) {
    const first = g.items[0];
    const card = document.createElement("div");
    card.className = "char-card";
    card.innerHTML = `
      <img loading="lazy" src="${thumbUrl(first.id)}" alt="">
      <div><div class="cc-name">${escapeHtml(g.operator)}</div>
      <div class="cc-sub">${g.items.length} 个立绘包</div></div>`;
    card.onclick = () => {
      expandedChar = g.char_id;
      renderLibrary();
    };
    elBody.appendChild(card);
  }
}

function renderPortraitVariants(allItems, charId) {
  const items = allItems.filter((i) => (i.char_id || "other") === charId);
  const op = items.length ? items[0].operator : charId;
  const head = document.createElement("div");
  head.className = "lib-sub";
  head.innerHTML = `<button class="small" id="lib-back">‹ 返回角色</button><span>${escapeHtml(op)} · ${items.length} 个立绘包</span>`;
  elBody.appendChild(head);
  head.querySelector("#lib-back").onclick = () => {
    expandedChar = null;
    renderLibrary();
  };
  const grid = document.createElement("div");
  grid.className = "grid";
  for (const item of items.sort((a, b) => (a.variant || 0) - (b.variant || 0))) {
    const card = document.createElement("div");
    card.className = "card";
    card.title = item.logical;
    card.innerHTML = `<img loading="lazy" src="${thumbUrl(item.id)}" alt="">
      <div class="cap">${escapeHtml(item.display || item.logical)}</div>`;
    card.onclick = () => addPortrait(item);
    grid.appendChild(card);
  }
  elBody.appendChild(grid);
  const tip = document.createElement("div");
  tip.className = "lib-sub";
  tip.innerHTML = `<span>点击一个立绘放入当前步；姿态与表情在右侧属性里切换</span>`;
  elBody.appendChild(tip);
}

function renderCharartTab() {
  const items = filtered(itemsOf("charart"));
  if (!items.length) {
    elBody.innerHTML = `<div class="empty">没有匹配的干员资料/皮肤</div>`;
    return;
  }
  if (expandedChar) return renderCharartPanels(items, expandedChar);
  const groups = new Map();
  for (const item of items) {
    const key = item.char_id || "other";
    if (!groups.has(key)) groups.set(key, { char_id: key, operator: item.operator || item.logical, items: [] });
    groups.get(key).items.push(item);
  }
  const list = [...groups.values()].sort((a, b) => (a.operator || "").localeCompare(b.operator || "", "zh"));
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>${list.length} 位角色</span><span>点击查看资料立绘与皮肤</span>`;
  elBody.appendChild(info);
  for (const g of list) {
    const first = g.items[0];
    const card = document.createElement("div");
    card.className = "char-card";
    card.innerHTML = `<img loading="lazy" src="${thumbUrl(first.id)}" alt="">
      <div><div class="cc-name">${escapeHtml(g.operator)}</div>
      <div class="cc-sub">资料 + 皮肤 ${g.items.length} 项</div></div>`;
    card.onclick = () => {
      expandedChar = g.char_id;
      renderLibrary();
    };
    elBody.appendChild(card);
  }
}

function renderCharartPanels(allItems, charId) {
  const items = allItems.filter((i) => (i.char_id || "other") === charId);
  const op = items.length ? items[0].operator : charId;
  const head = document.createElement("div");
  head.className = "lib-sub";
  head.innerHTML = `<button class="small" id="lib-back">‹ 返回角色</button><span>${escapeHtml(op)} · 资料与皮肤</span>`;
  elBody.appendChild(head);
  head.querySelector("#lib-back").onclick = () => {
    expandedChar = null;
    renderLibrary();
  };
  const body = document.createElement("div");
  body.innerHTML = `<div class="empty">正在解析立绘与皮肤…</div>`;
  elBody.appendChild(body);

  const artItem = items.find((i) => i.cat === "charart");
  const skinItem = items.find((i) => i.cat === "skin");
  (async () => {
    const sections = [];
    for (const [item, label] of [[artItem, "干员资料立绘"], [skinItem, "皮肤立绘"]]) {
      if (!item) continue;
      try {
        const data = await getJSON(`/api/charparts/${item.id}`);
        sections.push({ item, label, parts: data.parts || [] });
      } catch (e) {
        sections.push({ item, label, parts: [], error: e.message });
      }
    }
    body.innerHTML = "";
    for (const sec of sections) {
      const h = document.createElement("div");
      h.className = "lib-sub";
      h.innerHTML = `<span>${sec.label} · ${sec.parts.length} 张</span>`;
      body.appendChild(h);
      if (sec.error) {
        const d = document.createElement("div");
        d.className = "empty";
        d.textContent = "解析失败：" + sec.error;
        body.appendChild(d);
        continue;
      }
      if (!sec.parts.length) {
        const d = document.createElement("div");
        d.className = "empty";
        d.textContent = "没有可用的整图立绘";
        body.appendChild(d);
        continue;
      }
      const grid = document.createElement("div");
      grid.className = "grid";
      for (const part of sec.parts) {
        const card = document.createElement("div");
        card.className = "card";
        card.title = `${sec.item.display} · ${part.texture}`;
        card.innerHTML = `<img loading="lazy" src="${part.thumb_url}" alt="">
          <div class="cap">${escapeHtml(part.label || part.texture)}</div>`;
        card.onclick = () => applyImagePart(sec.item, part);
        grid.appendChild(card);
      }
      body.appendChild(grid);
    }
    const tip = document.createElement("div");
    tip.className = "lib-sub";
    tip.innerHTML = `<span>点击一张图加入当前步的“CG/插图”层；英文索引名保留在工程与悬停提示里</span>`;
    body.appendChild(tip);
  })();
}

function applyImagePart(item, part) {
  const step = curStep();
  if (!step) return;
  step.cg = {
    id: item.id,
    tex: part.texture,
    alpha: part.alpha || null,
    display: `${item.operator || item.display || ""} · ${part.label || part.texture}`,
    logical: part.texture,
  };
  UI.status(`已加入插图：${item.operator || ""} ${part.label || ""}`);
  UI.refresh();
}

function addPortrait(item) {
  const step = curStep();
  if (!step) return;
  const p = {
    key: uid("pt"),
    assetId: item.id,
    groupIndex: 0,
    faceIndex: 0,
    slot: nextFreeSlot(step),
    x: 0,
    y: 0,
    scale: 1,
    flip: false,
    layer: step.portraits.length,
  };
  step.portraits.push(p);
  if (!step.dialog.speaker) {
    step.dialog.speaker = p.key;
    const name = operatorName(item.char_id) || item.operator || "";
    if (name) step.dialog.name = name;
  }
  UI.status(`已添加立绘：${item.display || item.logical}`);
  UI.refresh();
}

function applyToStep(item, target) {
  const step = curStep();
  if (!step) return;
  if (target === "bg") {
    step.bg = { id: item.id, display: item.display, logical: item.logical };
    UI.status(`背景：${item.display}`);
  } else {
    step.cg = { id: item.id, display: item.display, logical: item.logical };
    UI.status(`插图：${item.display}`);
  }
  UI.refresh();
}

function renderEffects() {
  const step = curStep();
  const cur = step && step.transition ? step.transition.type : "cut";
  const wrap = document.createElement("div");
  wrap.className = "preset-list";
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>转场预设（应用到当前步的进入过渡）</span>`;
  elBody.appendChild(info);
  for (const p of EFFECTS) {
    const row = document.createElement("div");
    row.className = "preset";
    row.innerHTML = `<div><div class="p-name">${p.name}</div><div class="p-desc">${p.desc}</div></div>
      <span class="badge">${cur === p.type ? "使用中" : "选择"}</span>`;
    row.onclick = () => {
      step.transition = { type: p.type, duration: p.type === "cut" ? 0 : 0.5 };
      UI.status(`转场：${p.name}`);
      UI.refresh();
    };
    wrap.appendChild(row);
  }
  elBody.appendChild(wrap);
  const note = document.createElement("div");
  note.className = "lib-sub";
  note.innerHTML = `<span>更多特效（闪白、震动、屏幕扭曲）将在后续版本加入</span>`;
  elBody.appendChild(note);
}

function renderAudio() {
  const bgms = filtered(S.catalog.filter((i) => i.cat === "bgm"));
  const ses = filtered(S.catalog.filter((i) => i.cat === "se"));
  const step = curStep();
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>BGM ${bgms.length} · SE/语音 ${ses.length}</span>`;
  elBody.appendChild(info);

  if (expandedSe) {
    const item = S.catalog.find((i) => i.id === expandedSe);
    const back = document.createElement("div");
    back.className = "lib-sub";
    back.innerHTML = `<button class="small" id="se-back">‹ 返回</button><span>${escapeHtml(item ? item.display : "")}</span>`;
    elBody.appendChild(back);
    back.querySelector("#se-back").onclick = () => { expandedSe = null; renderLibrary(); };
    const clipBox = document.createElement("div");
    clipBox.style.maxHeight = "420px";
    clipBox.style.overflowY = "auto";
    clipBox.innerHTML = `<div class="empty">正在解析音频…</div>`;
    elBody.appendChild(clipBox);
    if (item) {
      getAudioInfo(item.id).then((info) => {
        clipBox.innerHTML = "";
        const clips = info.clips || [];
        if (!clips.length) { clipBox.innerHTML = `<div class="empty">没有音频片段</div>`; return; }
        for (const c of clips.slice(0, 200)) {
          const btn = document.createElement("button");
          btn.className = "list-btn";
          btn.textContent = `${c.name}  (${c.length.toFixed(1)}s)`;
          btn.onclick = () => {
            step.audio.se = (step.audio.se || []).slice(0, 15);
            step.audio.se.push({ id: item.id, clip: c.name, display: item.display, length: c.length, loop: false });
            playSe(item.id, c.name);
            UI.status(`已添加音频：${c.name}`);
            UI.refresh();
          };
          clipBox.appendChild(btn);
        }
      }).catch((e) => {
        clipBox.innerHTML = `<div class="empty">解析失败：${escapeHtml(e.message)}</div>`;
      });
    }
    return;
  }

  const head = document.createElement("div");
  head.className = "lib-sub";
  head.innerHTML = `<span>BGM（点击设为当前步并试听）</span>`;
  elBody.appendChild(head);
  const list = document.createElement("div");
  list.style.maxHeight = "220px";
  list.style.overflowY = "auto";
  for (const b of bgms.slice(0, 200)) {
    const btn = document.createElement("button");
    btn.className = "list-btn";
    btn.textContent = `${b.display || b.logical}`;
    const active = step.audio && step.audio.bgm && step.audio.bgm.id === b.id;
    if (active) btn.classList.add("primary");
    btn.onclick = () => {
      step.audio.bgm = { id: b.id, display: b.display, logical: b.logical };
      syncBgm(step.audio.bgm);
      UI.status(`BGM：${b.display}`);
      UI.refresh();
    };
    list.appendChild(btn);
  }
  elBody.appendChild(list);

  const seHead = document.createElement("div");
  seHead.className = "lib-sub";
  seHead.innerHTML = `<span>SE / 语音（点开包后选择具体音频）</span>`;
  elBody.appendChild(seHead);
  const seList = document.createElement("div");
  seList.style.maxHeight = "260px";
  seList.style.overflowY = "auto";
  for (const s of ses.slice(0, 200)) {
    const btn = document.createElement("button");
    btn.className = "list-btn";
    btn.textContent = `${s.display || s.logical}`;
    btn.onclick = () => { expandedSe = s.id; renderLibrary(); };
    seList.appendChild(btn);
  }
  elBody.appendChild(seList);
}

function renderRichText() {
  const proj = S.project;
  if (!Array.isArray(proj.richPresets)) proj.richPresets = [];
  const presets = proj.richPresets;
  const info = document.createElement("div");
  info.className = "lib-sub";
  info.innerHTML = `<span>富文本预设 ${presets.length} 个</span><button class="small primary" id="rt-new">＋ 新建预设</button>`;
  elBody.appendChild(info);
  info.querySelector("#rt-new").onclick = () => openPresetEditor(null);

  const sel = S.textSelection;
  const hasSel = sel && sel.stepIndex === S.stepIndex && sel.end > sel.start;
  const hint = document.createElement("div");
  hint.className = "lib-sub";
  hint.innerHTML = `<span>${hasSel ? `已框选 ${sel.end - sel.start} 个字符，点“应用”生效` : "先在右侧正文里用鼠标框选文字，再点应用"}</span>`;
  elBody.appendChild(hint);

  for (const preset of presets) {
    const st = { ...BASE_TEXT_STYLE, ...(preset.style || {}) };
    const row = document.createElement("div");
    row.className = "preset";
    row.style.alignItems = "flex-start";
    const left = document.createElement("div");
    left.style.cssText = "min-width:0;flex:1";
    left.innerHTML = `<div class="p-name">${escapeHtml(preset.name)}</div>`;
    const sample = document.createElement("div");
    sample.style.cssText = `margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:${Math.max(13, Math.min(30, (st.size || 36) * 0.55))}px;color:${st.color};font-weight:${st.bold ? 700 : 400};font-style:${st.italic ? "italic" : "normal"};text-decoration:${st.underline ? "underline" : "none"};letter-spacing:${(st.letterSpacing || 0) * 0.5}px;text-shadow:${st.shadow ? "0 1px 2px #000" : "none"};${st.outline > 0 ? `-webkit-text-stroke:${Math.max(0.4, st.outline * 0.4)}px ${st.outlineColor};` : ""}`;
    sample.textContent = "示例文字 Aa 123";
    left.appendChild(sample);
    row.appendChild(left);
    const btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:4px;flex:0 0 auto";
    btns.appendChild(smallButton("应用", "small primary", () => applyRichPreset(preset)));
    btns.appendChild(smallButton("编辑", "small", () => openPresetEditor(preset)));
    btns.appendChild(smallButton("删除", "small danger", () => {
      proj.richPresets = proj.richPresets.filter((x) => x.id !== preset.id);
      UI.refresh();
    }));
    row.appendChild(btns);
    elBody.appendChild(row);
  }
  const tip = document.createElement("div");
  tip.className = "lib-sub";
  tip.innerHTML = `<span>富文本预设保存在工程里；修改预设只影响之后的应用</span>`;
  elBody.appendChild(tip);
}

function smallButton(label, cls, onclick) {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = label;
  b.onclick = onclick;
  return b;
}

function applyRichPreset(preset) {
  const sel = S.textSelection;
  if (!sel || sel.stepIndex !== S.stepIndex || sel.end <= sel.start) {
    UI.status("请先在画面下方正文里用鼠标框选要应用效果的文字");
    return;
  }
  const step = curStep();
  if (!step) return;
  step.dialog.rich = step.dialog.rich || [];
  step.dialog.rich.push({
    start: sel.start,
    end: sel.end,
    presetId: preset.id,
    style: { ...preset.style },
  });
  UI.status(`已应用富文本：${preset.name}（${sel.end - sel.start} 字）`);
  UI.refresh();
}

function openPresetEditor(preset) {
  const isNew = !preset;
  const p = preset
    ? JSON.parse(JSON.stringify(preset))
    : { id: "rt_" + Date.now().toString(36), name: "新预设", style: { ...BASE_TEXT_STYLE } };
  const s = { ...BASE_TEXT_STYLE, ...(p.style || {}) };
  const body = `
    <div class="row"><label>名称</label><input id="rt-name" value="${escAttr(p.name)}"></div>
    <div class="row"><label>字号</label><input id="rt-size" type="number" min="16" max="96" step="1" value="${s.size}">
      <label style="flex:0 0 auto;display:flex;gap:4px;align-items:center;font-size:12px"><input id="rt-bold" type="checkbox" ${s.bold ? "checked" : ""} style="width:auto">加粗</label>
      <label style="flex:0 0 auto;display:flex;gap:4px;align-items:center;font-size:12px"><input id="rt-italic" type="checkbox" ${s.italic ? "checked" : ""} style="width:auto">斜体</label>
      <label style="flex:0 0 auto;display:flex;gap:4px;align-items:center;font-size:12px"><input id="rt-underline" type="checkbox" ${s.underline ? "checked" : ""} style="width:auto">下划线</label>
    </div>
    <div class="row"><label>颜色</label><input id="rt-color" type="color" value="${s.color}"><label style="flex:0 0 64px;margin-left:10px">描边</label><input id="rt-outline" type="number" min="0" max="6" step="0.5" value="${s.outline}"><input id="rt-outlinecolor" type="color" value="${s.outlineColor}" style="flex:0 0 44px"></div>
    <div class="row"><label>字距</label><input id="rt-spacing" type="number" min="-4" max="12" step="0.5" value="${s.letterSpacing}">
      <label style="flex:0 0 auto;display:flex;gap:4px;align-items:center;font-size:12px"><input id="rt-shadow" type="checkbox" ${s.shadow ? "checked" : ""} style="width:auto">阴影</label></div>
  `;
  showLibModal(isNew ? "新建富文本预设" : "编辑富文本预设", body, [
    { label: "取消", onclick: closeLibModal },
    {
      label: "保存",
      cls: "primary",
      onclick: () => {
        p.name = ($("rt-name") && $("rt-name").value.trim()) || "未命名预设";
        p.style = {
          ...BASE_TEXT_STYLE,
          size: parseFloat($("rt-size").value) || 36,
          bold: $("rt-bold").checked,
          italic: $("rt-italic").checked,
          underline: $("rt-underline").checked,
          color: $("rt-color").value,
          outline: parseFloat($("rt-outline").value) || 0,
          outlineColor: $("rt-outlinecolor").value,
          letterSpacing: parseFloat($("rt-spacing").value) || 0,
          shadow: $("rt-shadow").checked,
        };
        if (isNew) S.project.richPresets.push(p);
        else {
          const idx = S.project.richPresets.findIndex((x) => x.id === p.id);
          if (idx >= 0) S.project.richPresets[idx] = p;
          else S.project.richPresets.push(p);
        }
        closeLibModal();
        UI.refresh();
        UI.status("已保存富文本预设");
      },
    },
  ]);
}

function showLibModal(title, bodyHtml, buttons) {
  const root = document.getElementById("modal-root");
  const mask = document.createElement("div");
  mask.className = "modal-mask";
  mask.innerHTML = `<div class="modal"><h3>${escapeHtml(title)}</h3><div class="m-body">${bodyHtml}</div><div class="m-foot"></div></div>`;
  const foot = mask.querySelector(".m-foot");
  for (const b of buttons || []) {
    const btn = document.createElement("button");
    btn.textContent = b.label;
    if (b.cls) btn.className = b.cls;
    btn.onclick = b.onclick;
    foot.appendChild(btn);
  }
  root.appendChild(mask);
}
function closeLibModal() {
  document.getElementById("modal-root").innerHTML = "";
}
function $(id) {
  return document.getElementById(id);
}
function escAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
