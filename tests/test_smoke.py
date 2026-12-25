#!/usr/bin/env python3
"""Smoke tests for Space Qwen 2027 server.

Imports server.py as a module, points its data dir at a temp directory,
serves on an ephemeral port, and exercises the API + static serving.

Run:  python -m unittest discover -s tests -v
"""
import importlib.util
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER_PY = os.path.join(ROOT, "server.py")
STATIC_DIR = os.path.join(ROOT, "static")


def _load_server_module():
    spec = importlib.util.spec_from_file_location("sq_server", SERVER_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ServerFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="sq2027-test-")
        cls.mod = _load_server_module()
        # redirect persistence into the temp dir
        cls.mod.DATA_DIR = cls.tmp.name
        cls.mod.SAVE_PATH = os.path.join(cls.tmp.name, "save.json")
        cls.mod.STATIC_DIR = STATIC_DIR
        cls.mod.ensure_data_dir()

        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), cls.mod.Handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:%d" % cls.port

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)
        cls.tmp.cleanup()

    # ---------- helpers ----------
    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=5) as r:
            return r.status, r.headers.get("Content-Type", ""), r.read()

    def post_json(self, path, obj):
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(obj).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, json.loads(r.read().decode("utf-8"))


class TestHealth(ServerFixture):
    def test_health(self):
        status, ctype, body = self.get("/health")
        self.assertEqual(status, 200)
        self.assertIn("application/json", ctype)
        self.assertEqual(json.loads(body), {"status": "ok"})


class TestNewSave(ServerFixture):
    def test_new_returns_save(self):
        status, save = self.post_json("/api/new", {"name": "Test Commander"})
        self.assertEqual(status, 200)
        self.assertIsInstance(save, dict)
        self.assertEqual(save["commander"], "Test Commander")
        self.assertIn("seed", save["game"])
        self.assertTrue(save["game"]["fresh"])
        # persisted to disk
        self.assertTrue(os.path.isfile(self.mod.SAVE_PATH))

    def test_new_default_name(self):
        status, save = self.post_json("/api/new", {"name": "  "})
        self.assertEqual(status, 200)
        self.assertEqual(save["commander"], "Commander")


class TestSaveRoundtrip(ServerFixture):
    def test_save_state_roundtrip(self):
        payload = {"commander": "Roundtrip", "credits": 4242, "nested": {"a": [1, 2, 3]}}
        status, resp = self.post_json("/api/save", {"save": payload})
        self.assertEqual(status, 200)
        self.assertTrue(resp.get("ok"))

        status, ctype, body = self.get("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), payload)

    def test_save_rejects_bad_payload(self):
        req = urllib.request.Request(
            self.base + "/api/save",
            data=json.dumps({"nope": 1}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(ctx.exception.code, 400)


class TestStaticServing(ServerFixture):
    def test_index_served_at_root(self):
        status, ctype, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", ctype)
        text = body.decode("utf-8")
        self.assertIn("SPACE", text)
        # script order matters: three -> data -> scene3d -> game
        i_three = text.find("js/three.min.js")
        i_data = text.find("js/data.js")
        i_scene = text.find("js/scene3d.js")
        i_game = text.find("js/game.js")
        self.assertTrue(0 < i_three < i_data < i_scene < i_game,
                        "script tags must load in order three,data,scene3d,game")

    def test_game_js_served(self):
        status, ctype, body = self.get("/js/game.js")
        self.assertEqual(status, 200)
        self.assertIn("javascript", ctype)
        self.assertGreater(len(body), 1000)

    def test_all_assets_served(self):
        for path in ("/css/style.css", "/js/three.min.js", "/js/data.js", "/js/scene3d.js"):
            status, _, body = self.get(path)
            self.assertEqual(status, 200, path)
            self.assertGreater(len(body), 0, path)

    def test_traversal_blocked(self):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(self.base + "/../server.py", timeout=5)
        self.assertIn(ctx.exception.code, (403, 404))


if __name__ == "__main__":
    unittest.main(verbosity=2)