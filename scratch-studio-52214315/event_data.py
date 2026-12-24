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
    hidden: bool = False  # Collected and stored, but never served by the site or its API


def schedule(key, studio, start, end, tentative=False):
    return Event(key, studio, datetime.fromisoformat(start), datetime.fromisoformat(end), tentative)


TRIAL = schedule("trial", 52214315, "2026-12-05T18:00:00+09:00", "2026-12-06T03:00:00+09:00")
MAIN = schedule(
    "main",
    int(os.environ["MAIN_STUDIO_ID"]) if os.environ.get("MAIN_STUDIO_ID") else None,
    os.environ.get("MAIN_START", "2026-12-31T18:00:00+09:00"),
    os.environ.get("MAIN_END", "2027-01-01T03:00:00+09:00"),
    tentative=os.environ.get("MAIN_CONFIRMED") != "1",
)
CHRISTMAS = Event("christmas", 51999990, datetime.fromisoformat("2026-12-24T19:00:00+09:00"),
                  datetime.fromisoformat("2026-12-24T21:00:00+09:00"), False, hidden=True)
EVENTS = {event.key: event for event in (TRIAL, MAIN, CHRISTMAS)}
PUBLIC = {key: event for key, event in EVENTS.items() if not event.hidden}
