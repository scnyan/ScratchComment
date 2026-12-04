"""Serve the dashboard and a shared, push-updated studio feed."""

import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from metrics import Feed, STUDIO

WEB = Path(__file__).with_name("web")
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, data, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def json(self, value, status=200):
        self.reply(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(),
                   "application/json; charset=utf-8", status)

    def do_GET(self):
        try:
            url = urlsplit(self.path)
            if url.path in FILES:
                filename, mime = FILES[url.path]
                self.reply((WEB / filename).read_bytes(), mime)
            elif url.path == "/healthz":
                self.json({"status": "ok"})
            elif url.path == "/api/live":
                self.json(self.server.feed.snapshot())
            elif url.path == "/api/stream":
                self.stream()
            else:
                self.json({"message": "ページがありません"}, 404)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def stream(self):
        self.connection.settimeout(20)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        previous = None
        end = time.monotonic() + 240
        feed = self.server.feed
        while time.monotonic() < end:
            packet = feed.snapshot()
            next_id = (packet["today"]["date"], packet["revision"])
            if next_id != previous:
                data = json.dumps(packet, ensure_ascii=False, separators=(",", ":"))
                self.wfile.write(f"event: metrics\ndata: {data}\n\n".encode())
                previous = next_id
            else:
                self.wfile.write(b": heartbeat\n\n")
            self.wfile.flush()
            with feed.changed:
                feed.changed.wait(timeout=5)


if __name__ == "__main__":
    feed = Feed(os.environ.get("STUDIO_RESULT_PATH", "/tmp/scratch-52214315/result.json"))
    with ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "10000"))), Handler) as server:
        server.feed = feed
        feed.start()
        print(f"Studio {STUDIO} dashboard listening on {server.server_port}", flush=True)
        server.serve_forever()
