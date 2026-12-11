"""按需下载并缓存 PRTS 在线素材（本地未解包的背景/CG）。"""
import io
import urllib.request
from pathlib import Path

from . import config

try:  # Pillow 已在依赖里；缺失时退回原图
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None

_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


def _dir(cat: str, thumb: bool = False) -> Path:
    root = config.CACHE_DIR / ("online_thumbs" if thumb else "online") / cat
    root.mkdir(parents=True, exist_ok=True)
    return root


def _target(item: dict) -> Path:
    return _dir(item.get("cat") or "misc") / f"{item['id']}.png"


def _download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": _UA, "Accept": "image/png,image/*,*/*"})
    with urllib.request.urlopen(req, timeout=90) as r:
        data = r.read()
    if not data:
        raise IOError("empty response")
    return data


def full_bytes(item: dict) -> bytes:
    dest = _target(item)
    if dest.exists() and dest.stat().st_size > 0:
        return dest.read_bytes()
    data = _download(str(item.get("online") or ""))
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return data


def thumb_bytes(item: dict) -> bytes:
    dest = _dir(item.get("cat") or "misc", True) / f"{item['id']}.png"
    if dest.exists() and dest.stat().st_size > 0:
        return dest.read_bytes()
    data = full_bytes(item)
    if Image is None:
        return data
    try:
        with Image.open(io.BytesIO(data)) as im:
            im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            im.thumbnail((420, 420))
            buf = io.BytesIO()
            im.save(buf, "PNG")
        out = buf.getvalue()
    except Exception:
        return data
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(out)
    tmp.replace(dest)
    return out
