from __future__ import annotations

import asyncio
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Iterable

from .config import settings

SCHEMA_VERSION = 2

MIGRATIONS: list[str] = [
    """
    CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, value TEXT NOT NULL, fetched_at INTEGER NOT NULL, ttl INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS watchlist(symbol TEXT PRIMARY KEY, position INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS universe(symbol TEXT PRIMARY KEY, name TEXT, sector TEXT, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS alerts(
        id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, type TEXT NOT NULL, threshold REAL,
        active INTEGER NOT NULL DEFAULT 1, createdAt INTEGER NOT NULL, lastTriggeredAt INTEGER,
        cooldownSec INTEGER NOT NULL DEFAULT 3600);
    CREATE TABLE IF NOT EXISTS alert_events(
        id INTEGER PRIMARY KEY AUTOINCREMENT, alertId INTEGER, symbol TEXT NOT NULL, message TEXT NOT NULL,
        price REAL, ts INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_alert_events_ts ON alert_events(ts);
    CREATE TABLE IF NOT EXISTS presets(
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS prefs(key TEXT PRIMARY KEY, json TEXT NOT NULL);
    """,
    # v2: per-symbol chart drawings (DrawingManager.exportJSON() string)
    """
    CREATE TABLE IF NOT EXISTS drawings(symbol TEXT PRIMARY KEY, json TEXT NOT NULL, updatedAt INTEGER NOT NULL);
    """,
]

DEFAULT_WATCHLIST = ["NVDA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "TSM", "TSLA", "AMD", "HOOD", "BTC-USD"]


class Database:
    def __init__(self, path: str):
        self.path = path
        if path != ":memory:":
            Path(path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            self._conn.execute("PRAGMA busy_timeout=5000")
        self.migrate()

    def migrate(self) -> None:
        with self._lock:
            ver = self._conn.execute("PRAGMA user_version").fetchone()[0]
            for i in range(ver, len(MIGRATIONS)):
                self._conn.executescript(MIGRATIONS[i])
                self._conn.execute(f"PRAGMA user_version={i + 1}")
            if self._conn.execute("SELECT COUNT(*) FROM watchlist").fetchone()[0] == 0 and not self.get_pref_sync("_watchlist_seeded"):
                for i, s in enumerate(DEFAULT_WATCHLIST):
                    self._conn.execute("INSERT OR IGNORE INTO watchlist VALUES(?,?)", (s, i))
                self.set_pref_sync("_watchlist_seeded", True)

    # sync primitives
    def execute(self, sql: str, params: Iterable[Any] = ()) -> sqlite3.Cursor:
        with self._lock:
            return self._conn.execute(sql, tuple(params))

    def query(self, sql: str, params: Iterable[Any] = ()) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, tuple(params)).fetchall()]

    def transaction(self, statements: list[tuple[str, tuple]]) -> None:
        with self._lock:
            self._conn.execute("BEGIN")
            try:
                for sql, p in statements:
                    self._conn.execute(sql, p)
                self._conn.execute("COMMIT")
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def get_pref_sync(self, key: str) -> Any:
        rows = self.query("SELECT json FROM prefs WHERE key=?", (key,))
        return json.loads(rows[0]["json"]) if rows else None

    def set_pref_sync(self, key: str, value: Any) -> None:
        self.execute("INSERT INTO prefs(key,json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET json=excluded.json", (key, json.dumps(value)))

    # async wrappers
    async def aexecute(self, sql: str, params: Iterable[Any] = ()) -> int:
        def _f() -> int:
            return self.execute(sql, params).lastrowid or 0
        return await asyncio.to_thread(_f)

    async def aquery(self, sql: str, params: Iterable[Any] = ()) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self.query, sql, params)

    def close(self) -> None:
        with self._lock:
            self._conn.close()


_db: Database | None = None


def get_db() -> Database:
    global _db
    if _db is None:
        _db = Database(settings.db_path)
    return _db


def set_db(db: Database | None) -> None:
    global _db
    _db = db


def now() -> int:
    return int(time.time())
