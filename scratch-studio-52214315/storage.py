"""Persist aggregate checkpoints and cache public avatar images."""

import hashlib
import re
import sqlite3
import threading
import time
from contextlib import closing
from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS akuma_results (
        event_key TEXT PRIMARY KEY, saved_at BIGINT NOT NULL, payload TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS akuma_avatars (
        user_id BIGINT PRIMARY KEY, saved_at BIGINT NOT NULL,
        mime TEXT NOT NULL, image BYTEA NOT NULL
    )""",
)
AVATAR_AGE = 14 * 86400
IMAGE_LIMIT = 384 * 1024
MAX_AVATAR_EDGE = 72


def avatar_image(data):
    if not data or len(data) > IMAGE_LIMIT:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data.startswith((b"GIF87a", b"GIF89a")):
        mime = "image/gif"
    elif data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        return None
    try:
        from PIL import Image
    except ImportError:
        return (mime, data) if len(data) <= 96 * 1024 else None
    try:
        with Image.open(BytesIO(data)) as image:
            if max(image.size) > 2048:
                return None
            image.thumbnail((MAX_AVATAR_EDGE, MAX_AVATAR_EDGE), Image.Resampling.LANCZOS)
            result = BytesIO()
            image.convert("RGBA").save(result, "WEBP", quality=78, method=3)
            return "image/webp", result.getvalue()
    except (OSError, Image.DecompressionBombError, ValueError):
        return None


class Store:
    def __init__(self, path, dsn=None):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.dsn = dsn
        self.pg = None
        self.retry_after = 0
        self.remote_ready = False
        self.guard = threading.Lock()
        self.avatar_locks = [threading.Lock() for _ in range(64)]
        if dsn:
            try:
                import psycopg
                self.pg = psycopg
            except ImportError:
                print("Persistent database driver is unavailable", flush=True)
        with closing(self._local()) as db, db:
            db.execute("PRAGMA journal_mode=WAL")
            for statement in SCHEMA:
                db.execute(statement)

    def _local(self):
        return sqlite3.connect(self.path, timeout=3)

    def _remote(self, sql, args, write):
        if not self.pg or time.monotonic() < self.retry_after:
            return None
        try:
            with self.pg.connect(self.dsn, connect_timeout=3, options="-c statement_timeout=3000") as db:
                if not self.remote_ready:
                    with self.guard:
                        if not self.remote_ready:
                            for statement in SCHEMA:
                                db.execute(statement)
                            db.commit()
                            self.remote_ready = True
                            print("Persistent database ready", flush=True)
                cursor = db.execute(sql.replace("?", "%s"), args)
                return True if write else cursor.fetchone()
        except self.pg.Error:
            self.retry_after = time.monotonic() + 30
            self.remote_ready = False
            print("Persistent database temporarily unreachable", flush=True)
            return None

    def _read(self, query, key):
        with closing(self._local()) as db:
            local = db.execute(query, (key,)).fetchone()
        remote = self._remote(query, (key,), False)
        return max((row for row in (local, remote) if row is not None),
                   key=lambda row: row[0], default=None)

    def _write(self, query, values):
        with closing(self._local()) as db, db:
            db.execute(query, values)
        return bool(self._remote(query, values, True)) if self.dsn else True

    def load_result(self, key):
        row = self._read("SELECT saved_at, payload FROM akuma_results WHERE event_key=?", key)
        return row[1] if row else None

    def save_result(self, key, payload):
        return self._write(
            """INSERT INTO akuma_results(event_key,saved_at,payload) VALUES (?,?,?)
               ON CONFLICT(event_key) DO UPDATE SET saved_at=excluded.saved_at, payload=excluded.payload
               WHERE excluded.saved_at >= akuma_results.saved_at""",
            (key, int(time.time()), payload),
        )

    def _cache_avatar(self, ident, row, remote=False):
        query = """INSERT INTO akuma_avatars(user_id,saved_at,mime,image) VALUES (?,?,?,?)
                   ON CONFLICT(user_id) DO UPDATE SET saved_at=excluded.saved_at,
                   mime=excluded.mime, image=excluded.image
                   WHERE excluded.saved_at >= akuma_avatars.saved_at"""
        values = (ident, row[0], row[1], bytes(row[2]))
        if remote:
            self._write(query, values)
        else:
            with closing(self._local()) as db, db:
                db.execute(query, values)

    def avatar(self, ident):
        query = "SELECT saved_at, mime, image FROM akuma_avatars WHERE user_id=?"
        with self.avatar_locks[ident % len(self.avatar_locks)]:
            with closing(self._local()) as db:
                row = db.execute(query, (ident,)).fetchone()
            if row and time.time() - row[0] < AVATAR_AGE:
                return row[1], bytes(row[2]), row[0]
            saved = self._remote(query, (ident,), False)
            if saved and (not row or saved[0] > row[0]):
                row = saved
                self._cache_avatar(ident, row)
            if not row or time.time() - row[0] >= AVATAR_AGE:
                try:
                    url = f"https://cdn2.scratch.mit.edu/get_image/user/{ident}_60x60.png"
                    with urlopen(Request(url, headers={"User-Agent": "Akumagattai/1.0"}), timeout=8) as response:
                        image = avatar_image(response.read(IMAGE_LIMIT + 1))
                    if image:
                        row = (int(time.time()), *image)
                        self._cache_avatar(ident, row, remote=True)
                except OSError:
                    pass
            return (row[1], bytes(row[2]), row[0]) if row else None


def avatar_id(path):
    match = re.fullmatch(r"/media/avatar/([1-9][0-9]{0,10})", path)
    return int(match.group(1)) if match else None


def etag(data):
    return '"' + hashlib.sha256(data).hexdigest()[:24] + '"'
