"""Collect public Scratch comments in the Akumagattai event window."""

import json
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from heapq import nlargest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

TOKYO = timezone(timedelta(hours=9), "JST")
PAGE = 40
RECENT_LIMIT = 12
RECENT_WINDOW = timedelta(hours=1)
BASE = "https://api.scratch.mit.edu/studios"


@dataclass(frozen=True)
class Entry:
    id: int
    author_id: int | None
    username: str
    when: datetime
    root: int
    recipient: int | None
    reply_count: int
    body: str = ""

    @classmethod
    def parse(cls, data, show_after=None):
        author = data.get("author") or {}
        when = datetime.fromisoformat(data["datetime_created"].replace("Z", "+00:00")).astimezone(TOKYO)
        content = data.get("content")
        body = content if (show_after and when >= show_after and isinstance(content, str)
                           and data.get("visibility") == "visible") else ""
        return cls(
            int(data["id"]), author.get("id"), author.get("username") or "",
            when,
            data.get("parent_id") or 0, data.get("commentee_id"), int(data.get("reply_count") or 0),
            body,
        )

    def recent_comment(self):
        return {"id": self.id, "author_id": self.author_id, "name": self.username,
                "posted": self.when.isoformat(), "body": self.body, "root": self.root}


def rank(counter, names, breakdown=None):
    ordered = sorted(counter.items(), key=lambda item: (-item[1], names[item[0]].casefold(), item[0]))
    rows = []
    previous = None
    place = 0
    for index, (key, count) in enumerate(ordered, 1):
        if count != previous:
            place = index
        row = {"id": key, "name": names[key], "rank": place, "count": count}
        if breakdown is not None:
            row["roots"] = breakdown[key]
        rows.append(row)
        previous = count
    return rows


