"""Local HTTP server for the Arknights story editor."""
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from arkstory import bundle, catalog, config, custom, exporter, extract, importer, names, online, portrait_export, project, ui_assets  # noqa: E402

EXPORT_ID_RE = re.compile(r"^[0-9a-f]{8,32}$")

# 静态资源防缓存：文档与未带版本号的请求一律不缓存；带 ?v=<mtime> 的资源可长期缓存。
# WebView2 / Edge 会按 URL 缓存旧 CSS/JS，改完代码不生效时就是它导致的。
_STATIC_CACHE_IMMUTABLE = "public, max-age=31536000, immutable"
_STATIC_CACHE_NONE = "no-store, max-age=0, must-revalidate"
_HTML_ASSET_RE = re.compile(r'(?P<attr>\b(?:src|href))\s*=\s*"(?P<url>/[^"?#]+)"')
_JS_IMPORT_RE = re.compile(
    r'(?P<pre>\bfrom\s*|\bimport\s*)(?P<q>["\'])(?P<url>\.{1,2}/[^"\']+?\.js)(?P=q)'
)
_CSS_URL_RE = re.compile(r'url\(\s*(?P<q>["\']?)(?P<url>/[^"\')]+)(?P=q)\s*\)')


def _file_ver(path: Path) -> str:
    try:
        return str(int(path.stat().st_mtime))
    except OSError:
        return "0"


def _stamp_url(url: str, referrer: Path) -> str:
    """给本地静态资源 URL 追加 ?v=<文件 mtime>，文件一改版本就变。"""
    if "?" in url or url.startswith(("http:", "https:", "//", "data:", "#")):
        return url
    try:
        if url.startswith("/"):
            target = (config.WEB_DIR / url.lstrip("/")).resolve()
        else:
            target = (referrer.parent / url).resolve()
        if not target.is_file():
            return url
        return f"{url}?v={_file_ver(target)}"
    except OSError:
        return url

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("font/woff2", ".woff2")

STATE_LOCK = threading.Lock()
STATE = {
    "config": None,
    "names": None,
    "catalog": None,
    "started_at": time.time(),
}


_TAG_CACHE = {"tags": None, "emotions": None}

_SE_BUNDLE_CACHE = {"data": None}


def _load_se_bundles() -> dict:
    if _SE_BUNDLE_CACHE["data"] is None:
        try:
            path = ROOT / "data" / "plugin_se_bundles.json"
            _SE_BUNDLE_CACHE["data"] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        except Exception:
            _SE_BUNDLE_CACHE["data"] = {}
    return _SE_BUNDLE_CACHE["data"]


def _load_asset_tags() -> dict:
    if _TAG_CACHE["tags"] is None:
        try:
            path = ROOT / "data" / "plugin_asset_tags.json"
            _TAG_CACHE["tags"] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        except Exception:
            _TAG_CACHE["tags"] = {}
    return _TAG_CACHE["tags"]


def _load_portrait_emotions() -> dict:
    if _TAG_CACHE["emotions"] is None:
        try:
            path = ROOT / "data" / "plugin_portrait_emotions.json"
            _TAG_CACHE["emotions"] = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        except Exception:
            _TAG_CACHE["emotions"] = {}
    return _TAG_CACHE["emotions"]


_AUDIO_TAG_CACHE = {"bgm": None, "se": None}


def _audio_tag_aliases(cat: str) -> dict:
    if _AUDIO_TAG_CACHE.get(cat) is None:
        aliases = {}
        for key, entry in (_load_asset_tags().get(cat) or {}).items():
            aliases[str(key).lower()] = key
            for a in entry.get("aliases") or []:
                a = str(a).strip().lower()
                if a:
                    aliases.setdefault(a, key)
        _AUDIO_TAG_CACHE[cat] = aliases
    return _AUDIO_TAG_CACHE[cat]


def _match_audio_tag(cat: str, *names):
    table = _load_asset_tags().get(cat) or {}
    aliases = _audio_tag_aliases(cat)
    for name in names:
        if not name:
            continue
        raw = str(name)
        cands = [raw, raw.rsplit("/", 1)[-1]]
        for c in list(cands):
            cands.append(re.sub(r"\.(ab|wav|mp3|ogg|m4a|aac)$", "", c, flags=re.I))
        for c in list(cands):
            cands.append(re.sub(r"_(intro|loop)$", "", c, flags=re.I))
        for c in cands:
            key = aliases.get(c.lower())
            if key and key in table:
                return key, table[key]
    return None, None


def _tagged_item(item: dict) -> dict:
    """给目录条目附加中文标签与检索串（不修改 catalog 内的原对象）。"""
    cat = item.get("cat")
    table = _load_asset_tags().get(cat) or {}
    entry = table.get(item.get("logical")) or table.get(item.get("id"))
    if not entry and cat in ("bgm", "se"):
        _, entry = _match_audio_tag(cat, item.get("logical"), item.get("display"))
    if not entry and cat == "se":
        entry = _load_se_bundles().get(item.get("logical"))
    if not entry:
        return item
    out = dict(item)
    out["tags"] = entry.get("tags") or []
    out["search"] = entry.get("search") or ""
    if entry.get("name"):
        out["tag_name"] = entry["name"]
    if item.get("online"):
        out["tags"] = list(out["tags"]) + ["在线"]
        out["search"] = (out["search"] + " 在线 online").strip()
    return out


