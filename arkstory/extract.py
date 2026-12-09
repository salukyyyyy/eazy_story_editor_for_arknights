"""Extract thumbnails, full images, portrait parts, from bundles into the cache."""
import hashlib
import os
import re
import threading
from pathlib import Path
from urllib.parse import quote

from PIL import Image

from . import bundle, catalog, config

_LOCK = threading.Lock()
_SAFE_RE = re.compile(r"[^A-Za-z0-9._$#\[\]-]+")


def _safe(name: str) -> str:
    return _SAFE_RE.sub("_", name)[:120]


def _env_for(item: dict):
    return bundle.load(item["file"])


def _main_image(env, item: dict):
    if item["cat"] == "portrait":
        groups = bundle.portrait_groups(env)
        if groups:
            body = groups[0]["body"]
            return bundle.texture_image(env, body["texture"], body.get("alpha")), groups
    name = bundle.largest_texture(env)
    if not name:
        raise KeyError("no texture in bundle")
    return bundle.texture_image(env, name), None


def thumb(item: dict, width: int = 360) -> bytes:
    out = config.THUMB_DIR / f"{item['id']}.png"
    with _LOCK:
        if out.exists() and out.stat().st_size > 0:
            return out.read_bytes()
        env = _env_for(item)
        img, _ = _main_image(env, item)
        data = bundle.png_bytes(img, max_width=width)
        out.write_bytes(data)
        return data


def full(item: dict, max_width: int = 4096) -> bytes:
    out = config.FULL_DIR / f"{item['id']}.png"
    with _LOCK:
        if out.exists() and out.stat().st_size > 0:
            return out.read_bytes()
        env = _env_for(item)
        img, _ = _main_image(env, item)
        data = bundle.png_bytes(img, max_width=max_width)
        out.write_bytes(data)
        return data


def part(item: dict, texname: str, alphaname: str | None, max_width: int | None = None) -> bytes:
    d = config.PART_DIR / item["id"]
    d.mkdir(parents=True, exist_ok=True)
    suffix = f"@{max_width}" if max_width else ""
    out = d / (_safe(texname) + suffix + ".png")
    with _LOCK:
        if out.exists() and out.stat().st_size > 0:
            return out.read_bytes()
        env = _env_for(item)
        img = bundle.texture_image(env, texname, alphaname)
        data = bundle.png_bytes(img, max_width=max_width)
        out.write_bytes(data)
        return data


def char_parts(item: dict) -> dict:
    """List all full-art paintings (operator arts / skins) inside a chararts/skinpack bundle."""
    env = _env_for(item)
    parts = bundle.painting_textures(env)
    out = []
    for p in parts:
        q = "name=" + quote(p["texture"])
        if p.get("alpha"):
            q += "&alpha=" + quote(p["alpha"])
        out.append({
            **p,
            "thumb_url": f"/api/tex/{item['id']}?{q}&max=480",
            "url": f"/api/tex/{item['id']}?{q}",
        })
    return {
        "id": item["id"],
        "cat": item["cat"],
        "logical": item["logical"],
        "operator": item.get("operator", ""),
        "parts": out,
    }


def audio_info(item: dict) -> dict:
    """List AudioClips inside a bundle (cached)."""
    out = config.AUDIO_META_DIR / f"{item['id']}.json"
    if out.exists():
        try:
            import json
            return json.loads(out.read_text(encoding="utf-8"))
        except Exception:
            pass
    env = _env_for(item)
    clips = bundle.audio_clip_infos(env)
    # put intro/loop first for BGM bundles, keep stable order otherwise
    def order(c):
        n = c["name"]
        return (0 if n.endswith("_intro") else 1 if n.endswith("_loop") else 2, n)
    clips.sort(key=order)
    data = {"id": item["id"], "logical": item["logical"], "clips": clips}
    import json
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


def audio_wav(item: dict, clip_name: str) -> bytes:
    d = config.AUDIO_DIR / item["id"]
    d.mkdir(parents=True, exist_ok=True)
    out = d / (_safe(clip_name) + ".wav")
    with _LOCK:
        if out.exists() and out.stat().st_size > 0:
            return out.read_bytes()
        env = _env_for(item)
        data = bundle.audio_wav(env, clip_name)
        if not data:
            raise KeyError(f"audio clip not found: {clip_name}")
        out.write_bytes(data)
        return data


def _tex_url(item: dict, tex: str, alpha: str | None) -> str:
    q = f"name={quote(tex)}"
    if alpha:
        q += f"&alpha={quote(alpha)}"
    return f"/api/tex/{item['id']}?{q}"


def portrait_data(item: dict) -> dict:
    env = _env_for(item)
    groups = bundle.portrait_groups(env)
    out = []
    for g in groups:
        body = g["body"]
        out.append({
            "index": g["index"],
            "body": {
                "name": body["texture"],
                "alias": body.get("alias", ""),
                "width": body["width"],
                "height": body["height"],
                "url": _tex_url(item, body["texture"], body.get("alpha")),
            },
            "faces": [
                {
                    "name": f["texture"],
                    "alias": f.get("alias", ""),
                    "wholeBody": bool(f.get("wholeBody")),
                    "url": _tex_url(item, f["texture"], f.get("alpha")),
                    "width": f["width"],
                    "height": f["height"],
                }
                for f in g["faces"]
            ],
            "face_pos": g["face_pos"],
            "face_size": g["face_size"],
        })
    return {
        "id": item["id"],
        "cat": item["cat"],
        "display": item.get("display", item["logical"]),
        "operator": item.get("operator", ""),
        "char_id": item.get("char_id", ""),
        "variant": item.get("variant", 1),
        "groups": out,
    }
