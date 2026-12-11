#!/usr/bin/env python3
"""把 ST_Ark_StoryPlayer 的派生索引压缩成编辑器可用的中文标签表。

用法：
  python tools/build_upstream_tags.py --raw-dir <上游 data/generated 与 data/overrides 的目录> --out-dir data

输入（raw-dir 下可直接是文件名，也兼容 data_generated_*.json 扁平命名）：
  character_catalog.json / character_states.json / face_emotions.json
  background_catalog.json / background_semantics.json
  bgm_catalog.json / bgm_semantics.json
  sfx_catalog.json / sfx_semantics.json / cg_catalog.json
  generic_npc_semantics.json

输出：
  data/plugin_asset_tags.json     素材中文标签与检索串（portrait/background/cg/bgm/se）
  data/plugin_portrait_emotions.json  立绘包 -> 姿态组 -> sprite 名 -> 中文情绪
"""
import argparse
import json
import re
from pathlib import Path

# 上游映射的本地人工修正：上游把剧情立绘 avg_doc_1 误并到彩虹六号联动干员
# char_4125_rdoc（医生 / Doc），但 avg_doc_1 实际是“博士”的剧情立绘。
# 这里只修正展示名/检索，不影响其它立绘。
LOCAL_NAME_FIXES = {
    "avg_doc_1": {"name": "博士", "canonicalName": "博士", "charId": None},
}

ROLE_CN = {
    "operator": "干员",
    "story_default": "剧情默认",
    "outfit_or_state": "换装/状态",
    "young_or_past": "幼年/过去",
    "battle_damaged": "战损",
    "disguise": "伪装",
    "alter": "异格",
    "early_npc": "早期NPC",
}
SETTING_CN = {"indoor": "室内", "outdoor": "室外"}
TOD_CN = {"day": "白天", "night": "夜晚", "dusk": "黄昏", "dawn": "黎明"}
INTENSITY_CN = {"calm": "舒缓", "mid": "中等", "intense": "激烈"}
SFX_CATEGORY_CN = {
    "combat": "战斗",
    "arts_magic": "法术/源石技艺",
    "movement": "移动",
    "object": "物体",
    "environment": "环境",
    "comm_ui": "通讯/界面",
    "body_voice": "人声/生理",
    "stinger": "强拍/点缀",
}
GENDER_CN = {"male": "男", "female": "女", "unknown": "未知"}
AGE_CN = {"child": "儿童", "youth": "青年", "adult": "成年", "elder": "老年", "unknown": "未知"}


def load(raw: Path, name: str):
    flat = raw / ("data_generated_" + name if (raw / ("data_generated_" + name)).exists() else name)
    if flat.exists():
        return json.loads(flat.read_text(encoding="utf-8"))
    alt = raw / name
    if alt.exists():
        return json.loads(alt.read_text(encoding="utf-8"))
    # 也支持 data/generated/name.json 目录结构
    nested = raw / "generated" / name
    if nested.exists():
        return json.loads(nested.read_text(encoding="utf-8"))
    override = raw / "overrides" / name
    if override.exists():
        return json.loads(override.read_text(encoding="utf-8"))
    return None


def clean(value):
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def uniq(items):
    out = []
    for x in items:
        x = clean(x)
        if x and x not in out:
            out.append(x)
    return out


def period_from_chapters(chapters):
    if not chapters:
        return None
    main = []
    acts = False
    for c in chapters:
        c = str(c)
        m = re.search(r"(?:level_main_|main_)([0-9]+)", c)
        if m:
            main.append(int(m.group(1)))
        if "activities/" in c or "level_act" in c:
            acts = True
    if main:
        lo, hi = min(main), max(main)
        return f"主线第{lo}章" if lo == hi else f"主线第{lo}–{hi}章"
    if acts:
        return "活动"
    return None


