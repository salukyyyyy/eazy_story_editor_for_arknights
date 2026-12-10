// 批量编辑（画面 / 音频 / 立绘）——独立模块，不改动现有编辑逻辑。
import { S, UI, curStep, operatorName, nextFreeSlot, uid, ensurePortraitData, findItem } from "./state.js";
import { thumbUrl } from "./api.js";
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
    newData: null,
    groupIndex: 0,
    addIfMissing: true,
    from: 1,
    to: 1,
    segments: [],
    selected: [],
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
  const base = (S.catalog || []).filter((i) => i.cat === cat);
  const customItems = (S.customItems || []).filter((i) => i.cat === cat);
  return base.concat(customItems);
}
function speakerNameOf(step) {
  return ((step && step.dialog && step.dialog.name) || "").trim();
}

function itemById(id) {
  return findItem(id) || (S.customItems || []).find((i) => i.id === id) || null;
}

function charNameOfPortrait(p) {
  if (!p) return "";
  const item = itemById(p.assetId);
  if (!item) return "";
  return (operatorName(item.char_id) || item.operator || item.logical || item.display || "").trim();
}

// 一个立绘可被哪些名字检索到：中文名、char_id、逻辑名，以及去掉 n07/_1 后的角色前缀
function charAliasesOfPortrait(p) {
  if (!p) return [];
  const item = itemById(p.assetId);
  if (!item) return [];
  const out = new Set();
  const add = (v) => {
    const s = String(v || "").trim();
    if (s) out.add(s);
  };
  add(item.operator);
  add(operatorName(item.char_id));
  add(item.char_id);
  add(item.logical);
  add(item.display);
  add(item.name);
  const lg = String(item.logical || "");
  const m = lg.match(/^(char_\d+_[a-z0-9]+?)(?:n\d+)?_\d+$/i);
  if (m) {
    add(m[1]);
    add(operatorName(m[1]));
  }
  return [...out];
}

function portraitMatchesName(p, name) {
  const n = String(name || "").trim();
  if (!n) return false;
  return charAliasesOfPortrait(p).some((a) => a === n || a.startsWith(n) || n.startsWith(a));
}

function charPortraitsOf(st, name) {
  return ((st && st.portraits) || []).filter((p) => portraitMatchesName(p, name));
}

// 该步“主舞台上”是否有这个角色（不再只按说话者匹配）
function stepHasChar(st, name) {
  if (!st || !name) return false;
  if (charPortraitsOf(st, name).length) return true;
  // 兜底：立绘角色名解析不出来时，若该步说话者就在场上且名字匹配
  if (st.dialog && st.dialog.name === name && st.dialog.speaker) {
    return ((st.portraits || []).some((p) => p.key === st.dialog.speaker));
  }
  return false;
}

