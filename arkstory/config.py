"""App paths, config file, game directory detection."""
import json
import os
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = APP_DIR / "cache"
THUMB_DIR = CACHE_DIR / "thumbs"
PART_DIR = CACHE_DIR / "parts"
FULL_DIR = CACHE_DIR / "full"
AUDIO_DIR = CACHE_DIR / "audio"
AUDIO_META_DIR = CACHE_DIR / "audio_meta"
EXPORTS_DIR = CACHE_DIR / "exports"
PROJECTS_DIR = APP_DIR / "projects"
WEB_DIR = APP_DIR / "web"
CONFIG_PATH = APP_DIR / "config.json"
CATALOG_PATH = CACHE_DIR / "catalog.json"

for d in (CACHE_DIR, THUMB_DIR, PART_DIR, FULL_DIR, AUDIO_DIR, AUDIO_META_DIR, EXPORTS_DIR, PROJECTS_DIR):
    d.mkdir(parents=True, exist_ok=True)

DEFAULT_GAME_DIRS = [
    r"D:\Hypergryph Launcher\games\Arknights",
    r"C:\Program Files\Hypergryph Launcher\games\Arknights",
    r"C:\Program Files (x86)\Hypergryph Launcher\games\Arknights",
]

DEFAULT_CONFIG = {
    "game_dir": "",
    "settings": {
        "typewriter_cps": 30.0,          # characters per second
        "pause_base": 1.4,               # seconds after typing completes
        "pause_per_char": 0.03,          # extra seconds per character (game auto mode)
        "stage_width": 1920,
        "stage_height": 1080,
        "show_native_ui": True,
        "bgm_crossfade": 1.0,            # seconds; 0 = stepped volume levels
        "bgm_switch_fade": 1.0,          # seconds; crossfade when a different BGM starts (0 = hard cut)
        "export": {"resolution": "1080p", "fps": 60},
    },
    "last_project": "",
}


def _merge(base: dict, extra: dict) -> dict:
    out = dict(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_config() -> dict:
    if CONFIG_PATH.exists():
        try:
            with open(CONFIG_PATH, encoding="utf-8") as f:
                return _merge(DEFAULT_CONFIG, json.load(f))
        except Exception:
            pass
    return json.loads(json.dumps(DEFAULT_CONFIG))


def save_config(cfg: dict) -> None:
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def validate_game_dir(path: str | None) -> bool:
    if not path:
        return False
    p = Path(path)
    return (p / "Arknights_Data" / "StreamingAssets" / "AB" / "Windows").is_dir()


def detect_game_dir() -> str | None:
    env = os.environ.get("ARKNIGHTS_DIR")
    candidates = [env] if env else []
    candidates += DEFAULT_GAME_DIRS
    for c in candidates:
        if c and validate_game_dir(c):
            return str(Path(c))
    return None


def ab_roots(game_dir: str) -> list[Path]:
    base = Path(game_dir) / "Arknights_Data"
    roots = [base / "StreamingAssets" / "AB" / "Windows"]
    persisted = base / "PersistentData" / "Bundles"
    if persisted.is_dir():
        roots.append(persisted)
    return [r for r in roots if r.is_dir()]


def anon_dirs(game_dir: str) -> list[Path]:
    base = Path(game_dir) / "Arknights_Data"
    dirs = [base / "StreamingAssets" / "AB" / "Windows" / "anon"]
    persisted = base / "PersistentData" / "Bundles" / "anon"
    if persisted.is_dir():
        dirs.append(persisted)
    return [d for d in dirs if d.is_dir()]
