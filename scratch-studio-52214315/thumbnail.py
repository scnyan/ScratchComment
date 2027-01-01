"""Keeps the Scratch project's thumbnail showing the live total.

Starts only when SCRATCH_SESSION_ID (the project owner's session) is set. It reads the totals the site already has,
never connects to cloud variables, and no failure here can reach the collector.
"""
import http.cookiejar
import json
import os
import struct
import threading
import time
import zlib
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

from event_data import MAIN, TOKYO

FONT = json.loads(Path(__file__).with_name("thumbnail_font.json").read_text(encoding="utf-8"))
W, H = 480, 360
PROJECT = "1454068777"
INTERVAL, HEARTBEAT = 30, 600      # Seconds between changed pictures / before an unchanged one is sent again
SITE = "https://scratch.mit.edu"


def state_of(packet, now):
    """(picture, numbers), or None while there is nothing right to show."""
    if now < datetime.fromisoformat(packet["start"]):
        return "wait", None
    if not packet["ready"]:
        return None
    today = packet["today"]
    return "final" if packet["finished"] else "live", (today["total"], today["roots"], today["replies"], bool(today.get("posts")))


class Canvas:
    def __init__(self, color):
        self.px = bytearray(self.rgb(color) * (W * H))

    @staticmethod
    def rgb(color):
        return bytes.fromhex(color[1:])

    def rect(self, x, y, w, h, color):
        x0, x1, fill = max(0, x), min(W, x + w), self.rgb(color)
        for row in range(max(0, y), min(H, y + h)):
            self.px[(row * W + x0) * 3:(row * W + x1) * 3] = fill * max(0, x1 - x0)

    def text(self, text, x, y, color, k=1, right=False):
        """Dot letters, k times their size. With right, x is the right edge."""
        text = str(text)
        if right:
            x -= sum(FONT[c]["w"] for c in text) * k
        for c in text:
            for gx, gy, dx, dy in FONT[c]["s"]:
                self.rect(x + gx * k, y + gy * k, (dx + 1) * k, (dy + 1) * k, color)
            x += FONT[c]["w"] * k
        return x

    def png(self):
        raw = b"".join(b"\0" + self.px[y * W * 3:(y + 1) * W * 3] for y in range(H))
        part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0))
                + part(b"IDAT", zlib.compress(raw, 9)) + part(b"IEND", b""))


