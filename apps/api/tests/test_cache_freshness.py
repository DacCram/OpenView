"""v3 freshness: `stale` means "upstream refresh failed", never "TTL elapsed"."""
import asyncio

import pytest

from openview import cache, services
from openview.cache import UpstreamError, swr
from openview.providers import yahoo
from tests.conftest import make_candles, make_quote


class Clock:
    """Time-travel for the cache layer (cache.now / services.now are what decide freshness)."""

    def __init__(self, t: int = 1_800_000_000):
        self.t = t

    def __call__(self) -> int:
        return self.t


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(cache, "now", c)
    monkeypatch.setattr(services, "now", c)
    return c


async def test_swr_expired_refreshes_inline_not_stale(clock):
    n = {"c": 0}

    async def fetch():
        n["c"] += 1
        return {"v": n["c"]}

    assert await swr("k", 60, fetch) == ({"v": 1}, False)
    clock.t += 61
    assert await swr("k", 60, fetch) == ({"v": 2}, False)  # expired -> refreshed inline, fresh
    assert await swr("k", 60, fetch) == ({"v": 2}, False) and n["c"] == 2


async def test_swr_concurrent_expired_requests_share_one_refresh(clock):
    n = {"c": 0}

    async def fetch():
        n["c"] += 1
        await asyncio.sleep(0.05)
        return n["c"]

    await swr("k", 10, fetch)
    clock.t += 11
    res = await asyncio.gather(*[swr("k", 10, fetch) for _ in range(5)])
    assert n["c"] == 2 and all(v == 2 and not st for v, st in res)


async def test_swr_failure_serves_stale_and_backs_off(clock):
    n = {"c": 0}
    ok = {"v": True}

    async def fetch():
        n["c"] += 1
        if not ok["v"]:
            raise RuntimeError("down")
        return "A"

    await swr("k", 10, fetch)
    clock.t += 11
    ok["v"] = False
    assert await swr("k", 10, fetch) == ("A", True)
    calls = n["c"]
    assert await swr("k", 10, fetch) == ("A", True)  # inside the failure backoff: no new upstream attempt
    assert n["c"] == calls
    cache._failed.clear()
    ok["v"] = True
    assert await swr("k", 10, fetch) == ("A", False)  # recovered


async def test_swr_slow_refresh_serves_stale_then_fills_cache(clock):
    async def first():
        return "old"

    async def slow():
        await asyncio.sleep(0.3)
        return "new"

    await swr("k", 10, first)
    clock.t += 11
    v, stale = await swr("k", 10, slow, inline_timeout=0.05)
    assert (v, stale) == ("old", True)
    await asyncio.sleep(0.4)  # refresh kept running in the background
    assert await swr("k", 10, slow, inline_timeout=0.05) == ("new", False)


async def test_get_quotes_expired_refresh_inline_single_batch(clock, monkeypatch):
    calls = []

    async def quotes(symbols):
        calls.append(list(symbols))
        return [make_quote(s, 100 + len(calls)) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", quotes)
    qs, stale = await services.get_quotes(["AAA", "BBB", "CCC"])
    assert len(qs) == 3 and not stale
    clock.t += 3600
    qs, stale = await services.get_quotes(["AAA", "BBB", "CCC"])
    assert not stale and calls[1] == ["AAA", "BBB", "CCC"] and qs[0]["price"] == 102  # ONE batch call, fresh values


async def test_get_quotes_failure_and_slow_are_stale(clock, monkeypatch):
    async def ok(symbols):
        return [make_quote(s, 100) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", ok)
    await services.get_quotes(["AAA", "BBB"])
    clock.t += 3600

    async def slow(symbols):
        await asyncio.sleep(0.3)
        return [make_quote(s, 222) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", slow)
    qs, stale = await services.get_quotes(["AAA", "BBB"], inline_timeout=0.05)
    assert stale and qs[0]["price"] == 100
    await asyncio.sleep(0.4)  # background batch filled the cache
    qs, stale = await services.get_quotes(["AAA", "BBB"], inline_timeout=0.05)
    assert not stale and qs[0]["price"] == 222

    clock.t += 3600

    async def bad(symbols):
        raise UpstreamError("down")

    monkeypatch.setattr(yahoo, "quotes", bad)
    qs, stale = await services.get_quotes(["AAA", "BBB"])
    assert stale and len(qs) == 2


@pytest.fixture
def mocked(monkeypatch):
    calls = {"quotes": 0, "candles": 0, "spark": 0}

    async def quotes(symbols):
        calls["quotes"] += 1
        return [make_quote(s, 100 + calls["quotes"], pct=(i % 7) - 3) for i, s in enumerate(symbols)]

    async def candles(symbol, interval, rng):
        calls["candles"] += 1
        return make_candles(30)

    async def spark(symbols):
        calls["spark"] += 1
        return {s: [1.0, 2.0, 3.0] for s in symbols}

    async def profile(symbol):
        return {"description": "d", "sector": "Tech", "industry": "Chips", "metrics": {}}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(yahoo, "spark", spark)
    monkeypatch.setattr(yahoo, "profile", profile)
    return calls


def test_endpoints_not_stale_after_ttl_expiry(client, clock, mocked):
    for path in ("/api/dashboard", "/api/quotes?symbols=AAPL,MSFT", "/api/quote/AAPL", "/api/candles/AAPL?interval=1d&range=1y",
                 "/api/candles/AAPL?interval=5m&range=5d"):
        assert client.get(path).json()["stale"] is False, path
    before = dict(mocked)
    clock.t += 7 * 3600  # beyond every TTL (quotes 20-300s, spark 15m, daily bars 6h, profile 24h... profile 86400 still fresh)
    for path in ("/api/dashboard", "/api/quotes?symbols=AAPL,MSFT", "/api/quote/AAPL", "/api/candles/AAPL?interval=1d&range=1y",
                 "/api/candles/AAPL?interval=5m&range=5d"):
        j = client.get(path).json()
        assert j["stale"] is False, path
    assert mocked["quotes"] > before["quotes"] and mocked["candles"] > before["candles"] and mocked["spark"] > before["spark"]
    d = client.get("/api/dashboard").json()
    assert d["stale"] is False and d["indices"] and d["movers"]["gainers"] is not None


def test_dashboard_stale_only_when_upstream_fails(client, clock, mocked, monkeypatch):
    assert client.get("/api/dashboard").json()["stale"] is False
    clock.t += 7 * 3600

    async def bad(symbols):
        raise UpstreamError("down")

    monkeypatch.setattr(yahoo, "quotes", bad)
    j = client.get("/api/dashboard").json()
    assert j["stale"] is True and j["indices"]


async def test_warm_once_populates_quote_cache(clock, mocked):
    await services.warm_once()
    quotes, _ = services.dashboard_symbols()
    assert {"^GSPC", "BTC-USD", "^TNX", "NVDA"} <= set(quotes)
    qs, stale = await services.get_quotes(quotes)
    assert not stale and len(qs) == len(quotes) and mocked["quotes"] == 1