def period_from_cg_chapters(chapters):
    if not chapters:
        return None
    names = []
    for c in chapters:
        name = c.get("chapter") if isinstance(c, dict) else c
        if name:
            names.append(str(name))
    if any(re.search(r"(?:^|_)main[_-]?([0-9]+)", n) for n in names):
        return "主线"
    if any(n.startswith("act") for n in names):
        return "活动"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw-dir", required=True)
    ap.add_argument("--out-dir", default="data")
    args = ap.parse_args()
    raw = Path(args.raw_dir)
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    characters = load(raw, "character_catalog.json") or {}
    states = load(raw, "character_states.json") or {}
    face_emotions = load(raw, "face_emotions.json") or {}
    backgrounds = load(raw, "background_catalog.json") or {}
    bg_sem = load(raw, "background_semantics.json") or {}
    bgms = load(raw, "bgm_catalog.json") or {}
    bgm_sem = load(raw, "bgm_semantics.json") or {}
    sfxs = load(raw, "sfx_catalog.json") or {}
    sfx_sem = load(raw, "sfx_semantics.json") or {}
    cgs = load(raw, "cg_catalog.json") or {}
    npc_sem = load(raw, "generic_npc_semantics.json") or {}

    char_map = characters.get("characters") or {}
    state_packs = (states.get("packs") or {}) if isinstance(states, dict) else {}
    name_by_pack = {}
    for pid, entry in char_map.items():
        name = clean(entry.get("name"))
        if name:
            name_by_pack[pid] = name
        elif clean(entry.get("canonicalName")) and not str(entry.get("canonicalName")).startswith(("pack:", "avg_", "char_")):
            name_by_pack[pid] = clean(entry.get("canonicalName"))

    def name_of(pid):
        return name_by_pack.get(pid)

    tags = {"meta": {"schema": 1, "source": "ST_Ark_StoryPlayer data/generated"}, "portrait": {}, "background": {}, "cg": {}, "bgm": {}, "se": {}}

    # ---- 立绘：实装名（不用 alias）、状态、种族/地域/时期 ----
    for pid, entry in char_map.items():
        fix = LOCAL_NAME_FIXES.get(pid) or {}
        name = clean(fix.get("name")) or clean(entry.get("name"))
        char_id = fix.get("charId", entry.get("charId")) if "charId" in fix else entry.get("charId")
        canonical = clean(fix.get("canonicalName")) or clean(entry.get("canonicalName"))
        role = ROLE_CN.get(entry.get("packRole") or "", None)
        state = clean(entry.get("stateLabel"))
        if not state:
            sp = state_packs.get(pid) or {}
            state = clean(sp.get("stateLabel"))
        npc = npc_sem.get(pid) or {}
        period = period_from_chapters(entry.get("chapters") or [])
        tag_list = [name]
        if role and not (state and role in state):
            tag_list.append(role)
        tag_list.append(state)
        if npc:
            tag_list += [
                clean(npc.get("race")),
                clean(npc.get("region")) if clean(npc.get("region")) != "通用" else None,
                clean(npc.get("role")),
                AGE_CN.get(npc.get("ageGroup") or "", None) if (npc.get("ageGroup") or "unknown") != "unknown" else None,
                *(list(npc.get("keywords") or [])[:2]),
            ]
        tag_list.append(period)
        if not name and entry.get("archetypeTags"):
            tag_list += list(entry.get("archetypeTags") or [])[:2]
        tag_list = uniq(tag_list)[:7]
        search = " ".join(uniq(tag_list + [pid, clean(entry.get("logical")), clean(char_id), canonical])).lower()
        tags["portrait"][pid] = {
            "name": name,
            "tags": tag_list,
            "search": search,
            "role": role,
            "state": state,
            "race": clean(npc.get("race")),
            "region": clean(npc.get("region")),
            "period": period,
        }

    # ---- 背景 ----
    for bid, entry in (backgrounds.get("backgrounds") or {}).items():
        sem = bg_sem.get(bid) or {}
        period = period_from_chapters(entry.get("chapters") or [])
        kind = "场景" if entry.get("kind") == "scene" else ("纯色" if entry.get("kind") == "solid" else None)
        label = clean(sem.get("label"))
        extra = [
            SETTING_CN.get(sem.get("setting") or "", None),
            TOD_CN.get(sem.get("timeOfDay") or "", None),
            clean(sem.get("region")),
            period,
            kind,
        ]
        if label:
            extra = [x for x in extra if x and x not in label]
        tag_list = uniq([label] + extra)[:6]
        search = " ".join(uniq([
            bid, entry.get("group"), sem.get("label"), sem.get("summary"), sem.get("region"),
            SETTING_CN.get(sem.get("setting") or "", None), TOD_CN.get(sem.get("timeOfDay") or "", None),
            " ".join(sem.get("keywords") or []), " ".join(sem.get("tags") or []),
            " ".join(entry.get("chapters") or []),
        ])).lower()
        tags["background"][bid] = {"tags": tag_list, "search": search, "region": clean(sem.get("region")), "period": period}

    # ---- CG ----
    for cid, entry in (cgs.get("cgs") or {}).items():
        period = period_from_cg_chapters(entry.get("chapters") or [])

        def nearby_label(pid):
            nm = name_of(pid)
            if nm:
                return nm
            npc = npc_sem.get(pid) or {}
            cc = char_map.get(pid) or {}
            tags_ = list(cc.get("archetypeTags") or [])
            return clean(npc.get("role")) or (tags_[0] if tags_ else None)

        nearby = uniq([nearby_label(x) for x in (entry.get("nearbyCharacters") or [])])[:3]
        tag_list = uniq(["插图", period] + nearby)[:6]
        search = " ".join(uniq([
            cid, entry.get("group"), " ".join(str(c.get("chapter") if isinstance(c, dict) else c) for c in (entry.get("chapters") or [])),
            " ".join(nearby), " ".join(entry.get("nearbyCharacters") or []),
        ])).lower()
        tags["cg"][cid] = {"tags": tag_list, "search": search, "period": period, "nearby": nearby}

    # ---- BGM ----
    for key, entry in (bgms.get("bgm") or {}).items():
        sem = bgm_sem.get(key) or {}
        moods = sem.get("moods") or []
        tag_list = uniq([
            clean(sem.get("titleZh")),
            clean(sem.get("activity")),
            clean(sem.get("region")),
            moods[0] if moods else None,
            INTENSITY_CN.get(sem.get("intensity") or "", None),
        ])[:5]
        if not tag_list:
            tag_list = ["BGM"]
        search = " ".join(uniq([
            key, clean(entry.get("displayName")), clean(sem.get("titleZh")), clean(sem.get("activity")),
            clean(sem.get("region")), " ".join(moods), " ".join(sem.get("scenes") or []),
            " ".join(sem.get("keywords") or []), clean(sem.get("summary")),
        ])).lower()
        stem = key
        stripped = re.sub(r"^m_(?:dia|avg|bat|sys)_", "", stem, flags=re.I)
        container = entry.get("container") or entry.get("path") or ""
        cbase = str(container).rsplit("/", 1)[-1]
        cstem = re.sub(r"\.(ab|wav|mp3|ogg|m4a|aac)$", "", cbase, flags=re.I)
        tags["bgm"][key] = {
            "tags": tag_list,
            "search": search,
            "region": clean(sem.get("region")),
            "intensity": INTENSITY_CN.get(sem.get("intensity") or "", None),
            "aliases": uniq([key, stem, stripped, cstem, re.sub(r"^m_(?:dia|avg|bat|sys)_", "", cstem, flags=re.I)]),
        }

    # ---- SE ----
    for key, entry in (sfxs.get("sfx") or {}).items():
        sem = sfx_sem.get(key) or {}
        tag_list = uniq([
            clean(sem.get("nameZh")),
            SFX_CATEGORY_CN.get(sem.get("category") or "", None),
            INTENSITY_CN.get(sem.get("intensity") or "", None),
            "循环" if sem.get("isLoopable") else "单次",
        ])[:5]
        if not tag_list:
            tag_list = ["SE"]
        search = " ".join(uniq([
            key, clean(entry.get("durationSource")), clean(sem.get("nameZh")),
            SFX_CATEGORY_CN.get(sem.get("category") or "", None),
            " ".join(sem.get("scenes") or []), " ".join(sem.get("keywords") or []),
            " ".join(entry.get("storyKeys") or []),
        ])).lower()
        tags["se"][key] = {
            "tags": tag_list,
            "search": search,
            "category": SFX_CATEGORY_CN.get(sem.get("category") or "", None),
            "aliases": uniq([key] + list(entry.get("storyKeys") or [])),
            "container": clean(entry.get("container")),
            "path": clean(entry.get("path")),
        }

    # ---- 表情情绪 ----
    emotions = {}
    for pid, pack in (face_emotions.get("faces") or {}).items():
        groups = {}
        for grp in pack.get("groups") or []:
            gi = grp.get("groupIndex")
            items = {}
            for item in grp.get("items") or []:
                iid = item.get("id") or ""
                parts = iid.split("|")
                if len(parts) >= 3:
                    sprite = parts[2]
                    emo = clean(item.get("coreEmotion"))
                    if emo:
                        items[sprite] = emo
            if items:
                groups[str(gi)] = items
        if groups:
            emotions[pid] = groups

    # ---- SE 包级聚合：让 avg_se_* 等“音效包”也能按包内音效语义被搜到 ----
    se_bundles = {}
    for key, entry in tags["se"].items():
        source = entry.get("container") or entry.get("path") or ""
        stem = str(source).rsplit("/", 1)[-1]
        stem = re.sub(r"\.(ab|wav|mp3|ogg|m4a|aac)$", "", stem, flags=re.I)
        if not stem:
            continue
        bucket = se_bundles.setdefault(stem, {"count": 0, "cats": {}, "search": []})
        bucket["count"] += 1
        cat = entry.get("category")
        if cat:
            bucket["cats"][cat] = bucket["cats"].get(cat, 0) + 1
        bucket["search"].append(entry.get("search") or key)
    for stem, bucket in se_bundles.items():
        cats = sorted(bucket["cats"].items(), key=lambda kv: -kv[1])
        tag_list = [c for c, _ in cats[:2]] + [f"{bucket['count']} 个音效"]
        bucket["tags"] = uniq(tag_list)[:4]
        bucket["search"] = " ".join(bucket["search"]).lower()
        del bucket["cats"]
    (out / "plugin_se_bundles.json").write_text(json.dumps(se_bundles, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # ---- 在线素材（本地未解包的背景/CG 走 PRTS 在线 URL，按需缓存） ----
    online = {"background": {}, "cg": {}}
    for bid, entry in (backgrounds.get("backgrounds") or {}).items():
        if entry.get("online"):
            online["background"][bid] = entry["online"]
    for cid, entry in (cgs.get("cgs") or {}).items():
        if entry.get("online"):
            online["cg"][cid] = entry["online"]
    (out / "plugin_online_assets.json").write_text(json.dumps(online, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    (out / "plugin_asset_tags.json").write_text(json.dumps(tags, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "plugin_portrait_emotions.json").write_text(json.dumps(emotions, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("asset_tags:", len(tags["portrait"]), "portrait,", len(tags["background"]), "bg,", len(tags["cg"]), "cg,", len(tags["bgm"]), "bgm,", len(tags["se"]), "se")
    print("emotions:", len(emotions), "packs")
    print("online:", len(online["background"]), "bg,", len(online["cg"]), "cg")
    print("sizes:", (out / 'plugin_asset_tags.json').stat().st_size, (out / 'plugin_portrait_emotions.json').stat().st_size)


if __name__ == "__main__":
    main()
