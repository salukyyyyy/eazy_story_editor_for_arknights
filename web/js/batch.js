// 批量编辑（画面 / 音频 / 立绘）——独立模块，不改动现有编辑逻辑。
import { S, UI, curStep, operatorName, nextFreeSlot, uid } from "./state.js";
import { thumbUrl, getJSON } from "./api.js";
import { getAudioInfo } from "./audio.js";
import { showModal, closeModal, escapeHtml } from "./modal.js";

const MAX_LIST = 60;

const state = {
  tab: "pic",
  from: 1,
  to: 1,
  pic: {
    bgMode: "keep",
    bgItem: null,
    cgMode: "keep",
    cgItem: null,
  },
  audio: {
    bgmMode: "keep",
    bgmItem: null,
    seMode: "keep",
    seItem: null,
    seClip: null,
    seClips: [],
    seLoop: true,
    seCopy: false,
  },
  portrait: {
    name: "",
    newName: "",
    newAsset: null,
    addIfMissing: true,
    from: 1,
    to: 1,
    segments: [],
  },
};

let mask = null;
let onApplied = null;

function stepCount() {
  return S.project && S.project.steps ? S.project.steps.length : 0;
}
function clampStep(n) {
  const total = stepCount();
  if (!total) return 1;
  n = Math.round(Number(n) || 1);
  return Math.min(total, Math.max(1, n));
}
function itemLabel(it) {
  return it ? it.display || it.logical || it.id : "";
}
function catalogOf(cat) {
  return (S.catalog || []).filter((i) => i.cat === cat);
}
function speakerNameOf(step) {
  return ((step && step.dialog && step.dialog.name) || "").trim();
}

/* ---------------- 各类操作 ---------------- */

function applyPic(from, to) {
  const steps = S.project.steps;
  let n = 0;
  for (let i = from - 1; i < to; i++) {
    const st = steps[i];
    if (!st) continue;
    if (state.pic.bgMode === "set" && state.pic.bgItem) {
      st.bg = { id: state.pic.bgItem.id, display: state.pic.bgItem.display, logical: state.pic.bgItem.logical };
      n++;
    } else if (state.pic.bgMode === "clear") {
      if (st.bg) n++;
      st.bg = null;
    }
    if (state.pic.cgMode === "set" && state.pic.cgItem) {
      st.cg = { id: state.pic.cgItem.id, display: state.pic.cgItem.display, logical: state.pic.cgItem.logical };
      n++;
    } else if (state.pic.cgMode === "clear") {
      if (st.cg) n++;
      st.cg = null;
    }
  }
  return n;
}

function applyAudio(from, to) {
  const steps = S.project.steps;
  let n = 0;
  for (let i = from - 1; i < to; i++) {
    const st = steps[i];
    if (!st) continue;
    if (!st.audio) st.audio = { bgm: null, se: [] };
    if (!Array.isArray(st.audio.se)) st.audio.se = [];
    if (state.audio.bgmMode === "set" && state.audio.bgmItem) {
      st.audio.bgm = {
        id: state.audio.bgmItem.id,
        display: state.audio.bgmItem.display,
        logical: state.audio.bgmItem.logical,
      };
      n++;
    } else if (state.audio.bgmMode === "clear") {
      st.audio.bgm = null;
      n++;
    }
    if (state.audio.seMode === "clear") {
      if (st.audio.se.length) n++;
      st.audio.se = [];
    } else if (state.audio.seMode === "add" && state.audio.seItem && state.audio.seClip) {
      const clip = state.audio.seClip;
      const keep = st.audio.se.filter((x) => !(x.id === state.audio.seItem.id && x.clip === clip.name));
      keep.push({
        id: state.audio.seItem.id,
        clip: clip.name,
        display: state.audio.seItem.display,
        length: clip.length,
        loop: !!state.audio.seLoop,
      });
      st.audio.se = keep.slice(-15);
      n++;
    } else if (state.audio.seMode === "copy" && curStep() && curStep().audio) {
      st.audio.se = (curStep().audio.se || []).map((x) => ({ ...x }));
      n++;
    }
  }
  return n;
}

