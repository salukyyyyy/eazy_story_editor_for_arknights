// Deterministic MP4 export: per-frame canvas rendering + WebCodecs H.264 + mp4-muxer,
// with an OfflineAudioContext mixdown (BGM intro/loop + SE) muxed by ffmpeg on the backend.
import { S, cutinAnimatesAt } from "./state.js";
import { Stage } from "./stage.js";
import { postJSON } from "./api.js";

const RES = { "1080p": [1920, 1080], "1440p": [2560, 1440], "2160p": [3840, 2160] };

// Yield without setTimeout: timers are clamped to 1s in background tabs, which would
// throttle exports; MessageChannel tasks are not throttled.
function makeYielder() {
  if (typeof MessageChannel === "undefined") {
    return () => new Promise((r) => setTimeout(r, 0));
  }
  const ch = new MessageChannel();
  const queue = [];
  ch.port1.onmessage = () => {
    const resolve = queue.shift();
    if (resolve) resolve();
  };
  return () => new Promise((resolve) => {
    queue.push(resolve);
    ch.port2.postMessage(0);
  });
}
const yieldTask = makeYielder();

export function exportDimensions(settings) {
  const [width, height] = RES[settings.resolution] || RES["1080p"];
  return { width, height, fps: settings.fps || 30 };
}

function stepTiming(st, cfg, cutinAnimate = true) {
  const tr = st.transition && st.transition.type !== "cut" ? Math.max(0, st.transition.duration || 0.5) : 0;
  const text = (st.dialog && st.dialog.text) || "";
  const cps = cfg.typewriter_cps || 30;
  const typing = text.length ? text.length / cps : 0;
  let anim = 0;
  for (const a of [st.bgAnim, st.cgAnim]) if (a && a.duration > 0) anim = Math.max(anim, a.duration);
  for (const p of st.portraits || []) if (p.anim && p.anim.duration > 0) anim = Math.max(anim, p.anim.duration);
  for (const e of st.effects || []) if (e && e.duration > 0) anim = Math.max(anim, e.duration);
  if (st.interlude && st.interlude.enter && st.interlude.fadeMs > 0) {
    anim = Math.max(anim, st.interlude.fadeMs / 1000);
  }
  if (st.cutin && cutinAnimate && st.cutin.enter && st.cutin.fadeMs > 0) {
    anim = Math.max(anim, st.cutin.fadeMs / 1000);
  }
  if (st.cameraZoomEnter && st.cameraZoomFade > 0) {
    anim = Math.max(anim, st.cameraZoomFade / 1000);
  }
  for (const ov of st.overlays || []) {
    if (ov.enter && ov.fadeMs > 0) anim = Math.max(anim, ov.fadeMs / 1000);
  }
  if (st.location && st.location.title) {
    anim = Math.max(anim, (st.location.durationMs || 4400) / 1000);
  }
  const hold = (cfg.pause_base ?? 1.4) + (cfg.pause_per_char ?? 0.03) * text.length;
  const body = text.length ? Math.max(typing, anim) : anim;
  const total = Math.max(0.25, tr + body + (text.length ? hold : cfg.pause_base ?? 1.4));
  return { transition: tr, typing, anim, hold, total, text };
}

export function buildTimeline(project, settings, range) {
  const all = project.steps || [];
  let from = 0;
  let to = Math.max(0, all.length - 1);
  if (range) {
    from = Math.max(0, Math.min(all.length - 1, Math.floor(range.from ?? 0)));
    to = Math.max(from, Math.min(all.length - 1, Math.floor(range.to ?? all.length - 1)));
  }
  let t = 0;
  const steps = [];
  for (let i = from; i <= to; i++) {
    const tm = stepTiming(all[i], settings, cutinAnimatesAt(all, i));
    steps.push({ index: i, start: t, ...tm });
    t += tm.total;
  }
  return { steps, duration: t, from, to };
}

