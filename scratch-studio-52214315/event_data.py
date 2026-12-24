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


def schedule(key, studio, start, end, tentative=False, ranked=True):
    return Event(key, studio, datetime.fromisoformat(start), datetime.fromisoformat(end), tentative, ranked)


TRIAL = schedule("trial", 52214315, "2026-12-05T18:00:00+09:00", "2026-12-06T03:00:00+09:00")
MAIN = schedule(
    "main",
    int(os.environ["MAIN_STUDIO_ID"]) if os.environ.get("MAIN_STUDIO_ID") else None,
    os.environ.get("MAIN_START", "2026-12-31T18:00:00+09:00"),
    os.environ.get("MAIN_END", "2027-01-01T03:00:00+09:00"),
    tentative=os.environ.get("MAIN_CONFIRMED") != "1",
    ranked=False,
)
CHRISTMAS = schedule("christmas", 51999990, "2026-12-24T19:00:00+09:00", "2026-12-24T21:00:00+09:00", ranked=False)
EVENTS = {event.key: event for event in (TRIAL, CHRISTMAS, MAIN)}
