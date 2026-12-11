"""Scan the local game's AssetBundles into a material catalog."""
import hashlib
import json
import os
import re
import time
from pathlib import Path

from . import config

HASH_RE = re.compile(r"^(.*)\.([0-9a-f]{6})$")
PORTRAIT_RE = re.compile(r"^avgnew_(\d+)_([A-Za-z0-9]+?)(?:_(\d+))?$")
PORTRAIT_OLD_RE = re.compile(r"^avg_(\d+)_([A-Za-z0-9]+?)(?:_(\d+))?$")
CHARART_RE = re.compile(r"^char_(\d+)_([A-Za-z0-9]+?)(?:_.*)?$")
CHAR_ID_RE = re.compile(r"^char_(\d+)_([A-Za-z0-9]+?)(?:_.*)?$")

# relative-path prefix -> category
CATEGORY_MAP = [
    ("avg/backgrounds/", "background"),
    ("avg/bg/", "background"),
    ("avg/characters/", "portrait"),
    ("avg/images/", "cg"),
    ("avg/imgs/", "cg"),
    ("avg/items/", "cg"),
    ("avg/effects/background/", "effect"),
    ("avg/effects/image/", "effect"),
    ("avg/spellsticker/", "effect"),
    ("avg/animatetext/", "effect"),
    ("audio/sound_beta_2/music/", "bgm"),
    ("audio/sound_beta_2/", "se"),
    ("audio/custom_se/", "se"),
    ("audio/persist_se/", "se"),
    ("audio/autochess_skin_se/", "se"),
]

CATEGORY_LABELS = {
    "background": "背景",
    "portrait": "剧情立绘",
    "charart": "干员资料立绘",
    "skin": "皮肤立绘",
    "charart_dyn": "动态立绘",
    "cg": "剧情CG/插图",
    "effect": "特效/转场素材",
    "bgm": "BGM",
    "se": "SE/语音",
}

_CATALOG = None
_PORTRAIT_LAYOUTS = None


def _load_portrait_layouts() -> dict:
    global _PORTRAIT_LAYOUTS
    if _PORTRAIT_LAYOUTS is not None:
        return _PORTRAIT_LAYOUTS
    p = Path(__file__).resolve().parent.parent / "data" / "plugin_portrait_layouts.json"
    try:
        with open(p, encoding="utf-8") as f:
            _PORTRAIT_LAYOUTS = json.load(f)
    except Exception:
        _PORTRAIT_LAYOUTS = {}
    return _PORTRAIT_LAYOUTS


def _norm_pack_id(value: str) -> str:
    s = (value or "").lower()
    for pref in ("avgnew_", "avg_npc_", "avg_", "char_"):
        if s.startswith(pref):
            return s[len(pref):]
    return s


def _layout_for(logical: str):
    data = _load_portrait_layouts()
    direct = data.get(logical)
    if direct:
        return direct
    target = _norm_pack_id(logical)
    matches = [v for k, v in data.items() if _norm_pack_id(k) == target]
    return matches[0] if len(matches) == 1 else None


def _strip_hash(filename: str) -> str:
    base = filename[:-3] if filename.endswith(".ab") else filename
    m = HASH_RE.match(base)
    return m.group(1) if m else base


def _classify(rel: str) -> str | None:
    for prefix, cat in CATEGORY_MAP:
        if rel.startswith(prefix):
            return cat
    return None


def _item_id(cat: str, logical: str) -> str:
    return hashlib.md5(f"{cat}|{logical}".encode("utf-8")).hexdigest()[:10]


def _portrait_meta(logical: str):
    m = PORTRAIT_RE.match(logical) or PORTRAIT_OLD_RE.match(logical)
    if not m:
        return None
    num, code, variant = m.group(1), m.group(2), m.group(3)
    char_id = f"char_{num}_{code}"
    return {"char_id": char_id, "variant": int(variant or 1), "code": code}


def _charart_meta(logical: str):
    m = CHAR_ID_RE.match(logical)
    if not m:
        return None
    num, code = m.group(1), m.group(2)
    return {"char_id": f"char_{num}_{code}", "code": code}


def _load_namemap() -> dict:
    p = config.CACHE_DIR / "namemap.json"
    if not p.exists():
        return {}
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def set_override(cat: str, logical: str, name: str) -> None:
    """Persist a user-supplied Chinese name for one asset (empty name removes it)."""
    p = config.CACHE_DIR / "namemap.json"
    data = _load_namemap()
    data.setdefault(cat, {})
    if name:
        data[cat][logical] = name
    else:
        data[cat].pop(logical, None)
        if not data[cat]:
            data.pop(cat, None)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)