/* ---------------- audio ---------------- */

const infoCache = new Map();
const bufferCache = new Map();

async function getAudioInfo(id) {
  if (infoCache.has(id)) return infoCache.get(id);
  const d = await fetch(`/api/audio/${id}`, { cache: "no-store" }).then((r) => r.json());
  infoCache.set(id, d);
  return d;
}

async function decodeClip(ctx, id, clip) {
  const key = id + "/" + clip;
  if (bufferCache.has(key)) return bufferCache.get(key);
  const r = await fetch(`/api/audiofile/${id}/${encodeURIComponent(clip)}`);
  if (!r.ok) throw new Error("audio fetch failed: " + clip);
  const ab = await r.arrayBuffer();
  const buf = await ctx.decodeAudioData(ab.slice(0));
  bufferCache.set(key, buf);
  return buf;
}

async function scheduleBgm(ctx, seg) {
  const info = await getAudioInfo(seg.id);
  const clips = info.clips || [];
  if (!clips.length) return;
  const intro = clips.find((c) => /_intro$/i.test(c.name));
  const loop = clips.find((c) => /_loop$/i.test(c.name)) || clips[clips.length - 1];
  const total = ctx.length / ctx.sampleRate;
  const baseVolume = seg.volume != null ? seg.volume : 1;
  const master = ctx.createGain();
  // 单独的淡变节点：整首 BGM 衔接的淡入/淡出，与逐步音量事件互不干扰
  const fadeGain = ctx.createGain();
  master.connect(fadeGain);
  fadeGain.connect(ctx.destination);
  const fadeIn = Math.max(0, seg._fadeIn || 0);
  const fadeOut = Math.max(0, seg._fadeOut || 0);
  const startAt = Math.max(0, seg.start);
  const stopAt = Math.min(total, seg._stopAt != null ? seg._stopAt : seg.end);
  if (fadeIn > 0) {
    fadeGain.gain.setValueAtTime(0, startAt);
    fadeGain.gain.linearRampToValueAtTime(1, Math.min(stopAt, startAt + fadeIn));
  } else {
    fadeGain.gain.setValueAtTime(1, startAt);
  }
  if (fadeOut > 0) {
    const foStart = Math.min(stopAt, Math.max(startAt, seg.end));
    fadeGain.gain.setValueAtTime(1, foStart);
    fadeGain.gain.linearRampToValueAtTime(0, stopAt);
  }
  let current = 0.8 * baseVolume;
  master.gain.setValueAtTime(current, startAt);
  for (const ev of seg.volumeEvents || []) {
    const time = Math.max(0, Math.min(total, ev.time));
    const target = 0.8 * (ev.volume != null ? ev.volume : 1);
    const fade = Math.max(0, ev.fadeMs != null ? ev.fadeMs : 0);
    master.gain.setValueAtTime(current, time);
    if (fade > 0) master.gain.linearRampToValueAtTime(target, Math.min(total, time + fade));
    else master.gain.setValueAtTime(target, time);
    current = target;
  }
  // 这一段 BGM 只在 [seg.start, seg.end) 内播放：所有 buffer 源都必须在
  // seg.end 处 stop，否则最后一轮循环会越过切换点，和下一段 BGM 叠在一起。
  let t = startAt;
  if (intro && loop) {
    const ib = await decodeClip(ctx, seg.id, intro.name);
    if (t < total) {
      const src = ctx.createBufferSource();
      src.buffer = ib;
      src.connect(master);
      src.start(t);
      try { src.stop(Math.max(t, stopAt)); } catch (e) { /* ignore */ }
      t += ib.duration;
    }
  }
  const lb = await decodeClip(ctx, seg.id, loop.name);
  if (!lb) return;
  let guard = 0;
  while (t < stopAt - 0.02 && guard < 500) {
    guard += 1;
    const src = ctx.createBufferSource();
    src.buffer = lb;
    src.connect(master);
    src.start(t);
    try { src.stop(Math.max(t, stopAt)); } catch (e) { /* ignore */ }
    t += lb.duration;
  }
}

