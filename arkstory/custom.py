"""用户导入的自定义素材（与游戏客户端无关，保存在 cache/custom 下）。

独立模块：不修改索引/解包逻辑，只在 API 层为「自定义」素材提供文件、缩略图、
立绘图组与音频信息。
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import time
import wave
from pathlib import Path

from . import config

try:  # Pillow 已在依赖里，缺失时只影响缩略图
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None

DIR = config.CACHE_DIR / "custom"
FILES_DIR = DIR / "files"
THUMB_DIR = DIR / "thumbs"
MANIFEST = DIR / "custom.json"

IMG_CATS = {"background", "cg", "portrait"}
AUD_CATS = {"bgm", "se"}
CAT_LABEL = {
    "background": "背景",
    "cg": "CG/插图",
    "portrait": "剧情立绘",
    "bgm": "BGM",
    "se": "SE/语音",
}
IMG_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".webp": "image/webp", ".bmp": "image/bmp", ".gif": "image/gif"}
AUD_MIME = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
            ".m4a": "audio/mp4", ".flac": "audio/flac", ".aac": "audio/aac"}


def _ensure_dirs():
    for d in (FILES_DIR, THUMB_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _load() -> list[dict]:
    try:
        data = json.loads(MANIFEST.read_text(encoding="utf-8"))
        return data.get("items") or []
    except Exception:
        return []


def _save(items: list[dict]):
    _ensure_dirs()
    MANIFEST.write_text(
        json.dumps({"version": 1, "items": items}, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )


def items() -> list[dict]:
    return _load()


def get(item_id: str) -> dict | None:
    for it in _load():
        if it.get("id") == item_id:
            return it
    return None


def _audio_duration(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as w:
            return w.getnframes() / float(w.getframerate() or 1)
    except Exception:
        pass
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        try:
            from . import exporter
            cand = Path(exporter.ffmpeg_bin())
            if cand.name.lower().endswith(".exe"):
                p = cand.with_name("ffprobe.exe")
                if p.exists():
                    ffprobe = str(p)
        except Exception:
            ffprobe = None
    if ffprobe:
        try:
            out = subprocess.run(
                [ffprobe, "-v", "error", "-show_entries", "format=duration",
                 "-of", "default=nw=1:nk=1", str(path)],
                capture_output=True, text=True, timeout=30,
            )
            return max(0.0, float(out.stdout.strip() or 0))
        except Exception:
            pass
    return 0.0


def _safe_name(name: str) -> str:
    name = (name or "").replace("\\", "/").split("/")[-1]
    name = "".join(c for c in name if c not in '\\/:*?"<>|\x00-\x1f').strip()
    return name[:80] or "asset"


def add(cat: str, filename: str, data: bytes) -> dict:
    """保存一个用户素材并返回目录项。cat: background/cg/portrait/bgm/se。"""
    if cat not in IMG_CATS | AUD_CATS:
        raise ValueError("不支持的分类")
    if not data:
        raise ValueError("文件为空")
    _ensure_dirs()
    name = _safe_name(filename)
    ext = Path(name).suffix.lower()
    if cat in IMG_CATS and ext not in IMG_MIME:
        raise ValueError("图片仅支持 png / jpg / webp / bmp / gif")
    if cat in AUD_CATS and ext not in AUD_MIME:
        raise ValueError("音频仅支持 mp3 / wav / ogg / m4a / flac / aac")
    # 同名不同内容也允许，用内容+文件名做稳定 id
    digest = hashlib.sha1(data + name.encode("utf-8") + cat.encode("utf-8")).hexdigest()[:12]
    item_id = f"cz{digest}"
    items = _load()
    for it in items:
        if it.get("id") == item_id:
            return it
    stored = f"{item_id}{ext}"
    target = FILES_DIR / stored
    target.write_bytes(data)
    rel_file = f"files/{stored}"
    rel_thumb = ""
    width = height = 0
    if cat in IMG_CATS:
        thumb = THUMB_DIR / f"{item_id}.png"
        if Image is not None:
            try:
                with Image.open(target) as im:
                    width, height = im.size
                    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
                    im.thumbnail((420, 420))
                    im.save(thumb, "PNG")
                    rel_thumb = f"thumbs/{item_id}.png"
            except Exception:
                rel_thumb = ""
    length = 0.0
    if cat in AUD_CATS:
        length = _audio_duration(target)
    item = {
        "id": item_id,
        "cat": cat,
        "custom": True,
        "display": f"{CAT_LABEL.get(cat, cat)} · {Path(name).stem}",
        "logical": Path(name).stem,
        "name": name,
        "file": rel_file,
        "thumb": rel_thumb,
        "mime": (IMG_MIME | AUD_MIME).get(ext, "application/octet-stream"),
        "width": width,
        "height": height,
        "length": round(length, 3),
        "clip": Path(name).stem,
        "added": int(time.time()),
    }
    items.append(item)
    _save(items)
    return item


def update_meta(item_id: str, length: float | None = None, stage: dict | None = None) -> dict | None:
    items = _load()
    for it in items:
        if it.get("id") == item_id:
            if length and length > 0:
                it["length"] = round(float(length), 3)
            if isinstance(stage, dict):
                if stage.get("x") is not None:
                    it["stage_x"] = round(float(stage["x"]), 1)
                if stage.get("y") is not None:
                    it["stage_y"] = round(float(stage["y"]), 1)
                if stage.get("scale") is not None:
                    it["stage_scale"] = round(max(0.05, min(5.0, float(stage["scale"]))), 4)
            _save(items)
            return it
    return None


def remove(item_id: str) -> bool:
    items = _load()
    keep = [it for it in items if it.get("id") != item_id]
    if len(keep) == len(items):
        return False
    for it in items:
        if it.get("id") != item_id:
            continue
        for rel in (it.get("file"), it.get("thumb")):
            if rel:
                try:
                    (DIR / rel).unlink(missing_ok=True)
                except OSError:
                    pass
    _save(keep)
    return True


def file_path(item_id: str) -> Path | None:
    it = get(item_id)
    if not it:
        return None
    p = DIR / it.get("file", "")
    return p if p.is_file() else None


def thumb_path(item_id: str) -> Path | None:
    it = get(item_id)
    if not it:
        return None
    rel = it.get("thumb") or ""
    if not rel:
        return None
    p = DIR / rel
    return p if p.is_file() else None


def portrait_data(item_id: str) -> dict | None:
    it = get(item_id)
    if not it or it.get("cat") != "portrait":
        return None
    w = int(it.get("width") or 1024)
    h = int(it.get("height") or 1024)
    return {
        "id": item_id,
        "cat": "portrait",
        "custom": True,
        "display": it.get("display"),
        "operator": "自定义",
        "char_id": "",
        "variant": 1,
        "groups": [{
            "index": 0,
            "body": {"name": it.get("logical", ""), "alias": "", "width": w, "height": h,
                     "url": f"/api/custom/file/{item_id}"},
            "faces": [],
            "face_pos": [0, 0],
            "face_size": [0, 0],
        }],
    }


def audio_info(item_id: str) -> dict | None:
    it = get(item_id)
    if not it or it.get("cat") not in AUD_CATS:
        return None
    return {"id": item_id, "custom": True, "clips": [{"name": it.get("clip") or "main",
                                                     "length": float(it.get("length") or 0)}]}


def audio_file(item_id: str) -> tuple[bytes, str] | None:
    it = get(item_id)
    p = file_path(item_id)
    if not it or not p:
        return None
    return p.read_bytes(), it.get("mime") or "application/octet-stream"
