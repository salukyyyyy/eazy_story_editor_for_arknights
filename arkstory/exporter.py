"""MP4 export helpers: locate ffmpeg and mux video + audio."""
import glob
import subprocess
from pathlib import Path

from . import config


def ffmpeg_bin() -> str:
    workspace = config.APP_DIR.parent
    candidates = sorted(glob.glob(str(workspace / "tools" / "ffmpeg-*" / "bin" / "ffmpeg.exe")))
    if candidates:
        return candidates[0]
    return "ffmpeg"


def mux(video: Path, audio: Path, out: Path) -> tuple[bool, str]:
    cmd = [
        ffmpeg_bin(),
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(video),
        "-i",
        str(audio),
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-shortest",
        str(out),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
        ok = proc.returncode == 0 and out.exists() and out.stat().st_size > 0
        return ok, (proc.stderr or "")[-4000:]
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"


def probe_video(path: Path) -> dict:
    """Return width/height/duration via ffprobe when available."""
    ffprobe = ffmpeg_bin().replace("ffmpeg.exe", "ffprobe.exe")
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration:stream=width,height",
             "-of", "json", str(path)],
            capture_output=True, text=True, timeout=60,
        )
        import json
        data = json.loads(proc.stdout or "{}")
        streams = data.get("streams") or [{}]
        return {
            "width": streams[0].get("width"),
            "height": streams[0].get("height"),
            "duration": float((data.get("format") or {}).get("duration") or 0),
        }
    except Exception:
        return {}