async function scheduleLoopSe(ctx, seg, fadeSec) {
  const buf = await decodeClip(ctx, seg.id, seg.clip);
  if (!buf) return;
  const total = ctx.length / ctx.sampleRate;
  if (seg.start >= total) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const gain = ctx.createGain();
  const volume = 0.9 * (seg.volume != null ? seg.volume : 1);
  gain.gain.setValueAtTime(volume, Math.max(0, seg.start));
  src.connect(gain);
  gain.connect(ctx.destination);
  const fade = Math.max(0, fadeSec || 0);
  const stopAt = Math.min(total, seg.end + (seg.end < total ? fade : 0));
  if (seg.end < total) {
    const fadeStart = Math.max(seg.start, seg.end);
    gain.gain.setValueAtTime(volume, fadeStart);
    if (fade > 0) gain.gain.linearRampToValueAtTime(0, Math.min(total, fadeStart + fade));
    else gain.gain.setValueAtTime(0, fadeStart);
  }
  src.start(Math.max(0, seg.start));
  src.stop(Math.max(0.01, stopAt));
}

function scheduleOne(ctx, buf, when, volume) {
  const total = ctx.length / ctx.sampleRate;
  if (!buf || when >= total) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = volume;
  src.connect(g);
  g.connect(ctx.destination);
  src.start(Math.max(0, when));
}

