"""AssetBundle loading and texture decoding helpers (UnityPy + LZ4AK patch)."""
import io
import re
from pathlib import Path

import UnityPy
from UnityPy.helpers import CompressionHelper
from UnityPy.enums.BundleFile import CompressionFlags
from PIL import Image

from . import ark_lz4ak

# Arknights v2.5.04+ bundles flag custom LZ4 as LZHAM
CompressionHelper.DECOMPRESSION_MAP[CompressionFlags.LZHAM] = ark_lz4ak.decompress_lz4ak

_ALPHA_RE = re.compile(r"\[alpha\]$")


def load(path: str):
    return UnityPy.load(path)


def obj_name(obj) -> str:
    try:
        d = obj.read()
        return getattr(d, "m_Name", "") or ""
    except Exception:
        return ""


def pid_map(env) -> dict:
    m = {}
    for obj in env.objects:
        try:
            d = obj.read()
            name = getattr(d, "m_Name", "") or ""
        except Exception:
            name = ""
        m[obj.path_id] = (obj.type.name, name, obj)
    return m


def find_texture(env, name: str):
    """Find the largest Texture2D with the given name (bundles may contain same-name LOD/atlas copies)."""
    best = None
    best_area = -1
    for obj in env.objects:
        if obj.type.name != "Texture2D":
            continue
        try:
            d = obj.read()
            if getattr(d, "m_Name", "") != name:
                continue
            area = int(getattr(d, "m_Width", 0) or 0) * int(getattr(d, "m_Height", 0) or 0)
            if area > best_area:
                best = d
                best_area = area
        except Exception:
            continue
    return best


def texture_image(env, name: str, alpha_name: str | None = None) -> Image.Image:
    d = find_texture(env, name)
    if d is None:
        raise KeyError(f"texture not found: {name}")
    img = d.image.convert("RGBA")
    if alpha_name:
        a = find_texture(env, alpha_name)
        if a is not None:
            mask = a.image.convert("L")
            if mask.size != img.size:
                mask = mask.resize(img.size, Image.LANCZOS)
            img.putalpha(mask)
    return img


def largest_texture(env, min_size: int = 64) -> str | None:
    best = None
    best_area = 0
    for obj in env.objects:
        if obj.type.name != "Texture2D":
            continue
        try:
            d = obj.read()
            name = getattr(d, "m_Name", "") or ""
            w = getattr(d, "m_Width", 0) or 0
            h = getattr(d, "m_Height", 0) or 0
        except Exception:
            continue
        if _ALPHA_RE.search(name) or w < min_size or h < min_size:
            continue
        if w * h > best_area:
            best_area = w * h
            best = name
    return best


def _tex_size(env, name: str) -> tuple[int, int]:
    d = find_texture(env, name)
    if d is None:
        return (0, 0)
    return (getattr(d, "m_Width", 0) or 0, getattr(d, "m_Height", 0) or 0)


_NUMERIC_SPRITE_RE = re.compile(r"^\d+\$\d+$")


