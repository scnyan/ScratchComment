"""Serve the campaign site and separate comment feeds for each event."""

import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

from event_data import EVENTS
from metrics import Feed
from storage import Store, avatar_id, etag

WEB = Path(__file__).with_name("web")
DATA_ORIGIN = "https://akumagattai-52214315.onrender.com"
AVATAR_CHECK_INTERVAL = 60
AVATAR_CHECK_BATCH = 12
AVATAR_CHECK_SPACING = 2
AVATAR_RETRY_DELAY = 10 * 60
AVATAR_RECHECK_DELAY = 24 * 60 * 60
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/opening.js": ("opening.js", "text/javascript; charset=utf-8"),
    "/media/weekly-cast.json": ("media/weekly-cast.json", "application/json; charset=utf-8"),
    "/media/avatar/171991532": ("media/avatar-171991532.webp", "image/webp"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{f"/media/{name}.webp": (f"media/{name}.webp", "image/webp") for name in (
        "kaso-studio", "ruru-studio", "campaign", "collab-hero", "campaign-title",
        *(f"{group}-weekly-{index}" for group in ("kaso", "ruru") for index in range(5))
    )},
}


def aggregate_only(data):
    packet = json.loads(data)
    if not isinstance(packet, dict):
        raise ValueError("Unexpected aggregate packet")
    packet.pop("recent_comments", None)
    packet.pop("comments_ready", None)
    return json.dumps(packet, ensure_ascii=False, separators=(",", ":")).encode()


def warm_avatar_batch(origin, next_check):
    candidates = {}
    for event in EVENTS:
        try:
            with urlopen(f"{origin}/api/live?event={event}", timeout=8) as response:
                packet = json.load(response)
            if packet["studio"] is not None:
                for kind in ("posts", "received"):
                    for row in packet["today"][kind]:
                        ident = row["id"]
                        path = f"/media/avatar/{ident}"
                        if type(ident) is int and path not in FILES and avatar_id(path) is not None:
                            candidates[ident] = min(row["rank"], candidates.get(ident, row["rank"]))
        except (OSError, ValueError, KeyError, TypeError):
            continue
    now = time.monotonic()
    pending = [ident for ident, _ in sorted(candidates.items(), key=lambda item: item[1])
               if next_check.get(ident, 0) <= now][:AVATAR_CHECK_BATCH]
    attempted = cached = 0
    for ident in pending:
        request = Request(f"{origin}/media/avatar/{ident}", method="HEAD")
        attempted += 1
        try:
            with urlopen(request, timeout=10) as response:
                available = response.status == 200 and response.headers.get_content_type().startswith("image/")
            delay = AVATAR_RECHECK_DELAY if available else AVATAR_RETRY_DELAY
            cached += available
        except HTTPError as error:
            with error:
                unavailable = error.code in (404, 410)
            if not unavailable:
                next_check[ident] = time.monotonic() + AVATAR_RETRY_DELAY
                break
            delay = AVATAR_RETRY_DELAY
        except OSError:
            next_check[ident] = time.monotonic() + AVATAR_RETRY_DELAY
            break
        next_check[ident] = time.monotonic() + delay
        time.sleep(AVATAR_CHECK_SPACING)
    return attempted, cached


def warm_avatars():
    next_check = {}
    while True:
        time.sleep(AVATAR_CHECK_INTERVAL)
        attempted, cached = warm_avatar_batch(DATA_ORIGIN, next_check)
        if attempted:
            print(f"Avatar cache: {cached}/{attempted} available", flush=True)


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
            elif self.server.frontend_only and (
                (url.path in {"/api/live", "/api/stream"} and key in EVENTS) or ident
            ):
                path = f"/media/avatar/{ident}" if ident else f"{url.path}?event={key}"
                self.forward(path, stream=url.path == "/api/stream")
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

    def forward(self, path, *, stream):
        if stream and self.command != "GET":
            self.json({"message": "GETで接続してください"}, 405)
            return
        snapshot = path.startswith("/api/live?")
        headers = {}
        if not snapshot and (tag := self.headers.get("If-None-Match")):
            headers["If-None-Match"] = tag
        request = Request(DATA_ORIGIN + path, headers=headers,
                          method="GET" if snapshot else self.command)
        try:
            origin = urlopen(request, timeout=65)
        except HTTPError as error:
            origin = error
        except (URLError, TimeoutError):
            self.json({"message": "集計サーバーに一時的に接続できません"}, 503)
            return
        with origin:
            if snapshot and origin.status == 200:
                # Keep the public feed aggregate-only while the collector is on an older deploy.
                try:
                    data = aggregate_only(origin.read())
                except ValueError:
                    self.json({"message": "集計データを読み取れません"}, 502)
                    return
                self.reply(data, "application/json; charset=utf-8")
                return
            self.send_response(origin.status)
            for name in ("Content-Type", "Cache-Control", "Content-Length", "ETag", "X-Content-Type-Options"):
                if stream and origin.status == 200 and name in {"Content-Length", "ETag"}:
                    continue
                if value := origin.headers.get(name):
                    self.send_header(name, value)
            if stream:
                self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            if self.command == "HEAD" or origin.status == 304:
                return
            if stream and origin.status == 200:
                for line in origin:
                    if line.startswith(b"data: "):
                        try:
                            line = b"data: " + aggregate_only(line[6:]) + b"\n"
                        except ValueError:
                            return
                    self.wfile.write(line)
                    self.wfile.flush()
            else:
                self.wfile.write(origin.read())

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
    frontend_only = os.environ.get("AKUMA_FRONTEND_ONLY") == "1"
    with ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler) as server:
        server.frontend_only = frontend_only
        server.files = {route: ((WEB / path).read_bytes(), mime) for route, (path, mime) in FILES.items()
                        if (WEB / path).is_file()}
        if frontend_only:
            server.feeds = {}
            Thread(target=warm_avatars, name="avatar-cache", daemon=True).start()
        else:
            server.store = Store(os.environ.get("CACHE_PATH", "/tmp/akumagattai/cache.sqlite3"),
                                 os.environ.get("DATABASE_URL"))
            legacy_path = os.environ.get("STUDIO_RESULT_PATH", "/tmp/scratch-52214315/result.json")
            server.feeds = {key: Feed(event, server.store, legacy_path if key == "trial" else None)
                            for key, event in EVENTS.items()}
            for feed in server.feeds.values():
                feed.start()
        print(f"Akumagattai listening on {server.server_port}", flush=True)
        server.serve_forever()
