"""Yahoo gate: 429 circuit breaker, singleflight, token bucket (no network)."""
import asyncio

import pytest

from openview.cache import ProviderCooldown, TokenBucket, UpstreamError
from openview.providers import yahoo

CALLS = {"n": 0}


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


@pytest.fixture(autouse=True)
def gate(monkeypatch):
    yahoo.reset_gate()
    yahoo.bucket = TokenBucket(1e6, 1e6)  # rate limiting is tested separately
    clock = Clock()
    monkeypatch.setattr(yahoo, "_clock", clock)
    CALLS["n"] = 0
    yield clock
    yahoo.reset_gate()


def rate_limited(*_a):
    CALLS["n"] += 1
    raise RuntimeError("HTTP Error 429: Too Many Requests")


def ok(x=1):
    CALLS["n"] += 1
    return x


def boom(*_a):
    CALLS["n"] += 1
    raise ValueError("nope")


def test_is_rate_limited_variants():
    class YFRateLimitError(Exception):
        pass

    class Resp:
        status_code = 429

    e = RuntimeError("x")
    e.response = Resp()  # type: ignore[attr-defined]
    assert yahoo.is_rate_limited(YFRateLimitError("anything"))
    assert yahoo.is_rate_limited(e)
    assert yahoo.is_rate_limited(RuntimeError("Too Many Requests. Rate limited."))
    assert not yahoo.is_rate_limited(RuntimeError("HTTP 500 at port 14290"))
    wrapped = RuntimeError("wrapper")
    wrapped.__cause__ = RuntimeError("429")
    assert yahoo.is_rate_limited(wrapped)


async def test_429_opens_breaker_without_retries_and_fails_fast():
    with pytest.raises(ProviderCooldown) as ei:
        await yahoo.call(rate_limited, retries=3)
    assert CALLS["n"] == 1  # no retries on 429
    assert isinstance(ei.value, UpstreamError)
    st = yahoo.breaker_state()
    assert st["state"] == "cooldown" and st["trips"] == 1 and st["until"] is not None
    with pytest.raises(ProviderCooldown):
        await yahoo.call(ok)
    assert CALLS["n"] == 1  # breaker open: upstream not touched


async def test_cooldown_doubles_and_half_open_single_probe(gate):
    with pytest.raises(ProviderCooldown):
        await yahoo.call(rate_limited)
    assert yahoo.breaker.open_until - gate.t == 30
    gate.t += 31  # cool-down over -> half-open
    assert yahoo.breaker_state()["state"] == "ok"
    with pytest.raises(ProviderCooldown):  # probe is a 429 again -> doubled
        await yahoo.call(rate_limited)
    assert yahoo.breaker.open_until - gate.t == 60 and yahoo.breaker_state()["trips"] == 2
    gate.t += 61
    assert await yahoo.call(ok, 7) == 7  # probe succeeds -> closed, trips reset
    assert yahoo.breaker_state() == {"state": "ok", "until": None, "trips": 0, "totalTrips": 2}
    assert await yahoo.call(ok, 8) == 8


async def test_cooldown_capped_at_900s(gate):
    for _ in range(12):
        with pytest.raises(ProviderCooldown):
            await yahoo.call(rate_limited)
        gate.t += 1000
    assert yahoo.breaker.open_until - gate.t + 1000 == 900


async def test_half_open_allows_only_one_probe(gate):
    with pytest.raises(ProviderCooldown):
        await yahoo.call(rate_limited)
    gate.t += 31
    assert yahoo.breaker.check() is True  # first caller becomes the probe
    with pytest.raises(ProviderCooldown):  # everyone else keeps failing fast while it is in flight
        await yahoo.call(ok)
    yahoo.breaker.probing = False


async def test_non_429_errors_still_retry_with_backoff(monkeypatch):
    slept = []

    async def fake_sleep(s):
        slept.append(s)

    monkeypatch.setattr(yahoo.asyncio, "sleep", fake_sleep)
    with pytest.raises(UpstreamError) as ei:
        await yahoo.call(boom, retries=3)
    assert not isinstance(ei.value, ProviderCooldown)
    assert CALLS["n"] == 3 and len(slept) == 2
    assert yahoo.breaker_state()["state"] == "ok"


async def test_singleflight_coalesces_identical_concurrent_calls():
    def slow_fetch(sym):
        CALLS["n"] += 1
        import time

        time.sleep(0.15)
        return sym.lower()

    # module-level-looking identity is required; give the function a stable qualname
    slow_fetch.__qualname__ = "slow_fetch"
    res = await asyncio.gather(*[yahoo.call(slow_fetch, "AAA") for _ in range(6)], yahoo.call(slow_fetch, "BBB"))
    assert res == ["aaa"] * 6 + ["bbb"]
    assert CALLS["n"] == 2  # one upstream call per distinct key
    assert await yahoo.call(slow_fetch, "AAA") == "aaa" and CALLS["n"] == 3  # finished flights are not cached


async def test_lambdas_and_closures_are_not_coalesced():
    res = await asyncio.gather(yahoo.call(lambda: ok(1)), yahoo.call(lambda: ok(2)))
    assert sorted(res) == [1, 2] and CALLS["n"] == 2


async def test_singleflight_survives_one_caller_cancelled():
    def slow(sym):
        import time

        time.sleep(0.1)
        return sym

    slow.__qualname__ = "slow"
    t1 = asyncio.ensure_future(yahoo.call(slow, "X"))
    t2 = asyncio.ensure_future(yahoo.call(slow, "X"))
    await asyncio.sleep(0.02)
    t1.cancel()
    assert await t2 == "X"


async def test_token_bucket_paces_requests():
    clock = Clock()
    b = TokenBucket(2.0, 4, clock=clock)
    assert all(b.try_acquire() for _ in range(4)) and not b.try_acquire()
    clock.t += 1.0
    assert b.try_acquire() and b.try_acquire() and not b.try_acquire()
    assert not TokenBucket(1.0, 5, clock=clock).try_acquire(1, reserve=5)  # headroom is kept for priority callers
    slow = TokenBucket(20.0, 1)
    t0 = asyncio.get_running_loop().time()
    await slow.acquire()
    await slow.acquire()
    await slow.acquire()
    assert asyncio.get_running_loop().time() - t0 >= 0.09  # 2 extra tokens at 20/s


def test_clamp_range_and_ytd():
    assert yahoo.clamp_range("5m", "ytd") in ("1mo", "ytd")
    assert yahoo.clamp_range("1m", "1mo") == "5d"
    assert yahoo.clamp_range("1d", "ytd") == "ytd" and "ytd" in yahoo.RANGES
