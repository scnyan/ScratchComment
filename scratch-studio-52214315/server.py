"""Serve the campaign site and separate comment feeds for each event."""

import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from event_data import EVENTS
from metrics import Feed
from storage import Store, avatar_id, etag

WEB = Path(__file__).with_name("web")
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/opening.js": ("opening.js", "text/javascript; charset=utf-8"),
    "/media/weekly-cast.json": ("media/weekly-cast.json", "application/json; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{f"/media/{name}.webp": (f"media/{name}.webp", "image/webp") for name in (
        "kaso-studio", "ruru-studio", "campaign",
        *(f"{group}-weekly-{index}" for group in ("kaso", "ruru") for index in range(5))
    )},
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, data, mime, status=200, cache="no-store", validate=False):
        tag = etag(data) if validate else None
        if tag and self.headers.get("If-None-Match") == tag:
            data = b""
            status = 304
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        if tag:
            self.send_header("ETag", tag)
        if status != 304:
            self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def json(self, value, status=200):
        self.reply(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(),
                   "application/json; charset=utf-8", status)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            url = urlsplit(self.path)
            key = parse_qs(url.query).get("event", ["trial"])[0]
            feed = self.server.feeds.get(key)
            ident = avatar_id(url.path)
            if url.path in self.server.files:
                data, mime = self.server.files[url.path]
                cache = "public, max-age=86400" if url.path.startswith("/media/") else "no-cache"
                self.reply(data, mime, cache=cache, validate=True)
            elif url.path == "/healthz":
                self.json({"status": "ok"})
            elif url.path == "/api/live" and feed:
                self.json(feed.snapshot())
            elif url.path == "/api/stream" and feed and self.command == "GET":
                self.stream(feed)
            elif ident:
                self.avatar(ident)
            else:
                self.json({"message": "ページがありません"}, 404)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def avatar(self, ident):
        known = any(entry["id"] == ident for feed in self.server.feeds.values()
                    for kind in ("posts", "received") for entry in feed.snapshot()["today"][kind])
        if known:
            item = self.server.store.avatar(ident)
            if item:
                data = item[1]
                self.reply(data, item[0], cache="public, max-age=86400, stale-while-revalidate=86400", validate=True)
                return
        self.reply(b"", "text/plain", status=404, cache="public, max-age=120")

    def stream(self, feed):
        self.connection.settimeout(20)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        previous = None
        end = time.monotonic() + 180
        while time.monotonic() < end:
            packet = feed.snapshot()
            next_id = packet["revision"]
            if next_id != previous:
                data = json.dumps(packet, ensure_ascii=False, separators=(",", ":"))
                self.wfile.write(f"event: metrics\ndata: {data}\n\n".encode())
                previous = next_id
            else:
                self.wfile.write(b": heartbeat\n\n")
            self.wfile.flush()
            if packet["finished"] or not packet["studio"]:
                return
            with feed.changed:
                feed.changed.wait(timeout=5)


if __name__ == "__main__":
    store = Store(os.environ.get("CACHE_PATH", "/tmp/akumagattai/cache.sqlite3"), os.environ.get("DATABASE_URL"))
    legacy_path = os.environ.get("STUDIO_RESULT_PATH", "/tmp/scratch-52214315/result.json")
    with ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler) as server:
        server.store = store
        server.files = {route: ((WEB / path).read_bytes(), mime) for route, (path, mime) in FILES.items()
                        if (WEB / path).is_file()}
        server.feeds = {key: Feed(event, store, legacy_path if key == "trial" else None)
                        for key, event in EVENTS.items()}
        for feed in server.feeds.values():
            feed.start()
        print(f"Akumagattai listening on {server.server_port}", flush=True)
        server.serve_forever()
