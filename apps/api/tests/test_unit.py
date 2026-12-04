import asyncio

import pytest

from openview import alerts, indicators as ind, services
from openview.cache import UpstreamError, swr
from openview.db import get_db, now
from openview.providers import news, yahoo
from tests.conftest import make_candles, make_quote


def test_sma_rsi():
    assert ind.sma([1, 2, 3, 4], 2) == 3.5
    assert ind.sma([1], 2) is None
    assert ind.rsi(list(range(1, 40))) == 100.0
    assert ind.rsi(list(range(40, 1, -1))) == pytest.approx(0.0)
    closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28]
    assert ind.rsi(closes, 14) == pytest.approx(70.46, abs=0.1)
    assert ind.rsi([1, 2], 14) is None


def test_rel_volume_and_high():
    assert ind.rel_volume([100] * 30 + [300]) == pytest.approx(3.0)
    assert ind.pct_from_high([90], [100, 120]) == pytest.approx(-25.0)


def test_resample_4h():
    c = [{"t": 4 * 3600 * 10 + i * 3600, "o": i, "h": i + 1, "l": i - 1, "c": i, "v": 10} for i in range(8)]
    out = yahoo.resample_4h(c)
    assert len(out) == 2
    assert out[0]["o"] == 0 and out[0]["c"] == 3 and out[0]["v"] == 40 and out[0]["h"] == 4 and out[0]["l"] == -1


def test_clamp_range():
    assert yahoo.clamp_range("1m", "1y") == "5d"
    assert yahoo.clamp_range("1d", "max") == "max"
    assert yahoo.clamp_range("60m", "5y") == "2y"


def test_map_quote_extended():
    q = yahoo.map_quote({"symbol": "AAPL", "regularMarketPrice": 10, "marketState": "POST", "postMarketPrice": 11, "postMarketChangePercent": 10.0})
    assert q["extPrice"] == 11 and q["extChangePct"] == 10.0 and q["pe"] is None


def test_compute_row():
    row = services.compute_row("X", "X Corp", "Tech/AI", make_candles(), make_quote("X", 230))
    assert row["sma50"] and row["sma200"] and row["rsi14"] == 100.0
    assert row["pctFrom52wHigh"] < 0 and row["relVolume"] > 0
    assert services.compute_row("X", "X", "S", [], None) is None


def test_parse_rss():
    xml = """<rss><channel><item><title>NVDA surges on AI demand</title><link>https://x/1</link>
    <pubDate>Fri, 04 Dec 2026 02:00:00 GMT</pubDate><description>&lt;p&gt;hi&lt;/p&gt;</description></item>
    <item><title></title><link>https://x/2</link></item></channel></rss>"""
    items = news.parse_rss(xml, "Test", None, {"NVDA"})
    assert len(items) == 1 and items[0]["symbols"] == ["NVDA"] and items[0]["summary"] == "hi"
    assert items[0]["publishedAt"] > 0
    assert news.parse_rss("not xml", "x") == []


async def test_swr_fresh_stale_and_failure():
    calls = {"n": 0}

    async def fetch():
        calls["n"] += 1
        return {"v": calls["n"]}

    v, stale = await swr("k", 100, fetch)
    assert v == {"v": 1} and not stale
    v, stale = await swr("k", 100, fetch)
    assert v == {"v": 1} and not stale and calls["n"] == 1
    get_db().execute("UPDATE cache SET fetched_at=fetched_at-1000")
    v, stale = await swr("k", 100, fetch)
    assert stale and v == {"v": 1}
    await asyncio.sleep(0.2)  # background refresh
    v, stale = await swr("k", 100, fetch)
    assert v == {"v": 2} and not stale

    async def boom():
        raise RuntimeError("down")

    get_db().execute("UPDATE cache SET fetched_at=fetched_at-1000")
    v, stale = await swr("k", 100, boom, force=True)
    assert stale and v == {"v": 2}
    with pytest.raises(UpstreamError):
        await swr("never", 100, boom)


def test_alert_check():
    a = lambda t, th=None: {"symbol": "X", "type": t, "threshold": th}
    assert alerts.check(a("price_above", 10), 11, 0, None)
    assert not alerts.check(a("price_above", 10), 9, 0, None)
    assert alerts.check(a("price_below", 10), 9, 0, None)
    assert alerts.check(a("pct_move", 3), 100, -3.5, None)
    assert not alerts.check(a("pct_move", 3), 100, 2, None)
    assert alerts.check(a("rsi_overbought"), 1, 0, 71)
    assert not alerts.check(a("rsi_overbought"), 1, 0, 69)
    assert alerts.check(a("rsi_oversold"), 1, 0, 29)
    assert alerts.check(a("rsi_oversold", 40), 1, 0, 35)


async def test_evaluate_once_cooldown():
    db = get_db()
    await db.aexecute("INSERT INTO alerts(symbol,type,threshold,active,createdAt,cooldownSec) VALUES('AAA','price_above',50,1,0,600)")
    await db.aexecute("INSERT INTO alerts(symbol,type,threshold,active,createdAt,cooldownSec) VALUES('AAA','rsi_oversold',NULL,1,0,600)")
    await db.aexecute("INSERT INTO alerts(symbol,type,threshold,active,createdAt,cooldownSec) VALUES('AAA','price_below',1,0,0,600)")
    emitted = []

    async def quotes_fn(syms):
        return {"AAA": make_quote("AAA", 60)}

    async def rsi_fn(s):
        return 20.0

    async def emit(ev):
        emitted.append(ev)

    t = now()
    ev = await alerts.evaluate_once(quotes_fn, rsi_fn, emit, ts=t)
    assert len(ev) == 2 and len(emitted) == 2
    assert await alerts.evaluate_once(quotes_fn, rsi_fn, emit, ts=t + 10) == []  # cooldown
    assert len(await alerts.evaluate_once(quotes_fn, rsi_fn, emit, ts=t + 601)) == 2
    assert len(await db.aquery("SELECT * FROM alert_events")) == 4


async def test_get_quotes_stale_on_failure(monkeypatch):
    async def ok(symbols):
        return [make_quote(s) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", ok)
    qs, stale = await services.get_quotes(["AAA", "BBB"])
    assert len(qs) == 2 and not stale
    get_db().execute("UPDATE cache SET fetched_at=fetched_at-100000")

    async def bad(symbols):
        raise UpstreamError("nope")

    monkeypatch.setattr(yahoo, "quotes", bad)
    qs, stale = await services.get_quotes(["AAA", "BBB"])
    assert len(qs) == 2 and stale
    with pytest.raises(UpstreamError):
        await services.get_quotes(["ZZZ"])