// 找出某个说话者出现过的连续区段
function findSegments(name) {
  const steps = S.project.steps;
  const hits = [];
  for (let i = 0; i < steps.length; i++) {
    if (speakerNameOf(steps[i]) === name) hits.push(i);
  }
  const segs = [];
  for (const i of hits) {
    const last = segs[segs.length - 1];
    if (last && i === last.end + 1) last.end = i;
    else segs.push({ start: i, end: i });
  }
  return segs;
}

function speakerPortrait(st, name) {
  if (!st || !Array.isArray(st.portraits)) return null;
  if (st.dialog && st.dialog.speaker) {
    const byKey = st.portraits.find((p) => p.key === st.dialog.speaker);
    if (byKey) return byKey;
  }
  const it = st.portraits.find((p) => {
    const item = (S.catalog || []).find((c) => c.id === p.assetId);
    const nm = item ? operatorName(item.char_id) || item.operator || "" : "";
    return nm && nm === name;
  });
  return it || null;
}

function applyPortraitReplace(from, to) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  const asset = state.portrait.newAsset;
  if (!name || !asset) return 0;
  let n = 0;
  for (let i = from - 1; i < to; i++) {
    const st = steps[i];
    if (!st) continue;
    let p = speakerPortrait(st, name);
    if (!p) {
      if (!state.portrait.addIfMissing) continue;
      const it = (S.catalog || []).find((c) => c.id === asset.id);
      p = {
        key: uid("pt"),
        assetId: asset.id,
        groupIndex: 0,
        faceIndex: 0,
        slot: nextFreeSlot(st),
        x: 0,
        y: 0,
        scale: 1,
        flip: false,
        layer: (st.portraits || []).length,
      };
      if (!st.portraits) st.portraits = [];
      st.portraits.push(p);
      if (!st.dialog.speaker) st.dialog.speaker = p.key;
      if (it && !speakerNameOf(st)) {
        const nm = operatorName(it.char_id) || it.operator || "";
        if (nm) st.dialog.name = nm;
      }
      n++;
      continue;
    }
    p.assetId = asset.id;
    p.groupIndex = 0;
    p.faceIndex = 0;
    if (st.dialog && st.dialog.speaker === p.key) st.dialog.speakerAssetId = asset.id;
    n++;
  }
  return n;
}

function applyPortraitDelete(from, to) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  let n = 0;
  for (let i = from - 1; i < to; i++) {
    const st = steps[i];
    if (!st) continue;
    const before = (st.portraits || []).length;
    if (!before) continue;
    st.portraits = st.portraits.filter((p) => p !== speakerPortrait(st, name));
    if (st.portraits.length !== before) {
      n++;
      if (st.dialog && st.dialog.speaker && !st.portraits.some((p) => p.key === st.dialog.speaker)) {
        st.dialog.speaker = st.portraits.length ? st.portraits[0].key : null;
        if (!st.dialog.speaker) st.dialog.speakerAssetId = null;
      }
    }
  }
  return n;
}

function applyPortraitRename(from, to) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  const next = (state.portrait.newName || "").trim();
  if (!name || !next) return 0;
  let n = 0;
  for (let i = from - 1; i < to; i++) {
    const st = steps[i];
    if (!st || speakerNameOf(st) !== name) continue;
    st.dialog.name = next;
    n++;
  }
  return n;
}

/* ---------------- 渲染 ---------------- */

function pickerHtml(key) {
  return `<div class="batch-picker" data-picker="${key}">
      <div class="batch-pick-head">
        <input class="batch-search" placeholder="搜索名称（中文 / 英文）">
        <span class="batch-picked hint">未选择</span>
      </div>
      <div class="batch-list"></div>
    </div>`;
}

