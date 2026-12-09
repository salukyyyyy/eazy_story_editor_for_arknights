import { getJSON } from "./api.js";

const infoCache = new Map();
const engine = {
  bgmId: null, intro: null, loop: null, bgmVolume: 1, seVolume: 1,
  fadeTimer: null, seLoops: new Map(), seOneShots: new Set(),
};
export const VOLUME = { bgm: 0.8, se: 0.9 };

function applyBgmVolume() {
  for (const a of [engine.intro, engine.loop]) {
    if (a) a.volume = VOLUME.bgm * engine.bgmVolume;
  }
}

async function getAudioInfo(id) {
  if (infoCache.has(id)) return infoCache.get(id);
  const p = getJSON(`/api/audio/${id}`)
    .then((d) => { infoCache.set(id, d); return d; })
    .catch((e) => { infoCache.delete(id); throw e; });
  infoCache.set(id, p);
  return p;
}

function stopNode(a) {
  if (!a) return;
  try { a.pause(); a.currentTime = 0; } catch (e) {}
}

export function stopBgm() {
  if (engine.fadeTimer) { clearInterval(engine.fadeTimer); engine.fadeTimer = null; }
  stopNode(engine.intro);
  stopNode(engine.loop);
  engine.intro = null;
  engine.loop = null;
  engine.bgmId = null;
}

export function setBgmVolume(volume, fadeMs = 0) {
  const target = Math.max(0, Math.min(1, volume == null ? 1 : volume));
  if (engine.fadeTimer) { clearInterval(engine.fadeTimer); engine.fadeTimer = null; }
  if (!(fadeMs > 0)) {
    engine.bgmVolume = target;
    applyBgmVolume();
    return;
  }
  const from = engine.bgmVolume;
  const start = performance.now();
  const dur = fadeMs * 1000;
  const tick = () => {
    const p = Math.min(1, (performance.now() - start) / dur);
    engine.bgmVolume = from + (target - from) * p;
    applyBgmVolume();
    if (p >= 1) {
      if (engine.fadeTimer) { clearInterval(engine.fadeTimer); engine.fadeTimer = null; }
      engine.bgmVolume = target;
      applyBgmVolume();
    }
  };
  tick();
  engine.fadeTimer = setInterval(tick, 40);
}

export function setSeVolume(volume) {
  const v = Math.max(0, Math.min(1, volume == null ? 1 : volume));
  engine.seVolume = v;
  for (const ent of engine.seLoops.values()) {
    if (!ent.fading) ent.audio.volume = VOLUME.se * v;
  }
}

function seKey(item) {
  return `${item.id || ""}|${item.clip || ""}`;
}

function fadeOutSeLoop(key, fadeMs) {
  const ent = engine.seLoops.get(key);
  if (!ent) return;
  engine.seLoops.delete(key);
  const audio = ent.audio;
  if (ent.timer) clearInterval(ent.timer);
  const startVolume = audio.volume;
  const duration = Math.max(0, fadeMs || 0) * 1000;
  if (!duration) {
    try { audio.pause(); audio.currentTime = 0; } catch (e) {}
    return;
  }
  const start = performance.now();
  ent.timer = setInterval(() => {
    const p = Math.min(1, (performance.now() - start) / duration);
    audio.volume = startVolume * (1 - p);
    if (p >= 1) {
      clearInterval(ent.timer);
      ent.timer = null;
      try { audio.pause(); audio.currentTime = 0; } catch (e) {}
    }
  }, 40);
}

/**
 * Synchronise looping SEs for the current step. Existing loops keep their
 * playback position; loops that disappear from the list fade out.
 */
export function syncSeLoops(list, volume, fadeMs = 0) {
  const targetVolume = Math.max(0, Math.min(1, volume == null ? engine.seVolume : volume));
  const desired = new Map();
  for (const item of list || []) {
    if (item && item.loop && item.id && item.clip) desired.set(seKey(item), item);
  }
  for (const key of [...engine.seLoops.keys()]) {
    if (!desired.has(key)) fadeOutSeLoop(key, fadeMs);
  }
  for (const [key, item] of desired) {
    let ent = engine.seLoops.get(key);
    if (!ent) {
      const audio = new Audio(`/api/audiofile/${item.id}/${encodeURIComponent(item.clip)}`);
      audio.loop = true;
      audio.volume = VOLUME.se * targetVolume;
      ent = { audio, timer: null, fading: false };
      engine.seLoops.set(key, ent);
      audio.play().catch(() => {});
    } else {
      if (ent.timer) { clearInterval(ent.timer); ent.timer = null; }
      ent.audio.volume = VOLUME.se * targetVolume;
    }
  }
}