def summarize(roots, replies, start, stop):
    hours = (END - START) // timedelta(hours=1)
    authors = {entry.author_id: entry.username
               for entry in [*roots.values(), *replies.values()] if entry.author_id and entry.username}
    result = {"date": start.date().isoformat(), "total": 0, "roots": 0, "replies": 0, "unresolved": 0,
                         "send": Counter(), "receive": Counter(), "authored_roots": Counter(),
                         "hours": [0] * hours,
                         "quarters": [[0, 0] for _ in range(hours * 4)]}
    for item in [*roots.values(), *replies.values()]:
        if not start <= item.when < stop:
            continue
        quarter = int((item.when - start).total_seconds() // 900)
        result["total"] += 1
        result["hours"][quarter // 4] += 1
        result["quarters"][quarter][bool(item.root)] += 1
        if item.author_id in authors:
            result["send"][item.author_id] += 1
        if item.root:
            result["replies"] += 1
            root = roots.get(item.root)
            target = item.recipient if item.recipient else (root.author_id if root else None)
            if target in authors:
                result["receive"][target] += 1
            else:
                result["unresolved"] += 1
        else:
            result["roots"] += 1
            if item.author_id in authors:
                result["authored_roots"][item.author_id] += 1
    result["posts"] = rank(result.pop("send"), authors, result.pop("authored_roots"))
    result["received"] = rank(result.pop("receive"), authors)
    return result


class ScratchSource:
    def __init__(self, studio, comments_since=None):
        self.base = f"{BASE}/{studio}/comments"
        self.comments_since = comments_since
        self.next_request = 0
        self.throttle = threading.Lock()

    def page(self, offset, root=0):
        with self.throttle:
            delay = self.next_request - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            self.next_request = time.monotonic() + 0.24
        path = f"/{root}/replies" if root else ""
        cache_period = int(time.time() // 10)
        url = f"{self.base}{path}?limit={PAGE}&offset={offset}&_={cache_period}"
        try:
            with urlopen(Request(url, headers={"Accept": "application/json",
                         "User-Agent": "StudioActivityDashboard/1.0"}), timeout=12) as response:
                show_after = (max(self.comments_since, datetime.now(TOKYO) - RECENT_WINDOW)
                              if self.comments_since else None)
                items = json.load(response)
                if not isinstance(items, list):
                    raise ValueError("Unexpected Scratch response")
                return [Entry.parse(item, show_after) for item in items
                        if item.get("visibility", "visible") == "visible"], len(items)
        except HTTPError as error:
            if error.code == 429:
                with self.throttle:
                    self.next_request = max(self.next_request, time.monotonic() + 10)
            raise


STUDIO = 52214315
START = datetime.fromisoformat("2026-12-05T18:00:00+09:00")
END = datetime.fromisoformat("2026-12-06T03:00:00+09:00")
SETTLE = timedelta(minutes=2)
INTERVAL = 12
MAX_PAGES = 600
ROOT_LOOKBACK = timedelta(days=8)
REPLY_REFRESH_SECONDS = 180


class Feed:
    def __init__(self, path, source=None):
        self.source = source or ScratchSource(STUDIO, START)
        self.path = Path(path)
        self.changed = threading.Condition()
        self.threads = {}
        self.pool = ThreadPoolExecutor(max_workers=5, thread_name_prefix="scratch-replies")
        self.packet = {
            "studio": STUDIO, "start": START.isoformat(), "end": END.isoformat(),
            "revision": 0, "updated": None, "ready": False, "error": None,
            "finished": False, "today": summarize({}, {}, START, END),
            "recent_comments": [], "comments_ready": False,
        }
        try:
            saved = json.loads(self.path.read_text())
            if (saved.get("studio") == STUDIO and saved.get("start") == START.isoformat()
                    and saved.get("end") == END.isoformat() and saved.get("finished")):
                self.packet = saved
        except (OSError, ValueError, AttributeError):
            pass

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="scratch-window").start()

    def snapshot(self):
        with self.changed:
            return self.packet

    def _publish(self, **changes):
        with self.changed:
            self.packet = {**self.packet, **changes, "revision": self.packet["revision"] + 1}
            self.changed.notify_all()

    def _roots(self):
        roots = {}
        horizon = START - ROOT_LOOKBACK
        for page in range(MAX_PAGES):
            rows, count = self.source.page(page * PAGE)
            roots.update((row.id, row) for row in rows if horizon <= row.when < END)
            if count < PAGE or (rows and rows[-1].when < horizon):
                return roots
        raise ValueError("Root page limit reached")

    def _thread(self, root):
        replies = {}
        for page in range(MAX_PAGES):
            rows, count = self.source.page(page * PAGE, root.id)
            replies.update((row.id, row) for row in rows if START <= row.when < END)
            if count < PAGE:
                return replies
        raise ValueError("Reply page limit reached")

    def _collect(self, now, finish):
        roots = self._roots()
        replies = {}
        pending = {}
        cache = {}
        stamp = time.monotonic()
        for root in roots.values():
            if not root.reply_count:
                continue
            old = self.threads.get(root.id)
            if not finish and old and old[0] == root.reply_count and stamp - old[1] < REPLY_REFRESH_SECONDS:
                cache[root.id] = old
            else:
                pending[root.id] = self.pool.submit(self._thread, root)
        failures = []
        for root_id, future in pending.items():
            try:
                cache[root_id] = (roots[root_id].reply_count, stamp, future.result())
            except (OSError, ValueError, KeyError, TypeError) as error:
                failures.append(error)
        if failures:
            raise failures[0]
        self.threads = cache
        for _, _, rows in cache.values():
            replies.update(rows)
        cutoff = max(START, now - RECENT_WINDOW)
        recent = nlargest(RECENT_LIMIT, (row for row in (*roots.values(), *replies.values())
                          if row.body and cutoff <= row.when < min(now, END)),
                          key=lambda row: (row.when, row.id))
        self._publish(today=summarize(roots, replies, START, min(now, END)),
                      recent_comments=[] if finish else [row.recent_comment() for row in recent],
                      updated=datetime.now(TOKYO).isoformat(), error=None, ready=True,
                      comments_ready=not finish, finished=finish)

    def _run(self):
        if self.packet["finished"]:
            return
        while True:
            now = datetime.now(TOKYO)
            if now < START:
                time.sleep(min(INTERVAL, (START - now).total_seconds()))
                continue
            final = now >= END + SETTLE
            try:
                self._collect(now, final)
            except (OSError, ValueError, KeyError, TypeError) as error:
                print(f"Scratch refresh: {type(error).__name__}", flush=True)
                self._publish(error="Scratchから再取得中")
            else:
                if final:
                    try:
                        self.path.parent.mkdir(parents=True, exist_ok=True)
                        temp = self.path.with_suffix(".tmp")
                        temp.write_text(json.dumps(self.packet, ensure_ascii=False))
                        temp.replace(self.path)
                    except OSError as error:
                        print(f"Final snapshot: {type(error).__name__}", flush=True)
                    return
            time.sleep(INTERVAL)