function renderPicker(key, cat, onChoose) {
  const box = mask.querySelector(`[data-picker="${key}"]`);
  if (!box) return;
  const list = box.querySelector(".batch-list");
  const search = box.querySelector(".batch-search");
  const picked = box.querySelector(".batch-picked");
  const all = catalogOf(cat);
  const draw = () => {
    const q = (search.value || "").trim().toLowerCase();
    const items = all.filter((i) => {
      if (!q) return true;
      return (itemLabel(i) + " " + (i.logical || "") + " " + (i.operator || "")).toLowerCase().includes(q);
    }).slice(0, MAX_LIST);
    list.innerHTML = items.map((i) => {
      const thumb = cat === "bgm" || cat === "se" ? "" : `<img loading="lazy" src="${thumbUrl(i.id)}" alt="">`;
      return `<button class="batch-item" data-id="${escapeHtml(i.id)}">${thumb}<span>${escapeHtml(itemLabel(i))}</span></button>`;
    }).join("") || `<div class="empty">没有匹配的素材</div>`;
    list.querySelectorAll(".batch-item").forEach((btn) => {
      btn.onclick = () => {
        const it = all.find((i) => i.id === btn.dataset.id);
        list.querySelectorAll(".batch-item").forEach((b) => b.classList.remove("on"));
        btn.classList.add("on");
        picked.textContent = itemLabel(it);
        onChoose(it);
      };
    });
  };
  search.oninput = draw;
  draw();
}