export function stopSeLoops() {
  for (const key of [...engine.seLoops.keys()]) {
    const ent = engine.seLoops.get(key);
    if (!ent) continue;
    if (ent.timer) clearInterval(ent.timer);
    try { ent.audio.pause(); ent.audio.currentTime = 0; } catch (e) {}
  }
  engine.seLoops.clear();
}

export async function syncBgm(bgm, volume, fadeMs = 0) {
  try {
    if (!bgm || !bgm.id) { stopBgm(); return; }
    if (engine.bgmId === bgm.id) {
      if (volume != null) setBgmVolume(volume, fadeMs);
      return;
    }
    stopBgm();
    engine.bgmVolume = Math.max(0, Math.min(1, volume == null ? 1 : volume));
    engine.bgmId = bgm.id;
    const info = await getAudioInfo(bgm.id);
    const clips = info.clips || [];
    if (!clips.length) return;
    const url = (c) => `/api/audiofile/${bgm.id}/${encodeURIComponent(c.name)}`;
    const intro = clips.find((c) => /_intro$/i.test(c.name));
    const loop = clips.find((c) => /_loop$/i.test(c.name)) || clips[clips.length - 1];
    if (intro && loop && intro.name !== loop.name) {
      const a = new Audio(url(intro));
      a.volume = VOLUME.bgm * engine.bgmVolume;
      engine.intro = a;
      a.addEventListener("ended", () => {
        if (engine.bgmId !== bgm.id) return;
        const b = new Audio(url(loop));
        b.loop = true;
        b.volume = VOLUME.bgm * engine.bgmVolume;
        engine.loop = b;
        b.play().catch(() => {});
      });
      await a.play().catch(() => {});
    } else {
      const c = loop || clips[0];
      const b = new Audio(url(c));
      b.loop = true;
      b.volume = VOLUME.bgm * engine.bgmVolume;
      engine.loop = b;
      await b.play().catch(() => {});
    }
  } catch (e) {
    console.warn("bgm playback failed", e);
  }
}

export async function playSe(id, clip, volume) {
  try {
    if (!id || !clip) return;
    const a = new Audio(`/api/audiofile/${id}/${encodeURIComponent(clip)}`);
    a.volume = VOLUME.se * Math.max(0, Math.min(1, volume != null ? volume : engine.seVolume));
    const rec = { id, clip, audio: a };
    engine.seOneShots.add(rec);
    const cleanup = () => { engine.seOneShots.delete(rec); };
    a.addEventListener("ended", cleanup, { once: true });
    a.addEventListener("error", cleanup, { once: true });
    await a.play().catch(() => { cleanup(); });
  } catch (e) {}
}

/** Stop the currently playing instance(s) of one SE (loop or one-shot). */
export function stopSe(id, clip) {
  const key = `${id || ""}|${clip || ""}`;
  const ent = engine.seLoops.get(key);
  if (ent) {
    engine.seLoops.delete(key);
    if (ent.timer) clearInterval(ent.timer);
    try { ent.audio.pause(); ent.audio.currentTime = 0; } catch (e) {}
  }
  for (const rec of [...engine.seOneShots]) {
    if ((!id || rec.id === id) && (!clip || rec.clip === clip)) {
      engine.seOneShots.delete(rec);
      try { rec.audio.pause(); rec.audio.currentTime = 0; } catch (e) {}
    }
  }
}

export function stopAllSe() {
  stopSeLoops();
  for (const rec of [...engine.seOneShots]) {
    engine.seOneShots.delete(rec);
    try { rec.audio.pause(); rec.audio.currentTime = 0; } catch (e) {}
  }
}

export async function playClipOnce(id, clip) {
  await playSe(id, clip);
}

export { getAudioInfo };
