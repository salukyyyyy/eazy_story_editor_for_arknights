"""Import a ST_Ark_StoryPlayer stage script / export bundle into an ArkStory project.

The upstream plugin (https://github.com/TonyDG233/ST_Ark_StoryPlayer, GPL-3.0 code /
CC BY-NC-SA 4.0 metadata) stores read-only narration as a list of stage IR ops
(`StageScript.ops`) or as an `ExportBundle` containing `AnnotationRecord.ops`.
This module converts that IR into our step-based `.akscene.json` model so the
result can be refined in the desktop editor.
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path

from . import bundle, extract

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

_BGM_MAP = None
_PORTRAIT_NAMES = None
_EXPR_MAP = None
_TEXTURE_INDEX = None
_SFX_MAP = None

_SLOT_NAMES = {0: "left", 1: "center", 2: "right", 3: "center"}
_SLOT_Z = {0: 2, 1: 1, 2: 3, 3: 4}  # upstream POS_Z: m=1,l=2,r=3,c=4
_PREFIXES = ("avgnew_", "avg_npc_", "avg_", "char_", "npc_")

_EMOTION_ALIASES = {
    "normal": "平静", "calm": "平静", "smile": "微笑", "sad": "悲伤",
    "angry": "愤怒", "frown": "严肃", "surprised": "惊讶", "surprise": "惊讶",
    "shy": "害羞", "serious": "严肃", "laugh": "开心", "happy": "开心",
    "cry": "哭泣", "think": "思考", "thinking": "沉思", "worried": "担忧",
    "worry": "担忧", "confused": "困惑", "fear": "恐惧", "pain": "痛苦",
    "sleep": "困倦", "tired": "疲惫", "smug": "得意", "blush": "害羞",
    "helpless": "无奈", "sigh": "无奈", "愤怒": "生气", "思考": "沉思",
    "困惑": "疑惑", "恐惧": "担忧",
}

_EMOTION_FALLBACK_CHAINS = {
    "微笑": ("开心", "平静", "害羞", "沉思"),
    "开心": ("微笑", "平静", "惊讶"),
    "害羞": ("微笑", "平静", "担忧", "惊讶"),
    "平静": ("沉思", "微笑", "严肃"),
    "沉思": ("平静", "严肃", "担忧", "无奈"),
    "疑惑": ("沉思", "惊讶", "严肃", "平静"),
    "严肃": ("平静", "沉思", "生气", "担忧"),
    "生气": ("严肃", "痛苦", "平静"),
    "惊讶": ("疑惑", "开心", "担忧", "平静"),
    "担忧": ("悲伤", "无奈", "沉思", "严肃", "平静"),
    "无奈": ("担忧", "悲伤", "沉思", "微笑", "平静"),
    "悲伤": ("担忧", "无奈", "痛苦", "沉思", "平静"),
    "痛苦": ("悲伤", "生气", "担忧", "严肃"),
}


def _classify_effect_archetype(raw_name: str):
    """Port of ST_Ark_StoryPlayer src/ui/effects.ts classifyEffectArchetype."""
    lower = (raw_name or "").strip().lower().lstrip("$")
    if not lower:
        return None, None
    if re.search(r"signal|tvnoise|noise|glitch|hyper|interfere|static", lower):
        return "glitch", ("tv" if "tv" in lower else "signal")
    if re.search(r"openeye|closeeye|eyelid", lower):
        return "eyelid", ("close" if "close" in lower else "open")
    if re.search(r"blizzard|snow", lower):
        return "snow", ("heavy" if "blizzard" in lower else "light")
    if re.search(r"rain|shuihua|water|splash", lower):
        return "rain", ("splash" if "shuihua" in lower else "rain")
    if re.search(r"speedline", lower):
        return "speedline", "radial"
    if re.search(r"spotlight|sunlight|golden_ray|light(?:_|$)|glow|ray", lower):
        if "sunlight_r" in lower:
            return "light", "right"
        if "sunlight_l" in lower:
            return "light", "left"
        if "golden" in lower:
            return "light", "gold"
        return "light", "spot"
    if re.search(r"whitemask|blackmask", lower):
        return "mask", ("white" if "white" in lower else "black")
    if re.search(r"burn|fire|scorch|flame|ember|lava", lower):
        return "embers", ("purple" if "purple" in lower else "burst" if "magic" in lower else "fire")
    if re.search(r"smoke|smog|smock|cloud|steam|mist|fog", lower):
        return "smoke", ("dark" if "black" in lower else "steam" if "steam" in lower else "light")
    if re.search(r"sand|dust|wind", lower):
        return "dust", ("sand" if "sand" in lower else "wind" if "wind" in lower else "dust")
    if re.search(r"slash|bladeline|daoguang|sword|cut", lower):
        for col in ("red", "gold", "blue", "cross"):
            if col in lower:
                return "slash", col
        return "slash", "white"
    if re.search(r"sparkles?|starlight|twinkle|glitter|firefly", lower):
        return "sparkle", ("gold" if "gold" in lower else "starlight")
    if re.search(r"spark|fist|hammer|hit|impact|explo|bomb|boom", lower):
        return "spark", ("large" if "large" in lower else "mid")
    if re.search(r"magic|lightning|thunder|amiya_atk|originium|vanish|arts|demon|infect|roar", lower):
        if re.search(r"lightning|thunder", lower):
            return "magic", "lightning"
        if re.search(r"amiya|originium", lower):
            return "magic", "arts"
        return "magic", "ring"
    if re.search(r"emoji|kira|proud|question|blackline", lower):
        return "emoji", ("question" if "question" in lower else "gloom" if "blackline" in lower else "sparkle")
    return None, None


def _load_json(path: Path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _plugin_data():
    global _BGM_MAP, _PORTRAIT_NAMES, _EXPR_MAP, _TEXTURE_INDEX, _SFX_MAP
    if _BGM_MAP is None:
        _BGM_MAP = _load_json(DATA_DIR / "plugin_bgm_map.json")
        _PORTRAIT_NAMES = _load_json(DATA_DIR / "plugin_portrait_names.json")
        _EXPR_MAP = _load_json(DATA_DIR / "plugin_expr_map.json")
        _TEXTURE_INDEX = _load_json(DATA_DIR / "bundle_texture_index.json")
        _SFX_MAP = _load_json(DATA_DIR / "plugin_sfx_map.json")
    return (_BGM_MAP or {}, _PORTRAIT_NAMES or {}, _EXPR_MAP or {},
            _TEXTURE_INDEX or {}, _SFX_MAP or {})


def _norm(value: str) -> str:
    s = (value or "").strip().lower()
    for pref in _PREFIXES:
        if s.startswith(pref):
            s = s[len(pref):]
            break
    return s


class _Assets:
    def __init__(self, catalog: dict, names: dict):
        self.items = (catalog or {}).get("items") or []
        self.names = names or {}
        self.by_cat = {}
        self.exact = {}
        for it in self.items:
            self.by_cat.setdefault(it.get("cat"), []).append(it)
            self.exact[(it.get("cat"), it.get("logical"))] = it
        (self.bgm_map, self.portrait_names, self.expr_map,
         self.texture_index, self.sfx_map) = _plugin_data()
        self.expr_map_lower = {k.lower(): v for k, v in self.expr_map.items()}
        self.expr_map_by_norm = {}
        for k, v in self.expr_map.items():
            self.expr_map_by_norm.setdefault(_norm(k), []).append((k, v))
        self._clip_cache = {}
        self._groups_cache = {}
        self.warnings = []

    def portrait_groups_for(self, pack: str):
        item = self.find("portrait", pack)
        if not item:
            return []
        iid = item.get("id")
        if iid in self._groups_cache:
            return self._groups_cache[iid]
        try:
            env = bundle.load(item["file"])
            pg = bundle.portrait_groups(env)
        except Exception:
            pg = []
        self._groups_cache[iid] = pg
        return pg

    def warn(self, msg: str):
        if len(self.warnings) < 200 and msg not in self.warnings:
            self.warnings.append(msg)

    def find(self, cat: str, ident: str | None, allow_prefix=True):
        if not ident:
            return None
        item = self.exact.get((cat, ident))
        if item:
            return item
        low_ident = ident.strip().lower()
        for it in self.by_cat.get(cat, []):
            if (it.get("logical") or "").lower() == low_ident:
                return it
        if not allow_prefix:
            return None
        target = _norm(ident)
        if not target:
            return None
        matches = [it for it in self.by_cat.get(cat, []) if _norm(it.get("logical", "")) == target]
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1 and cat == "portrait":
            # When both old (avg_/char_) and new (avgnew_) packs exist for the same id,
            # prefer the exact prefix family if possible, otherwise avgnew_ > avg_ > char_.
            for pref in ("avgnew_", "avg_", "char_"):
                if low_ident.startswith(pref):
                    same_pref = [m for m in matches if m.get("logical", "").lower().startswith(pref)]
                    if len(same_pref) == 1:
                        return same_pref[0]
            for pref in ("avgnew_", "avg_", "char_"):
                pref_hits = [m for m in matches if m.get("logical", "").lower().startswith(pref)]
                if len(pref_hits) == 1:
                    return pref_hits[0]
            return matches[0]
        matches = [
            it for it in self.by_cat.get(cat, [])
            if _norm(it.get("logical", "")).endswith(target) or target.endswith(_norm(it.get("logical", "")))
        ]
        return matches[0] if len(matches) == 1 else None

    def find_bgm(self, key: str):
        item = self.find("bgm", key)
        if item:
            return item
        info = self.bgm_map.get(key) or {}
        candidates = list(info.get("candidates") or [])
        # real annotation beats sometimes use short aliases (warm/calm/tense)
        for prefix in ("m_avg_", "m_sys_", "m_"):
            candidates.append(prefix + key)
        for cand in candidates:
            item = self.find("bgm", cand)
            if item:
                return item
        return None

    def find_se(self, key: str):
        item = self.find("se", key)
        if item:
            return item
        info = self.sfx_map.get(key) or {}
        for cand in info.get("candidates") or []:
            item = self.find("se", cand)
            if item:
                return item
        info = self.bgm_map.get(key)
        if info:
            for cand in info.get("candidates") or []:
                item = self.find("se", cand)
                if item:
                    return item
        return None

    def se_clip(self, item: dict, key: str) -> str | None:
        iid = item.get("id")
        if iid in self._clip_cache:
            return self._clip_cache[iid]
        clip = None
        try:
            info = extract.audio_info(item)
            clips = info.get("clips") or []
            for c in clips:
                name = c.get("name", "")
                if name == key or key.lower() in name.lower():
                    clip = name
                    break
            if clip is None and clips:
                clip = clips[0].get("name")
        except Exception:
            clip = None
        self._clip_cache[iid] = clip
        return clip

    def _texture_ref(self, cat: str, ident: str | None):
        if not ident or cat not in ("background", "cg"):
            return None
        key = ident.strip().lower()
        table = self.texture_index.get(cat) or {}
        rec = table.get(key)
        if rec is None and key[:2] in ("s_", "t_"):
            rec = table.get(key[2:])
        if rec is None:
            return None
        return {
            "id": rec["bundle_id"],
            "display": rec.get("name") or ident,
            "logical": rec.get("name") or ident,
            "tex": rec.get("name"),
            "alpha": rec.get("alpha"),
        }

    def asset_ref(self, cat: str, ident: str | None, label: str = ""):
        item = self.find(cat, ident)
        if item:
            return {"id": item["id"], "display": item.get("display") or item.get("logical"), "logical": item.get("logical")}
        tex = self._texture_ref(cat, ident)
        if tex:
            return tex
        if ident:
            self.warn(f"{label or cat} 未在本地素材库找到：{ident}")
        return None

    def _norm_emo(self, expr: str | None) -> str:
        raw = str(expr or "").strip()
        if not raw:
            return ""
        return _EMOTION_ALIASES.get(raw.lower(), _EMOTION_ALIASES.get(raw, raw))

    def _resolve_sprite_in_groups(self, pg: list, sprite_name: str | None, fallback_g: int, fallback_f: int):
        if not pg:
            return fallback_g, fallback_f
        if sprite_name:
            for gi, g in enumerate(pg):
                if (g.get("body") or {}).get("name") == sprite_name:
                    return gi, 0
                for fi, face in enumerate(g.get("faces") or []):
                    if face.get("name") == sprite_name:
                        return gi, fi + 1
            # Fallback match by lowercase / numeric prefix if exact group missed
            low = sprite_name.lower()
            for gi, g in enumerate(pg):
                if (g.get("body") or {}).get("name", "").lower() == low:
                    return gi, 0
                for fi, face in enumerate(g.get("faces") or []):
                    if face.get("name", "").lower() == low:
                        return gi, fi + 1
        gi = fallback_g if 0 <= fallback_g < len(pg) else 0
        faces = pg[gi].get("faces") or []
        fi = fallback_f if 0 <= fallback_f <= len(faces) else 0
        return gi, fi

    def _expr_mapping_for(self, pack: str, item: dict | None = None):
        clean = re.sub(r"@g\d+$", "", pack or "")
        mp = self.expr_map.get(clean) or self.expr_map_lower.get(clean.lower())
        if mp:
            return mp
        if item and item.get("logical"):
            lg = item["logical"]
            mp = self.expr_map.get(lg) or self.expr_map_lower.get(lg.lower())
            if mp:
                return mp
        # Fallback across old/new prefixes (avg_ <-> avgnew_ <-> char_) when only one prefix exists
        candidates = self.expr_map_by_norm.get(_norm(clean)) or []
        if len(candidates) == 1:
            return candidates[0][1]
        for k, v in candidates:
            if k.lower().startswith("avgnew_"):
                return v
        return candidates[0][1] if candidates else {}

    def _pick_expr_entry(self, pack: str, expr: str | None, group_override: int | None = None):
        pack = re.sub(r"@g\d+$", "", pack or "")
        item = self.find("portrait", pack)
        mapping = self._expr_mapping_for(pack, item)
        pg = self.portrait_groups_for(pack)
        if not expr:
            gi = group_override if (group_override is not None and 0 <= group_override < len(pg)) else 0
            return gi, 0, True

        raw_expr = str(expr).strip()
        emo = self._norm_emo(raw_expr)
        if raw_expr in mapping:
            rec = mapping[raw_expr]
            gi, fi = self._resolve_sprite_in_groups(pg, raw_expr, int(rec.get("g") or 0), int(rec.get("f") or 0))
            return gi, fi, True

        # '1$1' / '1' style sprite ids
        m = re.match(r"^(\d+)(?:\$(\d+))?$", raw_expr)
        if m:
            face = int(m.group(1))
            gi_hint = (int(m.group(2)) - 1) if m.group(2) else (group_override or 0)
            sp_guess = f"{face}${gi_hint + 1}"
            gi, fi = self._resolve_sprite_in_groups(pg, sp_guess, gi_hint, face)
            return gi, fi, True

        # Match bundle alias directly (e.g. legacy 'normal'/'smile'/'frown')
        alias_targets = {raw_expr.lower()}
        if emo == "平静":
            alias_targets.update(("normal", "calm", "default"))
        elif emo == "微笑":
            alias_targets.update(("smile", "happy"))
        elif emo == "严肃":
            alias_targets.update(("frown", "serious"))
        for gi, g in enumerate(pg):
            b_alias = ((g.get("body") or {}).get("alias") or "").strip().lower()
            if b_alias and b_alias in alias_targets:
                return gi, 0, True
            for fi, face in enumerate(g.get("faces") or []):
                f_alias = (face.get("alias") or "").strip().lower()
                if f_alias and f_alias in alias_targets:
                    return gi, fi + 1, True

        emo = self._norm_emo(raw_expr)
        # Search exact emotion + fallback chains in plugin_expr_map, preferring group_override if specified.
        candidates = [emo] + list(_EMOTION_FALLBACK_CHAINS.get(emo, ()))
        for cand in candidates:
            exact_hits = [(sp_name, rec) for sp_name, rec in mapping.items() if rec.get("emo") == cand]
            if exact_hits:
                if group_override is not None:
                    g_hits = [h for h in exact_hits if int(h[1].get("g") or 0) == group_override]
                    if g_hits:
                        exact_hits = g_hits
                sp_name, rec = exact_hits[0]
                gi, fi = self._resolve_sprite_in_groups(pg, sp_name, int(rec.get("g") or 0), int(rec.get("f") or 0))
                return gi, fi, True

        # Match nuanceTags or sprite name substring in plugin_expr_map
        for sp_name, rec in mapping.items():
            if raw_expr in sp_name or sp_name in raw_expr or any(emo in t for t in (rec.get("nuance") or [])):
                gi, fi = self._resolve_sprite_in_groups(pg, sp_name, int(rec.get("g") or 0), int(rec.get("f") or 0))
                return gi, fi, True

        # Single-sprite pack (no expression diffs in client): silently accept default without false warning
        if len(pg) <= 1 and (not pg or not (pg[0].get("faces") or [])):
            return 0, 0, True
        return (group_override or 0), 0, False

    def has_expr_match(self, pack: str, expr: str | None, group_override: int | None = None) -> bool:
        if not expr:
            return False
        _g, _f, matched = self._pick_expr_entry(pack, expr, group_override)
        return matched

    def expr_for(self, pack: str, expr: str | None, group_override: int | None = None):
        g, f, _matched = self._pick_expr_entry(pack, expr, group_override)
        return g, f


def _parse_json_lines(raw: str):
    out = []
    for line in (raw or "").splitlines():
        line = line.strip()
        if not line or line.startswith("//"):
            continue
        try:
            value = json.loads(line)
        except Exception:
            continue
        if isinstance(value, dict):
            out.append(value)
    return out


def _split_virtual_group(portrait_id: str):
    m = re.match(r"^(.*?)@g(\d+)$", portrait_id or "")
    if m:
        return m.group(1), int(m.group(2))
    return portrait_id, None


def _preset_name(value):
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return str(value.get("name") or value.get("id") or value.get("preset") or "")
    return ""


def _preset_speed_ms(params, fast, normal, slow):
    speed = params.get("speed") or "normal"
    return fast if speed == "fast" else slow if speed == "slow" else normal


def _is_player_speaker(raw_speaker: str | None) -> bool:
    s = (raw_speaker or "").strip()
    if not s:
        return False
    low = s.lower()
    if "{{user}}" in low:
        return True
    return low in ("你", "我", "博士", "doctor", "dr.", "player", "protagonist", "user", "指挥官")


def _parse_rich_text(raw: str):
    """Parse Unity rich text (<color=...>, <b>, <i>, <size=N>) and basic Markdown (**bold**, *italic*)
    into (plain_text, rich_spans)."""
    if not raw:
        return "", []
    text = str(raw).replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\t", "\t")
    named_colors = {
        "aqua": "#00ffff", "black": "#000000", "blue": "#0000ff", "brown": "#a52a2a",
        "cyan": "#00ffff", "darkblue": "#0000a0", "fuchsia": "#ff00ff", "gray": "#808080",
        "green": "#008000", "grey": "#808080", "lightblue": "#add8e6", "lime": "#00ff00",
        "magenta": "#ff00ff", "maroon": "#800000", "navy": "#000080", "olive": "#808000",
        "orange": "#ffa500", "purple": "#800080", "red": "#ff0000", "silver": "#c0c0c0",
        "teal": "#008080", "white": "#ffffff", "yellow": "#ffff00",
    }
    base = {
        "size": 36, "bold": False, "italic": False, "underline": False,
        "color": "#f2f2f2", "outline": 0, "outlineColor": "#000000",
        "shadow": True, "letterSpacing": 0,
    }
    token_re = re.compile(r"<(/?)(color|size|i|b)(?:\s*=\s*([^<>]+?))?\s*>", re.IGNORECASE)
    stack = []
    plain_chars = []
    char_styles = []
    pos = 0
    for m in token_re.finditer(text):
        seg = text[pos:m.start()]
        if seg:
            cur = {}
            for kind, val in stack:
                if kind == "color":
                    cur["color"] = val
                elif kind == "size":
                    cur["size"] = val
                elif kind == "b":
                    cur["bold"] = True
                elif kind == "i":
                    cur["italic"] = True
            for ch in seg:
                plain_chars.append(ch)
                char_styles.append(dict(cur) if cur else None)
        is_close = m.group(1) == "/"
        tag = m.group(2).lower()
        arg = (m.group(3) or "").strip().strip("\"'")
        if is_close:
            for idx in range(len(stack) - 1, -1, -1):
                if stack[idx][0] == tag:
                    stack.pop(idx)
                    break
        else:
            if tag == "color":
                col = named_colors.get(arg.lower(), arg)
                if re.match(r"^#[0-9a-fA-F]{3,8}$", col):
                    stack.append(("color", col[:7] if len(col) == 9 else col))
            elif tag == "size":
                try:
                    sz = max(16, min(96, int(float(arg))))
                    stack.append(("size", sz))
                except Exception:
                    pass
            elif tag in ("b", "i"):
                stack.append((tag, True))
        pos = m.end()
    tail = text[pos:]
    if tail:
        cur = {}
        for kind, val in stack:
            if kind == "color":
                cur["color"] = val
            elif kind == "size":
                cur["size"] = val
            elif kind == "b":
                cur["bold"] = True
            elif kind == "i":
                cur["italic"] = True
        for ch in tail:
            plain_chars.append(ch)
            char_styles.append(dict(cur) if cur else None)

    plain = "".join(plain_chars)
    # Also parse simple Markdown **bold** / *italic* when no Unity tags overlapped there
    if "*" in plain:
        md_re = re.compile(r"(\*\*\*|\*\*|\*)(.+?)\1", re.DOTALL)
        new_plain = []
        new_styles = []
        cursor = 0
        for m in md_re.finditer(plain):
            for idx in range(cursor, m.start()):
                new_plain.append(plain[idx])
                new_styles.append(char_styles[idx])
            marker = m.group(1)
            for idx in range(m.start(2), m.end(2)):
                new_plain.append(plain[idx])
                st = dict(char_styles[idx] or {})
                if len(marker) >= 2:
                    st["bold"] = True
                if len(marker) in (1, 3):
                    st["italic"] = True
                new_styles.append(st)
            cursor = m.end()
        for idx in range(cursor, len(plain)):
            new_plain.append(plain[idx])
            new_styles.append(char_styles[idx])
        plain = "".join(new_plain)
        char_styles = new_styles

    spans = []
    i = 0
    n = len(plain)
    while i < n:
        st = char_styles[i]
        if not st:
            i += 1
            continue
        j = i + 1
        while j < n and char_styles[j] == st:
            j += 1
        spans.append({
            "start": i,
            "end": j,
            "presetId": "imported",
            "style": {**base, **st},
        })
        i = j
    return plain, spans


def _preset_ops(name: str, params: dict):
    """Expand ST_Ark_StoryPlayer semantic presets to editor-specific stage ops."""
    p = params or {}
    out = []

    def add(op):
        out.append(op)

    if name in ("scene.black_cut", "scene.white_cut", "scene.crossfade"):
        add({"op": "app.sceneCut", "mode": name.split(".", 1)[1],
             "speed": p.get("speed") or "normal"})
        return out
    if name in ("actor.fade_enter", "actor.fade_exit", "actor.slide_enter", "actor.slide_exit",
                "actor.hologram_ghost"):
        add({"op": "app.actor", "action": name.split(".", 1)[1], "slot": p.get("slot", 1),
             "distance": p.get("distance"), "direction": p.get("direction"),
             "level": p.get("level"), "on": p.get("on", True), "speed": p.get("speed") or "normal"})
        return out
    if name in ("impact.slash", "impact.explosion", "impact.thunder", "impact.damage_red"):
        add({"op": "app.impact", "kind": name.split(".", 1)[1],
             "intensity": p.get("intensity") or "mid"})
        return out
    if name == "comm.signal_glitch":
        add({"op": "app.glitch", "speed": p.get("speed") or "normal"})
        return out
    if name in ("camera.speedline",):
        add({"op": "app.overlay", "kind": "speedline", "off": p.get("on") is False, "fadeMs": 300})
        return out
    if name == "camera.curtain_diagonal":
        add({"op": "app.overlay", "kind": "diagonal", "off": p.get("on") is False,
             "corner": p.get("corner") or "bottom_left",
             "amount": 0.28 if p.get("level") == "strong" else 0.18,
             "fadeMs": _preset_speed_ms(p, 350, 800, 1400)})
        return out
    if name in ("monologue.dim_open", "monologue.dim_close", "monologue.sticker_line",
                "monologue.subtitle_card", "monologue.clear_text"):
        mode = name.split(".", 1)[1]
        add({"op": "app.monologue", "mode": mode,
             "text": p.get("_beatText") or p.get("text"),
             "align": p.get("align") or "center",
             "dim": p.get("dim"),
             "speed": p.get("speed") or "normal"})
        return out
    if name in ("state.eyelid_wake", "state.eyelid_close", "state.mind_shock"):
        mode = name.split(".", 1)[1]
        add({"op": "app.overlay", "kind": "eyelid" if mode.startswith("eyelid") else "mindshock",
             "off": mode == "eyelid_wake" or p.get("mode") == "off",
             "mode": mode, "level": p.get("level") or "subtle",
             "fadeMs": _preset_speed_ms(p, 300, 900, 1500)})
        return out
    if name in ("comm.call_open", "comm.call_close"):
        if name.endswith("open"):
            add({"op": "stage.interlude", "channel": 1,
                 "portraitId": p.get("portraitId"),
                 "expr": p.get("emotion") or p.get("expr"),
                 "sizeW": 260, "sizeH": 440,
                 "offsetX": -390 if (p.get("side") or "right") == "left" else 390,
                 "offsetY": 20, "fadeMs": _preset_speed_ms(p, 350, 650, 1200), "alpha": 0.94})
            add({"op": "actor.focus", "slots": [], "dimOthers": True})
        else:
            add({"op": "stage.interlude", "channel": 1, "clear": True,
                 "fadeMs": _preset_speed_ms(p, 220, 420, 750)})
        return out
    if name in ("actor.startle", "actor.nod", "actor.shiver", "actor.lunge",
                "actor.step_closer", "actor.step_back", "actor.lean_in", "actor.reset_pos"):
        add({"op": "app.actor", "action": name.split(".", 1)[1], "slot": p.get("slot", 1),
             "intensity": p.get("intensity") or "mid", "direction": p.get("direction"),
             "distance": p.get("distance"), "level": p.get("level")})
        return out
    if name == "actor.silhouette":
        add({"op": "app.actorSilhouette", "slot": p.get("slot", 1), "on": p.get("on", True)})
        return out
    if name == "actor.emoji":
        add({"op": "app.emoji", "slot": p.get("slot", 1), "kind": p.get("kind") or "question"})
        return out
    if name in ("impact.hit", "impact.arts"):
        add({"op": "app.impact", "kind": name.split(".", 1)[1], "intensity": p.get("intensity") or "mid"})
        return out
    if name in ("scene.flashback_in", "scene.flashback_out"):
        add({"op": "app.flashback", "mode": "in" if name.endswith("in") else "out",
             "speed": p.get("speed") or "normal"})
        return out
    if name in ("camera.cinema_bars", "camera.curtain_side"):
        side = "h" if name.endswith("cinema_bars") else "v"
        on = p.get("on", True) is not False
        add({"op": "app.overlay", "kind": "bars", "side": side,
             "amount": 0.17 if p.get("level") == "strong" else (0.11 if side == "h" else 0.13),
             "off": not on, "fadeMs": _preset_speed_ms(p, 350, 800, 1400)})
        return out
    if name in ("camera.zoom_in", "camera.zoom_reset"):
        scale = 1 if name.endswith("reset") else (1.18 if p.get("level") == "strong" else 1.08)
        add({"op": "app.camera", "scale": scale,
             "fadeMs": _preset_speed_ms(p, 450, 900, 1600)})
        return out
    if name == "camera.bg_pan":
        add({"op": "app.bgPan",
             "direction": p.get("direction") or "right",
             "level": p.get("level") or "subtle",
             "durationMs": _preset_speed_ms(p, 1000, 2200, 3800)})
        return out
    if name == "camera.blur_bg":
        add({"op": "app.bgBlur", "amount": 0 if p.get("on") is False else (10 if p.get("level") == "strong" else 5),
             "fadeMs": _preset_speed_ms(p, 450, 1000, 1800)})
        return out
    if name in ("camera.rumble_start", "camera.rumble_stop"):
        level = p.get("level") or p.get("intensity") or "subtle"
        add({"op": "app.rumble", "intensity": 0 if name.endswith("stop") else (16 if level in ("heavy", "strong") else 7 if level == "mid" else 5)})
        return out
    if name in ("state.cutin_show", "state.cutin_hide"):
        if name.endswith("hide"):
            add({"op": "app.cutin", "off": True,
                 "fadeMs": _preset_speed_ms(p, 200, 450, 800)})
        else:
            add({"op": "app.cutin", "portraitId": p.get("portraitId"),
                 "slot": p.get("slot"), "expr": p.get("emotion") or p.get("expr"),
                 "side": p.get("side") or "right", "width": 200,
                 "fadeMs": _preset_speed_ms(p, 250, 550, 950)})
        return out
    if name == "env.tint":
        tone = (p.get("tone") or "red_alert").lower()
        off = tone in ("off", "none", "clear")
        color = "#1a4290" if tone in ("cold_blue", "blue") else "#ad7533" if tone in ("warm_sepia", "warm", "sepia") else "#f22929"
        add({"op": "app.overlay", "kind": "tint", "color": color,
             "alpha": 0.34 if p.get("level") == "strong" else 0.22, "off": off,
             "fadeMs": _preset_speed_ms(p, 400, 900, 1500)})
        return out
    if name == "env.light_ray":
        add({"op": "app.overlay", "kind": "lightray",
             "style": p.get("style") or "sunlight_l",
             "strength": 0.4 if p.get("level") == "strong" else 0.26,
             "off": p.get("on") is False,
             "fadeMs": 900})
        return out
    if name in ("audio.bgm_dip", "audio.bgm_restore", "audio.bgm_stop_wait"):
        if name.endswith("stop_wait"):
            add({"op": "app.audio", "stopBgm": True})
        else:
            vol = 1 if name.endswith("restore") else (0.2 if p.get("level") == "low" else 0.45)
            add({"op": "app.audio", "bgmVolume": vol, "fadeMs": _preset_speed_ms(p, 500, 1000, 1800)})
        return out
    if name in ("audio.sfx_volume", "audio.sfx_fade_out"):
        if name.endswith("fade_out"):
            add({"op": "audio.stopSfx", "channel": p.get("channel"),
                 "fadeMs": _preset_speed_ms(p, 800, 2000, 3000)})
        else:
            vol = 0.2 if p.get("level") == "low" else 1 if p.get("level") == "full" else 0.5
            add({"op": "app.audio", "seVolume": vol})
        return out
    return out


def _flat_beat_to_ops(item: dict, warnings: list, is_hard_reset: bool = False):
    """Convert the flat annotation beat / payload used by real plugin archives."""
    out = []

    def add(op):
        out.append(op)

    def norm_slot(value):
        try:
            n = int(value)
        except Exception:
            return None
        return n if 0 <= n <= 3 else None

    if is_hard_reset:
        declared_slots = []
        if isinstance(item.get("actors"), list):
            for actor in item["actors"]:
                if isinstance(actor, dict):
                    s = norm_slot(actor.get("slot", 1))
                    if s is not None:
                        declared_slots.append(s)
        presets_raw = item.get("preset", item.get("presets"))
        if isinstance(presets_raw, (str, dict)):
            presets_raw = [presets_raw]
        has_trans_or_blocker = (
            item.get("fade") is not None
            or item.get("blocker") is not None
            or item.get("transition") is not None
            or any(
                _preset_name(p).startswith("scene.")
                for p in (presets_raw or [])
            )
        )
        add({
            "op": "app.hardReset",
            "keepActors": item.get("keepActors") is True,
            "keepBgEffect": item.get("keepBgEffect") is True,
            "keepSfx": item.get("keepSfx") is True,
            "declaredSlots": declared_slots,
            "hasCurtain": item.get("curtain") is not None,
            "hasBgEffect": item.get("bgeffect") is not None,
            "hasLocation": item.get("location") is not None,
            "hasCameraEffect": item.get("cameraEffect") is not None,
            "hasCameraZoom": item.get("cameraZoom") is not None,
            "hasFocusout": item.get("focusout") is not None,
            "hasSubtitle": item.get("subtitle") is not None,
            "hasSticker": item.get("sticker") is not None,
            "hasSfx": item.get("sfx") is not None,
            "hasTransitionOrBlocker": has_trans_or_blocker,
        })

    if "hideDialog" in item:
        hd = item.get("hideDialog")
        if isinstance(hd, bool):
            add({"op": "ui.dialog", "visible": not hd})
        elif isinstance(hd, dict):
            add({"op": "ui.dialog", "visible": bool(hd.get("visible", False))})

    bg = item.get("background")
    if "background" in item:
        if bg is None or (isinstance(bg, str) and bg.strip().lower() in ("none", "clear", "off")):
            add({"op": "stage.background", "id": None, "fadeMs": item.get("backgroundFadeMs"),
                 "keepSfx": item.get("keepSfx") is True})
        elif isinstance(bg, str) and bg.strip():
            add({"op": "stage.background", "id": bg.strip(), "fadeMs": item.get("backgroundFadeMs"),
                 "keepSfx": item.get("keepSfx") is True})
        elif isinstance(bg, dict):
            bid = bg.get("id")
            if isinstance(bid, str) and bid.strip().lower() in ("none", "clear", "off"):
                bid = None
            add({"op": "stage.background", "id": bid,
                 "fadeMs": bg.get("fadeMs") or bg.get("durationMs") or item.get("backgroundFadeMs"),
                 "keepSfx": item.get("keepSfx") is True})

    bg_tween = item.get("bgTween")
    if isinstance(bg_tween, dict):
        add({
            "op": "stage.backgroundTween",
            "xFrom": bg_tween.get("xFrom"), "xTo": bg_tween.get("xTo"),
            "yFrom": bg_tween.get("yFrom"), "yTo": bg_tween.get("yTo"),
            "xScaleFrom": bg_tween.get("xScaleFrom") or bg_tween.get("scaleFrom"),
            "xScaleTo": bg_tween.get("xScaleTo") or bg_tween.get("scaleTo"),
            "durationMs": bg_tween.get("durationMs", 1000),
        })

    if "bgm" in item:
        bgm = item.get("bgm")
        if bgm is None:
            add({"op": "audio.stopBgm", "fadeMs": item.get("bgmFadeMs")})
        elif isinstance(bgm, str):
            low = bgm.strip().lower()
            if low in ("", "none", "stop", "clear", "off"):
                add({"op": "audio.stopBgm", "fadeMs": item.get("bgmFadeMs")})
            else:
                add({"op": "audio.bgm", "key": bgm.strip(), "fadeMs": item.get("bgmFadeMs")})
        elif isinstance(bgm, dict):
            key = bgm.get("key") or bgm.get("id")
            if bgm.get("stop") is True or key is None or str(key).strip().lower() in ("none", "stop", "clear", "off"):
                add({"op": "audio.stopBgm", "fadeMs": bgm.get("fadeMs") or item.get("bgmFadeMs")})
            elif isinstance(key, str) and key.strip():
                add({"op": "audio.bgm", "key": key.strip(),
                     "fadeMs": bgm.get("fadeMs") or item.get("bgmFadeMs")})

    if item.get("bgmVolume") is not None:
        if isinstance(item["bgmVolume"], dict):
            add({"op": "audio.bgmVolume", "volume": item["bgmVolume"].get("volume", 1),
                 "fadeMs": item["bgmVolume"].get("fadeMs", 1000)})
        else:
            try:
                add({"op": "audio.bgmVolume", "volume": float(item["bgmVolume"]), "fadeMs": 1000})
            except Exception:
                pass

    if "sfx" in item:
        sfx = item.get("sfx")
        if sfx is None:
            add({"op": "audio.stopSfx"})
        elif isinstance(sfx, str):
            low = sfx.strip().lower()
            if low in ("", "none", "stop", "clear", "off"):
                add({"op": "audio.stopSfx"})
            else:
                add({"op": "audio.sfx", "key": sfx.strip(), "loop": sfx.strip().endswith("_loop")})
        elif isinstance(sfx, dict):
            if sfx.get("stop") is True or sfx.get("key") is None:
                add({"op": "audio.stopSfx", "channel": sfx.get("channel"),
                     "fadeMs": sfx.get("fadeMs") or sfx.get("durationMs")})
            else:
                key = sfx.get("key") or sfx.get("id")
                if isinstance(key, str) and key.strip():
                    add({"op": "audio.sfx", "key": key.strip(),
                         "loop": bool(sfx.get("loop")) or key.strip().endswith("_loop"),
                         "channel": sfx.get("channel"),
                         "durationMs": sfx.get("durationMs"), "beats": sfx.get("beats")})
        elif isinstance(sfx, list):
            for entry in sfx:
                if isinstance(entry, dict) and (entry.get("stop") is True or entry.get("key") is None):
                    add({"op": "audio.stopSfx", "channel": entry.get("channel")})
                    continue
                key = entry.get("key") if isinstance(entry, dict) else entry
                if isinstance(key, str) and key.strip():
                    add({"op": "audio.sfx", "key": key.strip(),
                         "loop": bool(entry.get("loop")) if isinstance(entry, dict) else key.strip().endswith("_loop"),
                         "channel": entry.get("channel") if isinstance(entry, dict) else None,
                         "durationMs": entry.get("durationMs") if isinstance(entry, dict) else None,
                         "beats": entry.get("beats") if isinstance(entry, dict) else None})

    actors = item.get("actors")
    if isinstance(actors, list):
        for actor in actors:
            if not isinstance(actor, dict):
                continue
            slot = norm_slot(actor.get("slot", 1))
            portrait = actor.get("portraitId") or actor.get("portrait")
            if slot is None:
                continue
            action = str(actor.get("action") or "enter").lower()
            if action in ("exit", "leave", "remove", "clear"):
                add({"op": "actor.exit", "slot": slot})
                continue
            if action in ("move", "jump", "shake", "zoom"):
                add({
                    "op": "actor.action", "slot": slot, "action": action,
                    "x": actor.get("x"), "y": actor.get("y"),
                    "scale": actor.get("scale"), "power": actor.get("power"),
                    "times": actor.get("times"), "durationMs": actor.get("durationMs") or 500,
                })
                continue
            if action in ("pose", "patch", "expression", "emotion"):
                add({"op": "actor.pose", "slot": slot, "portraitId": portrait,
                     "expr": actor.get("expr") or actor.get("emotion"),
                     "silhouette": actor.get("silhouette"),
                     "x": actor.get("x"), "y": actor.get("y"),
                     "scale": actor.get("scale"), "fadeMs": actor.get("fadeMs")})
                continue
            if not portrait:
                continue
            add({"op": "actor.enter", "slot": slot, "portraitId": portrait,
                 "expr": actor.get("expr") or actor.get("emotion"),
                 "x": actor.get("x"), "y": actor.get("y"),
                 "scale": actor.get("scale"), "alpha": actor.get("alpha"),
                 "silhouette": actor.get("silhouette"),
                 "fadeMs": actor.get("fadeMs")})

    focus = item.get("focus")
    slots = None
    if isinstance(focus, list):
        slots = [s for s in (norm_slot(x) for x in focus) if s is not None]
    elif isinstance(focus, int) and 0 <= focus <= 3:
        slots = [focus]
    elif focus == "all":
        slots = [0, 1, 2, 3]
    elif focus == "none":
        slots = []
    if slots is not None or item.get("dimOthers") is not None:
        add({"op": "actor.focus", "slots": slots, "dimOthers": item.get("dimOthers")})

    shake = item.get("cameraShake")
    if isinstance(shake, dict):
        if shake.get("stop") is True:
            add({"op": "app.rumble", "intensity": 0})
        else:
            add({"op": "camera.shake", "amplitude": shake.get("amplitude", 25),
                 "durationMs": shake.get("durationMs", 450)})
    elif isinstance(shake, (int, float)) and shake:
        add({"op": "camera.shake", "amplitude": 25, "durationMs": int(float(shake) * 1000)})

    zoom = item.get("cameraZoom")
    if isinstance(zoom, dict):
        add({"op": "camera.zoom", "scale": zoom.get("scale", 1), "durationMs": zoom.get("durationMs", 400)})
    elif isinstance(zoom, (int, float)):
        add({"op": "camera.zoom", "scale": float(zoom), "durationMs": 650})

    cam_fx = item.get("cameraEffect")
    if cam_fx is not None:
        if cam_fx is None or (isinstance(cam_fx, str) and cam_fx.strip().lower() in ("none", "clear", "off")):
            add({"op": "camera.effect", "effect": "grayscale", "amount": 0, "durationMs": 350})
            add({"op": "camera.effect", "effect": "colorinverse", "amount": 0, "durationMs": 350})
        elif isinstance(cam_fx, dict):
            eff = str(cam_fx.get("effect") or cam_fx.get("kind") or "").strip().lower()
            amt = cam_fx.get("amount", 1)
            dur = cam_fx.get("durationMs", 500)
            if eff in ("grayscale", "gray", "grey"):
                add({"op": "camera.effect", "effect": "grayscale", "amount": amt, "durationMs": dur})
            elif eff in ("colorinverse", "inverse", "invert", "chaos"):
                add({"op": "camera.effect", "effect": "chaos" if eff == "chaos" else "colorinverse",
                     "amount": amt, "durationMs": dur})

    focusout = item.get("focusout")
    if focusout is not None:
        if isinstance(focusout, str) and focusout.strip().lower() in ("none", "clear", "off"):
            add({"op": "camera.focusout", "target": "bg", "to": 0, "durationMs": 800})
        elif isinstance(focusout, dict):
            add({"op": "camera.focusout", "target": focusout.get("target", "bg"),
                 "to": focusout.get("to", 1), "durationMs": focusout.get("durationMs", 800)})

    flash = item.get("flash")
    if isinstance(flash, dict) or flash is True:
        f = flash if isinstance(flash, dict) else {}
        add({"op": "screen.flash", "color": f.get("color") or "#ffffff",
             "durationMs": f.get("durationMs", 300)})

    fade = item.get("fade")
    if isinstance(fade, dict) or isinstance(fade, str):
        f = fade if isinstance(fade, dict) else {"direction": fade}
        add({"op": "screen.fade", "direction": f.get("direction", "out"),
             "color": f.get("color", "#000000"), "durationMs": f.get("durationMs", 500)})

    blocker = item.get("blocker")
    if blocker is not None:
        if isinstance(blocker, str) and blocker.strip().lower() in ("none", "clear", "off"):
            add({"op": "app.overlay", "kind": "tint", "off": True, "fadeMs": 650})
        elif isinstance(blocker, dict):
            add({"op": "screen.blocker", "r": blocker.get("r", 0), "g": blocker.get("g", 0),
                 "b": blocker.get("b", 0), "a": blocker.get("a", 1),
                 "durationMs": blocker.get("durationMs", 400)})

    curtain = item.get("curtain")
    if curtain is not None:
        if isinstance(curtain, str) and curtain.strip().lower() in ("none", "clear", "off"):
            add({"op": "screen.curtain", "direction": -1, "alpha": 0, "fadeMs": 400})
        elif isinstance(curtain, dict):
            add({"op": "screen.curtain", "direction": curtain.get("direction", 0),
                 "alpha": curtain.get("alpha", 1),
                 "fadeMs": curtain.get("fadeMs", 400)})

    trans = item.get("transition")
    if isinstance(trans, str) and trans.strip():
        tmode = trans.strip().lower()
        tspeed = item.get("transitionSpeed") or "normal"
        if tmode in ("white", "white_cut"):
            add({"op": "app.sceneCut", "mode": "white_cut", "speed": tspeed})
        elif tmode in ("black", "black_cut"):
            add({"op": "app.sceneCut", "mode": "black_cut", "speed": tspeed})
        elif tmode in ("crossfade", "fade"):
            add({"op": "app.sceneCut", "mode": "crossfade", "speed": tspeed})
        elif tmode in ("cut", "none"):
            add({"op": "app.sceneCut", "mode": "cut", "speed": tspeed})

    loc = item.get("location")
    if loc is not None:
        if isinstance(loc, str) and loc.strip() and loc.strip().lower() not in ("none", "clear", "off"):
            add({"op": "ui.location", "title": loc.strip()})
        elif isinstance(loc, dict) and loc.get("title"):
            add({"op": "ui.location", "title": str(loc["title"]).strip(),
                 "subtitle": str(loc.get("subtitle") or "").strip()})

    bgeff = item.get("bgeffect")
    if bgeff is not None:
        bname = bgeff if isinstance(bgeff, str) else (bgeff.get("name") if isinstance(bgeff, dict) else "")
        bname_low = str(bname or "").strip().lower()
        if bname_low in ("", "none", "clear", "off"):
            add({"op": "stage.bgEffect", "name": ""})
        else:
            add({"op": "stage.bgEffect", "name": str(bname).strip()})

    eff = item.get("effect")
    if eff is not None:
        ename = eff if isinstance(eff, str) else (eff.get("name") if isinstance(eff, dict) else "")
        if ename:
            add({"op": "stage.effect", "name": str(ename).strip()})

    subtitle = item.get("subtitle")
    has_text = isinstance(item.get("text"), str) and bool(item.get("text").strip())
    if isinstance(subtitle, str) and subtitle.strip():
        add({"op": "text.subtitle", "text": subtitle.strip(), "standalone": not has_text})
    elif isinstance(subtitle, dict) and isinstance(subtitle.get("text"), str):
        add({"op": "text.subtitle", "text": subtitle.get("text"),
             "x": subtitle.get("x"), "y": subtitle.get("y"),
             "width": subtitle.get("width"), "size": subtitle.get("size"),
             "alignment": subtitle.get("alignment"), "delayMs": subtitle.get("delayMs"),
             "standalone": not has_text})

    sticker = item.get("sticker")
    if isinstance(sticker, str) and sticker.strip():
        add({"op": "text.sticker", "text": sticker.strip()})
    elif isinstance(sticker, dict) and isinstance(sticker.get("text"), str):
        add({"op": "text.sticker", "text": sticker.get("text"),
             "x": sticker.get("x"), "y": sticker.get("y"),
             "width": sticker.get("width"), "size": sticker.get("size"),
             "alignment": sticker.get("alignment"), "color": sticker.get("color"),
             "delayMs": sticker.get("delayMs")})

    if item.get("decision") is not None:
        warnings.append("包含剧情选项分支（decision），当前编辑器单线时间轴已跳过选项交互")

    presets = item.get("preset", item.get("presets"))
    if isinstance(presets, (str, dict)):
        presets = [presets]
    if isinstance(presets, list):
        for preset in presets:
            name = _preset_name(preset)
            params = preset if isinstance(preset, dict) else {}
            params = {**params, "_beatText": item.get("text")}
            expanded = _preset_ops(name, params)
            if expanded:
                out.extend(expanded)
            elif name:
                warnings.append(f"侧挂标注预设暂未展开：{name}")

    text = item.get("text")
    if isinstance(text, str) and text.strip():
        text = text.replace("{{user}}", "你").replace("{{char}}", "")
        speaker = item.get("speaker")
        if isinstance(speaker, str) and speaker.strip():
            raw_speaker = speaker.replace("{{char}}", "").strip()
        else:
            raw_speaker = ""
        if raw_speaker:
            add({"op": "text.say", "speaker": raw_speaker, "text": text})
        else:
            add({"op": "text.narrate", "text": text})
    return out


def _annotation_beat_to_ops(item: dict, warnings: list):
    """Convert one ST_Ark_StoryPlayer slice annotation (old envelope or flat beat) to IR ops."""
    op = item.get("op")
    if op == "director.scratchpad":
        return []
    if op == "stage.clear":
        return [{"op": "app.stageClear"}]
    payload = item.get("payload") if isinstance(item.get("payload"), dict) else None
    if payload is None:
        return _flat_beat_to_ops(item, warnings, is_hard_reset=(op == "stage.set"))
    out = []

    def add(o):
        out.append(o)

    def norm_slot(value):
        try:
            n = int(value)
        except Exception:
            return None
        return n if 0 <= n <= 3 else None

    # Legacy envelope: {slice, op:"stage.set", target:"bg"|"slot0"|..., payload:{...}}
    is_envelope = item.get("target") is not None and not any(
        k in item for k in ("text", "speaker", "background", "actors")
    )
    if is_envelope:
        data = dict(payload or {})
        target = str(item.get("target") or "")
        if op == "stage.set":
            if target == "bg" and data.get("id"):
                add({"op": "stage.background", "id": data.get("id"), "fadeMs": data.get("fadeMs")})
            elif target.startswith("slot"):
                slot = norm_slot(target[4:])
                if slot is not None and data.get("portraitId"):
                    add({"op": "actor.enter", "slot": slot, "portraitId": data.get("portraitId"),
                         "expr": data.get("expr"), "fadeMs": data.get("fadeMs")})
        elif op == "stage.patch":
            if target.startswith("slot"):
                slot = norm_slot(target[4:])
                if slot is not None and data.get("expr"):
                    add({"op": "actor.pose", "slot": slot, "expr": data.get("expr"),
                         "portraitId": data.get("portraitId")})
        elif op == "stage.clear":
            if target.startswith("slot"):
                slot = norm_slot(target[4:])
                if slot is not None:
                    add({"op": "actor.exit", "slot": slot})
        out.extend(_flat_beat_to_ops(data, warnings, is_hard_reset=False))
        return out

    # Real archive envelope: { op: "stage.set" | "stage.patch", slice, payload: { ...flat beat... } }
    return _flat_beat_to_ops(payload, warnings, is_hard_reset=(op == "stage.set"))


def _annotation_lines_to_ops(lines: list):
    ops = []
    warnings = []
    for item in lines:
        ops.extend(_annotation_beat_to_ops(item, warnings))
    return ops, warnings


def _archive_annotation_lines(payload: dict, warnings: list | None = None):
    lines = []
    floors = payload.get("floors")
    if isinstance(floors, dict):
        by_mes = {}
        for f in floors.values():
            if not isinstance(f, dict):
                continue
            mid = int(f.get("mesId") or 0)
            sid = int(f.get("swipeId") or 0)
            by_mes.setdefault(mid, []).append((sid, f))
        dup_count = sum(1 for v in by_mes.values() if len(v) > 1)
        if dup_count and warnings is not None:
            warnings.append(f"检测到 {dup_count} 个楼层存在多个 Swipe 分支，已自动仅保留每层最新分支")
        for mid in sorted(by_mes.keys()):
            versions = sorted(by_mes[mid], key=lambda x: x[0])
            latest = versions[-1][1]
            raw = latest.get("expandedJsonl")
            if isinstance(raw, str):
                lines.extend(_parse_json_lines(raw))
    raw = payload.get("expandedJsonl")
    if isinstance(raw, str):
        lines.extend(_parse_json_lines(raw))
    return lines


def _extract_overrides(payload: dict) -> dict:
    ov = payload.get("portraitOverrides") if isinstance(payload, dict) else None
    if not isinstance(ov, dict):
        return {"userPortrait": None, "locks": {}}
    locks = ov.get("characterLocks") if isinstance(ov.get("characterLocks"), dict) else {}
    return {
        "userPortrait": ov.get("userCustomPortraitId"),
        "locks": locks,
    }


def _extract_ops(payload):
    if isinstance(payload, str):
        payload = json.loads(payload)
    if isinstance(payload, list):
        return payload, None, [], {}
    if not isinstance(payload, dict):
        raise ValueError("不支持的导入格式：需要 StageScript / ExportBundle / 侧挂归档 / ops 数组")
    for key in ("data", "script", "bundle", "stage"):
        val = payload.get(key)
        if isinstance(val, dict):
            payload = val
            break
        if isinstance(val, str):
            payload = json.loads(val)
            break
    if isinstance(payload, list):
        return payload, None, [], {}
    overrides = _extract_overrides(payload)
    # ChatSidecarArchive exported by the plugin (schemaVersion=1, floors.*.expandedJsonl)
    if "floors" in payload or "expandedJsonl" in payload:
        warnings = []
        lines = _archive_annotation_lines(payload, warnings)
        if lines:
            ops, beat_warnings = _annotation_lines_to_ops(lines)
            warnings.extend(beat_warnings)
            return ops, "sidecar-archive", warnings, overrides
        raise ValueError("侧挂归档里没有可解析的 expandedJsonl 标注")
    ops = payload.get("ops")
    if isinstance(ops, list):
        return ops, payload.get("source"), [], overrides
    records = payload.get("records")
    if isinstance(records, list):
        merged = []
        # ExportBundle: records are slices; keep their natural order
        for rec in records:
            if isinstance(rec, dict) and isinstance(rec.get("ops"), list):
                merged.extend(rec["ops"])
        if merged:
            return merged, "export-bundle", [], overrides
        raise ValueError("ExportBundle 中没有任何 ops")
    raise ValueError("未找到 ops：支持 StageScript / ExportBundle / 侧挂归档 / ops 数组")


def _clean_text(value) -> str:
    if value is None:
        return ""
    return str(value)


def _speaker_candidates(assets: _Assets, actor: dict):
    pack, _group = _split_virtual_group(actor.get("portraitId") or "")
    item = assets.find("portrait", pack)
    out = []
    if item:
        out.extend([item.get("operator"), item.get("display")])
        char_id = item.get("char_id") or ""
        op = (assets.names.get("operators") or {}).get(char_id)
        if isinstance(op, dict):
            out.append(op.get("name"))
    pn = assets.portrait_names.get(pack) or {}
    out.append(pn.get("name"))
    out.extend(pn.get("aliases") or [])
    out.extend(pn.get("observed") or [])
    return [str(x).strip() for x in out if x and str(x).strip()]


def _match_speaker(assets: _Assets, speaker: str, actors: dict):
    target = (speaker or "").strip()
    if not target:
        return None
    exact = []
    fuzzy = []
    for slot, actor in actors.items():
        for cand in _speaker_candidates(assets, actor):
            if cand == target:
                exact.append((len(target), slot))
            elif len(cand) >= 2 and (target in cand or cand in target):
                fuzzy.append((len(cand), slot))
    if exact:
        return max(exact)[1]
    if fuzzy:
        return max(fuzzy)[1]
    return None


def _step_portraits(assets: _Assets, actors: dict, step_index: int, speaker_slot=None, speaker_expr=None):
    out = []
    # Upstream ST_Ark_StoryPlayer spreads left/right slots by ±160px when 3 actors (0, 1, 2) are all on stage.
    three_spread = all(s in actors for s in (0, 1, 2))
    for slot in sorted(actors.keys()):
        actor = actors[slot]
        raw_pack = actor.get("portraitId") or ""
        pack, group_override = _split_virtual_group(raw_pack)
        item = assets.find("portrait", pack)
        if not item:
            continue
        g, f = assets.expr_for(pack, actor.get("expr"), group_override)
        if group_override is not None:
            g = group_override
        if speaker_slot == slot and speaker_expr:
            g2, f2, matched = assets._pick_expr_entry(pack, speaker_expr, group_override)
            if matched:
                g, f = g2, f2
        ox = float(actor.get("offsetX") or 0)
        if three_spread and ox == 0:
            if slot == 0:
                ox = -160.0
            elif slot == 2:
                ox = 160.0
        out.append({
            "assetId": item["id"],
            "key": f"p{slot}",
            "slot": _SLOT_NAMES.get(slot, "center"),
            "groupIndex": g,
            "faceIndex": f,
            "scale": float(actor.get("scale") or 1.0),
            "offsetX": ox,
            "offsetY": float(actor.get("offsetY") or 0),
            "alpha": float(actor.get("alpha") if actor.get("alpha") is not None else 1),
            "silhouette": bool(actor.get("silhouette")),
            "flip": False,
            "layer": _SLOT_Z.get(slot, 0) - 1,
            "anim": actor.get("anim"),
        })
    return out


def _step_effects(pending: dict):
    out = []
    for fx in pending.get("effects") or []:
        if fx.get("type") in ("shake", "flash", "emoji", "glitch", "particle"):
            out.append(fx)
    return out


def _makestep(index, assets: _Assets, visual: dict, pending: dict, text: str, name: str,
              speaker_key, actors_snapshot: dict, speaker_expr=None, player_portrait_id: str | None = None):
    plain_text, rich_spans = _parse_rich_text(text)
    raw_name = name or ""
    is_player = _is_player_speaker(raw_name)
    norm_name = "你" if is_player else raw_name
    slot = _match_speaker(assets, norm_name, actors_snapshot) if norm_name else None
    if slot is None and is_player and player_portrait_id:
        for s_idx, act in actors_snapshot.items():
            if _norm(act.get("portraitId") or "") == _norm(player_portrait_id):
                slot = s_idx
                break
    portraits = _step_portraits(assets, actors_snapshot, index, slot, speaker_expr)
    speaker_key = f"p{slot}" if slot is not None and any(p["key"] == f"p{slot}" for p in portraits) else None
    # Only player/protagonist speakers without a main-stage portrait are marked firstPerson.
    # Named off-stage NPCs / remote voices keep their original name with speaker=None.
    first_person = is_player and speaker_key is None
    display_name = "你" if first_person else norm_name
    interlude = None
    if visual.get("interlude"):
        interlude = dict(visual["interlude"])
        interlude["enter"] = bool(visual.get("interlude_enter"))
    overlays = [dict(o) for o in (visual.get("overlays") or [])]
    cutin = dict(visual["cutin"]) if visual.get("cutin") else None
    if cutin is not None:
        cutin["enter"] = bool(visual.get("cutin_enter"))
    bg = visual.get("bg")
    cg = visual.get("cg")
    bgm = visual.get("bgm")
    se_list = list(pending.get("se") or [])
    for loop in (visual.get("seLoops") or {}).values():
        if not any(s.get("id") == loop.get("id") and s.get("clip") == loop.get("clip") for s in se_list):
            se_list.append({"id": loop.get("id"), "clip": loop.get("clip"),
                            "loop": True, "display": loop.get("display")})
    bg_anim = visual.get("bgAnim")
    if bg_anim is None and visual.get("bgStaticTransform"):
        tr = visual["bgStaticTransform"]
        bg_anim = {
            "duration": 0.1,
            "keys": [
                {"t": 0, **tr, "alpha": 1},
                {"t": 1, **tr, "alpha": 1},
            ],
        }
    focus_slots = None
    if visual.get("focusExplicit"):
        focus_slots = [f"p{s}" for s in (visual.get("focusSlots") or []) if f"p{s}" in {p["key"] for p in portraits}]
    dim_others = visual.get("dimOthers")
    step = {
        "id": f"imp{index + 1}",
        "bg": dict(bg) if bg else None,
        "cg": dict(cg) if cg else None,
        "portraits": portraits,
        "dialog": {
            "speaker": speaker_key,
            "speakerAssetId": None,
            "firstPerson": first_person,
            "name": display_name,
            "text": plain_text,
            "continuePrev": False,
            "rich": rich_spans,
        },
        "focusSlots": focus_slots,
        "dimOthers": dim_others,
        "effects": _step_effects(pending),
        "interlude": interlude,
        "overlays": overlays,
        "cameraZoom": float(visual.get("cameraZoom") or 1),
        "cameraZoomFrom": float(visual.get("cameraZoomFrom") or 1),
        "cameraZoomFade": float(visual.get("cameraZoomFade") or 0),
        "cameraZoomEnter": bool(visual.get("cameraZoomEnter")),
        "rumble": float(visual.get("rumble") or 0),
        "bgBlur": float(visual.get("bgBlur") or 0),
        "cutin": cutin,
        "bgAnim": bg_anim,
        "bgEffects": [dict(b) for b in (visual.get("bgEffects") or [])],
        "location": dict(visual["location"]) if visual.get("location") else None,
        "hideDialog": bool(visual.get("hideDialog")),
        "subtitle": dict(visual["subtitle"]) if visual.get("subtitle") else None,
        "sticker": dict(visual["sticker"]) if visual.get("sticker") else None,
        "audio": {
            "bgm": dict(bgm) if bgm else None,
            "bgmVolume": float(visual.get("bgmVolume") if visual.get("bgmVolume") is not None else 1),
            "bgmVolumeFade": float(visual.get("bgmVolumeFade") or 0),
            "seVolume": float(visual.get("seVolume") if visual.get("seVolume") is not None else 1),
            "se": se_list,
        },
        "transition": dict(pending.get("transition") or {"type": "cut", "duration": 0}),
    }
    return step


def _new_pending():
    return {"effects": [], "transition": None, "se": []}


def convert(payload, catalog: dict, names: dict, project_name: str = "导入工程"):
    ops, source, annotation_warnings, overrides = _extract_ops(payload)
    assets = _Assets(catalog, names)
    for warning in annotation_warnings:
        assets.warn(warning)
    locks = (overrides or {}).get("locks") or {}
    user_portrait = (overrides or {}).get("userPortrait") or None
    steps = []
    visual = {
        "bg": None, "cg": None, "bgm": None,
        "interlude": None, "interlude_enter": False,
        "overlays": [], "cameraZoom": 1, "cameraZoomFrom": 1,
        "cameraZoomFade": 0, "cameraZoomEnter": False,
        "rumble": 0, "bgBlur": 0,
        "cutin": None, "cutin_enter": False,
        "bgAnim": None, "bgStaticTransform": None,
        "bgEffects": [],
        "location": None,
        "focusExplicit": False, "focusSlots": [], "dimOthers": None,
        "bgmVolume": 1, "bgmVolumeFade": 0, "seVolume": 1,
        "hideDialog": False, "subtitle": None, "sticker": None,
        "seLoops": {},
    }
    actors = {}
    pending = _new_pending()
    last_multiline_open = False
    dirty = False
    warnings = assets.warnings

    def _resolve_portrait_override(raw_pid: str | None):
        if not raw_pid:
            return raw_pid, False
        base_pid, grp = _split_virtual_group(raw_pid)
        low = raw_pid.strip().lower()
        if low in ("{{user}}", "user", "__user__", "__user_portrait__", "$user"):
            if user_portrait:
                return user_portrait, False
            return None, True
        if low in ("none", "__none__", "__no_portrait__"):
            return None, True
        norm_base = _norm(base_pid)
        for k, rule in locks.items():
            if not isinstance(rule, dict):
                continue
            kl = str(k).strip().lower()
            if kl == low or _norm(kl) == norm_base or kl in low:
                if rule.get("mode") == "none":
                    return None, True
                if rule.get("mode") == "bind" and rule.get("packId"):
                    return rule["packId"], False
        return raw_pid, False

    def _same_actor_id(pid_a: str | None, pid_b: str | None) -> bool:
        a = _norm(_split_virtual_group(pid_a or "")[0])
        b = _norm(_split_virtual_group(pid_b or "")[0])
        if not a or not b:
            return False
        if a == b:
            return True
        ia = assets.find("portrait", _split_virtual_group(pid_a or "")[0])
        ib = assets.find("portrait", _split_virtual_group(pid_b or "")[0])
        if ia and ib and ia.get("char_id") and ia.get("char_id") == ib.get("char_id"):
            return True
        return False

    def snapshot(text="", name="", speaker_expr=None):
        nonlocal pending, last_multiline_open
        step = _makestep(
            len(steps), assets, visual, pending, text, name, None, actors,
            speaker_expr, player_portrait_id=user_portrait,
        )
        steps.append(step)
        for key in list((visual.get("seLoops") or {}).keys()):
            ent = visual["seLoops"][key]
            if ent.get("steps_left") is not None:
                ent["steps_left"] = int(ent["steps_left"]) - 1
                if ent["steps_left"] <= 0:
                    visual["seLoops"].pop(key, None)
        pending = _new_pending()
        visual["interlude_enter"] = False
        visual["cameraZoomEnter"] = False
        visual["cutin_enter"] = False
        visual["bgAnim"] = None
        visual["location"] = None
        visual["subtitle"] = None
        visual["sticker"] = None
        visual["focusExplicit"] = False
        visual["focusSlots"] = []
        visual["dimOthers"] = None
        for ov in visual.get("overlays") or []:
            ov["enter"] = False
        for actor in actors.values():
            actor.pop("anim", None)
        return step

    for op in ops:
        if not isinstance(op, dict):
            continue
        kind = op.get("op")
        if not kind:
            continue
        if kind.startswith("app."):
            def _act(slot):
                return actors.get(int(slot)) if slot is not None else None

            if kind == "app.hardReset":
                if not op.get("keepActors"):
                    keep_slots = set(int(s) for s in (op.get("declaredSlots") or []))
                    for s_idx in list(actors.keys()):
                        if s_idx not in keep_slots:
                            actors.pop(s_idx, None)
                if not op.get("keepBgEffect"):
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "lightray"]
                    visual["bgEffects"] = []
                if not op.get("hasCurtain"):
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "bars"]
                if not op.get("hasCameraEffect"):
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") not in ("grayscale", "mindshock")]
                if not op.get("hasCameraZoom"):
                    visual["cameraZoomFrom"] = 1
                    visual["cameraZoom"] = 1
                    visual["cameraZoomFade"] = 0
                    visual["cameraZoomEnter"] = False
                if not op.get("hasFocusout"):
                    visual["bgBlur"] = 0
                if not op.get("hasSubtitle"):
                    visual["subtitle"] = None
                if not op.get("hasSticker"):
                    visual["sticker"] = None
                if not op.get("hasTransitionOrBlocker"):
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "tint"]
                if not op.get("hasSfx") and not op.get("keepSfx"):
                    visual["seLoops"] = {}
                visual["interlude"] = None
                visual["interlude_enter"] = False
                visual["cutin"] = None
                visual["cutin_enter"] = False
                visual["rumble"] = 0
                visual["hideDialog"] = False
                dirty = True
                continue
            if kind == "app.stageClear":
                actors.clear()
                visual["bg"] = None
                visual["cg"] = None
                visual["bgAnim"] = None
                visual["bgStaticTransform"] = None
                visual["bgEffects"] = []
                visual["interlude"] = None
                visual["interlude_enter"] = False
                visual["cutin"] = None
                visual["cutin_enter"] = False
                visual["overlays"] = []
                visual["cameraZoom"] = 1
                visual["cameraZoomFrom"] = 1
                visual["cameraZoomFade"] = 0
                visual["cameraZoomEnter"] = False
                visual["rumble"] = 0
                visual["bgBlur"] = 0
                visual["subtitle"] = None
                visual["sticker"] = None
                visual["location"] = None
                visual["hideDialog"] = False
                visual["seLoops"] = {}
                pending["transition"] = {"type": "black", "duration": 0.4}
                dirty = True
                continue
            if kind == "app.sceneCut":
                mode = op.get("mode")
                speed = op.get("speed") or "normal"
                if mode == "cut":
                    pending["transition"] = {"type": "cut", "duration": 0}
                elif mode == "black_cut":
                    pending["transition"] = {"type": "black", "duration": 1.0 if speed == "fast" else 4.5 if speed == "slow" else 3.5}
                elif mode == "white_cut":
                    pending["transition"] = {"type": "flash", "duration": 1.5 if speed == "fast" else 4.0 if speed == "slow" else 2.7}
                else:
                    pending["transition"] = {"type": "fade", "duration": 0.45 if speed == "fast" else 1.8 if speed == "slow" else 1.0}
            elif kind == "app.monologue":
                mode = op.get("mode")
                text = (op.get("text") or "").replace("{{user}}", "你").replace("{{char}}", "")
                if mode == "dim_open":
                    visual["hideDialog"] = True
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "tint"]
                    visual["overlays"].append({"type": "tint", "color": "#000000",
                                               "alpha": 0.72 if op.get("dim") == "high" else 0.4 if op.get("dim") == "low" else 0.55,
                                               "fadeMs": 800, "enter": True})
                elif mode == "dim_close":
                    visual["hideDialog"] = False
                    visual["subtitle"] = None
                    visual["sticker"] = None
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "tint"]
                elif mode == "clear_text":
                    visual["subtitle"] = None
                    visual["sticker"] = None
                elif mode == "sticker_line":
                    visual["hideDialog"] = True
                    visual["sticker"] = {
                        "text": text or "……", "x": 260 if op.get("align") == "left" else 290,
                        "y": 220, "width": 760 if op.get("align") == "left" else 700,
                        "size": 24, "align": op.get("align") or "center",
                        "fadeMs": 600, "enter": True,
                    }
                else:
                    visual["hideDialog"] = True
                    visual["subtitle"] = {
                        "text": text or "……", "x": 290, "y": 335, "width": 700,
                        "size": 26, "align": op.get("align") or "center",
                        "fadeMs": 600, "enter": True,
                    }
            elif kind == "app.glitch":
                speed = op.get("speed") or "normal"
                pending["effects"].append({"type": "glitch",
                                            "duration": 0.4 if speed == "fast" else 1.4 if speed == "slow" else 0.8})
            elif kind == "app.overlay":
                okind = op.get("kind")
                off = bool(op.get("off"))
                if okind == "bars":
                    side = op.get("side") or "h"
                    visual["overlays"] = [o for o in visual["overlays"]
                                           if not (o.get("type") == "bars" and (o.get("side") or "h") == side)]
                    if not off:
                        visual["overlays"].append({
                            "type": "bars", "side": side,
                            "amount": float(op.get("amount") if op.get("amount") is not None else 0.11),
                            "fadeMs": float(op.get("fadeMs") or 800), "enter": True,
                        })
                else:
                    # A tint "off" is how the plugin often returns from a
                    # memory scene; scene.flashback_out is optional in the
                    # source archive, so clear the grayscale together with it.
                    if okind == "tint" and off:
                        visual["overlays"] = [o for o in visual["overlays"]
                                              if o.get("type") not in ("tint", "grayscale")]
                    else:
                        visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != okind]
                    if not off:
                        rec = {"type": okind, "fadeMs": float(op.get("fadeMs") or 800), "enter": True}
                        if okind == "tint":
                            rec["color"] = op.get("color") or "#f22929"
                            rec["alpha"] = float(op.get("alpha") if op.get("alpha") is not None else 0.22)
                        elif okind == "lightray":
                            rec["style"] = op.get("style") or "sunlight_l"
                            rec["strength"] = float(op.get("strength") if op.get("strength") is not None else 0.26)
                        elif okind == "grayscale":
                            rec["amount"] = float(op.get("amount") if op.get("amount") is not None else 0.9)
                        elif okind == "speedline":
                            rec["color"] = "rgba(255,255,255,0.72)"
                        elif okind == "diagonal":
                            rec["corner"] = op.get("corner") or "bottom_left"
                            rec["amount"] = float(op.get("amount") if op.get("amount") is not None else 0.18)
                        elif okind == "eyelid":
                            rec["amount"] = 0.5 if op.get("level") == "strong" else 0.35
                        elif okind == "mindshock":
                            rec["mode"] = "chaos" if op.get("mode") == "chaos" else "invert"
                            rec["amount"] = 0.92 if op.get("level") == "strong" else 0.6
                        visual["overlays"].append(rec)
            elif kind == "app.camera":
                visual["cameraZoomFrom"] = float(visual.get("cameraZoom") or 1)
                visual["cameraZoom"] = float(op.get("scale") or 1)
                visual["cameraZoomFade"] = max(0.0, float(op.get("fadeMs") or 0) / 1000)
                visual["cameraZoomEnter"] = True
            elif kind == "app.bgPan":
                level = op.get("level") or "subtle"
                scale = 1.2 if level == "strong" else 1.12
                offset = 60 if level == "strong" else 32
                direction = op.get("direction") or "right"
                x_from = -offset if direction == "right" else offset if direction == "left" else 0
                x_to = offset if direction == "right" else -offset if direction == "left" else 0
                # Unity positive Y is up; Canvas positive Y is down.
                y_from = offset if direction == "up" else -offset if direction == "down" else 0
                y_to = -offset if direction == "up" else offset if direction == "down" else 0
                visual["bgAnim"] = {
                    "duration": max(0.1, float(op.get("durationMs") or 2200) / 1000),
                    "keys": [
                        {"t": 0, "x": x_from, "y": y_from, "scale": scale, "alpha": 1, "ease": "easeInOut"},
                        {"t": 1, "x": x_to, "y": y_to, "scale": scale, "alpha": 1},
                    ],
                }
                visual["bgStaticTransform"] = {"x": x_to, "y": y_to, "scale": scale}
            elif kind == "app.bgBlur":
                visual["bgBlur"] = float(op.get("amount") or 0)
            elif kind == "app.rumble":
                visual["rumble"] = float(op.get("intensity") or 0)
            elif kind == "app.cutin":
                if op.get("off"):
                    visual["cutin"] = None
                else:
                    slot = op.get("slot")
                    actor = _act(slot) if slot is not None else next(iter(actors.values()), None)
                    pid = op.get("portraitId") or (actor or {}).get("portraitId")
                    pid, blocked = _resolve_portrait_override(pid)
                    if blocked or not pid:
                        dirty = True
                        continue
                    base, group = _split_virtual_group(pid or "")
                    item = assets.find("portrait", base)
                    expr = op.get("expr") or (actor or {}).get("expr")
                    og, of = assets.expr_for(base, expr, group)
                    if group is not None:
                        og = group
                    visual["cutin"] = {
                        "assetId": item["id"] if item else None,
                        "groupIndex": og,
                        "faceIndex": of,
                        "side": op.get("side") or "right",
                        "width": int(op.get("width") or 200),
                        "offsetX": -380 if (op.get("side") or "right") == "left" else 380,
                        "imgScale": 1.0,
                        "imgOffsetX": 40,
                        "imgOffsetY": 100,
                        "fadeMs": max(0.0, float(op.get("fadeMs") or 550)),
                        "enter": True,
                    }
                    visual["cutin_enter"] = True
            elif kind == "app.flashback":
                mode = op.get("mode")
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "grayscale"]
                if mode == "in":
                    visual["overlays"].append({"type": "grayscale", "amount": 0.9,
                                               "fadeMs": 1200, "enter": True})
                speed = op.get("speed") or "normal"
                ms = 500 if speed == "fast" else 2000 if speed == "slow" else 1500
                pending["transition"] = {"type": "flash", "duration": max(0.0, ms / 1000)}
            elif kind == "app.audio":
                if op.get("stopBgm"):
                    visual["bgm"] = None
                    visual["bgmVolume"] = 1
                if op.get("bgmVolume") is not None:
                    visual["bgmVolume"] = float(op.get("bgmVolume"))
                    visual["bgmVolumeFade"] = max(0.0, float(op.get("fadeMs") or 0) / 1000)
                if op.get("seVolume") is not None:
                    visual["seVolume"] = float(op.get("seVolume"))
            elif kind == "app.actorSilhouette":
                actor = _act(op.get("slot"))
                if actor is not None:
                    actor["silhouette"] = op.get("on", True) is not False
            elif kind == "app.emoji":
                slot = int(op.get("slot") if op.get("slot") is not None else 1)
                x = -300 if slot == 0 else 300 if slot == 2 else 0
                pending["effects"].append({"type": "emoji", "kind": op.get("kind") or "question",
                                            "x": x, "y": 170, "duration": 1.2})
            elif kind == "app.impact":
                heavy = op.get("intensity") == "heavy"
                light = op.get("intensity") == "light"
                ikind = op.get("kind")
                color = "#ff2020" if ikind == "damage_red" else "#eaf6ff" if ikind == "thunder" else "#e6f2ff" if ikind == "arts" else "#ffffff"
                flash_d = (0.5 if heavy else 0.24 if light else 0.34) if ikind == "damage_red" else (0.38 if heavy else 0.24 if light else 0.3)
                pending["effects"].append({"type": "flash", "duration": flash_d, "color": color})
                pending["effects"].append({"type": "shake", "duration": 0.7 if heavy else 0.4 if light else 0.52,
                                            "intensity": 13 if heavy else 4 if light else 7})
            elif kind == "app.actor":
                slot = int(op.get("slot") if op.get("slot") is not None else 1)
                actor = actors.get(slot)
                if actor is not None:
                    act = op.get("action")
                    intensity = op.get("intensity") or "mid"
                    if act in ("fade_enter", "fade_exit", "slide_enter", "slide_exit", "hologram_ghost"):
                        speed = op.get("speed") or "normal"
                        dur = 0.5 if speed == "fast" else 1.5 if speed == "slow" else 1.0
                        if act == "hologram_ghost":
                            on = op.get("on", True) is not False
                            actor["alpha"] = (0.52 if op.get("level") == "strong" else 0.7) if on else 1
                        elif act == "fade_enter":
                            actor["alpha"] = 1
                            actor["anim"] = {"duration": dur, "keys": [
                                {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 0},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]}
                        elif act == "fade_exit":
                            actor["alpha"] = 0
                            actor["anim"] = {"duration": dur, "keys": [
                                {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 0},
                            ]}
                        else:
                            dist = 90 if op.get("distance") == "small" else 240 if op.get("distance") == "far" else 160
                            direction = 1 if op.get("direction") == "right" else -1
                            dx = dist * direction
                            actor["offsetX"] = 0
                            if act == "slide_enter":
                                actor["alpha"] = 1
                                actor["anim"] = {"duration": dur, "keys": [
                                    {"t": 0, "x": -dx, "y": 0, "scale": 1, "alpha": 0},
                                    {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                ]}
                            else:
                                actor["alpha"] = 0
                                actor["anim"] = {"duration": dur, "keys": [
                                    {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                    {"t": 1, "x": dx, "y": 0, "scale": 1, "alpha": 0},
                                ]}
                    elif act in ("nod", "startle", "shiver", "lunge"):
                        if act == "nod":
                            dur = 0.3 if intensity == "light" else 0.55 if intensity == "heavy" else 0.4
                            keys = [
                                {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                {"t": 0.35, "x": 0, "y": -16, "scale": 1, "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]
                        elif act == "startle":
                            dur = 0.3 if intensity == "light" else 0.55 if intensity == "heavy" else 0.4
                            keys = [
                                {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                {"t": 0.25, "x": 0, "y": -30, "scale": 1.01, "alpha": 1},
                                {"t": 0.55, "x": 0, "y": 4, "scale": 1, "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]
                        elif act == "shiver":
                            amp = 14 if intensity == "heavy" else 5 if intensity == "light" else 9
                            n = 16 if intensity == "heavy" else 10
                            dur = 0.6 if intensity == "heavy" else 0.4 if intensity == "light" else 0.5
                            keys = [{"t": i / n, "x": (1 - i / n) * amp * (1 if i % 2 else -1),
                                     "y": 0, "scale": 1, "alpha": 1} for i in range(n + 1)]
                        else:
                            dist = 160 if intensity == "heavy" else 60 if intensity == "light" else 110
                            direction = -1 if op.get("direction") == "left" else 1
                            dur = 0.48
                            keys = [
                                {"t": 0, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                {"t": 0.3, "x": dist * direction, "y": 0, "scale": 1, "alpha": 1, "ease": "easeOut"},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]
                        actor["anim"] = {"duration": dur, "keys": keys}
                    elif act in ("step_closer", "step_back", "lean_in", "reset_pos"):
                        old_x = float(actor.get("offsetX") or 0)
                        old_y = float(actor.get("offsetY") or 0)
                        old_scale = float(actor.get("scale") or 1)
                        if act == "step_closer":
                            dist = 90 if intensity == "heavy" else 30 if intensity == "light" else 55
                            direction = 1 if op.get("direction") == "right" else -1 if op.get("direction") == "left" else (1 if slot == 0 else -1 if slot == 2 else 0)
                            if slot == 1 and direction == 0:
                                actor["scale"] = old_scale * 1.08
                                actor["anim"] = {"duration": 0.9, "keys": [
                                    {"t": 0, "x": 0, "y": 0, "scale": old_scale / actor["scale"], "alpha": 1},
                                    {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                ]}
                            else:
                                delta = dist * direction
                                actor["offsetX"] = old_x + delta
                                actor["anim"] = {"duration": 0.9, "keys": [
                                    {"t": 0, "x": -delta, "y": 0, "scale": 1, "alpha": 1},
                                    {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                                ]}
                        elif act == "step_back":
                            dist = 90 if intensity == "heavy" else 30 if intensity == "light" else 55
                            direction = -1 if op.get("direction") == "left" else 1
                            delta = dist * direction
                            actor["offsetX"] = old_x + delta
                            actor["anim"] = {"duration": 1.0, "keys": [
                                {"t": 0, "x": -delta, "y": 0, "scale": 1, "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]}
                        elif act == "lean_in":
                            actor["scale"] = old_scale * (1.12 if intensity == "heavy" else 1.06)
                            actor["anim"] = {"duration": 0.85, "keys": [
                                {"t": 0, "x": 0, "y": 0, "scale": old_scale / actor["scale"], "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]}
                        else:
                            actor["offsetX"] = 0
                            actor["offsetY"] = 0
                            actor["scale"] = 1
                            actor["anim"] = {"duration": 0.8, "keys": [
                                {"t": 0, "x": old_x, "y": old_y, "scale": old_scale, "alpha": 1},
                                {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                            ]}
            dirty = True
            continue
        if kind == "stage.background":
            new_bg = assets.asset_ref("background", op.get("id"), "背景")
            prev_id = (visual.get("bg") or {}).get("id")
            next_id = (new_bg or {}).get("id")
            if prev_id and next_id != prev_id:
                visual["bgStaticTransform"] = None
                if not op.get("keepSfx"):
                    # Upstream stage.patch gently fades out looping ambient SFX when changing background without keepSfx.
                    visual["seLoops"] = {}
            elif new_bg is None:
                visual["bgStaticTransform"] = None
            visual["bg"] = new_bg
            dirty = True
        elif kind == "stage.image":
            visual["cg"] = assets.asset_ref("cg", op.get("id"), "CG/插图")
            dirty = True
        elif kind == "stage.cgItem":
            visual["cg"] = assets.asset_ref("cg", op.get("image"), "CG/插图") if op.get("image") else None
            dirty = True
        elif kind == "actor.enter":
            slot = int(op.get("slot", 1))
            pid, blocked = _resolve_portrait_override(op.get("portraitId"))
            if blocked or not pid:
                actors.pop(slot, None)
                dirty = True
                continue
            for other_slot in [k for k, v in actors.items() if k != slot and _same_actor_id(v.get("portraitId"), pid)]:
                actors.pop(other_slot, None)
            actors[slot] = {
                "portraitId": pid,
                "expr": op.get("expr"),
                "scale": op.get("scale") or 1.0,
                "offsetX": float(op.get("x") or 0),
                # Unity positive Y is up; Canvas offsetY is down.
                "offsetY": -float(op.get("y") or 0),
                "alpha": float(op.get("alpha") if op.get("alpha") is not None else 1.0),
                "silhouette": bool(op.get("silhouette")),
            }
            base_pack, _g = _split_virtual_group(pid or "")
            if not assets.find("portrait", base_pack):
                assets.warn(f"立绘包未在本地素材库找到：{pid}")
            dirty = True
        elif kind == "actor.pose":
            slot = int(op.get("slot", 1))
            pid, blocked = _resolve_portrait_override(op.get("portraitId"))
            if blocked:
                actors.pop(slot, None)
                dirty = True
                continue
            actor = actors.get(slot)
            if actor is None:
                if not pid:
                    continue
                actor = {"portraitId": pid, "scale": 1.0, "offsetX": 0.0, "offsetY": 0.0}
                actors[slot] = actor
            elif pid:
                actor["portraitId"] = pid
            eff_pack, eff_group = _split_virtual_group(actor.get("portraitId") or "")
            expr = op.get("expr")
            if expr:
                if assets.has_expr_match(eff_pack, expr, eff_group) or not actor.get("expr"):
                    actor["expr"] = expr
                else:
                    assets.warn(f"立绘表情未精确匹配，已保留原表情：{eff_pack}#{expr}")
            if op.get("silhouette") is not None:
                actor["silhouette"] = bool(op.get("silhouette"))
            old_x = float(actor.get("offsetX") or 0)
            old_y = float(actor.get("offsetY") or 0)
            old_scale = float(actor.get("scale") or 1)
            tx = float(op.get("x")) if op.get("x") is not None else old_x
            ty = -float(op.get("y")) if op.get("y") is not None else old_y
            tscale = float(op.get("scale")) if op.get("scale") is not None else old_scale
            if (op.get("x") is not None or op.get("y") is not None or op.get("scale") is not None) and (
                tx != old_x or ty != old_y or tscale != old_scale
            ):
                actor["offsetX"] = tx
                actor["offsetY"] = ty
                actor["scale"] = tscale
                actor["anim"] = {
                    "duration": max(0.1, float(op.get("durationMs") or 450) / 1000),
                    "keys": [
                        {"t": 0, "x": old_x - tx, "y": old_y - ty,
                         "scale": old_scale / tscale if tscale else 1, "alpha": 1},
                        {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                    ],
                }
            dirty = True
        elif kind == "actor.exit":
            actors.pop(int(op.get("slot", 1)), None)
            dirty = True
        elif kind == "actor.action":
            slot = int(op.get("slot", 1))
            actor = actors.get(slot)
            action = op.get("action")
            if action == "exit":
                actors.pop(slot, None)
            elif actor is not None:
                if action == "move":
                    old_x = float(actor.get("offsetX") or 0)
                    old_y = float(actor.get("offsetY") or 0)
                    tx = float(op.get("x") if op.get("x") is not None else old_x)
                    ty = -float(op.get("y")) if op.get("y") is not None else old_y
                    actor["offsetX"] = tx
                    actor["offsetY"] = ty
                    actor["anim"] = {
                        "duration": max(0.1, float(op.get("durationMs") or 600) / 1000),
                        "keys": [
                            {"t": 0, "x": old_x - tx, "y": old_y - ty, "scale": 1, "alpha": 1},
                            {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                        ],
                    }
                elif action == "zoom":
                    old_scale = float(actor.get("scale") or 1)
                    target = float(op.get("scale") or 1)
                    actor["scale"] = target
                    actor["anim"] = {
                        "duration": max(0.1, float(op.get("durationMs") or 800) / 1000),
                        "keys": [
                            {"t": 0, "x": 0, "y": 0, "scale": old_scale / target if target else 1, "alpha": 1},
                            {"t": 1, "x": 0, "y": 0, "scale": 1, "alpha": 1},
                        ],
                    }
                elif action in ("jump", "shake"):
                    power = float(op.get("power") or 14)
                    times = max(1, int(op.get("times") or 1))
                    duration = max(0.1, float(op.get("durationMs") or 340) / 1000)
                    keys = []
                    n = 8 if action == "shake" else 6
                    for i in range(n + 1):
                        t = i / n
                        if action == "jump":
                            keys.append({"t": t, "x": 0, "y": -power * (1 - abs(2 * t - 1)) * times,
                                         "scale": 1, "alpha": 1})
                        else:
                            keys.append({"t": t, "x": power * (1 if i % 2 else -1) * (1 - t),
                                         "y": 0, "scale": 1, "alpha": 1})
                    if keys:
                        actor["anim"] = {"duration": duration, "keys": keys}
            dirty = True
        elif kind == "actor.focus":
            visual["focusExplicit"] = True
            visual["focusSlots"] = [int(s) for s in (op.get("slots") or []) if isinstance(s, int)]
            if op.get("dimOthers") is not None:
                visual["dimOthers"] = bool(op.get("dimOthers"))
            dirty = True
        elif kind == "stage.interlude":
            if op.get("clear") is True:
                visual["interlude"] = None
                visual["interlude_enter"] = False
            else:
                portrait = op.get("portraitId")
                portrait, blocked = _resolve_portrait_override(portrait)
                if blocked:
                    portrait = None
                base_portrait, interlude_group = _split_virtual_group(portrait or "")
                item = assets.find("portrait", base_portrait)
                if portrait and not item:
                    assets.warn(f"通讯窗立绘未在本地素材库找到：{portrait}")
                og, of = assets.expr_for(base_portrait, op.get("expr"), interlude_group)
                if interlude_group is not None:
                    og = interlude_group
                side = "left" if (op.get("offsetX") or 0) < 0 else "right"
                il = {
                    "assetId": item["id"] if item else None,
                    "groupIndex": og,
                    "faceIndex": of,
                    "side": side,
                    "width": int(op.get("sizeW") or 260),
                    "height": int(op.get("sizeH") or 440),
                    "offsetX": abs(int(op.get("offsetX") or 390)) or 390,
                    "offsetY": int(op.get("offsetY") or 20),
                    "fadeMs": int(op.get("fadeMs") if op.get("fadeMs") is not None else 650),
                    "alpha": float(op.get("alpha") if op.get("alpha") is not None else 0.94),
                    "dimOthers": True,
                    "enter": True,
                }
                visual["interlude"] = il
                visual["interlude_enter"] = True
            dirty = True
        elif kind == "camera.shake":
            if op.get("stop") is True or (float(op.get("amplitude") or 0) <= 0 and float(op.get("durationMs") or 0) <= 0):
                visual["rumble"] = 0
            else:
                pending["effects"].append({
                    "type": "shake",
                    "duration": max(0.1, min(2.0, float(op.get("durationMs") or 450) / 1000)),
                    "intensity": max(1.0, min(20.0, float(op.get("amplitude") or 25) / 3.5)),
                })
            dirty = True
        elif kind == "camera.zoom":
            visual["cameraZoomFrom"] = float(visual.get("cameraZoom") or 1)
            visual["cameraZoom"] = float(op.get("scale") or 1)
            visual["cameraZoomFade"] = max(0.0, float(op.get("durationMs") or 0) / 1000)
            visual["cameraZoomEnter"] = True
            dirty = True
        elif kind == "camera.focusout":
            if op.get("target") == "bg":
                visual["bgBlur"] = max(0.0, float(op.get("to") or 0) * 10)
            else:
                assets.warn(f"暂不支持前景景深虚化 target={op.get('target')}（仅支持 bg 虚化）")
            dirty = True
        elif kind == "camera.effect":
            eff = str(op.get("effect") or "").lower()
            amt = float(op.get("amount") or 0)
            dur = float(op.get("durationMs") or 500)
            if eff == "grayscale":
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "grayscale"]
                if amt > 0:
                    visual["overlays"].append({"type": "grayscale", "amount": min(1.0, amt), "fadeMs": dur, "enter": True})
            elif eff in ("colorinverse", "chaos"):
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "mindshock"]
                if amt > 0:
                    visual["overlays"].append({
                        "type": "mindshock",
                        "mode": "chaos" if eff == "chaos" else "invert",
                        "amount": min(1.0, amt),
                        "fadeMs": dur,
                        "enter": True,
                    })
            dirty = True
        elif kind == "stage.backgroundTween":
            x_from = float(op.get("xFrom") if op.get("xFrom") is not None else 0)
            y_from = -float(op.get("yFrom") if op.get("yFrom") is not None else 0)
            x_to = float(op.get("xTo") if op.get("xTo") is not None else 0)
            y_to = -float(op.get("yTo") if op.get("yTo") is not None else 0)
            sc_from = float(op.get("xScaleFrom") if op.get("xScaleFrom") is not None else 1)
            sc_to = float(op.get("xScaleTo") if op.get("xScaleTo") is not None else 1)
            visual["bgAnim"] = {
                "duration": max(0.1, float(op.get("durationMs") or 1000) / 1000),
                "keys": [
                    {"t": 0, "x": x_from, "y": y_from, "scale": sc_from, "alpha": 1},
                    {"t": 1, "x": x_to, "y": y_to, "scale": sc_to, "alpha": 1},
                ],
            }
            visual["bgStaticTransform"] = {"x": x_to, "y": y_to, "scale": sc_to}
            dirty = True
        elif kind == "stage.cutin":
            if op.get("portraitId") is None:
                visual["cutin"] = None
            else:
                portrait = op.get("portraitId")
                portrait, blocked = _resolve_portrait_override(portrait)
                if blocked or not portrait:
                    dirty = True
                    continue
                base, group = _split_virtual_group(portrait)
                item = assets.find("portrait", base)
                og, of = assets.expr_for(base, op.get("expr"), group)
                if group is not None:
                    og = group
                visual["cutin"] = {
                    "assetId": item["id"] if item else None,
                    "groupIndex": og,
                    "faceIndex": of,
                    "side": "left" if (op.get("offsetX") or 0) < 0 else "right",
                    "width": int(op.get("width") or 200),
                    "offsetX": abs(int(op.get("offsetX") or 380)) or 380,
                    "imgScale": 1.0,
                    "imgOffsetX": 40,
                    "imgOffsetY": 100,
                    "fadeMs": max(0.0, float(op.get("fadeMs") or 550)),
                    "enter": True,
                }
                visual["cutin_enter"] = True
            dirty = True
        elif kind == "stage.effect":
            name = op.get("name") or ""
            arch, variant = _classify_effect_archetype(name)
            if arch == "emoji":
                pending["effects"].append({
                    "type": "emoji",
                    "kind": variant or "question",
                    "x": float(op.get("x") or 0),
                    "y": float(op.get("y") if op.get("y") is not None else 165),
                    "duration": 1.2,
                })
            elif arch:
                pending["effects"].append({
                    "type": "particle",
                    "archetype": arch,
                    "variant": variant,
                    "name": name,
                    "x": float(op.get("x") or 0),
                    "y": float(op.get("y") or 0),
                    "roz": float(op.get("roz") or 0),
                    "duration": 0.45 if arch in ("slash", "spark", "magic") else 0.9,
                })
            elif name:
                assets.warn(f"独立粒子特效暂不支持在画布还原：{name}（已跳过）")
            dirty = True
        elif kind == "stage.bgEffect":
            name = op.get("name") or ""
            layer = int(op.get("layer") if op.get("layer") is not None else 1)
            if not name.strip():
                if op.get("layer") is not None:
                    visual["bgEffects"] = [b for b in visual["bgEffects"] if b.get("layer") != layer]
                    if layer == 1:
                        visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "lightray"]
                else:
                    visual["bgEffects"] = []
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") not in ("lightray", "speedline", "eyelid")]
                dirty = True
                continue
            arch, variant = _classify_effect_archetype(name)
            if arch == "light":
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "lightray"]
                style = "gold" if variant == "gold" else "sunlight_r" if variant == "right" else "sunlight_l" if variant == "left" else "spot"
                visual["overlays"].append({"type": "lightray", "style": style,
                                           "strength": 0.26, "fadeMs": 900, "enter": True})
            elif arch == "speedline":
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "speedline"]
                visual["overlays"].append({"type": "speedline", "color": "rgba(255,255,255,0.72)", "fadeMs": 300, "enter": True})
            elif arch == "eyelid":
                visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "eyelid"]
                visual["overlays"].append({"type": "eyelid", "amount": 0.36 if variant == "close" else 0.2, "fadeMs": 450, "enter": True})
            elif arch:
                visual["bgEffects"] = [b for b in visual["bgEffects"] if b.get("name", "").lower() != name.lower()]
                visual["bgEffects"].append({
                    "name": name,
                    "archetype": arch,
                    "variant": variant,
                    "layer": layer,
                    "x": float(op.get("x") or 0),
                    "y": float(op.get("y") or 0),
                })
            else:
                assets.warn(f"环境粒子特效暂不支持在画布还原：{name}（已跳过）")
            dirty = True
        elif kind == "screen.flash":
            pending["effects"].append({
                "type": "flash",
                "duration": max(0.05, min(2.0, float(op.get("durationMs") or 300) / 1000)),
                "color": op.get("color") or "#ffffff",
            })
            dirty = True
        elif kind in ("screen.fade", "screen.curtain", "screen.blocker"):
            ms = float(op.get("durationMs") or op.get("fadeMs") or 500)
            if kind == "screen.curtain":
                direction = op.get("direction", 0)
                alpha = float(op.get("alpha") if op.get("alpha") is not None else 1)
                if direction == -1 or alpha <= 0:
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "bars"]
                else:
                    pending["transition"] = {"type": "black", "duration": max(0.0, min(3.0, ms / 1000))}
            elif kind == "screen.blocker":
                r = float(op.get("r") or 0)
                g = float(op.get("g") or 0)
                b = float(op.get("b") or 0)
                a = float(op.get("a") if op.get("a") is not None else 1)
                if a <= 0:
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "tint"]
                elif a >= 0.85 and r < 0.2 and g < 0.2 and b < 0.2:
                    pending["transition"] = {"type": "black", "duration": max(0.0, min(3.0, ms / 1000))}
                else:
                    hex_col = f"#{int(min(1, max(0, r)) * 255):02x}{int(min(1, max(0, g)) * 255):02x}{int(min(1, max(0, b)) * 255):02x}"
                    visual["overlays"] = [o for o in visual["overlays"] if o.get("type") != "tint"]
                    visual["overlays"].append({"type": "tint", "color": hex_col, "alpha": a, "fadeMs": ms, "enter": True})
            else:
                pending["transition"] = {"type": "fade", "duration": max(0.0, min(3.0, ms / 1000))}
            dirty = True
        elif kind == "audio.bgm":
            item = assets.find_bgm(op.get("key") or "")
            if item:
                visual["bgm"] = {"id": item["id"], "display": item.get("display"), "logical": item.get("logical")}
            else:
                visual["bgm"] = None
                assets.warn(f"BGM 未在本地素材库找到：{op.get('key')}")
            dirty = True
        elif kind == "audio.stopBgm":
            visual["bgm"] = None
            dirty = True
        elif kind == "audio.sfx":
            key = op.get("key") or ""
            item = assets.find_se(key)
            if item:
                clip = assets.se_clip(item, key)
                if clip:
                    is_loop = bool(op.get("loop")) or key.endswith("_loop")
                    skey = f"{item['id']}|{clip}"
                    if is_loop:
                        beats = op.get("beats")
                        # Only expire after N steps when `beats` is explicitly provided;
                        # otherwise match ST_Ark_StoryPlayer and keep looping until stopSfx / scene reset / background change.
                        steps_left = max(1, int(beats)) if beats else None
                        visual.setdefault("seLoops", {})[skey] = {
                            "id": item["id"], "clip": clip, "display": item.get("display"),
                            "channel": op.get("channel"),
                            "steps_left": steps_left,
                        }
                    else:
                        visual.get("seLoops", {}).pop(skey, None)
                        pending["se"].append({"id": item["id"], "clip": clip, "loop": False})
                else:
                    assets.warn(f"SE 没有可用音频片段：{key}")
            else:
                assets.warn(f"SE 未在本地素材库找到：{key}")
            dirty = True
        elif kind == "audio.bgmVolume":
            visual["bgmVolume"] = max(0.0, min(1.0, float(op.get("volume") if op.get("volume") is not None else 1)))
            visual["bgmVolumeFade"] = max(0.0, float(op.get("fadeMs") or 0) / 1000)
            dirty = True
        elif kind == "audio.sfxVolume":
            visual["seVolume"] = max(0.0, min(1.0, float(op.get("volume") if op.get("volume") is not None else 1)))
            dirty = True
        elif kind == "audio.stopSfx":
            ch = op.get("channel")
            if ch:
                for k in [k for k, v in (visual.get("seLoops") or {}).items() if v.get("channel") == ch or ch in str(v.get("clip") or "")]:
                    visual["seLoops"].pop(k, None)
            else:
                visual["seLoops"] = {}
            dirty = True
        elif kind == "ui.dialog":
            if op.get("visible") is False:
                visual["hideDialog"] = True
            elif op.get("visible") is True:
                visual["hideDialog"] = False
            dirty = True
        elif kind == "ui.location":
            if op.get("title"):
                visual["location"] = {
                    "title": str(op.get("title") or ""),
                    "subtitle": str(op.get("subtitle") or ""),
                }
            else:
                visual["location"] = None
            dirty = True
        elif kind == "text.sticker":
            txt = _clean_text(op.get("text"))
            if txt.strip():
                visual["hideDialog"] = True
                visual["sticker"] = {
                    "text": txt.replace("{{user}}", "你").replace("{{char}}", ""),
                    "x": float(op.get("x") if op.get("x") is not None else 290),
                    "y": float(op.get("y") if op.get("y") is not None else 220),
                    "width": float(op.get("width") if op.get("width") is not None else 700),
                    "size": float(op.get("size") if op.get("size") is not None else 24),
                    "align": op.get("alignment") or "center",
                    "color": op.get("color") or "#f4f4f5",
                    "fadeMs": 600,
                    "enter": True,
                }
            dirty = True
        elif kind == "ctrl.delay":
            continue
        elif kind == "stage.largeBg":
            assets.warn("多图拼合滚动大背景 stage.largeBg 暂不支持在画布还原（已跳过）")
            continue
        elif kind in ("stage.largeBgTween", "stage.imageTween", "stage.imageRotate", "stage.itemShow", "stage.itemHide", "flow.decision", "flow.predicate", "flow.theater", "flow.label", "flow.warp", "ctrl.block", "text.anim", "text.stickerClear"):
            if kind == "text.stickerClear":
                visual["sticker"] = None
            else:
                assets.warn(f"暂不支持导入的指令：{kind}（已跳过）")
            continue
        elif kind in ("text.say", "text.narrate", "text.multiline", "text.subtitle", "ui.popup"):
            if kind == "text.say":
                speaker = _clean_text(op.get("speaker"))
                text = _clean_text(op.get("text"))
                snapshot(text, speaker, op.get("expr"))
                last_multiline_open = False
            elif kind == "text.narrate":
                snapshot(_clean_text(op.get("text")), "")
                last_multiline_open = False
            elif kind == "text.multiline":
                text = _clean_text(op.get("text"))
                speaker = _clean_text(op.get("speaker"))
                if last_multiline_open and steps:
                    prev = steps[-1]
                    plain_more, spans_more = _parse_rich_text(text)
                    base_len = len(prev["dialog"]["text"] or "")
                    sep = "\n" if base_len else ""
                    prev["dialog"]["text"] = (prev["dialog"]["text"] or "") + sep + plain_more
                    off = base_len + len(sep)
                    for sp in spans_more:
                        prev["dialog"]["rich"].append({**sp, "start": sp["start"] + off, "end": sp["end"] + off})
                    if speaker and not prev["dialog"]["name"]:
                        is_p = _is_player_speaker(speaker)
                        prev["dialog"]["firstPerson"] = is_p
                        prev["dialog"]["name"] = "你" if is_p else speaker
                else:
                    snapshot(text, speaker)
                last_multiline_open = not bool(op.get("end"))
            elif kind == "text.subtitle":
                txt = _clean_text(op.get("text"))
                if txt.strip():
                    visual["subtitle"] = {
                        "text": txt.replace("{{user}}", "你").replace("{{char}}", ""),
                        "x": float(op.get("x") if op.get("x") is not None else 290),
                        "y": float(op.get("y") if op.get("y") is not None else 335),
                        "width": float(op.get("width") if op.get("width") is not None else 700),
                        "size": float(op.get("size") if op.get("size") is not None else 26),
                        "align": op.get("alignment") or "center",
                        "fadeMs": 600,
                        "enter": True,
                    }
                    if op.get("standalone") is True:
                        snapshot("", "")
                last_multiline_open = False
            else:  # ui.popup
                head = _clean_text(op.get("head"))
                snapshot(_clean_text(op.get("text")), head)
                assets.warn("ui.popup 通讯栏已转为普通对白（立绘/通讯窗请用“远程通讯”面板调整）")
                last_multiline_open = False
            dirty = False
        else:
            assets.warn(f"暂不支持导入的指令：{kind}（已跳过）")
            continue

    if not steps:
        snapshot("", "")
    elif dirty:
        # trailing visual-only changes (close interlude, exits, fade…) keep them visible
        snapshot("", "")
    warnings = assets.warnings
    project = {
        "version": 1,
        "name": project_name,
        "firstPersonName": "你",
        "settings": {"stage_width": 1920, "stage_height": 1080},
        "richPresets": [],
        "animPresets": [],
        "steps": steps,
        "source": {
            "plugin": "ST_Ark_StoryPlayer",
            "format": source or "stage-ir",
            "importedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "opCount": len([o for o in ops if isinstance(o, dict)]),
        },
    }
    return {
        "project": project,
        "warnings": warnings,
        "stats": {
            "ops": len([o for o in ops if isinstance(o, dict)]),
            "steps": len(steps),
            "portraits": sum(len(s.get("portraits") or []) for s in steps),
            "interludes": sum(1 for s in steps if s.get("interlude")),
            "unsupported": len([w for w in warnings if w.startswith("暂不支持")]),
        },
    }
