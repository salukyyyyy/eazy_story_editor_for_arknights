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


def concat_segments(parts: list[Path], out: Path) -> tuple[bool, str]:
    """把多个已导出的 MP4 分段无损拼接成一个成品（视频/音频均 -c copy）。"""
    if not parts:
        return False, "没有分段文件"
    if len(parts) == 1:
        try:
            out.write_bytes(parts[0].read_bytes())
            return True, ""
        except Exception as e:
            return False, f"{type(e).__name__}: {e}"
    list_path = out.parent / "concat_list.txt"
    lines = []
    for part in parts:
        p = str(part.resolve()).replace("\\", "/").replace("'", "'\\''")
        lines.append(f"file '{p}'")
    list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    cmd = [
        ffmpeg_bin(),
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", str(list_path),
        "-c", "copy", "-movflags", "+faststart",
        str(out),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
        ok = proc.returncode == 0 and out.exists() and out.stat().st_size > 0
        return ok, (proc.stderr or "")[-4000:]
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"


def probe_video(path: Path) -> dict:
    """Return width/height/duration via ffprobe when available."""
    ffprobe = ffmpeg_bin().replace("ffmpeg.exe", "ffprobe.exe")
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration,bit_rate:stream=width,height",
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
            "bit_rate": int(float((data.get("format") or {}).get("bit_rate") or 0)),
        }
    except Exception:
        return {}


def reencode(src: Path, out: Path, bitrate_mbps: float) -> tuple[bool, str]:
    """用 libx264 把视频重编码到目标码率（CBR + 填充），音轨直接 copy。"""
    b = max(1.0, min(300.0, float(bitrate_mbps or 90)))
    cmd = [
        ffmpeg_bin(),
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(src),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-b:v",
        f"{b:g}M",
        "-minrate",
        f"{b:g}M",
        "-maxrate",
        f"{b:g}M",
        "-bufsize",
        f"{b * 2:g}M",
        "-x264-params",
        "nal-hrd=cbr:force-cfr=1",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        str(out),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
        ok = proc.returncode == 0 and out.exists() and out.stat().st_size > 0
        return ok, (proc.stderr or "")[-4000:]
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"


def reencode_vbr(src: Path, out: Path, bitrate_mbps: float) -> tuple[bool, str]:
    """高质量 VBR：CRF 18 + 目标码率作为上限（不填充，文件远小于 CBR）。"""
    b = max(1.0, min(300.0, float(bitrate_mbps or 90)))
    cmd = [
        ffmpeg_bin(), "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src),
        "-c:v", "libx264", "-preset", "veryfast",
        "-crf", "18",
        "-maxrate", f"{b:g}M", "-bufsize", f"{b * 2:g}M",
        "-pix_fmt", "yuv420p", "-c:a", "copy",
        "-movflags", "+faststart", str(out),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
        ok = proc.returncode == 0 and out.exists() and out.stat().st_size > 0
        return ok, (proc.stderr or "")[-4000:]
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"
