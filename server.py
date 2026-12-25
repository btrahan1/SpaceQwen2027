#!/usr/bin/env python3
"""Space Qwen 2027 - thin persistence server.

Python 3.11 stdlib only. Serves static/ and a tiny JSON API:
  GET  /health          -> {"status":"ok"}
  GET  /api/state       -> saved game state or null
  POST /api/save        -> {"save": <full state>}  (atomic write)
  POST /api/new         -> {"name": <commander>}   (fresh save)

Run:  python server.py   (port 5500)
"""
import json
import os
import re
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(ROOT, "static")
DATA_DIR = os.path.join(ROOT, "data")
SAVE_PATH = os.path.join(DATA_DIR, "save.json")
PORT = 5500

_lock = threading.Lock()

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
}


def ensure_data_dir():
    os.makedirs(DATA_DIR, exist_ok=True)


def load_state():
    try:
        with open(SAVE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save_state_atomic(state):
    ensure_data_dir()
    fd, tmp_path = tempfile.mkstemp(prefix="save", suffix=".tmp", dir=DATA_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, SAVE_PATH)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def make_fresh_save(name):
    name = (name or "").strip()[:32] or "Commander"
    return {
        "version": 1,
        "commander": name,
        "created": time.time(),
        "game": {
            "seed": int.from_bytes(os.urandom(4), "big"),
            "fresh": True,
        },
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "SpaceQwen2027/1.0"

    # ---------- helpers ----------
    def _send_json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, code, msg):
        self._send_json({"error": msg}, code)

    def _read_body(self, limit=8 * 1024 * 1024):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return None
        if length > limit:
            return None
        return self.rfile.read(length)

    # ---------- GET ----------
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send_json({"status": "ok"})
            return
        if path == "/api/state":
            with _lock:
                state = load_state()
            self._send_json(state if state is not None else None)
            return
        self._serve_static(path)

    # ---------- POST ----------
    def do_POST(self):
        path = self.path.split("?", 1)[0]
        raw = self._read_body()
        if raw is None:
            self._send_error_json(400, "bad or missing body")
            return
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send_error_json(400, "invalid JSON")
            return

        if path == "/api/save":
            if not isinstance(payload, dict) or "save" not in payload:
                self._send_error_json(400, "expected {save: ...}")
                return
            with _lock:
                try:
                    save_state_atomic(payload["save"])
                except OSError as e:
                    self._send_error_json(500, "write failed: %s" % e)
                    return
            self._send_json({"ok": True})
            return

        if path == "/api/new":
            name = payload.get("name", "") if isinstance(payload, dict) else ""
            if not isinstance(name, str):
                self._send_error_json(400, "name must be a string")
                return
            state = make_fresh_save(name)
            with _lock:
                try:
                    save_state_atomic(state)
                except OSError as e:
                    self._send_error_json(500, "write failed: %s" % e)
                    return
            self._send_json(state)
            return

        self._send_error_json(404, "not found")

    # ---------- static ----------
    def _serve_static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        # normalize + prevent traversal
        path = os.path.normpath(path).replace("\\", "/")
        if not path.startswith("/") or ".." in path.split("/"):
            self._send_error_json(403, "forbidden")
            return
        rel = path.lstrip("/")
        full = os.path.normpath(os.path.join(STATIC_DIR, rel))
        if not full.startswith(STATIC_DIR):
            self._send_error_json(403, "forbidden")
            return
        if not os.path.isfile(full):
            self._send_error_json(404, "not found")
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = CONTENT_TYPES.get(ext, "application/octet-stream")
        try:
            with open(full, "rb") as f:
                body = f.read()
        except OSError:
            self._send_error_json(500, "read failed")
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        if sys.stderr is not None:  # pythonw-safe
            sys.stderr.write("[server] %s %s\n" % (self.address_string(), fmt % args))


def main():
    ensure_data_dir()
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    if sys.stdout is not None:  # pythonw-safe: stdout is None without a console
        print("Space Qwen 2027 server on http://localhost:%d" % PORT)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()