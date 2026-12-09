"""Desktop launcher: run the local server and open it in a native window (pywebview),
falling back to an Edge app window if WebView2/pythonnet is unavailable."""
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import server as srv  # noqa: E402

URL = "http://127.0.0.1:8737/"
# 每次启动换一个文档 URL，避免 WebView2 复用旧页面/旧前端资源（改代码后不生效的元凶）。
OPEN_URL = f"{URL}?v={int(time.time())}"
EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
]


def _log(msg: str):
    """pythonw.exe 下没有 stdout，直接 print 会抛异常并让程序静默退出。"""
    try:
        print(msg, flush=True)
    except Exception:
        pass


def wait_server(timeout=30.0):
    start = time.time()
    while time.time() - start < timeout:
        try:
            with urllib.request.urlopen(URL + "api/state", timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def open_browser_fallback():
    edge = next((p for p in EDGE_CANDIDATES if os.path.exists(p)), None)
    try:
        if edge:
            subprocess.Popen([edge, f"--app={OPEN_URL}", "--window-size=1600,1000"])
            _log("Fallback: opened Edge app window")
        else:
            import webbrowser
            webbrowser.open(OPEN_URL)
            _log("Fallback: opened default browser")
    except Exception as e:
        _log(f"Fallback failed: {type(e).__name__}: {e}")
        return
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


def main():
    threading.Thread(target=srv.main, daemon=True).start()
    if not wait_server():
        _log("Server failed to start")
        return 1
    try:
        import webview
        webview.create_window(
            "ArkStory · 明日方舟剧情还原编辑器",
            OPEN_URL,
            width=1600,
            height=1000,
            min_size=(1200, 760),
        )
        webview.start()
        return 0
    except Exception as e:
        _log(f"pywebview unavailable: {type(e).__name__}: {e}")
        open_browser_fallback()
        return 0


if __name__ == "__main__":
    sys.exit(main())
