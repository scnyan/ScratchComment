"""Collect public Scratch comments in the Akumagattai event window."""

import json
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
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
        # The same counts split by home studio: るる雑, 過疎スタ, unknown
        def split(people):
            groups = [0, 0, 0]
            for person in people:
                groups[homes.get(person, 2)] += 1
            return groups
        arrivals = [[] for _ in range(hours * 4)]
        for person, quarter in first.items():
            arrivals[quarter].append(person)
        result["people"]["homes"] = {"hours": [split(people) for people in present],
                                     "joined": [split(people) for people in arrivals]}
    result["posts"] = rank(result.pop("send"), authors, result.pop("authored_roots"))
    result["received"] = rank(result.pop("receive"), authors)
    return result


class ScratchSource:
    def __init__(self, studio):
        self.base = f"{BASE}/{studio}/comments"
        self.next_request = 0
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

    def _page(self, offset, root):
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


HOME_STUDIOS = (52261259, 51980154)  # るる雑, 過疎スタ
HOME_WINDOW = timedelta(days=5)
HOME_SHARE = .6


def sort_homes(counts):
    """A person belongs to the studio that holds at least 60% of their comments from before the event."""
    homes = {}
    for person in {person for count in counts for person in count}:
        written = [count[person] for count in counts]
        if max(written) >= HOME_SHARE * sum(written):
            homes[person] = written.index(max(written))
    return homes


def read_homes(start, sources=None):
    """Count who wrote in each home studio during the days before the event, so the event itself never moves anyone."""
    def count(source):
        written = {}
        for page in range(MAX_PAGES):
            rows, size = source.page(page * PAGE)
            written.update((row.id, row.author_id) for row in rows
                           if row.author_id and start - HOME_WINDOW <= row.when < start)
            if size < PAGE or (rows and rows[-1].when < start - HOME_WINDOW):
                break
        return Counter(written.values())
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="scratch-homes") as pool:
        return sort_homes(list(pool.map(count, sources or [ScratchSource(studio) for studio in HOME_STUDIOS])))


SETTLE = timedelta(minutes=2)
INTERVAL = 12
MAX_PAGES = 5000  # 200,000 comments; the nine-hour trial had about 15,000 root comments
ROOT_LOOKBACK = timedelta(days=8)
REPLY_REFRESH_SECONDS = 1800  # Threads whose reply count changed are always read again
RECONCILE_INTERVAL = 120
LIVE_ROOT_OVERLAP = timedelta(minutes=1)


class Feed:
    def __init__(self, event, store, legacy_path=None, source=None):
        self.event = event
        self.store = store
        self.source = source or ScratchSource(event.studio)
        self.legacy_path = legacy_path
        self.last_saved = 0
        self.changed = threading.Condition()
        self.roots = None
        self.threads = {}
        self.live_since = None
        self.homes = None
        self.pool = ThreadPoolExecutor(max_workers=5, thread_name_prefix="scratch-replies")
        self.reconciler = ThreadPoolExecutor(max_workers=1, thread_name_prefix="scratch-history")
        self.packet = {
            "studio": event.studio, "start": event.start.isoformat(), "end": event.end.isoformat(),
            "event": event.key, "tentative": event.tentative,
            "revision": 0, "updated": None, "ready": False, "error": None,
            "finished": False, "today": summarize({}, {}, event, event.end),
        }
    def start(self):
        if self.event.studio:
            threading.Thread(target=self._run, daemon=True, name=f"scratch-{self.event.key}").start()
            if self.event.homes:
                threading.Thread(target=self._find_homes, daemon=True, name="scratch-homes").start()

    def _find_homes(self):
        while datetime.now(TOKYO) < self.event.start:
            time.sleep(30)
        while not self.packet["finished"]:
            try:
                self.homes = read_homes(self.event.start)
                print(f"Home studios known for {len(self.homes)} people", flush=True)
                return
            except (OSError, ValueError, KeyError, TypeError) as error:
                print(f"Home studios: {type(error).__name__}", flush=True)
                time.sleep(60)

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
            if all(saved.get(k) == self.packet[k] for k in ("studio", "start", "end")):
                self._publish(**{key: saved[key] for key in ("today", "finished", "updated", "ready")})
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def _key(self):
        return f"{self.event.key}:{self.event.studio}:{self.event.start.isoformat()}:{self.event.end.isoformat()}"

    def _save(self):
        checkpoint = {**self.packet, "error": None}
        durable = self.store.save_result(self._key(), json.dumps(checkpoint, ensure_ascii=False))
        self.last_saved = time.monotonic()
        return durable

    def snapshot(self):
        with self.changed:
            packet = self.packet
        if self.event.ranked:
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
                         if coverage_start <= row.when < self.event.end
                         and (horizon <= row.when or (include_head and page == 0)))
            if count < PAGE or (rows and rows[-1].when < horizon):
                return roots
        raise ValueError("Root page limit reached")

    def _thread(self, root):
        replies = {}
        for page in range(MAX_PAGES):
            rows, count = self.source.page(page * PAGE, root.id)
            replies.update((row.id, row) for row in rows if self.event.start <= row.when < self.event.end)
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
                      updated=datetime.now(TOKYO).isoformat(), error=None, ready=True, finished=finish)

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
                    finish = now >= self.event.end + SETTLE
                    if scan is not None and scan.done():
                        completed, scan = scan, None
                        reconcile_after = time.monotonic() + RECONCILE_INTERVAL
                        roots, threads = completed.result()
                        if not finish:
                            # Catch the roots that appeared while the historical scan was running.
                            self.roots, self.threads = roots, threads
                            self.live_since = scan_started
                    if finish:
                        if scan is None:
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
