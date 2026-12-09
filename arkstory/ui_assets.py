"""Extract native AVG UI sprites from the game's [uc]common bundle."""
import io
import os
from pathlib import Path

from PIL import Image

from . import bundle, config

_CACHE_DIR = config.CACHE_DIR / "ui_sprites"
_CACHE_DIR.mkdir(parents=True, exist_ok=True)


def common_bundle(game_dir: str | None = None) -> Path | None:
    game_dir = game_dir or config.load_config().get("game_dir") or config.detect_game_dir()
    if not game_dir:
        return None
    candidates = []
    for root in config.ab_roots(game_dir):
        avg = root / "avg"
        if not avg.is_dir():
            continue
        for f in avg.iterdir():
            if f.name.startswith("[uc]common") and f.name.endswith(".ab"):
                candidates.append(f)
    if not candidates:
        return None
    candidates.sort(key=lambda f: f.stat().st_mtime, reverse=True)
    return candidates[0]


def _env(game_dir=None):
    p = common_bundle(game_dir)
    if p is None:
        raise FileNotFoundError("AVG common bundle not found")
    return bundle.load(str(p))


def _cache_path(prefix: str, name: str) -> Path:
    safe = "".join(c if (c.isalnum() or c in "._-[]") else "_" for c in name)[:100]
    return _CACHE_DIR / f"{prefix}_{safe}.png"


def png_bytes_for(name: str, kind: str = "sprite", game_dir=None) -> bytes:
    """kind: sprite | texture"""
    out = _cache_path(kind, name)
    if out.exists() and out.stat().st_size > 0:
        return out.read_bytes()
    env = _env(game_dir)
    target_type = "Sprite" if kind == "sprite" else "Texture2D"
    for obj in env.objects:
        if obj.type.name != target_type:
            continue
        try:
            d = obj.read()
            if getattr(d, "m_Name", "") != name:
                continue
            img = d.image
        except Exception:
            continue
        buf = io.BytesIO()
        img.convert("RGBA").save(buf, format="PNG")
        data = buf.getvalue()
        out.write_bytes(data)
        return data
    raise KeyError(f"{kind} not found: {name}")


def list_names(kind: str = "sprite", game_dir=None) -> list[str]:
    env = _env(game_dir)
    names = []
    for obj in env.objects:
        if obj.type.name != kind:
            continue
        try:
            names.append(getattr(obj.read(), "m_Name", "") or "")
        except Exception:
            continue
    return [n for n in names if n]