function speakerIsChar(st, name) {
  if (!st || !st.dialog) return false;
  const sp = (st.portraits || []).find((p) => p.key === st.dialog.speaker);
  if (sp) return charNameOfPortrait(sp) === name || st.dialog.name === name;
  return (st.dialog.name || "").trim() === name;
}
function faceKey(name) {
  const s = String(name || "");
  const i = s.indexOf("$");
  return i >= 0 ? s.slice(0, i) : s;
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

// 找出某个角色在主舞台上出现过的连续区段
function findSegments(name) {
  const steps = S.project.steps;
  const hits = [];
  for (let i = 0; i < steps.length; i++) {
    if (stepHasChar(steps[i], name)) hits.push(i);
  }
  const segs = [];
  for (const i of hits) {
    const last = segs[segs.length - 1];
    if (last && i === last.end + 1) last.end = i;
    else segs.push({ start: i, end: i });
  }
  return segs;
}

// 勾选区段 -> 0 基步骤下标（去重、升序）
function selectedIndices() {
  const out = new Set();
  for (const si of state.portrait.selected || []) {
    const seg = state.portrait.segments[si];
    if (!seg) continue;
    for (let i = seg.start; i <= seg.end; i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

function rangeIndices(from, to) {
  const out = [];
  for (let i = from - 1; i < to; i++) out.push(i);
  return out;
}

// 有勾选区段就用勾选的，否则用「替换范围」输入框
function targetIndices(mask, fromSel, toSel) {
  const picked = selectedIndices();
  if (picked.length) return { indices: picked, mode: "segments" };
  const from = clampStep(mask.querySelector(fromSel).value);
  const to = clampStep(mask.querySelector(toSel).value);
  return { indices: rangeIndices(Math.min(from, to), Math.max(from, to)), mode: "range" };
}

function speakerPortrait(st, name) {
  if (!st || !Array.isArray(st.portraits)) return null;
  if (st.dialog && st.dialog.speaker) {
    const byKey = st.portraits.find((p) => p.key === st.dialog.speaker);
    if (byKey) return byKey;
  }
  const it = st.portraits.find((p) => {
    const item = (S.catalog || []).find((c) => c.id === p.assetId) ||
      (S.customItems || []).find((c) => c.id === p.assetId);
    const nm = item ? operatorName(item.char_id) || item.operator || "" : "";
    return nm && nm === name;
  });
  return it || null;
}

async function replacePortraitsAt(indices) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  const asset = state.portrait.newAsset;
  const result = { count: 0, missing: [] };
  if (!name || !asset) return result;
  const newData = state.portrait.newData || await ensurePortraitData(asset.id).catch(() => null);
  if (!newData || !newData.groups || !newData.groups.length) {
    UI.status("读取新立绘的姿态失败，请重试");
    return result;
  }
  let gi = state.portrait.groupIndex || 0;
  if (gi >= newData.groups.length) gi = 0;
  const newGroup = newData.groups[gi];
  const newFaces = newGroup.faces || [];

  for (const i of indices) {
    const st = steps[i];
    if (!st) continue;
    const targets = charPortraitsOf(st, name);
    // 只在“该角色在主舞台在场”的步里操作；不在场的步一律跳过
    if (!targets.length) continue;
    for (const p of targets) {
      // 按原立绘的表情后缀匹配新立绘组：3$1 -> 3
      let oldKey = "";
      try {
        const oldData = await ensurePortraitData(p.assetId);
        if (oldData && oldData.groups) {
          const og = oldData.groups[p.groupIndex || 0] || oldData.groups[0];
          const oldFace = og && p.faceIndex > 0 ? og.faces[p.faceIndex - 1] : null;
          if (oldFace) oldKey = faceKey(oldFace.name);
        }
      } catch (e) { /* ignore */ }
      let newFaceIndex = 0;
      let matched = null;
      if (oldKey) {
        const idx = newFaces.findIndex((f) => faceKey(f.name) === oldKey);
        if (idx >= 0) {
          newFaceIndex = idx + 1;
          matched = newFaces[idx];
        }
      }
      if (oldKey && !matched) {
        result.missing.push({ step: i + 1, expr: oldKey });
      }
      p.assetId = asset.id;
      p.groupIndex = gi;
      p.faceIndex = newFaceIndex;
      if (asset.stage_scale != null) {
        const k = 1920 / 1280;
        p.baseScale = Number(asset.stage_scale) || 1;
        p.baseOffsetY = (Number(asset.stage_y) || 0) / k;
      }
      if (st.dialog && st.dialog.speaker === p.key) st.dialog.speakerAssetId = asset.id;
      result.count++;
    }
  }
  return result;
}

function deletePortraitsAt(indices) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  let n = 0;
  for (const i of indices) {
    const st = steps[i];
    if (!st) continue;
    const targets = charPortraitsOf(st, name);
    if (!targets.length) continue;
    st.portraits = st.portraits.filter((p) => !targets.includes(p));
    n++;
    if (st.dialog && st.dialog.speaker && !st.portraits.some((p) => p.key === st.dialog.speaker)) {
      st.dialog.speaker = st.portraits.length ? st.portraits[0].key : null;
      if (!st.dialog.speaker) st.dialog.speakerAssetId = null;
    }
  }
  return n;
}

function renameSpeakerAt(indices) {
  const steps = S.project.steps;
  const name = state.portrait.name;
  const next = (state.portrait.newName || "").trim();
  if (!name || !next) return 0;
  let n = 0;
  for (const i of indices) {
    const st = steps[i];
    if (!st || !speakerIsChar(st, name)) continue;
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

function missingReport(missing) {
  const rows = missing.slice(0, 200).map((m) => `<li>第 ${m.step} 步：原表情 ${escapeHtml(m.expr)} → 新立绘没有对应表情，已用默认表情</li>`).join("");
  const more = missing.length > 200 ? `<li>…… 其余 ${missing.length - 200} 项省略</li>` : "";
  showModal("替换完成，但部分表情缺失", `
    <div class="hint">新立绘组里找不到这些表情，已自动替换为默认表情。共 ${missing.length} 处：</div>
    <ul class="batch-missing">${rows}${more}</ul>`, [{ label: "知道了", onclick: closeModal }]);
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
  state.portrait = {
    name: "", newName: "", newAsset: null, newData: null, groupIndex: 0,
    addIfMissing: true, from: cur, to: cur, segments: [], selected: [],
  };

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
        <label>角色名称</label>
        <input id="batch-sp-name" list="batch-sp-names" placeholder="角色名 / char_id / 立绘名（匹配主舞台在场的所有步）">
        <datalist id="batch-sp-names"></datalist>
        <select id="batch-sp-pick" style="max-width:190px"><option value="">从场上角色选择…</option></select>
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
      </div>
      <div id="batch-pt-picker">${pickerHtml("pt")}</div>
      <div class="batch-row">
        <label>新姿态</label>
        <select id="batch-pt-group"><option value="0">姿态 1</option></select>
        <span class="hint">表情按原立绘后缀自动匹配；缺失时用默认表情并列出清单</span>
      </div>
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
      <div class="hint">提示：按角色在主舞台上的立绘匹配；只对含该角色的步生效，区间中它不在场的步不会被修改。</div>
    </div>
  `;

  mask = showModal("批量编辑", body, [
    { label: "关闭", onclick: () => { mask = null; closeModal(); } },
    {
      label: "应用",
      cls: "primary",
      onclick: async () => {
        const from = clampStep(mask.querySelector("#batch-from").value);
        const to = clampStep(mask.querySelector("#batch-to").value);
        const a = Math.min(from, to);
        const b = Math.max(from, to);
        let msgs = [];
        if (state.tab === "pic") {
          const n = applyPic(a, b);
          if (state.pic.bgMode !== "keep" || state.pic.cgMode !== "keep") msgs.push(`画面已批量更新 ${a}–${b} 步`);
          else { UI.status("请先选择要替换或清除的画面内容"); return; }
        } else if (state.tab === "audio") {
          applyAudio(a, b);
          msgs.push(`音频已批量更新 ${a}–${b} 步`);
        } else {
          if (!state.portrait.name) { UI.status("请先输入说话者名称并查找"); return; }
          if (!state.portrait.newAsset) { UI.status("请先选择一个立绘"); return; }
          const t = targetIndices(mask, "#batch-pt-from", "#batch-pt-to");
          if (!t.indices.length) { UI.status("没有可操作的范围"); return; }
          const res = await replacePortraitsAt(t.indices);
          msgs.push(`已替换 ${res.count} 步的立绘（${t.indices.length} 步范围内）`);
          mask = null; closeModal();
          if (onApplied) onApplied(msgs.join("；"));
          if (res.missing.length) missingReport(res.missing);
          return;
        }
        mask = null;
        closeModal();
        if (onApplied) onApplied(msgs.join("；"));
      },
    },
  ]);

  mask.querySelectorAll(".batch-tab").forEach((btn) => {
    btn.onclick = () => { state.tab = btn.dataset.tab; render(); };
  });

  const fromEl = mask.querySelector("#batch-from");
  const toEl = mask.querySelector("#batch-to");
  const syncRange = () => { state.from = clampStep(fromEl.value); state.to = clampStep(toEl.value); };
  fromEl.oninput = syncRange;
  toEl.oninput = syncRange;
  mask.querySelector("#batch-cur").onclick = () => { fromEl.value = S.stepIndex + 1; toEl.value = S.stepIndex + 1; syncRange(); };
  mask.querySelector("#batch-all").onclick = () => { fromEl.value = 1; toEl.value = total; syncRange(); };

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
    if (it.custom) {
      state.audio.seClips = [{ name: it.clip || "main", length: it.length || 0 }];
      seClipSel.innerHTML = `<option value="0">${escapeHtml(it.clip || "main")} (${(it.length || 0).toFixed(1)}s)</option>`;
      state.audio.seClip = state.audio.seClips[0];
      return;
    }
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

  // ---------- 立绘 ----------
  const nameEl = mask.querySelector("#batch-sp-name");
  const namesList = mask.querySelector("#batch-sp-names");
  const segBox = mask.querySelector("#batch-sp-segments");
  const ptFrom = mask.querySelector("#batch-pt-from");
  const ptTo = mask.querySelector("#batch-pt-to");
  const nameSet = new Set();
  const onStage = new Map();
  for (const st of S.project.steps || []) {
    const stepNames = new Set();
    for (const p of st.portraits || []) {
      const nm = charNameOfPortrait(p);
      if (nm) {
        nameSet.add(nm);
        stepNames.add(nm);
      }
      for (const a of charAliasesOfPortrait(p)) {
        if (a) nameSet.add(a);
      }
    }
    if (speakerNameOf(st)) nameSet.add(speakerNameOf(st));
    for (const nm of stepNames) onStage.set(nm, (onStage.get(nm) || 0) + 1);
  }
  const names = Array.from(nameSet);
  namesList.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
  const pickEl = mask.querySelector("#batch-sp-pick");
  for (const [nm, cnt] of [...onStage].sort((a, b) => b[1] - a[1])) {
    const opt = document.createElement("option");
    opt.value = nm;
    opt.textContent = `${nm}（${cnt} 步）`;
    pickEl.appendChild(opt);
  }
  pickEl.onchange = () => {
    if (!pickEl.value) return;
    nameEl.value = pickEl.value;
    state.portrait.name = pickEl.value;
    renderSegments();
  };

  const updateSegSummary = () => {
    const sum = segBox.querySelector("#batch-seg-sum");
    if (!sum) return;
    const picked = state.portrait.selected || [];
    if (!picked.length) {
      sum.textContent = "未勾选区段时，按下方「替换范围」生效";
      return;
    }
    let steps = 0;
    for (const si of picked) {
      const seg = state.portrait.segments[si];
      if (seg) steps += seg.end - seg.start + 1;
    }
    sum.textContent = `已勾选 ${picked.length} 个区段，共 ${steps} 步`;
  };

  const renderSegments = () => {
    const name = (nameEl.value || "").trim();
    state.portrait.name = name;
    state.portrait.segments = name ? findSegments(name) : [];
    state.portrait.selected = [];
    if (!name) { segBox.innerHTML = "尚未查找"; segBox.classList.add("hint"); return; }
    if (!state.portrait.segments.length) {
      segBox.innerHTML = `没有找到「${escapeHtml(name)}」在主舞台上出现的步骤`;
      return;
    }
    segBox.classList.remove("hint");
    segBox.innerHTML = `
      <div class="batch-seg-tools">
        <label class="batch-inline"><input type="checkbox" id="batch-seg-all"> 全选</label>
        <button class="small" id="batch-seg-invert">反选</button>
        <span id="batch-seg-sum" class="hint"></span>
      </div>
      <div class="batch-seg-list">
        ${state.portrait.segments.map((s, i) => {
          const a = s.start + 1;
          const b = s.end + 1;
          const n = b - a + 1;
          return `<label class="batch-seg-row"><input type="checkbox" class="batch-seg-chk" data-i="${i}">
            <span>第 ${a}–${b} 步（${n} 步）</span>
            <button class="small seg-fill" type="button" data-i="${i}">填入范围</button></label>`;
        }).join("")}
      </div>`;
    const chks = () => [...segBox.querySelectorAll(".batch-seg-chk")];
    const sync = () => {
      state.portrait.selected = chks().filter((c) => c.checked).map((c) => Number(c.dataset.i));
      updateSegSummary();
    };
    chks().forEach((c) => { c.onchange = sync; });
    const all = segBox.querySelector("#batch-seg-all");
    if (all) all.onchange = () => { chks().forEach((c) => { c.checked = all.checked; }); sync(); };
    const inv = segBox.querySelector("#batch-seg-invert");
    if (inv) inv.onclick = () => { chks().forEach((c) => { c.checked = !c.checked; }); if (all) all.checked = false; sync(); };
    segBox.querySelectorAll(".seg-fill").forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const seg = state.portrait.segments[Number(btn.dataset.i)];
        // 切回“范围模式”：清空勾选，避免两种目标同时生效
        chks().forEach((c) => { c.checked = false; });
        if (all) all.checked = false;
        sync();
        ptFrom.value = seg.start + 1;
        ptTo.value = seg.end + 1;
      };
    });
    sync();
  };
  mask.querySelector("#batch-sp-find").onclick = renderSegments;
  nameEl.oninput = () => { state.portrait.name = (nameEl.value || "").trim(); };
  mask.querySelector("#batch-pt-fill").onclick = () => {
    if (!state.portrait.segments.length) renderSegments();
    if (state.portrait.segments.length) {
      ptFrom.value = state.portrait.segments[0].start + 1;
      ptTo.value = state.portrait.segments[state.portrait.segments.length - 1].end + 1;
    }
  };

  const ptPicked = mask.querySelector("#batch-pt-picked");
  const groupSel = mask.querySelector("#batch-pt-group");
  renderPicker("pt", "portrait", async (it) => {
    state.portrait.newAsset = it;
    state.portrait.newData = null;
    state.portrait.groupIndex = 0;
    ptPicked.textContent = itemLabel(it);
    groupSel.innerHTML = `<option value="0">姿态 1</option>`;
    try {
      const data = await ensurePortraitData(it.id);
      state.portrait.newData = data;
      const groups = (data && data.groups) || [];
      groupSel.innerHTML = groups.map((g, i) => `<option value="${i}">姿态 ${i + 1}（${(g.faces || []).length} 表情）</option>`).join("") || `<option value="0">姿态 1</option>`;
    } catch (e) {
      UI.status("读取立绘姿态失败：" + e.message);
    }
  });
  groupSel.onchange = () => { state.portrait.groupIndex = Number(groupSel.value) || 0; };

  mask.querySelector("#batch-pt-delete").onclick = () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称并查找"); return; }
    const t = targetIndices(mask, "#batch-pt-from", "#batch-pt-to");
    if (!t.indices.length) { UI.status("没有可操作的范围"); return; }
    const n = deletePortraitsAt(t.indices);
    mask = null; closeModal();
    if (onApplied) onApplied(`已删除 ${n} 步中该说话者的立绘（${t.indices.length} 步范围内）`);
  };
  mask.querySelector("#batch-pt-replace").onclick = async () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称并查找"); return; }
    if (!state.portrait.newAsset) { UI.status("请先选择一个立绘"); return; }
    const t = targetIndices(mask, "#batch-pt-from", "#batch-pt-to");
    if (!t.indices.length) { UI.status("没有可操作的范围"); return; }
    const res = await replacePortraitsAt(t.indices);
    mask = null; closeModal();
    if (onApplied) onApplied(`已替换 ${res.count} 步的立绘（${t.indices.length} 步范围内）`);
    if (res.missing.length) missingReport(res.missing);
  };
  const newNameEl = mask.querySelector("#batch-sp-newname");
  mask.querySelector("#batch-sp-rename").onclick = () => {
    if (!state.portrait.name) { UI.status("请先输入说话者名称"); return; }
    const next = (newNameEl.value || "").trim();
    if (!next) { UI.status("请输入新名字"); return; }
    state.portrait.newName = next;
    const t = targetIndices(mask, "#batch-pt-from", "#batch-pt-to");
    if (!t.indices.length) { UI.status("没有可操作的范围"); return; }
    const n = renameSpeakerAt(t.indices);
    mask = null; closeModal();
    if (onApplied) onApplied(`已把 ${n} 步的说话者改名为「${next}」（${t.indices.length} 步范围内）`);
  };

  render();
}