function audioBufferToWav(buffer) {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const sr = buffer.sampleRate;
  const bytes = 44 + len * numCh * 2;
  const ab = new ArrayBuffer(bytes);
  const view = new DataView(ab);
  const ws = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  ws(8, "WAVE");
  ws(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  ws(36, "data");
  view.setUint32(40, len * numCh * 2, true);
  const chans = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}

export async function renderAudio(project, timeline, settings, onProgress) {
  const sampleRate = 48000;
  const length = Math.max(1, Math.ceil(timeline.duration * sampleRate));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  onProgress?.({ stage: "audio", pct: 0.05, detail: "解析 BGM" });

  // BGM segments: a new segment starts whenever the bgm id changes.
  const segs = [];
  let cur = null;
  const crossfade = settings.bgm_crossfade != null ? Math.max(0, settings.bgm_crossfade) : 1.0;
  timeline.steps.forEach((s) => {
    const audio = project.steps[s.index].audio || {};
    const bgm = audio.bgm || null;
    const volume = audio.bgmVolume != null ? audio.bgmVolume : 1;
    if (!bgm) {
      if (cur) { cur.end = s.start; segs.push(cur); cur = null; }
      return;
    }
    if (!cur || cur.id !== bgm.id) {
      if (cur) { cur.end = s.start; segs.push(cur); }
      cur = {
        id: bgm.id, display: bgm.display || "",
        volume, lastVolume: volume, volumeEvents: [],
        start: s.start, end: timeline.duration,
      };
    } else if (volume !== cur.lastVolume) {
      cur.volumeEvents.push({ time: s.start, volume, fadeMs: crossfade });
      cur.lastVolume = volume;
    }
  });
  if (cur) { cur.end = timeline.duration; segs.push(cur); }
  // 整首 BGM 切换时的交叉淡变：旧曲在切换点后淡出、新曲在切换点淡入
  const switchFade = Math.max(0, Number(settings.bgm_switch_fade != null ? settings.bgm_switch_fade : 0));
  for (const seg of segs) {
    const fadeIn = seg.start > 0 ? switchFade : 0;
    const fadeOut = seg.end < timeline.duration ? switchFade : 0;
    seg._fadeIn = Math.min(fadeIn, Math.max(0, (seg.end - seg.start) * 0.5));
    seg._fadeOut = Math.min(fadeOut, Math.max(0, (seg.end - seg.start) * 0.5));
    seg._stopAt = Math.min(timeline.duration, seg.end + seg._fadeOut);
  }
  let done = 0;
  for (const seg of segs) {
    try { await scheduleBgm(ctx, seg); } catch (e) { console.warn("bgm schedule failed", seg.id, e); }
    done += 1;
    onProgress?.({ stage: "audio", pct: 0.1 + 0.5 * (done / Math.max(1, segs.length)), detail: "混音 BGM" });
  }

  // Looping SE segments: identical loops keep running across step boundaries;
  // they fade out when the next step no longer lists them.
  const loopSegs = [];
  const activeLoops = new Map();
  const seKey = (se) => `${se.id || ""}|${se.clip || ""}`;
  timeline.steps.forEach((s) => {
    const audio = project.steps[s.index].audio || {};
    const desired = new Map();
    for (const se of audio.se || []) {
      if (se && se.loop && se.id && se.clip) desired.set(seKey(se), se);
    }
    for (const [key, seg] of [...activeLoops]) {
      if (!desired.has(key)) {
        seg.end = s.start;
        activeLoops.delete(key);
        loopSegs.push(seg);
      }
    }
    for (const [key, se] of desired) {
      if (activeLoops.has(key)) continue;
      activeLoops.set(key, {
        id: se.id, clip: se.clip, start: s.start, end: timeline.duration,
        volume: audio.seVolume != null ? audio.seVolume : 1,
      });
    }
  });
  for (const seg of activeLoops.values()) loopSegs.push(seg);
  for (const seg of loopSegs) {
    try { await scheduleLoopSe(ctx, seg, crossfade); } catch (e) { /* ignore missing */ }
  }

  // One-shot SE / voice
  let seDone = 0;
  const oneShots = [];
  timeline.steps.forEach((s) => {
    const list = (project.steps[s.index].audio && project.steps[s.index].audio.se) || [];
    for (const se of list) if (!se.loop) oneShots.push({ se, step: s.index, start: s.start });
  });
  for (const item of oneShots) {
    const audio = project.steps[item.step].audio || {};
    try {
      const buf = await decodeClip(ctx, item.se.id, item.se.clip);
      const vol = audio.seVolume != null ? audio.seVolume : 1;
      scheduleOne(ctx, buf, item.start + 0.01, 0.9 * vol);
    } catch (e) { /* ignore missing */ }
    seDone += 1;
    onProgress?.({ stage: "audio", pct: 0.6 + 0.35 * (seDone / Math.max(1, oneShots.length)), detail: "混音 SE" });
  }
  onProgress?.({ stage: "audio", pct: 0.97, detail: "渲染音频" });
  const rendered = await ctx.startRendering();
  return audioBufferToWav(rendered);
}

/* ---------------- video ---------------- */

async function pickCodec(width, height, fps, bitrate) {
  // 高码率需要更高的 H.264 level（4.1 上限约 62.5Mbps，5.0 约 168Mbps，5.1 约 240Mbps）
  const high = bitrate >= 50e6;
  const cands = height >= 2160
    ? ["avc1.640034", "avc1.640033", "avc1.640032", "avc1.4d0034"]
    : height >= 1440
      ? ["avc1.640033", "avc1.640034", "avc1.640032", "avc1.4d0033", "avc1.640028"]
      : high
        ? ["avc1.640032", "avc1.640033", "avc1.640034", "avc1.4d0032", "avc1.640028"]
        : ["avc1.640028", "avc1.4d0028", "avc1.42001f"];
  for (const codec of cands) {
    try {
      const config = { codec, width, height, framerate: fps, bitrate, avc: { format: "avc" }, latencyMode: "quality" };
      const r = await VideoEncoder.isConfigSupported(config);
      if (r.supported) return codec;
    } catch (e) { /* try next */ }
  }
  throw new Error("当前浏览器不支持该分辨率/比特率的 H.264 编码（请用新版 Edge/Chrome，或把比特率调低一些）");
}

function locateStep(timeline, t) {
  const steps = timeline.steps;
  let lo = 0;
  let hi = steps.length - 1;
  let ans = steps[0];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid].start <= t) { ans = steps[mid]; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans;
}

