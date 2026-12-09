"""Chinese name tables (community-maintained CN gamedata, cross-checked with local asset names)."""
import json
import os
import time
from pathlib import Path

from . import config

GAMEDATA_DIR = config.CACHE_DIR / "gamedata"
NAMES_PATH = config.CACHE_DIR / "names.json"


def _load_json(name: str):
    p = GAMEDATA_DIR / f"{name}.json"
    if not p.exists():
        return None
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def build_names() -> dict:
    ops_raw = _load_json("character_table") or {}
    skin_raw = _load_json("skin_table") or {}
    chapter_raw = _load_json("chapter_table") or {}
    story_raw = _load_json("story_review_table") or {}
    audio_raw = _load_json("audio_data") or {}

    operators = {}
    for cid, info in ops_raw.items():
        if not isinstance(info, dict):
            continue
        name = info.get("name") or ""
        if not name:
            continue
        operators[cid] = {
            "name": name,
            "appellation": info.get("appellation") or "",
        }

    skins = {}
    char_skins = (skin_raw.get("charSkins") or {}) if isinstance(skin_raw, dict) else {}
    for sid, info in char_skins.items():
        if not isinstance(info, dict):
            continue
        display = info.get("displaySkin") or {}
        name = display.get("skinName") or display.get("skinGroupName") or info.get("skinName") or ""
        char_id = info.get("charId") or ""
        skins[sid] = {"name": name or sid, "char_id": char_id,
                      "group": display.get("skinGroupName") or ""}

    chapters = {}
    if isinstance(chapter_raw, dict):
        for cid, info in chapter_raw.items():
            if isinstance(info, dict):
                chapters[cid] = info.get("chapterName") or cid

    stories = {}
    if isinstance(story_raw, dict):
        for sid, info in story_raw.items():
            if isinstance(info, dict):
                stories[sid] = info.get("name") or sid

    activities = {}
    act_raw = _load_json("activity_table") or {}
    basic = (act_raw.get("basicInfo") or {}) if isinstance(act_raw, dict) else {}
    for aid, info in basic.items():
        if isinstance(info, dict) and info.get("name"):
            activities[aid] = info["name"]
    # story review ids are also usable as activity-name fallbacks
    for sid, name in stories.items():
        activities.setdefault(sid, name)

    # BGM bank name -> asset path info (internal names only; used for grouping)
    bgm_banks = (audio_raw.get("bgmBanks") or []) if isinstance(audio_raw, dict) else []

    data = {
        "built_at": time.time(),
        "operators": operators,
        "skins": skins,
        "chapters": chapters,
        "stories": stories,
        "activities": activities,
        "bgm_banks": bgm_banks,
    }
    with open(NAMES_PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    return data


def load_names(force: bool = False) -> dict:
    if not force and NAMES_PATH.exists():
        try:
            with open(NAMES_PATH, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return build_names()
