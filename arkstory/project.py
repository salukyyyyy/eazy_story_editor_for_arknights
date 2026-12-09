"""Project (scene) persistence."""
import json
import re
import time
from pathlib import Path

from . import config

_NAME_RE = re.compile(r"[\\/:*?\"<>|\x00-\x1f]")


def safe_name(name: str) -> str:
    n = _NAME_RE.sub("_", (name or "").strip())
    n = n.strip(". ")[:60]
    return n or "未命名"


def list_projects() -> list[dict]:
    out = []
    for p in sorted(config.PROJECTS_DIR.glob("*.akscene.json")):
        try:
            st = p.stat()
            out.append({
                "name": p.name[: -len(".akscene.json")],
                "mtime": int(st.st_mtime),
                "size": st.st_size,
            })
        except Exception:
            continue
    out.sort(key=lambda x: -x["mtime"])
    return out


def load_project(name: str) -> dict | None:
    p = config.PROJECTS_DIR / f"{safe_name(name)}.akscene.json"
    if not p.exists():
        return None
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def save_project(name: str, data: dict) -> dict:
    n = safe_name(name)
    data = dict(data)
    data["name"] = n
    data["saved_at"] = time.time()
    p = config.PROJECTS_DIR / f"{n}.akscene.json"
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    return {"name": n, "path": str(p), "mtime": int(p.stat().st_mtime)}


def delete_project(name: str) -> bool:
    p = config.PROJECTS_DIR / f"{safe_name(name)}.akscene.json"
    if p.exists():
        p.unlink()
        return True
    return False
