"""按 角色 / 立绘包 / 姿态 / 表情 的层级把剧情立绘导出为文件夹树。"""
import json
import re
from pathlib import Path

from . import bundle

_SAFE_RE = re.compile(r'[\\/:*?"<>|\r\n\t]+')


def safe_name(name: str, fallback: str = "portrait") -> str:
    s = _SAFE_RE.sub("_", str(name or "")).strip(" .")
    return s[:80] or fallback


def export_portrait_items(items: list[dict], dest_dir: Path, root_name: str) -> dict:
    """结构：<root>/<立绘包>/<姿态N>/body.png + 表情NN.png（只有一个立绘包且与 root 同名时省略该层）。"""
    root_dir = Path(dest_dir).expanduser()
    root_dir.mkdir(parents=True, exist_ok=True)
    root = root_dir / safe_name(root_name, "portraits")
    root.mkdir(parents=True, exist_ok=True)

    loaded = []
    used_bundles = set()
    for item in items:
        env = bundle.load(item["file"])
        groups = bundle.portrait_groups(env)
        entry = {"id": item["id"], "logical": item.get("logical"), "bundles": []}
        # 同一个立绘包内，同一 base 的多个 group 是「姿态」；不同立绘包重名才加后缀
        local_map = {}
        for g in groups:
            body = g.get("body") or {}
            tex = body.get("texture") or ""
            base = safe_name(str(tex).split("$")[0], item.get("logical") or item["id"])
            if base in local_map:
                base = local_map[base]
            else:
                if base in used_bundles:
                    base = safe_name(f"{base}_{item.get('variant') or item['id']}", base)
                local_map[base] = base
                used_bundles.add(base)
            entry["bundles"].append({"folder": base, "group": g, "env": env, "body": tex})
        loaded.append(entry)

    bundle_names = [b["folder"] for e in loaded for b in e["bundles"]]
    collapse = len(bundle_names) == 1 and bundle_names[0] == safe_name(root_name, "portraits")

    manifest = {"root": root.name, "items": [], "files": 0}
    total_files = 0
    pose_counts: dict[str, int] = {}
    for entry in loaded:
        item_entry = {"id": entry["id"], "logical": entry["logical"], "bundles": []}
        item_bundles: dict[str, dict] = {}
        for b in entry["bundles"]:
            base = b["folder"]
            n = pose_counts.get(base, 0) + 1
            pose_counts[base] = n
            bundle_dir = root if collapse else root / base
            pose_dir = bundle_dir / f"姿态{n}"
            pose_dir.mkdir(parents=True, exist_ok=True)
            body_img = bundle.texture_image(b["env"], b["body"], b["group"]["body"].get("alpha"))
            (pose_dir / "body.png").write_bytes(bundle.png_bytes(body_img))
            total_files += 1
            faces = []
            for fi, face in enumerate(b["group"].get("faces") or [], 1):
                ftex = face.get("texture") or ""
                fimg = bundle.texture_image(b["env"], ftex, face.get("alpha"))
                fname = f"表情{fi:02d}.png"
                (pose_dir / fname).write_bytes(bundle.png_bytes(fimg))
                faces.append({"file": fname, "texture": ftex})
                total_files += 1
            item_bundles.setdefault(base, {"folder": base, "poses": []})
            item_bundles[base]["poses"].append({"folder": f"姿态{n}", "body": b["body"], "faces": faces})
        item_entry["bundles"] = list(item_bundles.values())
        manifest["items"].append(item_entry)

    manifest["files"] = total_files
    (root / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"dir": str(root), "files": total_files, "bundles": len(set(bundle_names))}
