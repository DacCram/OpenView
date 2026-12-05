"""SQLite-backed stale-while-revalidate cache."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any, Awaitable, Callable

from .db import get_db, now

log = logging.getLogger("openview.cache")

_inflight: dict[str, asyncio.Task] = {}
_bg: set[asyncio.Task] = set()
_failed: dict[str, float] = {}  # key -> monotonic time of the last failed refresh (short backoff while upstream is down)

INLINE_TIMEOUT = 4.0  # seconds an expired entry's request waits for a refresh before the stale value is served
FAIL_BACKOFF = 15.0  # after a failed refresh, serve stale without retrying inline for this long


class UpstreamError(Exception):
    def __init__(self, detail: str, status: int = 503):
        super().__init__(detail)
        self.detail = detail
        self.status = status


class ProviderCooldown(UpstreamError):
    """An upstream provider is rate-limited (circuit breaker open): fail fast, callers fall back / serve stale."""

    def __init__(self, detail: str, until: float | None = None, provider: str = "yahoo"):
        super().__init__(detail, 503)
        self.until = until
        self.provider = provider


class TokenBucket:
    """Token bucket. `acquire` (async) reserves FIFO-fairly and sleeps until its tokens exist (cost may exceed the
    burst: the balance goes negative and later callers wait behind it); `try_acquire` never waits."""

    def __init__(self, rate_per_sec: float, burst: float, clock: Callable[[], float] = time.monotonic):
        self.rate = float(rate_per_sec)
        self.burst = float(burst)
        self._clock = clock
        self.tokens = float(burst)
        self._t = clock()

    def _refill(self) -> None:
        t = self._clock()
        self.tokens = min(self.burst, self.tokens + (t - self._t) * self.rate)
        self._t = t

    def available(self) -> float:
        self._refill()
        return self.tokens

    def try_acquire(self, n: float = 1.0, reserve: float = 0.0) -> bool:
        """Take `n` tokens if at least `n + reserve` are available (reserve keeps headroom for higher-priority callers)."""
        self._refill()
        if self.tokens >= n + reserve:
            self.tokens -= n
            return True
        return False

    async def acquire(self, n: float = 1.0) -> None:
        self._refill()
        self.tokens -= n
        if self.tokens < 0:
            try:
                await asyncio.sleep(-self.tokens / self.rate)
            except asyncio.CancelledError:
                self.tokens += n  # give the reservation back
                raise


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


def _consume(t: asyncio.Task) -> None:
    """Mark a refresh task's exception as retrieved (callers may have given up waiting on it)."""
    if not t.cancelled():
        t.exception()


async def _refresh(key: str, ttl: int, fetch: Callable[[], Awaitable[Any]]) -> Any:
    task = _inflight.get(key)
    if task is None or task.done():
        async def run() -> Any:
            try:
                value = await fetch()
                await cache_set(key, value, ttl)
                _failed.pop(key, None)
                return value
            except asyncio.CancelledError:
                raise
            except Exception:
                _failed[key] = time.monotonic()
                raise
            finally:
                _inflight.pop(key, None)

        task = asyncio.ensure_future(run())
        task.add_done_callback(_consume)
        _inflight[key] = task
    # shield so a cancelled/timed-out request doesn't kill the shared refresh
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
    inline_timeout: float = INLINE_TIMEOUT,
) -> tuple[Any, bool]:
    """Return (value, stale). See `swr_ex` (same semantics, also returns when the value was fetched)."""
    value, stale, _ = await swr_ex(key, ttl, fetch, force, inline_timeout)
    return value, stale


async def swr_ex(
    key: str,
    ttl: int | Callable[[], int],
    fetch: Callable[[], Awaitable[Any]],
    force: bool = False,
    inline_timeout: float = INLINE_TIMEOUT,
) -> tuple[Any, bool, int]:
    """Return (value, stale, fetchedAt unix seconds). Raises UpstreamError if nothing cached and fetch fails.

    `stale` means "the upstream refresh failed (or is too slow)", never merely "the TTL elapsed":
    an expired entry is refreshed inline (up to `inline_timeout` seconds); only if that fails or times out is the
    old value served with stale=True, while a timed-out refresh keeps running in the background.
    """
    ttl_s = ttl() if callable(ttl) else ttl
    hit = await cache_get(key)
    if hit and not force:
        value, fetched_at, hit_ttl = hit
        if now() - fetched_at < hit_ttl:
            return value, False, fetched_at
        failed_at = _failed.get(key)
        if failed_at is not None and time.monotonic() - failed_at < FAIL_BACKOFF and key not in _inflight:
            return value, True, fetched_at  # upstream just failed: don't make every request pay for another attempt
        try:
            return await asyncio.wait_for(_refresh(key, ttl_s, fetch), inline_timeout), False, now()
        except asyncio.CancelledError:
            raise
        except asyncio.TimeoutError:
            log.warning("refresh %s slow (> %.1fs), serving stale while it continues", key, inline_timeout)
            return value, True, fetched_at
        except Exception as e:  # noqa: BLE001
            log.warning("refresh %s failed, serving stale: %s", key, e)
            return value, True, fetched_at
    try:
        return await _refresh(key, ttl_s, fetch), False, now()
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        if hit:
            log.warning("refresh %s failed, serving stale: %s", key, e)
            return hit[0], True, hit[1]
        if isinstance(e, UpstreamError):
            raise
        raise UpstreamError(f"{type(e).__name__}: {e}") from e
