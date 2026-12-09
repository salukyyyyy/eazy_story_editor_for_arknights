// Staging presets ported from ST_Ark_StoryPlayer's staging-presets.ts semantics,
// expressed with the editor's step-level fields.

export const PRESET_CATEGORIES = {
  actor: "立绘动作",
  react: "瞬时反应",
  impact: "冲击 / 战斗",
  transition: "回忆 / 转场",
  camera: "镜头 / 遮幅",
  state: "特写 / 状态",
  env: "环境 / 光影",
  audio: "音频",
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pickPortrait(step, ctx) {
  const key = (ctx && ctx.targetKey) || (step.dialog && step.dialog.speaker);
  if (key) {
    const found = step.portraits.find((p) => p.key === key);
    if (found) return found;
  }
  return step.portraits[0] || null;
}

function findPortrait(step, ctx) {
  const p = pickPortrait(step, ctx);
  if (!p) return null;
  const item = ctx && ctx.findItem ? ctx.findItem(p.assetId) : null;
  return { p, item };
}

function setOverlay(step, overlay, opts = {}) {
  const type = overlay.type;
  step.overlays = step.overlays || [];
  step.overlays = step.overlays.filter((o) => {
    if (o.type !== type) return true;
    if (type === "bars") return (o.side || "h") !== (overlay.side || "h");
    return false;
  });
  if (overlay.off) {
    step.overlays = step.overlays.filter((o) => {
      if (o.type !== type) return true;
      if (type === "bars") return (o.side || "h") !== (overlay.side || "h");
      return false;
    });
    return;
  }
  step.overlays.push({ ...overlay, enter: true, fadeMs: opts.fadeMs != null ? opts.fadeMs : 800 });
}

function removeOverlay(step, type) {
  step.overlays = (step.overlays || []).filter((o) => o.type !== type);
}

function setCamera(step, scale, fadeMs) {
  step.cameraZoomFrom = step.cameraZoom != null ? step.cameraZoom : 1;
  step.cameraZoom = scale;
  step.cameraZoomFade = Math.max(0, fadeMs || 0);
  step.cameraZoomEnter = true;
}

function motion(step, ctx, kind, params) {
  const found = findPortrait(step, ctx);
  if (!found) return { error: "当前步骤没有可作用的立绘" };
  const p = found.p;
  const intensity = params.intensity || "mid";
  const duration = { light: 0.3, mid: 0.4, heavy: 0.55 }[intensity] || 0.4;
  if (kind === "silhouette") {
    p.silhouette = params.on !== false;
    return null;
  }
  if (kind === "emoji") {
    const slot = p.slot || "center";
    const x = slot === "left" ? -300 : slot === "right" ? 300 : 0;
    step.effects = step.effects || [];
    step.effects.push({
      type: "emoji",
      kind: params.kind || "question",
      x,
      y: 170,
      duration: params.duration || 1.2,
    });
    return null;
  }
  if (kind === "nod") {
    p.anim = {
      duration: duration,
      keys: [
        { t: 0, x: 0, y: 0, scale: 1, alpha: 1 },
        { t: 0.35, x: 0, y: -16, scale: 1, alpha: 1 },
        { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
      ],
    };
    return null;
  }
  if (kind === "startle") {
    p.anim = {
      duration: duration,
      keys: [
        { t: 0, x: 0, y: 0, scale: 1, alpha: 1 },
        { t: 0.25, x: 0, y: -30, scale: 1.01, alpha: 1 },
        { t: 0.55, x: 0, y: 4, scale: 1, alpha: 1 },
        { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
      ],
    };
    return null;
  }
  if (kind === "shiver") {
    const amp = intensity === "heavy" ? 14 : intensity === "light" ? 5 : 9;
    const keys = [];
    const n = intensity === "heavy" ? 16 : 10;
    for (let i = 0; i <= n; i++) {
      keys.push({
        t: i / n,
        x: Math.sin(i * 2.3) * amp * (1 - i / n),
        y: 0,
        scale: 1,
        alpha: 1,
      });
    }
    p.anim = { duration: duration + 0.2, keys };
    return null;
  }
  if (kind === "lunge") {
    const dist = intensity === "heavy" ? 160 : intensity === "light" ? 60 : 110;
    const dir = params.direction === "left" ? -1 : 1;
    p.anim = {
      duration: 0.48,
      keys: [
        { t: 0, x: 0, y: 0, scale: 1, alpha: 1 },
        { t: 0.3, x: dist * dir, y: 0, scale: 1, alpha: 1, ease: "easeOut" },
        { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
      ],
    };
    return null;
  }
  if (kind === "step_closer" || kind === "step_back" || kind === "lean_in" || kind === "reset_pos") {
    const oldX = p.offsetX || 0;
    const oldY = p.offsetY || 0;
    const oldScale = p.scale || 1;
    if (kind === "step_closer") {
      const dist = intensity === "heavy" ? 90 : intensity === "light" ? 30 : 55;
      const dir = params.direction === "left" ? -1 : params.direction === "right" ? 1
        : (p.slot === "left" ? 1 : p.slot === "right" ? -1 : 0);
      if (p.slot === "center" && dir === 0) {
        p.scale = oldScale * 1.08;
        p.anim = {
          duration: 0.9,
          keys: [
            { t: 0, x: 0, y: 0, scale: oldScale / p.scale, alpha: 1 },
            { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
          ],
        };
      } else {
        const delta = dist * dir;
        p.offsetX = oldX + delta;
        p.anim = {
          duration: 0.9,
          keys: [
            { t: 0, x: -delta, y: 0, scale: 1, alpha: 1 },
            { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
          ],
        };
      }
    } else if (kind === "step_back") {
      const dist = intensity === "heavy" ? 90 : intensity === "light" ? 30 : 55;
      const dir = params.direction === "left" ? -1 : 1;
      const delta = dist * dir;
      p.offsetX = oldX + delta;
      p.anim = {
        duration: 1.0,
        keys: [
          { t: 0, x: -delta, y: 0, scale: 1, alpha: 1 },
          { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
        ],
      };
    } else if (kind === "lean_in") {
      p.scale = oldScale * (intensity === "heavy" ? 1.12 : 1.06);
      p.anim = {
        duration: 0.85,
        keys: [
          { t: 0, x: 0, y: 0, scale: oldScale / p.scale, alpha: 1 },
          { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
        ],
      };
    } else {
      p.offsetX = 0;
      p.offsetY = 0;
      p.scale = 1;
      p.anim = {
        duration: 0.8,
        keys: [
          { t: 0, x: oldX, y: oldY, scale: oldScale, alpha: 1 },
          { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
        ],
      };
    }
    return null;
  }
  return { error: "未知立绘动作" };
}

export function applyPreset(step, preset, params = {}, ctx = {}) {
  if (!step || !preset) return { error: "无预设" };
  const p = { ...params };
  const speed = p.speed || "normal";
  const fast = speed === "fast";
  const slow = speed === "slow";
  switch (preset.id) {
    case "actor.nod":
    case "actor.startle":
    case "actor.shiver":
    case "actor.lunge":
    case "actor.step_closer":
    case "actor.step_back":
    case "actor.lean_in":
    case "actor.reset_pos":
      return motion(step, ctx, preset.id.split(".")[1], p) || null;
    case "actor.silhouette":
      return motion(step, ctx, "silhouette", p) || null;
    case "actor.emoji":
      return motion(step, ctx, "emoji", p) || null;
    case "actor.fade_enter":
    case "actor.fade_exit":
    case "actor.slide_enter":
    case "actor.slide_exit":
    case "actor.hologram_ghost": {
      const found = findPortrait(step, ctx);
      if (!found) return { error: "当前步骤没有可作用的立绘" };
      const portrait = found.p;
      const dur = fast ? 0.5 : slow ? 1.5 : 1.0;
      if (preset.id === "actor.fade_enter") {
        portrait.alpha = 1;
        portrait.anim = { duration: dur, keys: [
          { t: 0, x: 0, y: 0, scale: 1, alpha: 0 },
          { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
        ] };
      } else if (preset.id === "actor.fade_exit") {
        portrait.alpha = 0;
        portrait.anim = { duration: dur, keys: [
          { t: 0, x: 0, y: 0, scale: 1, alpha: 1 },
          { t: 1, x: 0, y: 0, scale: 1, alpha: 0 },
        ] };
      } else if (preset.id === "actor.hologram_ghost") {
        portrait.alpha = p.on === false ? 1 : (p.level === "strong" ? 0.52 : 0.7);
      } else {
        const dist = p.distance === "small" ? 90 : p.distance === "far" ? 240 : 160;
        const dir = p.direction === "right" ? 1 : p.direction === "left" ? -1
          : (portrait.slot === "right" ? 1 : -1);
        const dx = dist * dir;
        if (preset.id === "actor.slide_enter") {
          portrait.offsetX = 0;
          portrait.alpha = 1;
          portrait.anim = { duration: dur, keys: [
            { t: 0, x: -dx, y: 0, scale: 1, alpha: 0 },
            { t: 1, x: 0, y: 0, scale: 1, alpha: 1 },
          ] };
        } else {
          portrait.offsetX = 0;
          portrait.alpha = 0;
          portrait.anim = { duration: dur, keys: [
            { t: 0, x: 0, y: 0, scale: 1, alpha: 1 },
            { t: 1, x: dx, y: 0, scale: 1, alpha: 0 },
          ] };
        }
      }
      return null;
    }
    case "scene.black_cut":
      step.transition = { type: "black", duration: fast ? 1.0 : slow ? 4.5 : 3.5 };
      return null;
    case "scene.white_cut":
      step.transition = { type: "flash", duration: fast ? 0.9 : slow ? 4.0 : 2.7 };
      return null;
    case "scene.crossfade":
      step.transition = { type: "fade", duration: fast ? 0.45 : slow ? 1.8 : 1.0 };
      return null;
    case "impact.slash":
    case "impact.explosion":
    case "impact.thunder":
    case "impact.damage_red": {
      const heavy = p.intensity === "heavy";
      const light = p.intensity === "light";
      const color = preset.id === "impact.damage_red" ? "#ff2020"
        : preset.id === "impact.thunder" ? "#eaf6ff" : "#ffffff";
      step.effects = step.effects || [];
      step.effects.push({ type: "flash", duration: heavy ? 0.5 : light ? 0.24 : 0.34, color });
      step.effects.push({ type: "shake", duration: heavy ? 0.7 : light ? 0.4 : 0.52, intensity: heavy ? 13 : light ? 5 : 8 });
      return null;
    }
    case "comm.signal_glitch":
      step.effects = step.effects || [];
      step.effects.push({ type: "glitch", duration: fast ? 0.4 : slow ? 1.4 : 0.8 });
      return null;
    case "camera.speedline":
      if (p.on === false) removeOverlay(step, "speedline");
      else setOverlay(step, { type: "speedline", color: "rgba(255,255,255,0.72)" }, { fadeMs: 300 });
      return null;
    case "camera.curtain_diagonal":
      if (p.on === false) removeOverlay(step, "diagonal");
      else setOverlay(step, {
        type: "diagonal", corner: p.corner || "bottom_left",
        amount: p.level === "strong" ? 0.28 : 0.18,
      }, { fadeMs: fast ? 350 : slow ? 1400 : 800 });
      return null;
    case "monologue.dim_open":
      step.hideDialog = true;
      setOverlay(step, { type: "tint", color: "#000000", alpha: p.dim === "high" ? 0.72 : p.dim === "low" ? 0.4 : 0.55 },
        { fadeMs: fast ? 400 : slow ? 1400 : 800 });
      return null;
    case "monologue.dim_close":
      step.hideDialog = false;
      step.subtitle = null;
      step.sticker = null;
      removeOverlay(step, "tint");
      return null;
    case "monologue.clear_text":
      step.subtitle = null;
      step.sticker = null;
      return null;
    case "monologue.sticker_line": {
      step.hideDialog = true;
      const align = p.align || "center";
      step.sticker = {
        text: (p.text && p.text.trim()) || step.dialog.text || "……",
        x: align === "left" ? 260 : 290,
        y: 220,
        width: align === "left" ? 760 : 700,
        size: 24,
        align,
        fadeMs: 600,
        enter: true,
      };
      if (p.dim) setOverlay(step, { type: "tint", color: "#000000", alpha: p.dim === "high" ? 0.72 : 0.5 }, { fadeMs: 700 });
      return null;
    }
    case "monologue.subtitle_card": {
      step.hideDialog = true;
      step.subtitle = {
        text: (p.text && p.text.trim()) || step.dialog.text || "……",
        x: 290,
        y: 335,
        width: 700,
        size: 26,
        align: p.align || "center",
        fadeMs: 600,
        enter: true,
      };
      if (p.dim) setOverlay(step, { type: "tint", color: "#000000", alpha: p.dim === "high" ? 0.72 : 0.5 }, { fadeMs: 700 });
      return null;
    }
    case "state.eyelid_close":
      setOverlay(step, { type: "eyelid", amount: p.level === "strong" ? 0.5 : 0.35 }, { fadeMs: fast ? 400 : slow ? 1600 : 900 });
      step.hideDialog = true;
      return null;
    case "state.eyelid_wake":
      removeOverlay(step, "eyelid");
      step.transition = { type: "fade", duration: fast ? 0.6 : slow ? 2.2 : 1.3 };
      step.hideDialog = false;
      return null;
    case "state.mind_shock": {
      const mode = p.mode || "invert";
      if (mode === "off") removeOverlay(step, "mindshock");
      else setOverlay(step, {
        type: "mindshock", mode: mode === "chaos" ? "chaos" : "invert",
        amount: p.level === "strong" ? 0.92 : 0.6,
      }, { fadeMs: fast ? 300 : slow ? 1200 : 650 });
      return null;
    }
    case "scene.flashback_in":
      setOverlay(step, { type: "grayscale", amount: 0.9 }, { fadeMs: fast ? 500 : slow ? 2200 : 1500 });
      step.transition = { type: "flash", duration: fast ? 0.5 : slow ? 2.2 : 1.5 };
      return null;
    case "scene.flashback_out":
      removeOverlay(step, "grayscale");
      step.transition = { type: "flash", duration: fast ? 0.45 : slow ? 2.0 : 1.2 };
      return null;
    case "camera.cinema_bars":
      if (p.on === false) removeOverlay(step, "bars");
      else setOverlay(step, {
        type: "bars", side: "h", amount: p.level === "strong" ? 0.17 : 0.11,
        color: "#000000", enter: true,
      }, { fadeMs: fast ? 350 : slow ? 1400 : 800 });
      return null;
    case "camera.curtain_side":
      if (p.on === false) removeOverlay(step, "bars");
      else setOverlay(step, {
        type: "bars", side: "v", amount: p.level === "strong" ? 0.22 : 0.13,
        color: "#000000", enter: true,
      }, { fadeMs: fast ? 350 : slow ? 1400 : 800 });
      return null;
    case "camera.zoom_in":
      setCamera(step, p.level === "strong" ? 1.18 : 1.08, fast ? 450 : slow ? 1600 : 900);
      return null;
    case "camera.zoom_reset":
      setCamera(step, 1, fast ? 450 : slow ? 1600 : 900);
      return null;
    case "camera.bg_pan": {
      const scale = p.level === "strong" ? 1.2 : 1.12;
      const offset = p.level === "strong" ? 60 : 32;
      const dir = p.direction || "right";
      const xFrom = dir === "right" ? -offset : dir === "left" ? offset : 0;
      const xTo = dir === "right" ? offset : dir === "left" ? -offset : 0;
      const yFrom = dir === "up" ? offset : dir === "down" ? -offset : 0;
      const yTo = dir === "up" ? -offset : dir === "down" ? offset : 0;
      step.bgAnim = {
        duration: fast ? 1.0 : slow ? 3.8 : 2.2,
        keys: [
          { t: 0, x: xFrom, y: yFrom, scale, alpha: 1, ease: "easeInOut" },
          { t: 1, x: xTo, y: yTo, scale, alpha: 1 },
        ],
      };
      return null;
    }
    case "camera.blur_bg":
      step.bgBlur = p.on === false ? 0 : (p.level === "strong" ? 10 : 5);
      return null;
    case "camera.rumble_start":
      step.rumble = p.intensity === "heavy" ? 16 : p.intensity === "light" ? 5 : 10;
      return null;
    case "camera.rumble_stop":
      step.rumble = 0;
      return null;
    case "env.tint": {
      const tone = p.tone || "red_alert";
      if (tone === "off" || tone === "none" || tone === "clear") {
        removeOverlay(step, "tint");
        return null;
      }
      const color = tone === "cold_blue" || tone === "blue"
        ? "#1a4290"
        : tone === "warm_sepia" || tone === "warm" || tone === "sepia"
          ? "#ad7533"
          : "#f22929";
      setOverlay(step, {
        type: "tint", color, alpha: p.level === "strong" ? 0.34 : 0.22,
      }, { fadeMs: fast ? 400 : slow ? 1500 : 900 });
      return null;
    }
    case "env.light_ray":
      if (p.on === false) removeOverlay(step, "lightray");
      else setOverlay(step, {
        type: "lightray", style: p.style || "sunlight_l",
        strength: p.level === "strong" ? 0.4 : 0.26,
      }, { fadeMs: 900 });
      return null;
    case "impact.hit":
    case "impact.arts": {
      const heavy = p.intensity === "heavy";
      const light = p.intensity === "light";
      step.effects = step.effects || [];
      step.effects.push({
        type: "flash",
        duration: heavy ? 0.38 : light ? 0.24 : 0.3,
        color: preset.id === "impact.arts" ? "#e6f2ff" : "#ffffff",
      });
      if (preset.id === "impact.arts") {
        step.effects.push({ type: "particle", archetype: "magic", variant: "arts", name: "avg_originium_arts", duration: 0.42 });
      } else {
        step.effects.push({ type: "particle", archetype: "spark", variant: heavy ? "large" : "mid", name: "avg_spark", duration: 0.34 });
      }
      step.effects.push({
        type: "shake",
        duration: heavy ? 0.65 : light ? 0.36 : 0.5,
        intensity: heavy ? 12 : light ? 4 : 7,
      });
      return null;
    }
    case "state.cutin_show": {
      const found = findPortrait(step, ctx);
      if (!found) return { error: "当前步骤没有可用的特写立绘" };
      const p = found.p;
      const side = p.side === "left" ? "left" : p.side === "right" ? "right" : (params.side || "right");
      step.cutin = {
        assetId: p.assetId,
        groupIndex: p.groupIndex || 0,
        faceIndex: p.faceIndex || 0,
        side,
        width: 200,
        offsetX: side === "left" ? -380 : 380,
        imgScale: 1.0,
        imgOffsetX: 40,
        imgOffsetY: 100,
        fadeMs: fast ? 250 : slow ? 950 : 550,
        enter: true,
      };
      return null;
    }
    case "state.cutin_hide":
      step.cutin = null;
      return null;
    case "audio.bgm_dip": {
      step.audio.bgmVolume = p.level === "low" ? 0.2 : 0.45;
      step.audio.bgmVolumeFade = fast ? 0.5 : slow ? 1.8 : 1.0;
      return null;
    }
    case "audio.bgm_restore":
      step.audio.bgmVolume = 1;
      step.audio.bgmVolumeFade = fast ? 0.5 : slow ? 1.8 : 1.0;
      return null;
    case "audio.bgm_stop_wait":
      step.audio.bgm = null;
      step.audio.bgmVolume = 1;
      return null;
    case "audio.sfx_volume":
      step.audio.seVolume = p.level === "low" ? 0.2 : p.level === "full" ? 1 : 0.5;
      return null;
    case "audio.sfx_fade_out":
      step.audio.seVolume = 0;
      return null;
    default:
      return { error: "暂未实现该预设" };
  }
}

const P = (id, name, category, mode, description, params = [], requiresPortrait = false) => ({
  id, name, category, mode, description, params, requiresPortrait,
});

const INTENSITY = {
  key: "intensity", label: "强度", default: "mid",
  options: [["light", "轻"], ["mid", "中"], ["heavy", "重"]],
};
const SPEED = {
  key: "speed", label: "速度", default: "normal",
  options: [["fast", "快"], ["normal", "正常"], ["slow", "慢"]],
};
const LEVEL = {
  key: "level", label: "幅度", default: "subtle",
  options: [["subtle", "轻"], ["strong", "强"]],
};
const ON = {
  key: "on", label: "开关", default: true,
  options: [[true, "开启"], [false, "关闭"]],
};
const DIM = {
  key: "dim", label: "暗幕", default: "mid",
  options: [["low", "轻"], ["mid", "中"], ["high", "重"]],
};
const ALIGN = {
  key: "align", label: "对齐", default: "center",
  options: [["center", "居中"], ["left", "左对齐"], ["right", "右对齐"]],
};
const TEXT = {
  key: "text", label: "文本", kind: "text", default: "",
};

export const PRESETS = [
  // normal mode
  P("actor.nod", "点头", "react", "normal", "轻顿/点头，自动回正", [INTENSITY], true),
  P("actor.startle", "惊跳", "react", "normal", "被吓到猛然一震，自动回正", [INTENSITY], true),
  P("actor.shiver", "颤抖", "react", "normal", "受击/恐惧/气愤高频抖动", [INTENSITY], true),
  P("actor.silhouette", "剪影 / 显露", "actor", "normal", "神秘黑影剪影态，关闭后显露真容", [ON], true),
  P("actor.emoji", "情绪符号", "actor", "normal", "头顶问号 / 黑线 / 闪亮气泡", [
    { key: "kind", label: "符号", default: "question", options: [["question", "问号"], ["gloom", "黑线"], ["sparkle", "闪亮"]] },
  ], true),
  P("impact.hit", "冲击 / 格挡", "impact", "normal", "白闪 + 震屏", [INTENSITY]),
  P("impact.arts", "源石技艺爆发", "impact", "normal", "青白法术强闪 + 震屏", [INTENSITY]),
  P("impact.slash", "斩击", "impact", "normal", "白闪 + 震屏（可配斩击 SE）", [INTENSITY]),
  P("impact.explosion", "爆炸", "impact", "normal", "强白爆闪 + 重震屏", [INTENSITY]),
  P("impact.thunder", "雷鸣", "impact", "normal", "冷白闪光 + 震屏", [INTENSITY]),
  P("impact.damage_red", "受创红闪", "impact", "normal", "红色闪屏 + 震屏", [INTENSITY]),
  P("scene.flashback_in", "进入回忆", "transition", "normal", "白闪 + 灰度滤镜", [SPEED]),
  P("scene.flashback_out", "退出回忆", "transition", "normal", "白闪并关闭灰度滤镜", [SPEED]),
  P("scene.black_cut", "黑幕切场", "transition", "normal", "黑屏渐入渐出", [SPEED]),
  P("scene.white_cut", "白幕切场", "transition", "normal", "白闪切场", [SPEED]),
  P("scene.crossfade", "平滑叠化", "transition", "normal", "背景叠化，不黑屏", [SPEED]),
  P("comm.signal_glitch", "通讯信号干扰", "camera", "normal", "CRT 扫描线/信号雪花", [SPEED]),
  P("camera.speedline", "速度线", "camera", "normal", "径向速度线，可关闭", [ON]),
  P("camera.cinema_bars", "电影黑边", "camera", "normal", "上下遮幅黑条，可关闭", [ON, LEVEL, SPEED]),
  P("camera.curtain_side", "左右收窄", "camera", "normal", "左右侧幕收窄画幅，可关闭", [ON, LEVEL, SPEED]),
  P("camera.zoom_in", "镜头推近", "camera", "normal", "缓慢推近特写", [LEVEL, SPEED]),
  P("camera.zoom_reset", "镜头复位", "camera", "normal", "退回 1.0 焦距", [SPEED]),
  P("camera.bg_pan", "背景横移", "camera", "normal", "背景微幅横移/纵移运镜", [
    { key: "direction", label: "方向", default: "right", options: [["right", "右"], ["left", "左"], ["up", "上"], ["down", "下"]] },
    LEVEL, SPEED,
  ]),
  P("camera.blur_bg", "背景虚化", "camera", "normal", "背景景深虚化，可关闭", [ON, LEVEL, SPEED]),
  P("env.tint", "环境染色", "env", "normal", "战火红 / 深海蓝 / 暖阳棕，可选 off", [
    { key: "tone", label: "色调", default: "red_alert", options: [["red_alert", "战火红"], ["cold_blue", "深海蓝"], ["warm_sepia", "暖阳棕"], ["off", "关闭"]] },
    LEVEL, SPEED,
  ]),
  P("env.light_ray", "光束 / 圣光", "env", "normal", "斜射日光 / 金色光束 / 聚光灯", [
    ON,
    { key: "style", label: "样式", default: "sunlight_l", options: [["sunlight_l", "左侧日光"], ["sunlight_r", "右侧日光"], ["gold", "金色光束"], ["spot", "聚光灯"]] },
  ]),
  P("audio.bgm_dip", "BGM 压低", "audio", "normal", "为低语/独白让出空间", [
    { key: "level", label: "音量", default: "mid", options: [["low", "很低"], ["mid", "较低"]] },
    SPEED,
  ]),
  P("audio.bgm_restore", "BGM 恢复", "audio", "normal", "恢复 1.0 电平", [SPEED]),
  P("audio.bgm_stop_wait", "停乐留白", "audio", "normal", "淡出停乐并留白", [SPEED]),

  // advanced mode
  P("actor.lunge", "前冲", "react", "advanced", "瞬间前冲并弹回", [INTENSITY, { key: "direction", label: "方向", default: "right", options: [["right", "右"], ["left", "左"]] }], true),
  P("actor.fade_enter", "淡入入场", "actor", "advanced", "原地渐显", [SPEED], true),
  P("actor.fade_exit", "淡出退场", "actor", "advanced", "原地渐隐", [SPEED], true),
  P("actor.slide_enter", "侧向走入", "actor", "advanced", "带水平位移的淡入", [SPEED, {
    key: "distance", label: "距离", default: "mid", options: [["small", "近"], ["mid", "中"], ["far", "远"]],
  }, { key: "direction", label: "方向", default: "left", options: [["left", "左"], ["right", "右"]] }], true),
  P("actor.slide_exit", "侧向走出", "actor", "advanced", "带水平位移的淡出", [SPEED, {
    key: "distance", label: "距离", default: "mid", options: [["small", "近"], ["mid", "中"], ["far", "远"]],
  }, { key: "direction", label: "方向", default: "right", options: [["left", "左"], ["right", "右"]] }], true),
  P("actor.hologram_ghost", "全息 / 残影", "actor", "advanced", "半透明幽灵态，可关闭", [ON, LEVEL], true),
  P("monologue.dim_open", "独白暗幕", "monologue", "advanced", "隐藏对话框并压暗画面", [DIM, SPEED]),
  P("monologue.dim_close", "结束暗幕", "monologue", "advanced", "恢复对话并清除浮字", [SPEED]),
  P("monologue.sticker_line", "多行浮字", "monologue", "advanced", "悬浮文字（默认取当前步正文）", [TEXT, ALIGN, DIM]),
  P("monologue.subtitle_card", "字幕卡", "monologue", "advanced", "单屏居中字幕卡", [TEXT, ALIGN, DIM]),
  P("monologue.clear_text", "清空浮字", "monologue", "advanced", "清除字幕/浮字，保留暗幕", []),
  P("camera.curtain_diagonal", "斜切幕", "camera", "advanced", "45° 分镜遮幅", [ON, LEVEL, {
    key: "corner", label: "角", default: "bottom_left", options: [
      ["bottom_left", "左下"], ["top_left", "左上"], ["bottom_right", "右下"], ["top_right", "右上"],
    ],
  }, SPEED]),
  P("state.eyelid_close", "闭眼 / 昏迷", "state", "advanced", "上下眼睑压暗 + 隐藏对话", [ON, LEVEL, SPEED]),
  P("state.eyelid_wake", "睁眼 / 苏醒", "state", "advanced", "撤除眼睑，黑幕退散", [SPEED]),
  P("state.mind_shock", "精神冲击", "state", "advanced", "反色 / 混沌滤镜，可关闭", [{
    key: "mode", label: "模式", default: "invert", options: [["invert", "反色"], ["chaos", "混沌"], ["off", "关闭"]],
  }, LEVEL, SPEED]),
  P("actor.step_closer", "走近", "actor", "advanced", "保持位移地逼近，可用归位还原", [INTENSITY, { key: "direction", label: "方向", default: "auto", options: [["auto", "自动"], ["left", "左"], ["right", "右"]] }], true),
  P("actor.step_back", "后撤", "actor", "advanced", "保持位移地后撤", [INTENSITY, { key: "direction", label: "方向", default: "right", options: [["right", "右"], ["left", "左"]] }], true),
  P("actor.lean_in", "贴近放大", "actor", "advanced", "立绘放大压迫，可用归位还原", [INTENSITY], true),
  P("actor.reset_pos", "立绘归位", "actor", "advanced", "平滑回到默认坐标与 1.0 倍率", [SPEED], true),
  P("camera.rumble_start", "持续震动", "camera", "advanced", "地震/崩塌/载具颠簸，需手动停止", [INTENSITY]),
  P("camera.rumble_stop", "停止震动", "camera", "advanced", "立即停止持续震动", []),
  P("state.cutin_show", "单侧特写条", "state", "advanced", "200px 场外人物竖条", [SPEED, { key: "side", label: "位置", default: "right", options: [["right", "右侧"], ["left", "左侧"]] }], true),
  P("state.cutin_hide", "收回特写条", "state", "advanced", "撤回当前单侧特写", [SPEED]),
  P("audio.sfx_volume", "SE 音量", "audio", "advanced", "设置后续 SE 音量", [
    { key: "level", label: "音量", default: "mid", options: [["low", "很低"], ["mid", "中"], ["full", "满"]] },
  ]),
  P("audio.sfx_fade_out", "SE 淡出", "audio", "advanced", "淡出并停止当前环境音效", [SPEED]),
];

export function presetsForMode(mode) {
  return PRESETS.filter((p) => mode === "advanced" || p.mode === "normal");
}

export function presetById(id) {
  return PRESETS.find((p) => p.id === id) || null;
}