export async function renderVideo(project, timeline, settings, onProgress, streamExportId = null) {
  if (typeof VideoEncoder === "undefined" || typeof Mp4Muxer === "undefined") {
    throw new Error("当前浏览器不支持 WebCodecs / mp4-muxer");
  }
  const { width, height, fps } = exportDimensions(settings);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const stage = new Stage(canvas);
  const totalFrames = Math.max(1, Math.ceil(timeline.duration * fps));
  const bitrateMbps = Math.min(300, Math.max(1, Number(settings && settings.bitrateMbps != null ? settings.bitrateMbps : 90) || 90));
  const bitrate = Math.round(bitrateMbps * 1e6);
  const codec = await pickCodec(width, height, fps, bitrate);

  // 长视频不再把所有编码结果留在内存里：有 export id 时把 MP4 分块
  // 直接写到服务端 video.mp4（按 StreamTarget 给出的字节偏移落盘）。
  let target;
  const uploadQueue = [];
  let uploadBytes = 0;
  let uploading = false;
  let uploadChain = Promise.resolve();
  let uploadError = null;
  const uploadChunk = async (bytes, position) => {
    const r = await fetch(`/api/export/chunk/${streamExportId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "X-Offset": String(position) },
      body: bytes,
    });
    if (!r.ok) throw new Error("视频分块上传失败：" + (await r.text()).slice(0, 160));
  };
  const startUpload = () => {
    if (uploading) return;
    uploading = true;
    uploadChain = (async () => {
      try {
        while (uploadQueue.length) {
          const item = uploadQueue.shift();
          uploadBytes -= item.bytes.length;
          await uploadChunk(item.bytes, item.position);
        }
      } catch (e) {
        uploadError = e;
      } finally {
        uploading = false;
      }
    })();
  };
  const waitUploads = async () => {
    while (uploading || uploadQueue.length) {
      if (uploadError) throw uploadError;
      await uploadChain;
    }
    if (uploadError) throw uploadError;
  };
  if (streamExportId) {
    target = new Mp4Muxer.StreamTarget({
      chunked: true,
      chunkSize: 4 * 1024 * 1024,
      onData: (data, position) => {
        if (uploadError) return;
        const bytes = data.slice();
        uploadQueue.push({ bytes, position });
        uploadBytes += bytes.length;
        startUpload();
      },
    });
  } else {
    target = new Mp4Muxer.ArrayBufferTarget();
  }
  const muxer = new Mp4Muxer.Muxer({
    target,
    video: { codec: "avc", width, height },
    fastStart: streamExportId ? false : "in-memory",
  });
  let encError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { encError = e; } },
    error: (e) => { encError = e; },
  });
  encoder.configure({ codec, width, height, framerate: fps, bitrate, avc: { format: "avc" }, latencyMode: "quality" });

  const saved = {
    stepIndex: S.stepIndex,
    playing: S.playing,
    playback: S.playback,
    renderClock: S.renderClock,
    previewAnim: S.previewAnim,
    project: S.project,
  };
  S.project = project;
  S.playing = true;
  S.previewAnim = null;
  const loopStart = performance.now();
  try {
    for (let f = 0; f < totalFrames; f++) {
      if (encError) throw encError;
      const t = f / fps;
      const s = locateStep(timeline, t);
      const st = project.steps[s.index] || {};
      S.stepIndex = s.index;
      S.renderClock = t * 1000;
      const cps = settings.typewriter_cps || 30;
      const shown = s.text.length
        ? Math.floor(Math.min(s.text.length, Math.max(0, t - (s.start + s.transition)) * cps))
        : 0;
      S.playback = {
        typing: false,
        shown,
        full: s.text,
        transition: null,
        animStart: null,
        animUntil: 0,
        bannerStart: (s.start + s.transition) * 1000,
        bannerSkipped: false,
      };
      if (s.transition > 0 && t < s.start + s.transition && st.transition && st.transition.type !== "cut") {
        S.playback.transition = { type: st.transition.type, start: s.start * 1000, duration: s.transition };
      }
      if (s.anim > 0) {
        S.playback.animStart = (s.start + s.transition) * 1000;
        S.playback.animUntil = S.playback.animStart + s.anim * 1000;
      }
      await stage.render();
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((f * 1e6) / fps),
        duration: Math.round(1e6 / fps),
      });
      encoder.encode(frame, { keyFrame: f % Math.max(1, Math.round(fps)) === 0 });
      frame.close();
      if (f % 4 === 0) {
        const elapsed = (performance.now() - loopStart) / 1000;
        onProgress?.({
          stage: "video",
          pct: (f + 1) / totalFrames,
          frame: f + 1,
          total: totalFrames,
          step: s.index,
          fps: elapsed > 0 ? Math.round((f + 1) / elapsed) : 0,
        });
        await yieldTask();
      }
      while (encoder.encodeQueueSize > 8) {
        await yieldTask();
      }
      if (uploadError) throw uploadError;
      // 如果分块上传落后于编码，先等一下，避免待上传数据再次堆满内存。
      if (uploadBytes > 64 * 1024 * 1024) await waitUploads();
    }
    await encoder.flush();
    muxer.finalize();
    if (streamExportId) {
      await waitUploads();
      return { width, height, fps, totalFrames };
    }
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    return { blob, width, height, fps, totalFrames };
  } finally {
    try { encoder.close(); } catch (e) {}
    S.stepIndex = saved.stepIndex;
    S.playing = saved.playing;
    S.playback = saved.playback;
    S.renderClock = saved.renderClock;
    S.previewAnim = saved.previewAnim;
    S.project = saved.project;
  }
}

/* ---------------- orchestration ---------------- */

async function putBinary(url, blob, onDetail) {
  onDetail?.("上传 " + (blob.size / 1024 / 1024).toFixed(1) + " MB");
  const r = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: blob,
  });
  if (!r.ok) throw new Error("上传失败：" + (await r.text()).slice(0, 200));
  return r.json();
}

export async function exportMp4(project, settings, onProgress) {
  const cfg = { ...((S.state && S.state.settings) || {}), ...settings };
  const range = settings && settings.range
    ? { from: Math.max(0, (settings.range.from || 1) - 1), to: Math.max(0, (settings.range.to || project.steps.length) - 1) }
    : null;
  const timeline = buildTimeline(project, cfg, range);
  onProgress?.({ stage: "prepare", pct: 0.01, detail: "预计时长 " + timeline.duration.toFixed(1) + " 秒" });

  // 先建立导出会话：视频边编码边分块写入服务端，不再把整段 MP4 留在浏览器内存。
  const begin = await postJSON("/api/export/begin", { project, settings: cfg });
  let audio = await renderAudio(project, timeline, cfg, onProgress);
  await putBinary(`/api/export/audio/${begin.id}`, audio, (d) => onProgress?.({ stage: "upload", pct: 0.35, detail: d }));
  audio = null;
  const video = await renderVideo(project, timeline, cfg, onProgress, begin.id);
  onProgress?.({ stage: "mux", pct: 0.95, detail: "ffmpeg 合并音视频…" });
  const res = await postJSON(`/api/export/finish/${begin.id}`, {});
  onProgress?.({ stage: "done", pct: 1, detail: "完成" });
  return { ...res, duration: timeline.duration, width: video.width, height: video.height, fps: video.fps, frames: video.totalFrames };
}