def build(game_dir: str, names: dict) -> dict:
    operators = names.get("operators") or {}
    activities = names.get("activities") or {}
    namemap = _load_namemap()
    items = {}
    count = 0
    roots = config.ab_roots(game_dir)
    for root in roots:
        for dirpath, _dirs, files in os.walk(root):
            rel_dir = os.path.relpath(dirpath, root).replace("\\", "/")
            if rel_dir == ".":
                rel_dir = ""
            for fn in files:
                if not fn.endswith(".ab"):
                    continue
                rel = f"{rel_dir}/{fn}" if rel_dir else fn
                cat = _classify(rel)
                if not cat:
                    continue
                logical = _strip_hash(fn)
                key = (cat, logical)
                item = {
                    "id": _item_id(cat, logical),
                    "cat": cat,
                    "logical": logical,
                    "file": str(Path(dirpath) / fn),
                    "size": os.path.getsize(os.path.join(dirpath, fn)),
                    "mtime": int(os.path.getmtime(os.path.join(dirpath, fn))),
                    "layer": "persistent" if "PersistentData" in str(root) else "base",
                }
                if cat == "portrait":
                    layout = _layout_for(logical)
                    if layout:
                        item["layout"] = layout
                    meta = _portrait_meta(logical)
                    if meta:
                        item.update(meta)
                        op = operators.get(meta["char_id"], {})
                        item["operator"] = op.get("name") or meta["code"]
                        item["display"] = f"{item['operator']} · 立绘{meta['variant']}"
                elif cat in ("charart", "skin", "charart_dyn"):
                    meta = _charart_meta(logical)
                    if meta:
                        item.update(meta)
                        op = operators.get(meta["char_id"], {})
                        item["operator"] = op.get("name") or meta["code"]
                        if cat == "charart":
                            item["display"] = f"{item['operator']} · 资料立绘"
                        elif cat == "skin":
                            item["display"] = f"{item['operator']} · 皮肤立绘"
                        else:
                            suffix = logical[len(meta["char_id"]):].lstrip("_")
                            item["display"] = f"{item['operator']}" + (f" · {suffix}" if suffix else "")
                elif cat in ("background", "cg", "effect"):
                    item["display"] = logical
                elif cat == "bgm":
                    folder = rel_dir.split("audio/sound_beta_2/music/")[-1]
                    item["folder"] = folder
                    act_name = activities.get(folder) or ""
                    if act_name:
                        item["activity_name"] = act_name
                        item["display"] = f"《{act_name}》 {logical}"
                    else:
                        item["display"] = f"{folder} / {logical}"
                else:
                    item["display"] = logical
                item.setdefault("display", logical)
                # user-editable name overrides (cache/namemap.json)
                override = (namemap.get(cat) or {}).get(logical)
                if override:
                    item["display_cn"] = override
                    item["display"] = f"{override}（{logical}）"
                items[key] = item
                count += 1

    ordered = sorted(items.values(), key=lambda x: (x["cat"], x.get("display", ""), x["logical"]))
    version = ""
    try:
        hul = Path(game_dir) / "Arknights_Data" / "StreamingAssets" / "AB" / "Windows" / "hot_update_list.json"
        if hul.exists():
            with open(hul, encoding="utf-8") as f:
                version = str(json.load(f).get("versionId") or "")
    except Exception:
        pass
    data = {
        "built_at": time.time(),
        "game_dir": game_dir,
        "version": version,
        "items": ordered,
    }
    return data


def save(catalog: dict) -> None:
    with open(config.CATALOG_PATH, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False)




_ONLINE_PATH = Path(__file__).resolve().parent.parent / "data" / "plugin_online_assets.json"


def _augment_online(data: dict) -> dict:
    """把上游在线目录中本地未解包的背景/CG 作为在线素材补进目录。"""
    try:
        with open(_ONLINE_PATH, encoding="utf-8") as f:
            online = json.load(f)
    except Exception:
        return data
    items = data.get("items")
    if items is None:
        return data
    existing = {(i.get("cat"), i.get("logical")) for i in items}
    added = 0
    for cat, entries in online.items():
        for logical, url in entries.items():
            if (cat, logical) in existing:
                continue
            item_id = "on" + hashlib.md5(f"online|{cat}|{logical}".encode("utf-8")).hexdigest()[:10]
            items.append({
                "id": item_id,
                "cat": cat,
                "logical": logical,
                "display": logical,
                "online": url,
                "size": 0,
                "layer": "online",
            })
            existing.add((cat, logical))
            added += 1
    data["online_added"] = added
    return data


def load(force: bool = False, game_dir: str | None = None) -> dict:
    global _CATALOG
    if not force and _CATALOG is not None and (not game_dir or _CATALOG.get("game_dir") == game_dir):
        return _CATALOG
    if not force and config.CATALOG_PATH.exists():
        try:
            with open(config.CATALOG_PATH, encoding="utf-8") as f:
                data = json.load(f)
            if not game_dir or data.get("game_dir") == game_dir:
                _augment_online(data)
                _CATALOG = data
                return data
        except Exception:
            pass
    if not game_dir:
        raise RuntimeError("game_dir is required to build catalog")
    from . import names as names_mod
    data = build(game_dir, names_mod.load_names())
    save(data)
    _augment_online(data)
    _CATALOG = data
    return data


def items(cat: str | None = None) -> list[dict]:
    data = _CATALOG or load()
    all_items = data.get("items") or []
    if cat:
        return [i for i in all_items if i["cat"] == cat]
    return all_items


def get(item_id: str) -> dict | None:
    data = _CATALOG or load()
    for i in data.get("items") or []:
        if i["id"] == item_id:
            return i
    return None


def counts() -> dict:
    data = _CATALOG or load()
    out = {}
    for i in data.get("items") or []:
        out[i["cat"]] = out.get(i["cat"], 0) + 1
    return out
