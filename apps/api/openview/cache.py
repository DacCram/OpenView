"""SQLite-backed stale-while-revalidate cache."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable

from .db import get_db, now

log = logging.getLogger("openview.cache")

_inflight: dict[str, asyncio.Task] = {}
_bg: set[asyncio.Task] = set()


class UpstreamError(Exception):
    def __init__(self, detail: str, status: int = 503):
        super().__init__(detail)
        self.detail = detail
        self.status = status


def _read(key: str) -> tuple[Any, int, int] | None:
    rows = get_db().query("SELECT value,fetched_at,ttl FROM cache WHERE key=?", (key,))
    if not rows:
        return None
    r = rows[0]
    try:
        return json.loads(r["value"]), r["fetched_at"], r["ttl"]
    except ValueError:
        return None


def _write(key: str, value: Any, ttl: int) -> None:
    get_db().execute(
        "INSERT INTO cache(key,value,fetched_at,ttl) VALUES(?,?,?,?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value,fetched_at=excluded.fetched_at,ttl=excluded.ttl",
        (key, json.dumps(value), now(), ttl),
    )


async def cache_get(key: str) -> tuple[Any, int, int] | None:
    return await asyncio.to_thread(_read, key)


async def cache_set(key: str, value: Any, ttl: int) -> None:
    await asyncio.to_thread(_write, key, value, ttl)


async def _refresh(key: str, ttl: int, fetch: Callable[[], Awaitable[Any]]) -> Any:
    task = _inflight.get(key)
    if task is None or task.done():
        async def run() -> Any:
            try:
                value = await fetch()
                await cache_set(key, value, ttl)
                return value
            finally:
                _inflight.pop(key, None)

        task = asyncio.ensure_future(run())
        _inflight[key] = task
    # shield so a cancelled request doesn't kill shared refresh
    return await asyncio.shield(task)


def _background(key: str, ttl: int, fetch: Callable[[], Awaitable[Any]]) -> None:
    if key in _inflight and not _inflight[key].done():
        return

    async def go() -> None:
        try:
            await _refresh(key, ttl, fetch)
        except Exception as e:  # noqa: BLE001
            log.warning("background refresh %s failed: %s", key, e)

    t = asyncio.ensure_future(go())
    _bg.add(t)
    t.add_done_callback(_bg.discard)


async def swr(
    key: str,
    ttl: int | Callable[[], int],
    fetch: Callable[[], Awaitable[Any]],
    force: bool = False,
) -> tuple[Any, bool]:
    """Return (value, stale). Raises UpstreamError if nothing cached and fetch fails."""
    ttl_s = ttl() if callable(ttl) else ttl
    hit = await cache_get(key)
    if hit and not force:
        value, fetched_at, hit_ttl = hit
        if now() - fetched_at < hit_ttl:
            return value, False
        _background(key, ttl_s, fetch)
        return value, True
    try:
        return await _refresh(key, ttl_s, fetch), False
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        if hit:
            log.warning("refresh %s failed, serving stale: %s", key, e)
            return hit[0], True
        if isinstance(e, UpstreamError):
            raise
        raise UpstreamError(f"{type(e).__name__}: {e}") from e
