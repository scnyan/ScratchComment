"""Serve the campaign site and separate comment feeds for each event."""

import json
import os
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

import thumbnail
from event_data import EVENTS
from metrics import Feed, summarize
from storage import Store, avatar_id, etag

WEB = Path(__file__).with_name("web")
DATA_ORIGIN = "https://akumagattai-comment.onrender.com"   # Read only with AKUMA_FRONTEND_ONLY=1, on a developer's machine
REMOTE_TTL = 5        # Seconds between requests to the collector, however many viewers are connected
REMOTE_IDLE_TTL = 60  # Finished events and events without a studio do not change
HEARTBEAT = 15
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
    "/media/dawn-sky-wide.webp": ("media/dawn-sky-wide.webp", "image/webp"),
    "/media/dawn-sky-tall.webp": ("media/dawn-sky-tall.webp", "image/webp"),
    "/media/dawn-land-wide.webp": ("media/dawn-land-wide.webp", "image/webp"),
    "/media/dawn-land-tall.webp": ("media/dawn-land-tall.webp", "image/webp"),
    "/media/dawn-night-wide.webp": ("media/dawn-night-wide.webp", "image/webp"),
    "/media/dawn-night-tall.webp": ("media/dawn-night-tall.webp", "image/webp"),
    "/media/forest-lit-wide.webp": ("media/forest-lit-wide.webp", "image/webp"),
    "/media/forest-lit-tall.webp": ("media/forest-lit-tall.webp", "image/webp"),
    "/media/forest-night-wide.webp": ("media/forest-night-wide.webp", "image/webp"),
    "/media/forest-night-tall.webp": ("media/forest-night-tall.webp", "image/webp"),
    "/media/run-neko-1.png": ("media/run-neko-1.png", "image/png"),
    "/media/run-neko-2.png": ("media/run-neko-2.png", "image/png"),
    "/media/run-tera-1.png": ("media/run-tera-1.png", "image/png"),
    "/media/run-tera-2.png": ("media/run-tera-2.png", "image/png"),
    "/media/run-rin-1.png": ("media/run-rin-1.png", "image/png"),
    "/media/run-rin-2.png": ("media/run-rin-2.png", "image/png"),
    "/run.js": ("run.js", "text/javascript; charset=utf-8"),
    "/scene.js": ("scene.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{f"/media/{name}.webp": (f"media/{name}.webp", "image/webp") for name in (
        "kaso-studio", "ruru-studio", "campaign", "collab-hero", "campaign-title",
        "title-ink", "title-order", "brush-stroke", "versus",
        *(f"{group}-weekly-{index}" for group in ("kaso", "ruru") for index in range(5))
    )},
}


def default_event(now=None):
    """What is on now, else what comes next, else what ended last. app.js does the same."""
    now = now or datetime.now(timezone.utc)
    ordered = sorted(EVENTS.values(), key=lambda event: event.start)
    return next((event.key for event in ordered if now < event.end), ordered[-1].key)


class Unavailable(Exception):
    """The collector has not answered yet."""


class RemoteFeed:
    """Share one copy of the collector's snapshot between all viewers of the public site."""

    def __init__(self, key):
        self.event = EVENTS[key]
        self.url = f"{DATA_ORIGIN}/api/live?event={key}"
        self.guard = threading.Lock()
        self.changed = threading.Condition()
        self.packet = None
        self.next_fetch = 0

    def snapshot(self):
        with self.guard:
            if time.monotonic() >= self.next_fetch:
                try:
                    with urlopen(self.url, timeout=20) as response:
                        packet = json.load(response)
                    packet.pop("recent_comments", None)
                    packet.pop("comments_ready", None)
                    event = self.event
                    if event.studio and not packet["studio"]:   # A collector from before the venue was announced
                        packet.update(studio=event.studio, start=event.start.isoformat(), end=event.end.isoformat(),
                                      tentative=event.tentative, today=summarize({}, {}, event, event.end))
                    idle = packet["finished"] or not packet["studio"]
                    self.packet = packet
                except (OSError, ValueError, KeyError, TypeError, AttributeError):
                    idle = False
                self.next_fetch = time.monotonic() + (REMOTE_IDLE_TTL if idle else REMOTE_TTL)
            if self.packet is None:
                raise Unavailable
            return self.packet