def init_state():
    cfg = config.load_config()
    gd = cfg.get("game_dir") or ""
    if not config.validate_game_dir(gd):
        detected = config.detect_game_dir()
        if detected:
            gd = detected
            cfg["game_dir"] = gd
            config.save_config(cfg)
    nm = names.load_names()
    cat = None
    if gd and config.validate_game_dir(gd):
        try:
            cat = catalog.load(force=False, game_dir=gd)
        except Exception:
            traceback.print_exc()
    with STATE_LOCK:
        STATE["config"] = cfg
        STATE["names"] = nm
        STATE["catalog"] = cat
    counts = {}
    if cat:
        for i in cat.get("items") or []:
            counts[i["cat"]] = counts.get(i["cat"], 0) + 1
    print(f"[init] game_dir={gd!r}")
    print(f"[init] catalog items={len(cat['items']) if cat else 0} {counts}")
    print(f"[init] operators={len(nm.get('operators') or {})} skins={len(nm.get('skins') or {})}")


def state_payload() -> dict:
    with STATE_LOCK:
        cfg = STATE["config"]
        nm = STATE["names"]
        cat = STATE["catalog"]
    counts = {}
    total = 0
    if cat:
        for i in cat.get("items") or []:
            counts[i["cat"]] = counts.get(i["cat"], 0) + 1
            total += 1
    return {
        "game_dir": cfg.get("game_dir", "") if cfg else "",
        "game_dir_valid": config.validate_game_dir(cfg.get("game_dir")) if cfg else False,
        "settings": (cfg or {}).get("settings", {}),
        "catalog": {
            "built_at": (cat or {}).get("built_at"),
            "version": (cat or {}).get("version", ""),
            "counts": counts,
            "total": total,
        },
        "names": {
            "operators": len((nm or {}).get("operators") or {}),
            "skins": len((nm or {}).get("skins") or {}),
        },
        "projects": project.list_projects(),
        "started_at": STATE["started_at"],
    }


def build_demo() -> dict:
    """Demo project used for smoke tests / first-run showcase."""
    def pick(cat, logical=None, char_id=None):
        for i in catalog.items(cat):
            if logical and i["logical"] == logical:
                return i
            if char_id and i.get("char_id") == char_id and i["cat"] == "portrait":
                return i
        return None

    bg = pick("background", "71_g10_bottomruins")
    if bg is None:
        bg = (catalog.items("background") or [None])[0]
    siege = pick("portrait", char_id="char_112_siege")
    kalts = pick("portrait", char_id="char_003_kalts")
    if siege is None:
        siege = (catalog.items("portrait") or [None])[0]
    if kalts is None:
        kalts = siege

    def portrait_item(i, key, slot, face=0, scale=1.0, layer=0):
        if not i:
            return None
        return {
            "key": key, "assetId": i["id"], "groupIndex": 0, "faceIndex": face,
            "slot": slot, "x": 0, "y": 0, "scale": scale, "flip": False, "layer": layer,
        }

    def step(sid, bgitem, portraits, dialog, transition="cut"):
        return {
            "id": sid,
            "bg": {"id": bgitem["id"], "display": bgitem.get("display"), "logical": bgitem["logical"]} if bgitem else None,
            "cg": None,
            "portraits": [p for p in portraits if p],
            "dialog": dialog,
            "effects": [],
            "audio": {"bgm": dict(bgm) if bgm else None, "se": []},
            "transition": {"type": transition, "duration": 0.5 if transition != "cut" else 0},
        }

    bgm = None
    for i in catalog.items("bgm"):
        if "act1mainss" in i["logical"]:
            bgm = {"id": i["id"], "display": i["display"], "logical": i["logical"]}
            break

    def rich_spans(text, mapping):
        out = []
        for sub, style in mapping:
            i = text.find(sub)
            if i >= 0:
                out.append({"start": i, "end": i + len(sub), "presetId": "demo", "style": style})
        return out

    t1 = "既然东西吃完了，那就和我说说吧。"
    t2 = "看来你还没有弄清楚自己的处境。"
    t3 = "那些在战后丢了工作、走上歪路的家伙，一向擅长把自己的错都怪在别人和社会的头上。"
    t4 = "所以他们需要一个发泄怒火的对象。"
    gold = {"size": 42, "bold": True, "color": "#f0c46a"}
    warn = {"size": 40, "bold": True, "color": "#e05a5a"}
    p1 = portrait_item(siege, "pt_demo_1", "center", 0, 1.0, 0)
    p2 = portrait_item(siege, "pt_demo_2", "center", 1, 1.0, 0)
    p3 = portrait_item(siege, "pt_demo_3", "center", 2, 1.0, 0)
    left = portrait_item(kalts, "pt_demo_k", "left", 0, 1.0, 0)
    steps = [
        step("demo_s1", bg, [p1], {"speaker": "pt_demo_1", "name": "推进之王", "text": t1, "continuePrev": False, "rich": rich_spans(t1, [("东西吃完了", gold)])}),
        step("demo_s2", bg, [p2], {"speaker": "pt_demo_2", "name": "推进之王", "text": t2, "continuePrev": False, "rich": rich_spans(t2, [("处境", warn)])}, "fade"),
        step("demo_s3", bg, [p3], {"speaker": "pt_demo_3", "name": "推进之王", "text": t3, "continuePrev": False, "rich": rich_spans(t3, [("走上歪路", gold), ("别人和社会", warn)])}),
        step("demo_s4", bg, [p3], {"speaker": "pt_demo_3", "name": "推进之王", "text": t4, "continuePrev": True, "rich": rich_spans(t4, [("发泄怒火", warn)])}),
        step("demo_s5", bg, [p3, left], {"speaker": "pt_demo_k", "name": "凯尔希", "text": "你猜在看到你头上的那对角之后，他们会怎么做？", "continuePrev": False, "rich": []}, "black"),
    ]
    # demo animation / effects
    p2["anim"] = {
        "duration": 1.4,
        "keys": [
            {"t": 0, "x": 0, "y": 0, "scale": 1.0, "alpha": 0},
            {"t": 1, "x": 0, "y": 0, "scale": 1.0, "alpha": 1},
        ],
    }
    steps[2]["bgAnim"] = {
        "duration": 2.0,
        "keys": [
            {"t": 0, "x": 0, "y": 0, "scale": 1.0, "alpha": 1, "ease": "easeOut"},
            {"t": 1, "x": 0, "y": 0, "scale": 1.05, "alpha": 1},
        ],
    }
    steps[2]["effects"] = [{"type": "shake", "duration": 0.45, "intensity": 6}]
    return {
        "version": 1,
        "name": "示例：剧情效果演示",
        "settings": {"stage_width": 1920, "stage_height": 1080},
        "steps": steps,
    }