def portrait_groups(env) -> list[dict]:
    """Parse the AVG portrait prefab: pose groups with face overlays and anchors,
    including legacy single-list whole-body portraits."""
    pmap = pid_map(env)
    groups = []
    legacy_sprites_trees = []
    for obj in env.objects:
        if obj.type.name != "MonoBehaviour":
            continue
        try:
            tree = obj.read_typetree()
        except Exception:
            continue
        if not isinstance(tree, dict):
            continue
        if "spriteGroups" in tree:
            for gi, g in enumerate(tree.get("spriteGroups") or []):
                sprites = []
                for s in g.get("sprites") or []:
                    sp = s.get("sprite") or {}
                    at = s.get("alphaTex") or {}
                    sp_pid = sp.get("m_PathID")
                    at_pid = at.get("m_PathID")
                    sp_type, sp_name, _ = pmap.get(sp_pid, ("", "", None))
                    _, at_name, _ = pmap.get(at_pid, ("", "", None))
                    if sp_type != "Sprite" or not sp_name:
                        continue
                    tex_name = sp_name
                    tex_alpha = at_name or None
                    w, h = _tex_size(env, tex_name)
                    sprites.append({
                        "name": sp_name,
                        "texture": tex_name,
                        "alpha": tex_alpha,
                        "width": w,
                        "height": h,
                        "alias": s.get("alias") or "",
                        "wholeBody": bool(s.get("isWholeBody")),
                    })
                if not sprites:
                    continue
                # Prefer non-numeric base body sprite (e.g. avg_4198_christ_1$1 over 2$1)
                non_num = [s for s in sprites if not _NUMERIC_SPRITE_RE.match(s["name"])]
                body = max(non_num or sprites, key=lambda s: s["width"] * s["height"])
                faces = []
                for s in sprites:
                    if s is body:
                        continue
                    s_copy = dict(s)
                    if s_copy["width"] > 512 or s_copy["height"] > 512:
                        s_copy["wholeBody"] = True
                    faces.append(s_copy)
                face_pos = g.get("facePos") or {}
                face_size = g.get("faceSize") or {}
                groups.append({
                    "index": gi,
                    "body": body,
                    "faces": faces,
                    "face_pos": {"x": float(face_pos.get("x", 0)), "y": float(face_pos.get("y", 0))},
                    "face_size": {"x": float(face_size.get("x", 0)), "y": float(face_size.get("y", 0))},
                })
        elif isinstance(tree.get("sprites"), list) and tree.get("sprites"):
            legacy_sprites_trees.append(tree)

    if not groups and legacy_sprites_trees:
        for tree in legacy_sprites_trees:
            for s in tree.get("sprites") or []:
                sp = s.get("sprite") or {}
                at = s.get("alphaTex") or {}
                sp_pid = sp.get("m_PathID")
                at_pid = at.get("m_PathID")
                sp_type, sp_name, _ = pmap.get(sp_pid, ("", "", None))
                _, at_name, _ = pmap.get(at_pid, ("", "", None))
                if sp_type != "Sprite" or not sp_name:
                    continue
                w, h = _tex_size(env, sp_name)
                groups.append({
                    "index": len(groups),
                    "body": {
                        "name": sp_name,
                        "texture": sp_name,
                        "alpha": at_name or None,
                        "width": w,
                        "height": h,
                        "alias": s.get("alias") or "",
                        "wholeBody": True,
                    },
                    "faces": [],
                    "face_pos": {"x": 0.0, "y": 0.0},
                    "face_size": {"x": 0.0, "y": 0.0},
                })
            if groups:
                break
    return groups


def painting_textures(env) -> list[dict]:
    """Full-art textures inside a chararts/skinpack bundle (exclude Spine atlas pieces)."""
    sizes = {}
    for obj in env.objects:
        if obj.type.name != "Texture2D":
            continue
        try:
            d = obj.read()
            name = getattr(d, "m_Name", "") or ""
            w = int(getattr(d, "m_Width", 0) or 0)
            h = int(getattr(d, "m_Height", 0) or 0)
        except Exception:
            continue
        if not name:
            continue
        prev = sizes.get(name)
        if not prev or w * h > prev[0] * prev[1]:
            sizes[name] = (w, h)
    out = []
    for name, (w, h) in sizes.items():
        if "[alpha]" in name or name.startswith("build_"):
            continue
        if w < 1000 and h < 1000:
            continue
        if name.endswith("b") and name[:-1] in sizes:
            continue
        alpha = name + "[alpha]" if (name + "[alpha]") in sizes else None
        out.append({"texture": name, "alpha": alpha, "width": w, "height": h})
    out.sort(key=lambda x: -(x["width"] * x["height"]))
    return out


def png_bytes(img: Image.Image, max_width: int | None = None) -> bytes:
    im = img
    if max_width and im.width > max_width:
        ratio = max_width / im.width
        im = im.resize((max_width, max(1, int(im.height * ratio))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def read_textasset(env, name: str):
    """Arknight gamedata TextAssets are encrypted in current PC builds; returns None."""
    for obj in env.objects:
        if obj.type.name != "TextAsset":
            continue
        try:
            d = obj.read()
            if getattr(d, "m_Name", "") == name:
                s = d.m_Script
                if isinstance(s, str):
                    try:
                        return s.encode("utf-8", "surrogateescape").decode("utf-8")
                    except Exception:
                        return None
                return s
        except Exception:
            continue
    return None


def audio_wav(env, name: str) -> bytes | None:
    """Return decoded WAV bytes for one AudioClip in the bundle."""
    for obj in env.objects:
        if obj.type.name != "AudioClip":
            continue
        try:
            d = obj.read()
            if getattr(d, "m_Name", "") != name:
                continue
            samples = getattr(d, "samples", None)
            if isinstance(samples, dict):
                for _k, v in samples.items():
                    if v:
                        return bytes(v)
            return None
        except Exception:
            continue
    return None


def audio_clip_infos(env) -> list[dict]:
    infos = []
    for obj in env.objects:
        if obj.type.name != "AudioClip":
            continue
        try:
            d = obj.read()
            infos.append({
                "name": getattr(d, "m_Name", ""),
                "length": float(getattr(d, "m_Length", 0) or 0),
                "channels": int(getattr(d, "m_Channels", 0) or 0),
                "frequency": int(getattr(d, "m_Frequency", 0) or 0),
            })
        except Exception:
            continue
    return infos