def counts(c, total, roots, replies):
    k = min(10, (W - 84) // (8 * len(str(total))))
    x = (W - 8 * k * len(str(total)) - 56) // 2
    x = c.text(total, x, 54 + (10 - k) * 8, "#ffd54a", k)
    c.text("件", x + 8, 54 + (10 - k) * 8 + 13 * k - 40, "#ffffff", 3)
    c.rect(0, 222, W, 56, "#1b2436")
    x = c.text("コメント ", 14, 234, "#7cc4ff", 2)
    c.text(roots, x, 234, "#ffffff", 2)
    x = c.text("返信 ", 268, 234, "#8be0b4", 2)
    c.text(replies, x, 234, "#ffffff", 2)


def ranking(c, total, roots, replies, top):
    """The total, smaller, above the three people with the most comments."""
    x = c.text(total, 14, 52, "#ffd54a", 5)
    c.text("件", x + 6, 84, "#ffffff", 3)
    c.text("コメント", W - 92, 60, "#7cc4ff", 1, right=True)
    c.text(roots, W - 14, 52, "#ffffff", 2, right=True)
    c.text("返信", W - 92, 98, "#8be0b4", 1, right=True)
    c.text(replies, W - 14, 90, "#ffffff", 2, right=True)
    c.rect(0, 140, W, 138, "#1b2436")
    for index, (row, color) in enumerate(zip(top, ("#ffd54a", "#d5dded", "#e8a66b"))):
        y = 146 + 44 * index
        c.text(f"{row['rank']}位", 14, y, color, 2)
        name = "".join(letter if letter in FONT else "?" for letter in row["name"])
        c.text(name, 64, y, "#ffffff", 2)
        c.text(row["count"], W - 14, y, color, 2, right=True)


def draw(state, numbers, packet, now):
    total, roots, replies, ranked = numbers or (0, 0, 0, False)
    begin, end = (datetime.fromisoformat(packet[key]) for key in ("start", "end"))
    closed = packet.get("closed")
    when = lambda t: f"{t.month}/{t.day} {t:%H:%M}"
    until = when(end)
    if packet.get("openEnd") and now >= MAIN.end:
        until = when(datetime.fromisoformat(closed)) if state == "final" and closed else "延長中"
    c = Canvas("#0e1420")
    c.rect(0, 0, W, 44, "#2f6fd6")
    c.rect(0, 44, W, 178, "#1a2c55")
    c.text("悪魔合体 総コメント数", 14, 6, "#ffffff", 2)
    if ranked:
        ranking(c, total, roots, replies, packet["today"]["posts"][:3])
    else:
        counts(c, total, roots, replies)
    c.text(f"{when(begin)}～{until}", 14, 284, "#ffffff", 2)
    note = {"wait": "開始前", "live": f"{now:%H:%M}更新", "final": "最終結果"}[state]
    people = (packet["today"].get("people") or {}).get("total")
    if numbers and people:
        x = c.text("参加 ", 14, 321, "#5ee08f", 2)
        c.text(f"{people}人", x, 321, "#ffffff", 2)
    c.text(note, W - 14, 321, "#9fb2d8", 2, right=True)
    return c.png()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Uploader:
    def __init__(self, session):
        self.session, self.opener, self.token = session, None, None

    def login(self):
        jar = http.cookiejar.CookieJar()
        for name, value in (("scratchsessionsid", self.session), ("scratchlanguage", "en")):
            jar.set_cookie(http.cookiejar.Cookie(0, name, value, None, False, ".scratch.mit.edu", True, True, "/", True,
                                                 True, None, False, None, None, {}))
        self.opener = build_opener(HTTPCookieProcessor(jar), NoRedirect)
        self.opener.open(self.request("/csrf_token/"), timeout=20).close()
        self.token = next((c.value for c in jar if c.name == "scratchcsrftoken"), None)
        if not self.token:
            raise RuntimeError("no csrf token")

    def request(self, path, data=None):
        headers = {"User-Agent": "Mozilla/5.0", "Referer": f"{SITE}/projects/{PROJECT}/", "X-Requested-With": "XMLHttpRequest"}
        if data:
            headers |= {"Content-Type": "image/png", "X-CSRFToken": self.token}
        return Request(SITE + path, data=data, headers=headers)

    def send(self, png):
        if not self.token:
            self.login()
        self.opener.open(self.request(f"/internalapi/project/thumbnail/{PROJECT}/set/", png), timeout=30).close()


def run(feed, uploader, log, sleep=time.sleep):
    shown, sent, fails = None, float("-inf"), 0
    while True:
        try:
            packet, now = feed.snapshot(), datetime.now(TOKYO)
            wanted = state_of(packet, now)
            age = time.monotonic() - sent
            if wanted and age >= INTERVAL and (wanted != shown or age >= HEARTBEAT):
                uploader.send(draw(*wanted, packet, now))
                if shown is None or fails or wanted[0] != shown[0]:
                    log(f"Thumbnail updated: {wanted[0]}")
                shown, sent, fails = wanted, time.monotonic(), 0
                if wanted[0] == "final":
                    return
        except Exception as error:      # Only the kind is logged: the message could carry the session
            fails += 1
            log(f"Thumbnail not updated: {f'HTTP {error.code}' if isinstance(error, HTTPError) else type(error).__name__}")
            uploader.token = None
            sleep(60 * min(fails, 10))
        sleep(2)


def start(feed):
    session = os.environ.get("SCRATCH_SESSION_ID", "").strip().strip('"')
    if not session:
        return
    threading.Thread(target=run, args=(feed, Uploader(session), lambda text: print(text, flush=True)),
                     daemon=True, name="scratch-thumbnail").start()