def warm_avatar_batch(origin, next_check):
    candidates = {}
    for event, info in EVENTS.items():
        if not info.shows_ranking():
            continue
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

    def reply(self, data, mime, status=200, cache="no-store", tag=None):
        # The CDN weakens the tag to W/"..." when it compresses a response.
        if tag and self.headers.get("If-None-Match", "").removeprefix("W/") == tag:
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
            key = parse_qs(url.query).get("event", [None])[0] or default_event()
            feed = self.server.feeds.get(key)
            ident = avatar_id(url.path)
            if url.path in self.server.files:
                data, mime, tag = self.server.files[url.path]
                cache = "public, max-age=86400" if url.path.startswith("/media/") else "no-cache"
                self.reply(data, mime, cache=cache, tag=tag)
            elif url.path == "/healthz":
                self.json({"status": "ok"})
            elif url.path == "/api/live" and feed:
                self.json(feed.snapshot())
            elif url.path == "/api/stream" and feed and self.command == "GET":
                self.stream(feed)
            elif ident and self.server.frontend_only:
                self.forward(url.path)
            elif ident:
                self.avatar(ident)
            else:
                self.json({"message": "ページがありません"}, 404)
        except Unavailable:
            self.json({"message": "集計サーバーに一時的に接続できません"}, 503)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def forward(self, path):
        headers = {}
        if tag := self.headers.get("If-None-Match"):
            headers["If-None-Match"] = tag
        try:
            origin = urlopen(Request(DATA_ORIGIN + path, headers=headers, method=self.command), timeout=20)
        except HTTPError as error:
            origin = error
        except (URLError, TimeoutError):
            raise Unavailable from None
        with origin:
            self.send_response(origin.status)
            for name in ("Content-Type", "Cache-Control", "Content-Length", "ETag", "X-Content-Type-Options"):
                if value := origin.headers.get(name):
                    self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD" and origin.status != 304:
                self.wfile.write(origin.read())

    def avatar(self, ident):
        known = any(entry["id"] == ident for key, feed in self.server.feeds.items() if EVENTS[key].shows_ranking()
                    for kind in ("posts", "received") for entry in feed.snapshot()["today"][kind])
        if known:
            item = self.server.store.avatar(ident)
            if item:
                data = item[1]
                self.reply(data, item[0], cache="public, max-age=86400, stale-while-revalidate=86400", tag=etag(data))
                return
        self.reply(b"", "text/plain", status=404, cache="public, max-age=120")

    def stream(self, feed):
        packet = feed.snapshot()
        self.connection.settimeout(20)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        previous = None
        end = time.monotonic() + 180
        last_write = 0
        while time.monotonic() < end:
            next_id = packet["revision"]
            if next_id != previous:
                data = json.dumps(packet, ensure_ascii=False, separators=(",", ":"))
                self.wfile.write(f"event: metrics\ndata: {data}\n\n".encode())
                previous = next_id
                last_write = time.monotonic()
            elif time.monotonic() - last_write >= HEARTBEAT:
                self.wfile.write(b": heartbeat\n\n")
                last_write = time.monotonic()
            self.wfile.flush()
            if packet["finished"] or not packet["studio"]:
                return
            with feed.changed:
                feed.changed.wait(timeout=5)
            packet = feed.snapshot()


if __name__ == "__main__":
    frontend_only = os.environ.get("AKUMA_FRONTEND_ONLY") == "1"
    with ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler,
                             bind_and_activate=False) as server:
        server.frontend_only = frontend_only
        server.files = {}
        for route, (path, mime) in FILES.items():
            if (WEB / path).is_file():
                data = (WEB / path).read_bytes()
                server.files[route] = (data, mime, etag(data))
        if frontend_only:
            server.feeds = {key: RemoteFeed(key) for key in EVENTS}
            threading.Thread(target=warm_avatars, name="avatar-cache", daemon=True).start()
        else:
            server.store = Store(os.environ.get("CACHE_PATH", "/tmp/akumagattai/cache.sqlite3"),
                                 os.environ.get("DATABASE_URL"))
            legacy_path = os.environ.get("STUDIO_RESULT_PATH", "/tmp/scratch-52214315/result.json")
            server.feeds = {key: Feed(event, server.store, legacy_path if key == "trial" else None)
                            for key, event in EVENTS.items()}
            for feed in server.feeds.values():
                feed.start()
            # Render keeps the previous copy on the air until this one opens its port,
            # so the count never stands still while the evening is read again
            deadline = time.monotonic() + 600
            while not server.feeds["main"].settled() and time.monotonic() < deadline:
                time.sleep(1)
            thumbnail.start(server.feeds["main"])
        server.server_bind()
        server.server_activate()
        print(f"Akumagattai listening on {server.server_port}", flush=True)
        server.serve_forever()
