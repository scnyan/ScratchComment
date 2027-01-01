"""Configured event windows, each tied to its own Scratch studio."""

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

TOKYO = timezone(timedelta(hours=9), "JST")


@dataclass(frozen=True)
class Event:
    key: str
    studio: int | None
    start: datetime
    end: datetime
    tentative: bool
    ranked: bool = True  # False: per-user counts are stored, but never served by the site or its API
    homes: bool = False  # True: head counts are also split by home studio (るる雑 / 過疎スタ / both / unknown)
    open_end: bool = False  # True: goes on past the planned end until the studio's comments stay closed
    closing: datetime | None = None  # Announced closing of an open-ended event: the ranking opens at this moment

    def shows_ranking(self):
        return self.ranked or self.closing is not None and datetime.now(TOKYO) >= self.closing


def schedule(key, studio, start, end, tentative=False, ranked=True, homes=False, open_end=False, closing=None):
    return Event(key, studio, datetime.fromisoformat(start), datetime.fromisoformat(end), tentative, ranked, homes, open_end,
                 datetime.fromisoformat(closing) if closing else None)


TRIAL = schedule("trial", 52214315, "2026-12-05T18:00:00+09:00", "2026-12-06T03:00:00+09:00")
MAIN = schedule(
    "main",
    int(os.environ.get("MAIN_STUDIO_ID") or 52286070),
    os.environ.get("MAIN_START", "2026-12-31T18:00:00+09:00"),
    os.environ.get("MAIN_END", "2027-01-01T18:00:00+09:00"),
    tentative=os.environ.get("MAIN_CONFIRMED", "1") != "1",
    ranked=False,
    homes=True,
    open_end=True,   # Extended: it ends when the hosts close the comments
    closing="2027-01-01T19:30:00+09:00",
)
CHRISTMAS = schedule("christmas", 51999990, "2026-12-24T19:00:00+09:00", "2026-12-24T22:00:00+09:00", ranked=False)
EVENTS = {event.key: event for event in (TRIAL, CHRISTMAS, MAIN)}
