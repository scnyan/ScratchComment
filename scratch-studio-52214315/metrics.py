"""Collect public Scratch comments in the Akumagattai event window."""

import hmac
import json
import os
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from event_data import TOKYO
PAGE = 40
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

    @classmethod
    def parse(cls, data):
        author = data.get("author") or {}
        when = datetime.fromisoformat(data["datetime_created"].replace("Z", "+00:00")).astimezone(TOKYO)
        return cls(
            int(data["id"]), author.get("id"), author.get("username") or "",
            when,
            data.get("parent_id") or 0, data.get("commentee_id"), int(data.get("reply_count") or 0),
        )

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


def summarize(roots, replies, event, stop, homes=None):
    start = event.start
    hours = (event.end - start) // timedelta(hours=1)
    authors = {entry.author_id: entry.username
               for entry in [*roots.values(), *replies.values()] if entry.author_id and entry.username}
    result = {"date": start.date().isoformat(), "total": 0, "roots": 0, "replies": 0, "unresolved": 0,
                         "send": Counter(), "receive": Counter(), "authored_roots": Counter(),
                         "hours": [0] * hours,
                         "quarters": [[0, 0] for _ in range(hours * 4)]}
    present = [set() for _ in range(hours)]   # who wrote in each hour
    around = [set() for _ in range(hours * 4)]  # the same for each quarter of an hour
    first = {}                                # author -> the quarter of their first comment
    for item in [*roots.values(), *replies.values()]:
        if not start <= item.when < stop:
            continue
        quarter = int((item.when - start).total_seconds() // 900)
        result["total"] += 1
        result["hours"][quarter // 4] += 1
        result["quarters"][quarter][bool(item.root)] += 1
        if item.author_id in authors:
            result["send"][item.author_id] += 1
            present[quarter // 4].add(item.author_id)
            around[quarter].add(item.author_id)
            first[item.author_id] = min(quarter, first.get(item.author_id, quarter))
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
    # Head counts only, never names: this part is public for unranked evenings too
    joined = Counter(first.values())
    result["people"] = {"total": len(first), "hours": [len(people) for people in present],
                        "joined": [joined[quarter] for quarter in range(hours * 4)]}
    if homes is not None:
        # The same counts split by home studio: るる雑, 過疎スタ, both, unknown
        def split(people):
            groups = [0, 0, 0, 0]
            for person in people:
                groups[homes[person]] += 1
            return groups
        arrivals = [[] for _ in range(hours * 4)]
        for person, quarter in first.items():
            arrivals[quarter].append(person)
        result["people"]["sides"] = {"hours": [split(people) for people in present],
                                     "quarters": [split(people) for people in around],
                                     "joined": [split(people) for people in arrivals]}
    result["posts"] = rank(result.pop("send"), authors, result.pop("authored_roots"))
    result["received"] = rank(result.pop("receive"), authors)
    return result


class ScratchSource:
    def __init__(self, studio):
        self.studio = f"{BASE}/{studio}"
        self.base = f"{self.studio}/comments"
        self.next_request = 0
        self.pace = .12  # Hurry through the first scan after a start, then slow down
        self.throttle = threading.Lock()

    def page(self, offset, root=0):
        # A day-long event needs thousands of requests per scan; one dropped connection must not void them all.
        for wait in (1, 4, None):
            try:
                return self._page(offset, root)
            except OSError as error:
                if wait is None or (isinstance(error, HTTPError) and error.code < 500 and error.code != 429):
                    raise
                time.sleep(wait)

    def comments_open(self):
        request = Request(f"{self.studio}?_={int(time.time())}", headers={"Accept": "application/json",
                          "User-Agent": "StudioActivityDashboard/1.0"})
        with urlopen(request, timeout=12) as response:
            answer = json.load(response)["comments_allowed"]
        if not isinstance(answer, bool):
            raise ValueError("Unexpected Scratch response")
        return answer

    def _page(self, offset, root):
        with self.throttle:
            delay = self.next_request - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            self.next_request = time.monotonic() + self.pace
        path = f"/{root}/replies" if root else ""
        cache_period = int(time.time() // 10)
        url = f"{self.base}{path}?limit={PAGE}&offset={offset}&_={cache_period}"
        try:
            with urlopen(Request(url, headers={"Accept": "application/json",
                         "User-Agent": "StudioActivityDashboard/1.0"}), timeout=12) as response:
                items = json.load(response)
                if not isinstance(items, list):
                    raise ValueError("Unexpected Scratch response")
                return [Entry.parse(item) for item in items
                        if item.get("visibility", "visible") == "visible"], len(items)
        except HTTPError as error:
            if error.code == 429:
                with self.throttle:
                    self.next_request = max(self.next_request, time.monotonic() + 10)
            raise


class Homes:
    """Which studio a commenter usually writes in, worked out before the event was over.

    The repository is public, so people are stored only as keyed hashes; without HOMES_KEY the file says nothing.
    Groups: 0 るる雑, 1 過疎スタ, 2 both, 3 unknown.
    """

    def __init__(self, key, table):
        self.key = key.encode()
        self.table = table
        self.known = {}

    @staticmethod
    def label(key, person):
        return hmac.new(key, str(person).encode(), "sha256").hexdigest()[:16]

    def __getitem__(self, person):
        if person not in self.known:
            self.known[person] = self.table.get(self.label(self.key, person), 3)
        return self.known[person]

    @classmethod
    def load(cls):
        path, key = Path(__file__).with_name("homes.json"), os.environ.get("HOMES_KEY")
        return cls(key, json.loads(path.read_text(encoding="utf-8"))) if key and path.is_file() else None


SETTLE = timedelta(minutes=2)
HOUR = timedelta(hours=1)
CLOSED_FOR = timedelta(minutes=10)  # A short closure, such as while the hosts calm things down, does not end the event
CLOSED_FOR_ANNOUNCED = timedelta(minutes=2)  # Enough once the announced closing time has come
LOOK_INTERVAL = 10
INTERVAL = 12
MAX_PAGES = 5000  # 200,000 comments; the nine-hour trial had about 15,000 root comments
ROOT_LOOKBACK = timedelta(days=8)
REPLY_REFRESH_SECONDS = 1800  # Threads whose reply count changed are always read again
RECONCILE_INTERVAL = 120
LIVE_ROOT_OVERLAP = timedelta(minutes=1)


class Feed:
    def __init__(self, event, store, legacy_path=None, source=None):
        self.event = event
        self.planned_end = event.end
        self.key = f"{event.key}:{event.studio}:{event.start.isoformat()}:{event.end.isoformat()}"
        self.limit = datetime.max.replace(tzinfo=TOKYO) if event.open_end else event.end
        self.closed = None       # When the comments were first seen closed; None while they are open
        self.shut = False        # Whether the latest look found them closed
        self.next_look = 0
        self.store = store
        self.source = source or ScratchSource(event.studio)
        self.legacy_path = legacy_path
        self.last_saved = 0
        self.changed = threading.Condition()
        self.roots = None
        self.threads = {}
        self.live_since = None
        self.homes = Homes.load() if event.homes else None
        self.pool = ThreadPoolExecutor(max_workers=5, thread_name_prefix="scratch-replies")
        self.reconciler = ThreadPoolExecutor(max_workers=1, thread_name_prefix="scratch-history")
        self.packet = {
            "studio": event.studio, "start": event.start.isoformat(), "end": event.end.isoformat(),
            "event": event.key, "tentative": event.tentative,
            "openEnd": event.open_end, "closed": None,
            "revision": 0, "updated": None, "ready": False, "error": None,
            "finished": False, "today": summarize({}, {}, event, event.end),
        }
    def start(self):
        if self.event.studio:
            threading.Thread(target=self._run, daemon=True, name=f"scratch-{self.event.key}").start()

    def settled(self):
        """Whether the numbers are current, not just the last ones stored before a restart."""
        return self.packet["finished"] or self.roots is not None or datetime.now(TOKYO) < self.event.start

    def _restore(self):
        try:
            raw = self.store.load_result(self._key())
            bundled = Path(__file__).with_name("results") / f"{self.event.key}.json"   # Finished evenings travel with the code
            shipped = bundled.read_text(encoding="utf-8") if bundled.is_file() else None
            raw = raw or shipped
            if not raw and self.legacy_path:
                raw = Path(self.legacy_path).read_text()
            saved = json.loads(raw) if raw else {}
            if shipped and saved.get("finished") and "people" not in saved["today"]:
                # Stored before head counts existed: the counts were added to the shipped copy of the same result
                people = json.loads(shipped)["today"].get("people")
                if people:
                    saved["today"]["people"] = people
            end = datetime.fromisoformat(saved["end"]) if saved else None
            if saved and all(saved.get(k) == self.packet[k] for k in ("studio", "start")) and (
                    end == self.planned_end or self.event.open_end and end > self.planned_end):
                self.event = replace(self.event, end=end)
                self._publish(**{key: saved[key] for key in ("today", "finished", "updated", "ready", "end")},
                              closed=saved.get("closed") if saved["finished"] else None)
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def _key(self):
        return self.key

    def _save(self):
        checkpoint = {**self.packet, "error": None}
        durable = self.store.save_result(self._key(), json.dumps(checkpoint, ensure_ascii=False))
        self.last_saved = time.monotonic()
        return durable

    def snapshot(self):
        with self.changed:
            packet = self.packet
        if self.event.shows_ranking():
            return packet
        today = {key: value for key, value in packet["today"].items() if key not in ("posts", "received")}
        return {**packet, "today": today}

    def _publish(self, **changes):
        with self.changed:
            self.packet = {**self.packet, **changes, "revision": self.packet["revision"] + 1}
            self.changed.notify_all()

    def _roots(self, horizon, include_head=False):
        roots = {}
        coverage_start = self.event.start - ROOT_LOOKBACK
        for page in range(MAX_PAGES):
            rows, count = self.source.page(page * PAGE)
            roots.update((row.id, row) for row in rows
                         if coverage_start <= row.when < self.limit
                         and (horizon <= row.when or (include_head and page == 0)))
            if count < PAGE or (rows and rows[-1].when < horizon):
                return roots
        raise ValueError("Root page limit reached")

    def _thread(self, root):
        replies = {}
        for page in range(MAX_PAGES):
            rows, count = self.source.page(page * PAGE, root.id)
            replies.update((row.id, row) for row in rows if self.event.start <= row.when < self.limit)
            if count < PAGE:
                return replies
        raise ValueError("Reply page limit reached")

    def _scan(self, previous, finish=False):
        roots = self._roots(self.event.start - ROOT_LOOKBACK)
        pending = {}
        cache = {}
        scan_time = time.monotonic()
        for root in roots.values():
            if not root.reply_count:
                continue
            old = previous.get(root.id)
            if not finish and old and old[0] == root.reply_count and scan_time - old[1] < REPLY_REFRESH_SECONDS:
                cache[root.id] = old
            else:
                pending[root.id] = self.pool.submit(self._thread, root)
        failures = []
        for root_id, future in pending.items():
            try:
                rows = future.result()
                cache[root_id] = (roots[root_id].reply_count, time.monotonic(), rows)
            except (OSError, ValueError, KeyError, TypeError) as error:
                failures.append(error)
        if failures:
            raise failures[0]
        return roots, cache

    def _collect_live(self, now):
        horizon = max(self.event.start - ROOT_LOOKBACK, self.live_since - LIVE_ROOT_OVERLAP)
        newest = self._roots(horizon, include_head=True)
        roots = {key: row for key, row in self.roots.items() if row.when < horizon}
        roots.update(newest)
        threads = {key: value for key, value in self.threads.items() if key in roots}
        for key, row in newest.items():
            old = threads.get(key)
            if not row.reply_count:
                threads.pop(key, None)
            elif not old or row.reply_count != old[0]:
                replies = self._thread(row)
                threads[key] = (row.reply_count, time.monotonic(), replies)
        self.roots, self.threads, self.live_since = roots, threads, now

    def _publish_result(self, now, finish=False):
        roots = self.roots
        replies = {}
        for _, _, rows in self.threads.values():
            replies.update(rows)
        self._publish(today=summarize(roots, replies, self.event, min(now, self.event.end), self.homes),
                      updated=datetime.now(TOKYO).isoformat(), error=None, ready=True, finished=finish,
                      end=self.event.end.isoformat(), closed=self.closed and self.closed.isoformat(timespec="seconds"))

    def _follow(self, now):
        """Keep the end of an open-ended event ahead of the clock. Returns whether the event is over."""
        if not self.event.open_end:
            return now >= self.event.end + SETTLE
        if time.monotonic() >= self.next_look:
            self.next_look = time.monotonic() + LOOK_INTERVAL
            try:
                self.shut = not self.source.comments_open()
                self.closed = (self.closed or now) if self.shut else None
            except (OSError, ValueError, KeyError, TypeError) as error:
                self.shut = False   # Not knowing never ends the event
                print(f"Studio state: {type(error).__name__}", flush=True)
        reached = self.closed or now
        whole = -((self.event.start - reached) // HOUR)   # hours begun by then, rounded up
        if not self.closed and self.event.start + whole * HOUR == reached:
            whole += 1
        self.event = replace(self.event, end=max(self.planned_end, self.event.start + whole * HOUR))
        announced = self.event.closing and self.closed and self.closed >= self.event.closing - SETTLE
        return (now >= self.planned_end + SETTLE and self.shut
                and now - self.closed >= (CLOSED_FOR_ANNOUNCED if announced else CLOSED_FOR))

    def _run(self):
        self._restore()
        scan = None
        scan_started = None
        reconcile_after = 0
        while True:
            now = datetime.now(TOKYO)
            if now < self.event.start:
                time.sleep(min(INTERVAL, (self.event.start - now).total_seconds()))
                continue
            try:
                if not self.packet["finished"]:
                    finish = self._follow(now)
                    if scan is not None and scan.done():
                        completed, scan = scan, None
                        reconcile_after = time.monotonic() + RECONCILE_INTERVAL
                        roots, threads = completed.result()
                        if not finish:
                            # Catch the roots that appeared while the historical scan was running.
                            self.roots, self.threads = roots, threads
                            self.live_since = scan_started
                            self.source.pace = .24
                    if finish:
                        if scan is None:
                            self.source.pace = .12
                            self.roots, self.threads = self._scan(self.threads, finish=True)
                            self._publish_result(datetime.now(TOKYO), finish=True)
                    else:
                        if self.roots is not None:
                            self._collect_live(now)
                            self._publish_result(now)
                        if scan is None and time.monotonic() >= reconcile_after:
                            scan_started = now
                            scan = self.reconciler.submit(self._scan, self.threads)
                if self.packet["finished"] or (self.roots is not None and time.monotonic() - self.last_saved >= 60):
                    durable = self._save()
                    if self.packet["finished"] and durable:
                        today = self.packet["today"]
                        print(f"Final result stored: {self.event.key} total={today['total']} "
                              f"roots={today['roots']} replies={today['replies']}", flush=True)
                        return
            except (OSError, ValueError, KeyError, TypeError) as error:
                print(f"Scratch refresh: {type(error).__name__}", flush=True)
                self._publish(error="Scratchから再取得中")
            time.sleep(60 if self.packet["finished"] else INTERVAL)