def rebuild_catalog(game_dir: str) -> dict:
    cat = catalog.load(force=True, game_dir=game_dir)
    with STATE_LOCK:
        STATE["catalog"] = cat
    return cat




def _safe_export_name(name: str, fallback: str) -> str:
    s = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", str(name or "")).strip(" .")
    return (s[:80] or fallback)


def _unique_export_path(outdir: Path, base: str, ext: str, data: bytes) -> Path:
    out = outdir / (base + ext)
    if not out.exists():
        return out
    try:
        if out.stat().st_size == len(data) and out.read_bytes() == data:
            return out
    except OSError:
        pass
    for i in range(2, 1000):
        cand = outdir / f"{base}_{i}{ext}"
        if not cand.exists():
            return cand
    return outdir / f"{base}_{len(data)}{ext}"


class Handler(BaseHTTPRequestHandler):
    server_version = "ArkStory/0.1.9"

    def log_message(self, fmt, *args):
        pass

    # ---------- helpers ----------
    def _send(self, code: int, data: bytes, ctype: str, cache: str | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if cache:
            self.send_header("Cache-Control", cache)
        self.end_headers()
        try:
            self.wfile.write(data)
        except BrokenPipeError:
            pass

    def _json(self, obj, code: int = 200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(code, data, "application/json; charset=utf-8", cache="no-store")

    def _png(self, data: bytes):
        self._send(200, data, "image/png", cache="max-age=86400")

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _read_multipart(self):
        """极简 multipart/form-data 解析：返回 (fields, files)。files=[(filename, bytes)]"""
        ctype = self.headers.get("Content-Type") or ""
        m = re.search(r'boundary=([^;]+)', ctype)
        length = int(self.headers.get("Content-Length") or 0)
        if not m or length <= 0:
            return {}, []
        boundary = m.group(1).strip().strip('"').encode("utf-8")
        raw = self.rfile.read(length)
        fields = {}
        files = []
        for chunk in raw.split(b"--" + boundary):
            chunk = chunk.strip(b"\r\n")
            if not chunk or chunk == b"--":
                continue
            head, sep, body = chunk.partition(b"\r\n\r\n")
            if not sep:
                continue
            text = head.decode("utf-8", "replace")
            name_m = re.search(r'name="([^"]*)"', text)
            file_m = re.search(r'filename="([^"]*)"', text)
            if body.endswith(b"\r\n"):
                body = body[:-2]
            if not name_m:
                continue
            if file_m:
                filename = file_m.group(1)
                if filename:
                    files.append((filename, body))
            else:
                fields[name_m.group(1)] = body.decode("utf-8", "replace")
        return fields, files

    def _query(self):
        parsed = urllib.parse.urlsplit(self.path)
        return parsed.path, urllib.parse.parse_qs(parsed.query, keep_blank_values=True)

    # ---------- routing ----------
    def do_GET(self):
        try:
            path, q = self._query()
            if path.startswith("/api/"):
                return self._api_get(path, q)
            return self._static(path, q)
        except BrokenPipeError:
            pass
        except Exception as e:
            traceback.print_exc()
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    def do_POST(self):
        try:
            path, q = self._query()
            if not path.startswith("/api/"):
                return self._json({"error": "not found"}, 404)
            return self._api_post(path, q)
        except Exception as e:
            traceback.print_exc()
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    def do_PUT(self):
        try:
            path, q = self._query()
            if not (path.startswith("/api/export/video/") or path.startswith("/api/export/audio/")
                    or path.startswith("/api/export/chunk/")):
                return self._json({"error": "not found"}, 404)
            export_id = path.rsplit("/", 1)[-1]
            if not EXPORT_ID_RE.match(export_id):
                return self._json({"error": "bad export id"}, 400)
            d = config.EXPORTS_DIR / export_id
            if not d.is_dir():
                return self._json({"error": "export session not found"}, 404)
            if path.startswith("/api/export/chunk/"):
                try:
                    offset = int(self.headers.get("X-Offset") or 0)
                except ValueError:
                    offset = 0
                target = d / "video.mp4"
                written = self._read_to_file_at(target, offset)
                return self._json({"ok": True, "bytes": written, "offset": offset})
            filename = "video.mp4" if "/video/" in path else "audio.wav"
            target = d / filename
            written = self._read_to_file(target)
            return self._json({"ok": True, "bytes": written})
        except Exception as e:
            traceback.print_exc()
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    def _read_to_file(self, target: Path) -> int:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            raise ValueError("empty body")
        tmp = target.with_suffix(target.suffix + ".part")
        remaining = length
        with open(tmp, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(1 << 20, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        tmp.replace(target)
        return length - remaining

    def _read_to_file_at(self, target: Path, offset: int) -> int:
        """把请求体写到目标文件的指定偏移；用于浏览器边编码边上传 MP4 分块。"""
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            raise ValueError("empty body")
        if offset < 0:
            raise ValueError("bad offset")
        mode = "r+b" if target.exists() else "wb"
        remaining = length
        with open(target, mode) as f:
            f.seek(offset)
            while remaining > 0:
                chunk = self.rfile.read(min(1 << 20, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        return length - remaining

    def _static(self, path: str, q: dict | None = None):
        if path in ("", "/"):
            path = "/index.html"
        rel = urllib.parse.unquote(path.lstrip("/"))
        target = (config.WEB_DIR / rel).resolve()
        if not str(target).startswith(str(config.WEB_DIR.resolve())) or not target.is_file():
            return self._send(404, b"not found", "text/plain")
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        suffix = target.suffix.lower()
        # 引用到的资源统一加 ?v=<mtime>，保证改完前端代码后浏览器/WebView 一定拿到新文件。
        try:
            if suffix == ".html":
                text = data.decode("utf-8")
                text = _HTML_ASSET_RE.sub(
                    lambda m: f'{m.group("attr")}="{_stamp_url(m.group("url"), target)}"', text
                )
                data = text.encode("utf-8")
            elif suffix in (".js", ".mjs"):
                text = data.decode("utf-8")
                text = _JS_IMPORT_RE.sub(
                    lambda m: f'{m.group("pre")}{m.group("q")}'
                              f'{_stamp_url(m.group("url"), target)}{m.group("q")}',
                    text,
                )
                data = text.encode("utf-8")
            elif suffix == ".css":
                text = data.decode("utf-8")
                text = _CSS_URL_RE.sub(
                    lambda m: f'url({m.group("q")}{_stamp_url(m.group("url"), target)}{m.group("q")})',
                    text,
                )
                data = text.encode("utf-8")
        except UnicodeDecodeError:
            pass
        cache = _STATIC_CACHE_IMMUTABLE if (q or {}).get("v") else _STATIC_CACHE_NONE
        self._send(200, data, ctype, cache=cache)

    def _api_get(self, path: str, q: dict):
        if path == "/api/state":
            return self._json(state_payload())

        if path == "/api/catalog":
            cat = (q.get("cat") or [None])[0]
            query = (q.get("q") or [""])[0].strip().lower()
            items = [_tagged_item(i) for i in catalog.items(cat)]
            if query:
                items = [
                    i for i in items
                    if query in (i.get("display") or "").lower()
                    or query in (i.get("logical") or "").lower()
                    or query in (i.get("operator") or "").lower()
                    or query in (i.get("search") or "").lower()
                    or query in " ".join(i.get("tags") or []).lower()
                ]
            return self._json({"items": items, "count": len(items)})

        if path == "/api/names":
            with STATE_LOCK:
                nm = STATE["names"] or {}
            return self._json({
                "operators": nm.get("operators") or {},
                "skins": nm.get("skins") or {},
                "chapters": nm.get("chapters") or {},
                "stories": nm.get("stories") or {},
            })

        if path.startswith("/api/thumb/"):
            cid = path.rsplit("/", 1)[-1]
            item = catalog.get(cid)
            if not item:
                tpath = custom.thumb_path(cid)
                if tpath:
                    return self._png(tpath.read_bytes())
                return self._json({"error": "asset not found"}, 404)
            if item.get("online"):
                try:
                    return self._png(online.thumb_bytes(item))
                except Exception:
                    return self._json({"error": "在线缩略图获取失败", "online": item.get("online")}, 502)
            return self._png(extract.thumb(item))

        if path.startswith("/api/full/"):
            cid = path.rsplit("/", 1)[-1]
            item = catalog.get(cid)
            if not item:
                citem = custom.get(cid)
                cpath = custom.file_path(cid)
                if citem and cpath:
                    return self._send(200, cpath.read_bytes(), citem.get("mime") or "application/octet-stream",
                                      cache="max-age=86400")
                return self._json({"error": "asset not found"}, 404)
            if item.get("online"):
                try:
                    return self._png(online.full_bytes(item))
                except Exception:
                    return self._json({"error": "在线素材获取失败", "online": item.get("online")}, 502)
            return self._png(extract.full(item))

        if path.startswith("/api/tex/"):
            item = catalog.get(path.rsplit("/", 1)[-1])
            if not item:
                return self._json({"error": "asset not found"}, 404)
            tex = (q.get("name") or [""])[0]
            alpha = (q.get("alpha") or [None])[0]
            if not tex:
                return self._json({"error": "name required"}, 400)
            maxw = (q.get("max") or [None])[0]
            max_width = int(maxw) if maxw and str(maxw).isdigit() else None
            return self._png(extract.part(item, tex, alpha, max_width=max_width))

        if path.startswith("/api/portrait/"):
            cid = path.rsplit("/", 1)[-1]
            item = catalog.get(cid)
            if not item:
                pdata = custom.portrait_data(cid)
                if pdata:
                    return self._json(pdata)
                return self._json({"error": "asset not found"}, 404)
            data = extract.portrait_data(item)
            emo = _load_portrait_emotions().get(item.get("logical")) or _load_portrait_emotions().get(cid)
            if emo:
                data["emotions"] = emo
            return self._json(data)

        if path.startswith("/api/charparts/"):
            item = catalog.get(path.rsplit("/", 1)[-1])
            if not item:
                return self._json({"error": "asset not found"}, 404)
            data = extract.char_parts(item)
            with STATE_LOCK:
                nm = STATE["names"] or {}
            skins = nm.get("skins") or {}
            char_id = item.get("char_id", "")
            for p in data["parts"]:
                tex = p.get("texture", "")
                if item["cat"] == "skin":
                    suffix = tex[len(char_id):].lstrip("_") if char_id and tex.startswith(char_id) else ""
                    if suffix and (suffix[0].isdigit() or suffix[0] == "+"):
                        sid = f"{char_id}#{suffix}"
                    elif suffix:
                        sid = f"{char_id}@{suffix}"
                    else:
                        sid = tex
                    info = skins.get(sid) or skins.get(tex) or {}
                    name = info.get("name") if isinstance(info, dict) else None
                    p["skin_id"] = sid
                    p["label"] = name or tex
                else:
                    m = re.search(r"_(\d+)(\+)?$", tex)
                    p["label"] = f"立绘 {m.group(1)}" + ("（含背景）" if m and m.group(2) else "") if m else tex
            return self._json(data)

        if path.startswith("/api/ui/"):
            name = urllib.parse.unquote(path[len("/api/ui/"):])
            try:
                data = ui_assets.png_bytes_for(name, "sprite")
            except KeyError:
                try:
                    data = ui_assets.png_bytes_for(name, "texture")
                except KeyError:
                    return self._json({"error": f"ui asset not found: {name}"}, 404)
            return self._png(data)

        if path.startswith("/api/export/file/"):
            export_id = path.rsplit("/", 1)[-1]
            if not EXPORT_ID_RE.match(export_id):
                return self._json({"error": "bad export id"}, 400)
            d = config.EXPORTS_DIR / export_id
            out = d / "output.mp4"
            if not out.exists():
                return self._json({"error": "export not ready"}, 404)
            name = "ArkStory-export.mp4"
            try:
                meta = json.loads((d / "project.json").read_text(encoding="utf-8"))
                safe = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(meta.get("name") or "")).strip()[:60]
                if safe:
                    name = f"{safe}.mp4"
            except Exception:
                pass
            data = out.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", f'attachment; filename="{name.encode("ascii", "ignore").decode() or "export.mp4"}"')
            self.end_headers()
            try:
                self.wfile.write(data)
            except BrokenPipeError:
                pass
            return

        if path == "/api/exports":
            rows = []
            for d in sorted(config.EXPORTS_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True) if config.EXPORTS_DIR.exists() else []:
                out = d / "output.mp4"
                if not out.exists():
                    continue
                name = d.name
                try:
                    meta = json.loads((d / "project.json").read_text(encoding="utf-8"))
                    name = meta.get("name") or name
                except Exception:
                    pass
                rows.append({"id": d.name, "name": name, "size": out.stat().st_size,
                             "mtime": int(out.stat().st_mtime), "url": f"/api/export/file/{d.name}"})
            return self._json({"exports": rows})

        if path.startswith("/api/audiofile/"):
            rest = path[len("/api/audiofile/"):]
            item_id, _, clip = rest.partition("/")
            item = catalog.get(item_id)
            clip = urllib.parse.unquote(clip)
            if not item:
                got = custom.audio_file(item_id)
                if got and clip:
                    return self._send(200, got[0], got[1], cache="max-age=86400")
                return self._json({"error": "audio not found"}, 404)
            if not clip:
                return self._json({"error": "audio not found"}, 404)
            data = extract.audio_wav(item, clip)
            return self._send(200, data, "audio/wav", cache="max-age=86400")

        if path.startswith("/api/audio/"):
            aid = path[len("/api/audio/"):]
            item = catalog.get(aid)
            if not item:
                ainfo = custom.audio_info(aid)
                if ainfo:
                    return self._json(ainfo)
                return self._json({"error": "audio asset not found"}, 404)
            data = extract.audio_info(item)
            for clip in data.get("clips") or []:
                _, centry = _match_audio_tag(item.get("cat"), clip.get("name"))
                if centry:
                    clip["tags"] = centry.get("tags") or []
                    clip["search"] = centry.get("search") or ""
            return self._json(data)

        if path == "/api/custom":
            return self._json({"items": custom.items()})

        if path.startswith("/api/custom/file/"):
            cid = path.rsplit("/", 1)[-1]
            cpath = custom.file_path(cid)
            citem = custom.get(cid)
            if not cpath or not citem:
                return self._json({"error": "custom asset not found"}, 404)
            return self._send(200, cpath.read_bytes(), citem.get("mime") or "application/octet-stream",
                              cache="max-age=86400")

        if path.startswith("/api/custom/thumb/"):
            cid = path.rsplit("/", 1)[-1]
            tpath = custom.thumb_path(cid)
            if not tpath:
                return self._json({"error": "custom thumb not found"}, 404)
            return self._png(tpath.read_bytes())

        if path == "/api/demo":
            return self._json(build_demo())

        if path == "/api/projects":
            return self._json({"projects": project.list_projects()})

        if path.startswith("/api/project/"):
            name = urllib.parse.unquote(path[len("/api/project/"):])
            data = project.load_project(name)
            if data is None:
                return self._json({"error": "not found"}, 404)
            return self._json(data)

        return self._json({"error": "unknown api"}, 404)

    def _api_post(self, path: str, q: dict):
        if path == "/api/custom/upload":
            fields, files = self._read_multipart()
            cat = (fields.get("cat") or "").strip()
            if not files:
                return self._json({"error": "没有收到文件"}, 400)
            saved = []
            errors = []
            for fname, fdata in files:
                try:
                    saved.append(custom.add(cat, fname, fdata))
                except Exception as e:
                    errors.append(f"{fname}: {e}")
            if not saved and errors:
                return self._json({"error": "；".join(errors[:3])}, 400)
            return self._json({"items": saved, "errors": errors})

        if path == "/api/custom/meta":
            body = self._read_json_body()
            it = custom.update_meta(str(body.get("id") or ""), body.get("length"), body.get("stage"))
            return self._json({"ok": bool(it), "item": it})

        if path == "/api/custom/delete":
            body = self._read_json_body()
            ok = custom.remove(str(body.get("id") or ""))
            return self._json({"ok": ok})

        if path == "/api/clientlog":
            body = self._read_json_body()
            try:
                logfile = config.CACHE_DIR / "clientlog.txt"
                line = json.dumps(body, ensure_ascii=False)
                with open(logfile, "a", encoding="utf-8") as f:
                    f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")
                # 防止长期使用把诊断日志写爆
                try:
                    if logfile.stat().st_size > 256 * 1024:
                        lines = logfile.read_text(encoding="utf-8").splitlines()[-200:]
                        logfile.write_text("\n".join(lines) + "\n", encoding="utf-8")
                except OSError:
                    pass
            except Exception:
                pass
            return self._json({"ok": True})

        if path == "/api/config":
            body = self._read_json_body()
            with STATE_LOCK:
                cfg = STATE["config"] or config.load_config()
            if "game_dir" in body:
                gd = body["game_dir"]
                if gd and not config.validate_game_dir(gd):
                    return self._json({"error": "无效的游戏目录（找不到 Arknights_Data/StreamingAssets/AB/Windows）"}, 400)
                cfg["game_dir"] = gd
            if "settings" in body and isinstance(body["settings"], dict):
                cfg.setdefault("settings", {}).update(body["settings"])
            config.save_config(cfg)
            with STATE_LOCK:
                STATE["config"] = cfg
            if body.get("reindex") and cfg.get("game_dir"):
                rebuild_catalog(cfg["game_dir"])
            return self._json(state_payload())

        if path == "/api/reindex":
            with STATE_LOCK:
                cfg = STATE["config"] or config.load_config()
            gd = cfg.get("game_dir", "")
            if not config.validate_game_dir(gd):
                return self._json({"error": "游戏目录未设置或无效"}, 400)
            rebuild_catalog(gd)
            return self._json(state_payload())

        if path == "/api/rename":
            body = self._read_json_body()
            cat = str(body.get("cat") or "").strip()
            logical = str(body.get("logical") or "").strip()
            name = str(body.get("name") or "").strip()
            if not cat or not logical:
                return self._json({"error": "cat/logical required"}, 400)
            catalog.set_override(cat, logical, name)
            with STATE_LOCK:
                cfg = STATE["config"] or config.load_config()
            gd = cfg.get("game_dir", "")
            item = None
            if config.validate_game_dir(gd):
                data = catalog.load(force=True, game_dir=gd)
                with STATE_LOCK:
                    STATE["catalog"] = data
                item = next((i for i in data.get("items") or [] if i["cat"] == cat and i["logical"] == logical), None)
            return self._json({"ok": True, "item": item})

        if path == "/api/import-ir":
            body = self._read_json_body()
            with STATE_LOCK:
                cat = STATE["catalog"] or {}
                nm = STATE["names"] or {}
            raw = body.get("data", body)
            name = str(body.get("name") or "").strip() or ("插件导入-" + time.strftime("%m%d-%H%M"))
            try:
                result = importer.convert(raw, cat, nm, project_name=name)
            except Exception as e:
                return self._json({"error": f"导入失败：{e}"}, 400)
            saved_info = {}
            if body.get("save", True):
                try:
                    saved = project.save_project(name, result["project"])
                    result["project"]["name"] = saved["name"]
                    name = saved["name"]
                    saved_info = {"saved": True, "mtime": saved["mtime"]}
                except Exception as e:
                    saved_info = {"saved": False, "saveError": str(e)}
            return self._json({"ok": True, "name": name, **saved_info, **result})

        if path == "/api/portrait/export":
            body = self._read_json_body()
            ids = body.get("ids") or []
            if not isinstance(ids, list) or not ids:
                return self._json({"error": "缺少立绘 id 列表"}, 400)
            items = []
            for cid in ids:
                it = catalog.get(str(cid))
                if it and it.get("cat") == "portrait":
                    items.append(it)
            if not items:
                return self._json({"error": "没有可导出的剧情立绘"}, 404)
            raw_dir = str(body.get("dir") or "").strip()
            if raw_dir:
                outdir = Path(raw_dir).expanduser()
                if not outdir.is_absolute():
                    outdir = config.APP_DIR / outdir
            else:
                outdir = Path.home() / "Pictures" / "ArkStory导出"
            try:
                outdir.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                return self._json({"error": f"无法创建文件夹：{e}"}, 400)
            root_name = str(body.get("root") or "").strip() or (items[0].get("logical") or items[0]["id"])
            try:
                res = portrait_export.export_portrait_items(items, outdir, root_name)
            except Exception as e:
                return self._json({"error": f"导出失败：{e}"}, 500)
            return self._json({"ok": True, "root": res["dir"], "dir": res["dir"],
                               "files": res["files"], "bundles": res["bundles"], "size": 0})

        if path == "/api/asset/export":
            body = self._read_json_body()
            cid = str(body.get("id") or "").strip()
            if not cid:
                return self._json({"error": "缺少素材 id"}, 400)
            raw_dir = str(body.get("dir") or "").strip()
            if raw_dir:
                outdir = Path(raw_dir).expanduser()
                if not outdir.is_absolute():
                    outdir = config.APP_DIR / outdir
            else:
                outdir = Path.home() / "Pictures" / "ArkStory导出"
            try:
                outdir.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                return self._json({"error": f"无法创建文件夹：{e}"}, 400)
            item = catalog.get(cid)
            citem = None if item else custom.get(cid)
            if item:
                try:
                    data = online.full_bytes(item) if item.get("online") else extract.full(item)
                except Exception as e:
                    return self._json({"error": f"导出失败：{e}"}, 500)
                base = _safe_export_name(item.get("display") or item.get("logical"), cid)
                ext = ".png"
            elif citem:
                fp = custom.file_path(cid)
                if not fp or not Path(fp).exists():
                    return self._json({"error": "自定义素材文件缺失"}, 404)
                data = Path(fp).read_bytes()
                base = _safe_export_name(citem.get("name") or cid, cid)
                ext = Path(fp).suffix or ".png"
            else:
                return self._json({"error": "素材不存在"}, 404)
            out = _unique_export_path(outdir, base, ext, data)
            try:
                out.write_bytes(data)
            except Exception as e:
                return self._json({"error": f"写入失败：{e}"}, 500)
            return self._json({"ok": True, "file": str(out), "dir": str(outdir), "size": len(data)})

        if path == "/api/pick-folder":
            exe = sys.executable
            if exe.lower().endswith("pythonw.exe"):
                exe = exe[: -len("pythonw.exe")] + "python.exe"
            script = (
                "import tkinter as tk\n"
                "from tkinter import filedialog\n"
                "root = tk.Tk()\n"
                "root.withdraw()\n"
                "root.attributes('-topmost', True)\n"
                "root.update()\n"
                "p = filedialog.askdirectory(parent=root, title='选择导出文件夹')\n"
                "root.destroy()\n"
                "print(p or '', flush=True)\n"
            )
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            try:
                proc = subprocess.run([exe, "-X", "utf8", "-c", script], capture_output=True,
                                      text=True, timeout=600, creationflags=flags)
            except Exception as e:
                return self._json({"error": f"无法打开文件夹选择框：{e}"}, 500)
            lines = [ln.strip() for ln in (proc.stdout or "").splitlines() if ln.strip()]
            chosen = lines[-1] if lines else ""
            if not chosen and proc.returncode != 0:
                return self._json({"error": "文件夹选择框不可用", "detail": (proc.stderr or "")[-500:]}, 500)
            return self._json({"ok": True, "dir": chosen, "cancelled": not chosen})

        if path == "/api/open-folder":
            body = self._read_json_body()
            d = Path(str(body.get("dir") or "")).expanduser()
            if not d.is_dir():
                return self._json({"error": "文件夹不存在"}, 404)
            try:
                os.startfile(str(d))  # noqa: S606
            except Exception as e:
                return self._json({"error": f"打开失败：{e}"}, 500)
            return self._json({"ok": True})

        if path.startswith("/api/export/play/") or path.startswith("/api/export/reveal/"):
            want_play = path.startswith("/api/export/play/")
            export_id = path.rsplit("/", 1)[-1]
            if not EXPORT_ID_RE.match(export_id):
                return self._json({"error": "bad export id"}, 400)
            out = config.EXPORTS_DIR / export_id / "output.mp4"
            if not out.exists():
                return self._json({"error": "导出文件不存在（可能已被清理）"}, 404)
            try:
                if want_play:
                    os.startfile(str(out))  # noqa: S606
                else:
                    subprocess.Popen(f'explorer /select,"{out}"')
            except Exception as e:
                return self._json({"error": f"打开失败：{e}"}, 500)
            return self._json({"ok": True, "file": str(out)})

        if path == "/api/export/begin":
            body = self._read_json_body()
            export_id = uuid.uuid4().hex[:12]
            d = config.EXPORTS_DIR / export_id
            d.mkdir(parents=True, exist_ok=True)
            (d / "project.json").write_text(
                json.dumps(body.get("project") or {}, ensure_ascii=False), encoding="utf-8")
            (d / "settings.json").write_text(
                json.dumps(body.get("settings") or {}, ensure_ascii=False), encoding="utf-8")
            return self._json({"id": export_id, "dir": str(d)})

        if path.startswith("/api/export/finish/"):
            export_id = path[len("/api/export/finish/"):]
            if not EXPORT_ID_RE.match(export_id):
                return self._json({"error": "bad export id"}, 400)
            d = config.EXPORTS_DIR / export_id
            video = d / "video.mp4"
            audio = d / "audio.wav"
            if not video.exists() or video.stat().st_size <= 0:
                return self._json({"error": "视频数据缺失，请重新导出"}, 400)
            out = d / "output.mp4"
            if audio.exists() and audio.stat().st_size > 44:
                ok, err = exporter.mux(video, audio, out)
                if not ok:
                    return self._json({"error": "ffmpeg 合并失败：" + err}, 500)
            else:
                shutil.copyfile(video, out)
            # 按导出设置里的目标码率重编码（浏览器 WebCodecs 的 bitrate 不稳定，
            # 由服务端 ffmpeg 统一到目标码率；源已达标则跳过）
            target_mbps = 0.0
            encode_mode = "fast"
            try:
                st = json.loads((d / "settings.json").read_text(encoding="utf-8"))
                target_mbps = float(st.get("bitrateMbps") or 0)
                encode_mode = str(st.get("encodeMode") or "fast")
            except Exception:
                target_mbps = 0.0
            if target_mbps > 0 and encode_mode in ("vbr", "cbr"):
                tmp = d / "output_reencode.mp4"
                try:
                    if encode_mode == "vbr":
                        ok, err = exporter.reencode_vbr(out, tmp, target_mbps)
                    else:
                        ok, err = exporter.reencode(out, tmp, target_mbps)
                    if ok:
                        tmp.replace(out)
                    else:
                        try:
                            tmp.unlink()
                        except OSError:
                            pass
                except Exception:
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
            info = exporter.probe_video(out)
            return self._json({"ok": True, "id": export_id, "url": f"/api/export/file/{export_id}",
                               "file": str(out), "size": out.stat().st_size, **info})

        if path == "/api/export/merge":
            body = self._read_json_body()
            ids = [str(x) for x in (body.get("ids") or [])]
            if len(ids) < 1 or len(ids) > 200:
                return self._json({"error": "分段列表无效"}, 400)
            parts = []
            for sid in ids:
                if not EXPORT_ID_RE.match(sid):
                    return self._json({"error": "bad export id"}, 400)
                seg_out = config.EXPORTS_DIR / sid / "output.mp4"
                if not seg_out.is_file() or seg_out.stat().st_size <= 0:
                    return self._json({"error": f"分段 {sid} 缺少成品"}, 400)
                parts.append(seg_out)
            final_id = uuid.uuid4().hex[:12]
            d = config.EXPORTS_DIR / final_id
            d.mkdir(parents=True, exist_ok=True)
            first_dir = config.EXPORTS_DIR / ids[0]
            for name in ("project.json", "settings.json"):
                src = first_dir / name
                if src.is_file():
                    try:
                        shutil.copyfile(src, d / name)
                    except OSError:
                        pass
            out = d / "output.mp4"
            ok, err = exporter.concat_segments(parts, out)
            if not ok:
                return self._json({"error": "分段合并失败：" + err}, 500)
            info = exporter.probe_video(out)
            if body.get("cleanup"):
                for sid in ids:
                    try:
                        shutil.rmtree(config.EXPORTS_DIR / sid)
                    except OSError:
                        pass
            return self._json({"ok": True, "id": final_id, "url": f"/api/export/file/{final_id}",
                               "file": str(out), "size": out.stat().st_size, **info})

        if path == "/api/rebuild-names":
            nm = names.load_names(force=True)
            with STATE_LOCK:
                STATE["names"] = nm
            return self._json(state_payload())

        if path.startswith("/api/project/"):
            name = urllib.parse.unquote(path[len("/api/project/"):])
            body = self._read_json_body()
            result = project.save_project(name, body)
            return self._json({"ok": True, **result})

        if path.startswith("/api/project-delete/"):
            name = urllib.parse.unquote(path[len("/api/project-delete/"):])
            return self._json({"ok": project.delete_project(name)})

        return self._json({"error": "unknown api"}, 404)


def main():
    port = int(os.environ.get("ARKSTORY_PORT", "8737"))
    init_state()
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"\n  ArkStory editor running:  http://127.0.0.1:{port}\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
