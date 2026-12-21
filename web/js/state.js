import { getJSON } from "./api.js";
import { cloneRichPresets, ensureProjectDefaults } from "./richtext.js";

export const S = {
  state: null,
  catalog: [],
  customItems: [],
  names: { operators: {}, skins: {}, chapters: {}, stories: {} },
  project: null,
  stepIndex: 0,
  playing: false,
  playback: { typing: false, shown: 0, full: "" },
  libTab: "background",
  libQuery: "",
  uiMode: "normal",
  liveEdit: false,
  oneShot: false,
  presetTarget: null,
  portraitCache: new Map(),
  stage: null,
  history: { undo: [], redo: [], lastJson: "", lastStep: 0, muted: false },
  autoSave: { pending: false, saving: false, timer: null, lastSavedAt: 0 },
};

export const UI = {
  refresh: () => {},
  status: (msg) => {},
  openSettings: () => {},
};

let seq = 0;
export function uid(prefix = "id") {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`;
}

export function operatorName(charId) {
  const op = S.names.operators[charId];
  return op ? op.name : "";
}

export function itemsOf(cat) {
  if (cat === "audio") {
    return S.catalog.filter((i) => i.cat === "bgm" || i.cat === "se");
  }
  if (cat === "charart") {
    return S.catalog.filter((i) => i.cat === "charart" || i.cat === "skin");
  }
  return S.catalog.filter((i) => i.cat === cat);
}

export function findItem(id) {
  return S.catalog.find((i) => i.id === id) || null;
}

export function blankStep(prev) {
  const p = prev || null;
  return {
    id: uid("step"),
    bg: p && p.bg ? { ...p.bg } : null,
    cg: p && p.cg ? { ...p.cg } : null,
    portraits: p ? p.portraits.map((x) => ({ ...x })) : [],
    overlays: p && Array.isArray(p.overlays) ? p.overlays.map((o) => ({ ...o, enter: false })) : [],
    cameraZoom: p && p.cameraZoom ? p.cameraZoom : 1,
    cameraZoomFrom: p && p.cameraZoom ? p.cameraZoom : 1,
    cameraZoomFade: p && p.cameraZoomFade ? p.cameraZoomFade : 0,
    cameraZoomEnter: false,
    rumble: p && p.rumble ? p.rumble : 0,
    bgBlur: p && p.bgBlur ? p.bgBlur : 0,
    cutin: p && p.cutin ? { ...p.cutin, enter: false } : null,
    hideDialog: false,
    subtitle: null,
    sticker: null,
    location: null,
    focusSlots: null,
    dimOthers: null,
    bgEffects: p && Array.isArray(p.bgEffects) ? p.bgEffects.map((b) => ({ ...b })) : [],
    dialog: {
      speaker: null,
      speakerAssetId: null,
      firstPerson: false,
      name: "",
      text: "",
      continuePrev: false,
      rich: [],
    },
    effects: [],
    interlude: p && p.interlude ? { ...p.interlude, enter: false } : null,
    audio: {
      bgm: p && p.audio && p.audio.bgm ? { ...p.audio.bgm } : null,
      bgmVolume: p && p.audio && p.audio.bgmVolume != null ? p.audio.bgmVolume : 1,
      bgmVolumeFade: 0,
      seVolume: p && p.audio && p.audio.seVolume != null ? p.audio.seVolume : 1,
      // One-shot SEs are per-step; looping SEs are状态 and keep playing into
      // the next step until they are removed from that step's list.
      se: p && p.audio && Array.isArray(p.audio.se)
        ? p.audio.se.filter((s) => s && s.loop).map((s) => ({ ...s }))
        : [],
    },
    transition: { type: "cut", duration: 0 },
  };
}

export function newProject() {
  S.project = ensureProjectDefaults({
    version: 1,
    name: "未命名",
    settings: { stage_width: 1920, stage_height: 1080 },
    richPresets: cloneRichPresets(),
    animPresets: [],
    steps: [blankStep(null)],
  });
  S.stepIndex = 0;
  S.playing = false;
  S.playback = { typing: false, shown: 0, full: "" };
  S.textSelection = null;
}

export function normalizeProject(project) {
  ensureProjectDefaults(project);
  S.project = project;
  S.stepIndex = Math.min(S.stepIndex, project.steps.length - 1);
  S.textSelection = null;
  return project;
}

export function setFirstPersonName(name, markStepIndex = null) {
  if (!S.project) return 0;
  const value = (name || "").trim() || "你";
  S.project.firstPersonName = value;
  let count = 0;
  S.project.steps.forEach((st, i) => {
    if (!st.dialog) st.dialog = {};
    if (!st.dialog.firstPerson && i !== markStepIndex) return;
    st.dialog.firstPerson = true;
    st.dialog.name = value;
    st.dialog.speaker = null;
    st.dialog.speakerAssetId = null;
    count += 1;
  });
  return count;
}

export function curStep() {
  if (!S.project) return null;
  return S.project.steps[S.stepIndex] || null;
}

export function ownText(i) {
  const st = S.project.steps[i];
  return st && st.dialog ? st.dialog.text || "" : "";
}

export function displayedText(i) {
  const steps = S.project ? S.project.steps : [];
  if (i < 0 || i >= steps.length) return "";
  const st = steps[i];
  const own = (st.dialog && st.dialog.text) || "";
  if (st.dialog && st.dialog.continuePrev && i > 0) {
    return displayedText(i - 1) + own;
  }
  return own;
}

export function prefixOf(i) {
  const steps = S.project ? S.project.steps : [];
  if (i <= 0 || i >= steps.length) return "";
  const st = steps[i];
  if (!st.dialog || !st.dialog.continuePrev) return "";
  return displayedText(i - 1);
}

export function speakerPortrait(step) {
  if (!step || !step.dialog || !step.dialog.speaker) return null;
  return step.portraits.find((p) => p.key === step.dialog.speaker) || null;
}

export async function ensurePortraitData(assetId) {
  if (S.portraitCache.has(assetId)) return S.portraitCache.get(assetId);
  const p = getJSON(`/api/portrait/${assetId}`).then((data) => {
    S.portraitCache.set(assetId, data);
    return data;
  });
  S.portraitCache.set(assetId, p);
  return p;
}

export function portraitDataSync(assetId) {
  const v = S.portraitCache.get(assetId);
  return v && typeof v.then !== "function" ? v : null;
}

export function portraitLabel(p) {
  const item = findItem(p.assetId);
  if (!item) return "立绘";
  const data = portraitDataSync(p.assetId);
  let s = item.operator || item.display || item.logical;
  if (data) {
    s += ` · 姿态${(p.groupIndex || 0) + 1}`;
    if (p.faceIndex > 0) s += ` · 表情${p.faceIndex}`;
  }
  return s;
}

// 单侧特写条：相邻步连续出现在同一侧时，只在该侧第一次出现时播放展开动画。
export function cutinSide(c) {
  if (!c) return null;
  return c.side || (Number(c.offsetX) < 0 ? "left" : "right");
}

export function cutinAnimatesAt(steps, index) {
  const list = steps || [];
  const step = list[index];
  const c = step && step.cutin;
  if (!c || !c.enter || !c.assetId) return false;
  const prev = index > 0 ? list[index - 1] : null;
  const pc = prev && prev.cutin;
  if (pc && pc.assetId && cutinSide(pc) === cutinSide(c)) return false;
  return true;
}

export function nextFreeSlot(step) {
  const used = new Set(step.portraits.map((p) => p.slot));
  for (const s of ["left", "center", "right"]) if (!used.has(s)) return s;
  return "center";
}