function render() {
  if (!mask) return;
  mask.querySelectorAll(".batch-tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === state.tab));
  mask.querySelectorAll(".batch-panel").forEach((p) => p.classList.toggle("hidden", p.dataset.panel !== state.tab));
  mask.querySelectorAll(".batch-range").forEach((r) => r.classList.toggle("hidden", r.dataset.for && !r.dataset.for.includes(state.tab)));
}

export function openBatchModal(applied) {
  if (!S.project || !S.project.steps || !S.project.steps.length) {
    UI.status("请先打开一个工程");
    return;
  }
  onApplied = typeof applied === "function" ? applied : null;
  const total = stepCount();
  const cur = S.stepIndex + 1;
  state.tab = "pic";
  state.from = cur;
  state.to = cur;
  state.pic = { bgMode: "keep", bgItem: null, cgMode: "keep", cgItem: null };
  state.audio = {
    bgmMode: "keep", bgmItem: null, seMode: "keep", seItem: null,
    seClip: null, seClips: [], seLoop: true, seCopy: false,
  };
  state.portrait = { name: "", newName: "", newAsset: null, addIfMissing: true, from: cur, to: cur, segments: [] };

  const body = `
    <div class="batch-tabs">
      <button class="batch-tab on" data-tab="pic">画面</button>
      <button class="batch-tab" data-tab="audio">音频</button>
      <button class="batch-tab" data-tab="portrait">立绘</button>
    </div>

    <div class="batch-range" data-for="pic audio">
      <label>步骤范围</label>
      <input id="batch-from" type="number" min="1" max="${total}" value="${cur}">
      <span>到</span>
      <input id="batch-to" type="number" min="1" max="${total}" value="${cur}">
      <span class="hint">共 ${total} 步 · 含首尾</span>
      <button class="small" id="batch-cur">从当前步</button>
      <button class="small" id="batch-all">全选</button>
    </div>

    <div class="batch-panel" data-panel="pic">
      <div class="batch-row">
        <label>背景</label>
        <select id="batch-bg-mode">
          <option value="keep">保持不变</option>
          <option value="set">替换为</option>
          <option value="clear">清除</option>
        </select>
      </div>
      <div id="batch-bg-picker" class="hidden">${pickerHtml("bg")}</div>
      <div class="batch-row">
        <label>CG / 插图</label>
        <select id="batch-cg-mode">
          <option value="keep">保持不变</option>
          <option value="set">替换为</option>
          <option value="clear">清除</option>
        </select>
      </div>
      <div id="batch-cg-picker" class="hidden">${pickerHtml("cg")}</div>
      <div class="hint">提示：数值按“从第 X 步到第 Y 步”生效；只改画面，不动立绘、对白与演出。</div>
    </div>

    <div class="batch-panel hidden" data-panel="audio">
      <div class="batch-row">
        <label>BGM</label>
        <select id="batch-bgm-mode">
          <option value="keep">保持不变</option>
          <option value="set">替换为</option>
          <option value="clear">清除</option>
        </select>
      </div>
      <div id="batch-bgm-picker" class="hidden">${pickerHtml("bgm")}</div>
      <div class="batch-row">
        <label>SE / 语音</label>
        <select id="batch-se-mode">
          <option value="keep">保持不变</option>
          <option value="clear">清除范围内全部 SE</option>
          <option value="add">添加一条 SE（追加到每一步）</option>
          <option value="copy">复制当前步的 SE 到范围内</option>
        </select>
        <label class="batch-inline"><input type="checkbox" id="batch-se-loop" checked> 循环</label>
      </div>
      <div id="batch-se-picker" class="hidden">
        ${pickerHtml("se")}
        <div class="batch-row"><label>片段</label><select id="batch-se-clip"></select></div>
      </div>
      <div class="hint">提示：SE 每条步骤最多保留 15 条；循环 SE 会从该步持续到被移除的步骤。</div>
    </div>

    <div class="batch-panel hidden" data-panel="portrait">
      <div class="batch-row">
        <label>说话者名称</label>
        <input id="batch-sp-name" list="batch-sp-names" placeholder="输入说话者名（如：博士 / 阿米娅）">
        <datalist id="batch-sp-names"></datalist>
        <button class="small" id="batch-sp-find">查找出现位置</button>
      </div>
      <div id="batch-sp-segments" class="batch-segments hint">尚未查找</div>
      <div class="batch-range" id="batch-pt-range">
        <label>替换范围</label>
        <input id="batch-pt-from" type="number" min="1" max="${total}" value="${cur}">
        <span>到</span>
        <input id="batch-pt-to" type="number" min="1" max="${total}" value="${cur}">
        <button class="small" id="batch-pt-fill">用整段</button>
      </div>
      <div class="batch-row">
        <label>替换立绘为</label>
        <span id="batch-pt-picked" class="hint">未选择</span>
        <label class="batch-inline"><input type="checkbox" id="batch-pt-add" checked> 该步没有立绘时添加</label>
      </div>
      <div id="batch-pt-picker" class="hidden">${pickerHtml("pt")}</div>
      <div class="batch-row">
        <label>并入操作</label>
        <button class="small primary" id="batch-pt-replace">批量替换立绘</button>
        <button class="small" id="batch-pt-delete">批量删除立绘</button>
      </div>
      <div class="batch-row">
        <label>改名</label>
        <input id="batch-sp-newname" placeholder="把该说话者的名字改成">
        <button class="small" id="batch-sp-rename">批量改名</button>
      </div>
      <div class="hint">提示：区段根据“说话者名称”精确匹配；点区段可把范围设为该段，再批量替换立绘（表情/差分重置为默认）。</div>
    </div>
  `;

  mask = showModal("批量编辑", body, [
    { label: "关闭", onclick: () => { mask = null; closeModal(); } },
    {
      label: "应用",
      cls: "primary",
      onclick: () => {
        const from = clampStep(mask.querySelector("#batch-from").value);
        const to = clampStep(mask.querySelector("#batch-to").value);
        const a = Math.min(from, to);
        const b = Math.max(from, to);
        let count = 0;
        const msgs = [];
        if (state.tab === "pic") {
          count = applyPic(a, b);
          if (state.pic.bgMode !== "keep" || state.pic.cgMode !== "keep") msgs.push(`画面已批量更新 ${a}–${b} 步`);
        } else if (state.tab === "audio") {
          count = applyAudio(a, b);
          msgs.push(`音频已批量更新 ${a}–${b} 步`);
        } else {
          const pa = Math.min(clampStep(mask.querySelector("#batch-pt-from").value), clampStep(mask.querySelector("#batch-pt-to").value));
          const pb = Math.max(clampStep(mask.querySelector("#batch-pt-from").value), clampStep(mask.querySelector("#batch-pt-to").value));
          if (state.portrait.newAsset) {
            count = applyPortraitReplace(pa, pb);
            msgs.push(`已替换 ${count} 步的立绘（${pa}–${pb}）`);
          } else {
            UI.status("请先在“替换立绘为”里选择一个立绘");
            return;
          }
        }
        mask = null;
        closeModal();
        if (onApplied) onApplied(msgs.join("；") || `批量编辑已应用（${count} 处）`);
      },
    },
  ]);

  // 顶部页签
  mask.querySelectorAll(".batch-tab").forEach((btn) => {
    btn.onclick = () => { state.tab = btn.dataset.tab; render(); };
  });

  // 范围
  const fromEl = mask.querySelector("#batch-from");
  const toEl = mask.querySelector("#batch-to");
  const syncRange = () => { state.from = clampStep(fromEl.value); state.to = clampStep(toEl.value); };
  fromEl.oninput = syncRange;
  toEl.oninput = syncRange;
  mask.querySelector("#batch-cur").onclick = () => { fromEl.value = S.stepIndex + 1; toEl.value = S.stepIndex + 1; syncRange(); };
  mask.querySelector("#batch-all").onclick = () => { fromEl.value = 1; toEl.value = total; syncRange(); };

  // 画面
  const bgMode = mask.querySelector("#batch-bg-mode");
  const cgMode = mask.querySelector("#batch-cg-mode");
  const bgPicker = mask.querySelector("#batch-bg-picker");
  const cgPicker = mask.querySelector("#batch-cg-picker");
  bgMode.onchange = () => {
    state.pic.bgMode = bgMode.value;
    bgPicker.classList.toggle("hidden", bgMode.value !== "set");
  };
  cgMode.onchange = () => {
    state.pic.cgMode = cgMode.value;
    cgPicker.classList.toggle("hidden", cgMode.value !== "set");
  };
  renderPicker("bg", "background", (it) => { state.pic.bgItem = it; });
  renderPicker("cg", "cg", (it) => { state.pic.cgItem = it; });

  // 音频
  const bgmMode = mask.querySelector("#batch-bgm-mode");
  const bgmPicker = mask.querySelector("#batch-bgm-picker");
  bgmMode.onchange = () => {
    state.audio.bgmMode = bgmMode.value;
    bgmPicker.classList.toggle("hidden", bgmMode.value !== "set");
  };
  renderPicker("bgm", "bgm", (it) => { state.audio.bgmItem = it; });

  const seMode = mask.querySelector("#batch-se-mode");
  const sePicker = mask.querySelector("#batch-se-picker");
  const seClipSel = mask.querySelector("#batch-se-clip");
  const seLoop = mask.querySelector("#batch-se-loop");
  seMode.onchange = () => {
    state.audio.seMode = seMode.value;
    sePicker.classList.toggle("hidden", seMode.value !== "add");
  };
  seLoop.onchange = () => { state.audio.seLoop = seLoop.checked; };
  renderPicker("se", "se", async (it) => {
    state.audio.seItem = it;
    seClipSel.innerHTML = `<option>解析中…</option>`;
    try {
      const info = await getAudioInfo(it.id);
      const clips = (info.clips || []).slice(0, 200);
      state.audio.seClips = clips;
      seClipSel.innerHTML = clips
        .map((c, i) => `<option value="${i}">${escapeHtml(c.name)} (${c.length.toFixed(1)}s)</option>`)
        .join("") || `<option value="">（无片段）</option>`;
      state.audio.seClip = clips[0] || null;
    } catch (e) {
      seClipSel.innerHTML = `<option value="">解析失败</option>`;
      UI.status("读取音频片段失败：" + e.message);
    }
  });
  seClipSel.onchange = () => {
    const i = Number(seClipSel.value);
    state.audio.seClip = state.audio.seClips[i] || null;
  };

  // 立绘
  const nameEl = mask.querySelector("#batch-sp-name");
  const namesList = mask.querySelector("#batch-sp-names");
  const segBox = mask.querySelector("#batch-sp-segments");
  const ptFrom = mask.querySelector("#batch-pt-from");
  const ptTo = mask.querySelector("#batch-pt-to");
  const names = Array.from(new Set((S.project.steps || []).map(speakerNameOf).filter(Boolean)));
  namesList.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");

  const renderSegments = () => {
    const name = (nameEl.value || "").trim();
    state.portrait.name = name;
    state.portrait.segments = name ? findSegments(name) : [];
    if (!name) { segBox.innerHTML = "尚未查找"; segBox.classList.add("hint"); return; }
    if (!state.portrait.segments.length) {
      segBox.innerHTML = `没有找到说话者为「${escapeHtml(name)}」的步骤`;
      return;
    }
    segBox.classList.remove("hint");
    segBox.innerHTML = state.portrait.segments.map((s, i) => {
      const a = s.start + 1;
      const b = s.end + 1;
      const n = b - a + 1;
      return `<button class="seg" data-i="${i}">第 ${a}–${b} 步（${n} 步）</button>`;
    }).join("");
    segBox.querySelectorAll(".seg").forEach((btn) => {
      btn.onclick = () => {
        const s = state.portrait.segments[Number(btn.dataset.i)];
        ptFrom.value = s.start + 1;
        ptTo.value = s.end + 1;
        segBox.querySelectorAll(".seg").forEach((x) => x.classList.remove("on"));
        btn.classList.add("on");
      };
    });
  };
  mask.querySelector("#batch-sp-find").onclick = renderSegments;
  nameEl.oninput = () => { state.portrait.name = (nameEl.value || "").trim(); };
  mask.querySelector("#batch-pt-fill").onclick = () => {
    if (!state.portrait.segments.length) { renderSegments(); }
    if (state.portrait.segments.length) {
      ptFrom.value = state.portrait.segments[0].start + 1;
      ptTo.value = state.portrait.segments[state.portrait.segments.length - 1].end + 1;
    }
  };

  const ptPicked = mask.querySelector("#batch-pt-picked");
  const ptPicker = mask.querySelector("#batch-pt-picker");
  ptPicker.classList.remove("hidden");
  renderPicker("pt", "portrait", (it) => {
    state.portrait.newAsset = it;
    ptPicked.textContent = itemLabel(it);
  });
  mask.querySelector("#batch-pt-add").onchange = (e) => { state.portrait.addIfMissing = e.target.checked; };
  const newNameEl = mask.querySelector("#batch-sp-newname");
  mask.querySelector("#batch-pt-delete").onclick = () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称并查找"); return; }
    const a = Math.min(clampStep(ptFrom.value), clampStep(ptTo.value));
    const b = Math.max(clampStep(ptFrom.value), clampStep(ptTo.value));
    const n = applyPortraitDelete(a, b);
    closeModal(); mask = null;
    if (onApplied) onApplied(`已删除 ${n} 步中该说话者的立绘（${a}–${b}）`);
  };
  mask.querySelector("#batch-pt-replace").onclick = () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称并查找"); return; }
    if (!state.portrait.newAsset) { UI.status("请先在下方选择一个立绘"); return; }
    const a = Math.min(clampStep(ptFrom.value), clampStep(ptTo.value));
    const b = Math.max(clampStep(ptFrom.value), clampStep(ptTo.value));
    const n = state.portrait.addIfMissing ? applyPortraitReplace(a, b) : applyPortraitReplace(a, b);
    closeModal(); mask = null;
    if (onApplied) onApplied(`已替换 ${n} 步的立绘（${a}–${b}）`);
  };
  mask.querySelector("#batch-sp-rename").onclick = () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称"); return; }
    const next = (newNameEl.value || "").trim();
    if (!next) { UI.status("请输入新名字"); return; }
    state.portrait.newName = next;
    const a = Math.min(clampStep(ptFrom.value), clampStep(ptTo.value));
    const b = Math.max(clampStep(ptFrom.value), clampStep(ptTo.value));
    const n = applyPortraitRename(a, b);
    closeModal(); mask = null;
    if (onApplied) onApplied(`已把 ${n} 步的说话者改名为「${next}」（${a}–${b}）`);
  };

  render();
}
