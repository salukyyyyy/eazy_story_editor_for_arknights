"""按 角色 / 立绘包 / 姿态 / 表情 的层级把剧情立绘导出为文件夹树。

- 立绘包 = 一个立绘条目（bundle）。
- 姿态 = 带表情差分时，bundle 内的每个 spriteGroup。
- 表情 = 姿态里的脸图；若 bundle 内所有 group 都没有脸图，
  则这些整身图视为同一姿态下的整身表情差分，放入 姿态1/表情N.png。
"""
import json
import re
from pathlib import Path

from . import bundle

_SAFE_RE = re.compile(r'[\\/:*?"<>|\r\n\t]+')


def safe_name(name: str, fallback: str = "portrait") -> str:
    s = _SAFE_RE.sub("_", str(name or "")).strip(" .")
    return s[:80] or fallback


def _bundle_layout(groups: list[dict]) -> dict:
    """决定一个立绘包内部的姿态/表情结构。"""
    if not groups:
        return {"poses": []}
    has_faces = any(g.get("faces") for g in groups)
    if not has_faces and len(groups) >= 2:
        # 整身表情差分：所有 group 都是同一个姿态的不同表情
        return {"whole_body_faces": True, "groups": groups}
    return {"whole_body_faces": False, "groups": groups}


def _write_pose(pose_dir: Path, env, group: dict, body_name: str, face_offset: int = 0) -> dict:
    pose_dir.mkdir(parents=True, exist_ok=True)
    out = {"folder": pose_dir.name, "body": body_name, "faces": []}
    body = group.get("body") or {}
    body_img = bundle.texture_image(env, body.get("texture") or "", body.get("alpha"))
    (pose_dir / "body.png").write_bytes(bundle.png_bytes(body_img))
    for fi, face in enumerate(group.get("faces") or [], 1):
        ftex = face.get("texture") or ""
        fimg = bundle.texture_image(env, ftex, face.get("alpha"))
        fname = f"表情{face_offset + fi:02d}.png"
        (pose_dir / fname).write_bytes(bundle.png_bytes(fimg))
        out["faces"].append({"file": fname, "texture": ftex})
    return out


def export_portrait_items(items: list[dict], dest_dir: Path, root_name: str) -> dict:
    """结构：<root>[/<立绘包>]/<姿态N>/body.png + 表情NN.png（单个立绘包且与 root 同名时省略中间层）。"""
    root_dir = Path(dest_dir).expanduser()
    root_dir.mkdir(parents=True, exist_ok=True)
    root = root_dir / safe_name(root_name, "portraits")
    root.mkdir(parents=True, exist_ok=True)

    single_collapse = len(items) == 1 and safe_name(items[0].get("logical") or items[0]["id"]) == safe_name(root_name)
    manifest = {"root": root.name, "items": [], "files": 0}
    total = 0
    for item in items:
        env = bundle.load(item["file"])
        groups = bundle.portrait_groups(env)
        bundle_name = safe_name(item.get("logical") or item["id"])
        bundle_dir = root if single_collapse else root / bundle_name
        layout = _bundle_layout(groups)
        entry = {"id": item["id"], "logical": item.get("logical"), "folder": bundle_dir.name if not single_collapse else ".", "poses": []}
        if layout.get("whole_body_faces"):
            pose_dir = bundle_dir / "姿态1"
            pose_dir.mkdir(parents=True, exist_ok=True)
            pose_entry = {"folder": "姿态1", "body": "", "faces": []}
            for gi, g in enumerate(groups, 1):
                body = g.get("body") or {}
                tex = body.get("texture") or ""
                img = bundle.texture_image(env, tex, body.get("alpha"))
                fname = f"表情{gi}.png"
                (pose_dir / fname).write_bytes(bundle.png_bytes(img))
                pose_entry["faces"].append({"file": fname, "texture": tex})
                total += 1
            entry["poses"].append(pose_entry)
        else:
            for gi, g in enumerate(groups, 1):
                pose_dir = bundle_dir / f"姿态{gi}"
                body = g.get("body") or {}
                pose_entry = _write_pose(pose_dir, env, g, body.get("texture") or "")
                entry["poses"].append(pose_entry)
                total += 1 + len(pose_entry["faces"])
        manifest["items"].append(entry)

    manifest["files"] = total
    (root / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"dir": str(root), "files": total, "bundles": len(items)}
