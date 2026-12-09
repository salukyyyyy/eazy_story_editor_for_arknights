// Rich-text style presets, range handling and helpers.

export const BASE_TEXT_STYLE = {
  size: 36,
  bold: false,
  italic: false,
  underline: false,
  color: "#f2f2f2",
  outline: 0,
  outlineColor: "#000000",
  shadow: true,
  letterSpacing: 0,
};

function p(id, name, style) {
  return { id, name, style: { ...BASE_TEXT_STYLE, ...style } };
}

export const BUILTIN_RICH_PRESETS = [
  p("rt_emphasis", "强调·金色加粗", { size: 40, bold: true, color: "#f0c46a" }),
  p("rt_whisper", "旁白·灰色小字", { size: 30, color: "#9aa3b5" }),
  p("rt_title", "标题·大字", { size: 52, bold: true, color: "#ffffff" }),
  p("rt_outline", "描边·黑边", { size: 40, bold: true, outline: 1.5, outlineColor: "#000000" }),
  p("rt_warn", "警示·红色", { size: 40, bold: true, color: "#e05a5a" }),
  p("rt_soft", "低语·斜体", { size: 34, italic: true, color: "#cfd6e2" }),
];

export function cloneRichPresets() {
  return BUILTIN_RICH_PRESETS.map((x) => ({
    id: x.id,
    name: x.name,
    style: { ...BASE_TEXT_STYLE, ...x.style },
  }));
}

export function styleAt(spans, index) {
  let out = null;
  for (const span of spans || []) {
    if (index >= span.start && index < span.end && span.style) {
      out = { ...(out || {}), ...span.style };
    }
  }
  return out;
}

export function adjustRanges(oldText, newText, spans) {
  if (!spans || !spans.length) return spans || [];
  oldText = oldText || "";
  newText = newText || "";
  let p = 0;
  while (p < oldText.length && p < newText.length && oldText[p] === newText[p]) p++;
  let s = 0;
  while (
    s < oldText.length - p &&
    s < newText.length - p &&
    oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]
  ) s++;
  const removedEnd = oldText.length - s;
  const insertedLen = newText.length - s - p;
  const delta = newText.length - oldText.length;
  const mapStart = (pos) => {
    if (pos <= p) return pos;
    if (pos >= removedEnd) return pos + delta;
    return p;
  };
  const mapEnd = (pos) => {
    if (pos <= p) return pos;
    if (pos >= removedEnd) return pos + delta;
    return p + insertedLen;
  };
  const out = [];
  for (const span of spans) {
    const a = Math.max(0, Math.min(newText.length, mapStart(span.start)));
    const b = Math.max(0, Math.min(newText.length, mapEnd(span.end)));
    if (b > a) out.push({ ...span, start: a, end: b });
  }
  return out;
}

export function animationPresets() {
  return [
    { id: "an_shake", name: "震动", duration: 0.45, kind: "shake" },
    { id: "an_zoom", name: "缓慢推近", duration: 2.0, kind: "zoom" },
    { id: "an_fade", name: "淡入", duration: 0.8, kind: "fade" },
  ];
}

export function ensureProjectDefaults(project) {
  if (!project) return project;
  if (project.firstPersonName == null) project.firstPersonName = "你";
  if (!Array.isArray(project.richPresets) || !project.richPresets.length) {
    project.richPresets = cloneRichPresets();
  } else {
    // make sure every preset has the full style
    project.richPresets = project.richPresets.map((x) => ({
      ...x,
      style: { ...BASE_TEXT_STYLE, ...(x.style || {}) },
    }));
  }
  if (!Array.isArray(project.animPresets)) project.animPresets = animationPresets();
  for (const st of project.steps || []) {
    if (!st.dialog) st.dialog = {};
    if (st.dialog.speakerAssetId === undefined) st.dialog.speakerAssetId = null;
    if (st.dialog.firstPerson === undefined) st.dialog.firstPerson = false;
    if (!Array.isArray(st.dialog.rich)) st.dialog.rich = [];
    if (st.dialog.continuePrev === undefined) st.dialog.continuePrev = false;
    if (!st.audio) st.audio = { bgm: null, se: [] };
    if (!st.audio.se) st.audio.se = [];
    if (st.audio.bgmVolume == null) st.audio.bgmVolume = 1;
    if (st.audio.seVolume == null) st.audio.seVolume = 1;
    if (!st.transition) st.transition = { type: "cut", duration: 0 };
    if (!Array.isArray(st.effects)) st.effects = [];
    if (!Array.isArray(st.overlays)) st.overlays = [];
    if (st.cameraZoom == null) st.cameraZoom = 1;
    if (st.cameraZoomFrom == null) st.cameraZoomFrom = st.cameraZoom;
    if (st.cameraZoomFade == null) st.cameraZoomFade = 0;
    if (st.rumble == null) st.rumble = 0;
    if (st.bgBlur == null) st.bgBlur = 0;
    if (st.cutin === undefined) st.cutin = null;
    if (st.hideDialog === undefined) st.hideDialog = false;
    if (st.subtitle === undefined) st.subtitle = null;
    if (st.sticker === undefined) st.sticker = null;
    if (st.location === undefined) st.location = null;
    if (st.focusSlots === undefined) st.focusSlots = null;
    if (st.dimOthers === undefined) st.dimOthers = null;
    if (!Array.isArray(st.bgEffects)) st.bgEffects = [];
    for (const pt of st.portraits || []) {
      if (pt.anim === undefined) pt.anim = null;
      if (pt.silhouette === undefined) pt.silhouette = false;
      if (pt.offsetX === undefined) pt.offsetX = 0;
      if (pt.offsetY === undefined) pt.offsetY = 0;
      if (pt.alpha === undefined) pt.alpha = 1;
    }
  }
  return project;
}
