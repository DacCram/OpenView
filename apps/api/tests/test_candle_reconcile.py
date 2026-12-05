"""Candle <-> quote reconciliation: the chart's last bar must agree with the live regular-session price (no network)."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from openview import services
from openview.cache import UpstreamError
from openview.providers import market_router, yahoo
from openview.providers.market_router import reconcile_with_quote as rec

NY = ZoneInfo("America/New_York")


def ny(y, mo, d, h=0, mi=0):
    return int(datetime(y, mo, d, h, mi, tzinfo=NY).timestamp())


def utc(y, mo, d, h=0, mi=0):
    return int(datetime(y, mo, d, h, mi, tzinfo=timezone.utc).timestamp())


def bar(t, o=150.0, h=152.0, l=149.0, c=150.57, v=1000):
    return {"t": t, "o": o, "h": h, "l": l, "c": c, "v": v}


def quote(ts, price=138.81, **kw):
    q = {"symbol": "NVDA", "price": price, "ts": ts, "open": 145.0, "high": 146.0, "low": 137.5, "volume": 90_000_000}
    q.update(kw)
    return q


# Yahoo-style US daily bars: midnight New York
DAILY = [bar(ny(2026, 12, 2)), bar(ny(2026, 12, 3))]


def test_append_missing_latest_session_bar():
    out = rec("NVDA", "1d", DAILY, quote(ny(2026, 12, 4, 16, 0)))
    assert len(out) == 3 and DAILY[-1]["c"] == 150.57 and len(DAILY) == 2  # input untouched
    b = out[-1]
    assert b["t"] == ny(2026, 12, 4)  # same midnight-NY convention as the previous bars
    assert (b["o"], b["h"], b["l"], b["c"], b["v"]) == (145.0, 146.0, 137.5, 138.81, 90_000_000)


def test_append_without_ohlv_uses_price_and_zero_volume():
    out = rec("NVDA", "1d", DAILY, {"price": 138.81, "ts": ny(2026, 12, 4, 15, 59)})
    b = out[-1]
    assert (b["o"], b["h"], b["l"], b["c"], b["v"]) == (138.81, 138.81, 138.81, 138.81, 0)


def test_append_high_low_include_price_and_open():
    out = rec("NVDA", "1d", DAILY, quote(ny(2026, 12, 4, 12), price=150.0, high=146.0, low=140.0))
    b = out[-1]
    assert b["h"] == 150.0 and b["l"] == 140.0 and b["o"] == 145.0


def test_same_day_patch():
    d = [bar(ny(2026, 12, 3)), bar(ny(2026, 12, 4), o=140, h=141, l=139, c=140.5, v=500)]
    out = rec("NVDA", "1d", d, quote(ny(2026, 12, 4, 11), price=142.0, volume=900))
    b = out[-1]
    assert len(out) == 2 and b["t"] == d[-1]["t"] and b["o"] == 140
    assert b["c"] == 142.0 and b["h"] == 142.0 and b["l"] == 139 and b["v"] == 900
    lower = rec("NVDA", "1d", d, quote(ny(2026, 12, 4, 11), price=138.0, volume=100))[-1]
    assert lower["c"] == 138.0 and lower["l"] == 138.0 and lower["h"] == 141 and lower["v"] == 500  # v = max(v, quote)
    assert d[-1]["c"] == 140.5  # cached bar not mutated


def test_quote_older_than_last_bar_is_ignored():
    assert rec("NVDA", "1d", DAILY, quote(ny(2026, 12, 2, 11))) is DAILY


def test_extended_hours_price_never_used():
    after = quote(ny(2026, 12, 4, 17, 30), price=140.0)  # WS/Finnhub after-hours print
    pre = quote(ny(2026, 12, 4, 8, 0), price=140.0)
    assert rec("NVDA", "1d", DAILY, after) is DAILY and rec("NVDA", "1d", DAILY, pre) is DAILY


def test_missing_price_or_ts_changes_nothing():
    for q in (None, {}, {"price": None, "ts": ny(2026, 12, 4, 12)}, {"price": 140.0}, {"price": 140.0, "ts": None},
              {"price": float("nan"), "ts": ny(2026, 12, 4, 12)}):
        assert rec("NVDA", "1d", DAILY, q) is DAILY
    assert rec("NVDA", "1d", [], quote(ny(2026, 12, 4, 12))) == []
    assert rec("NVDA", "5m", DAILY, quote(ny(2026, 12, 4, 12))) is DAILY  # intraday untouched


def test_weekly_patch_within_period_only():
    wk = [bar(ny(2026, 11, 23)), bar(ny(2026, 11, 30), o=148, h=152, l=149 - 5, c=150.57)]
    out = rec("NVDA", "1w", wk, quote(ny(2026, 12, 4, 15, 59), price=153.0))
    assert len(out) == 2 and out[-1]["c"] == 153.0 and out[-1]["h"] == 153.0 and out[-1]["l"] == 144 and out[-1]["o"] == 148
    lo = rec("NVDA", "1w", wk, quote(ny(2026, 12, 4, 12), price=100.0))[-1]
    assert lo["c"] == 100.0 and lo["l"] == 100.0
    nxt = rec("NVDA", "1w", wk, quote(ny(2026, 12, 8, 12)))  # next week: nothing appended
    assert nxt is wk


def test_monthly_patch_same_month_only_and_stooq_utc_bars():
    mo = [bar(ny(2026, 11, 1)), bar(ny(2026, 12, 1), c=150.57)]
    out = rec("NVDA", "1mo", mo, quote(ny(2026, 12, 4, 12), price=138.81))
    assert len(out) == 2 and out[-1]["c"] == 138.81 and out[-1]["l"] == 138.81
    assert rec("NVDA", "1mo", mo, quote(ny(2027, 1, 4, 12))) is mo
    # Stooq bars are stamped at UTC midnight (the 1st of the month is Nov 30 in New York): still patched by UTC date
    st = [bar(utc(2026, 11, 1)), bar(utc(2026, 12, 1))]
    assert rec("NVDA", "1mo", st, quote(ny(2026, 12, 4, 12), price=138.81))[-1]["c"] == 138.81
    sd = [bar(utc(2026, 12, 2)), bar(utc(2026, 12, 3))]
    out = rec("NVDA", "1d", sd, quote(ny(2026, 12, 4, 12)))
    assert out[-1]["t"] == utc(2026, 12, 4)  # keeps the UTC-midnight convention


def test_crypto_uses_utc_day():
    d = [bar(utc(2026, 12, 3), c=100), bar(utc(2026, 12, 4), c=101)]
    q = {"symbol": "BTC-USD", "price": 105.0, "ts": utc(2026, 12, 4, 23, 30), "volume": 5e9, "high": 106, "low": 99, "open": 100}
    out = rec("BTC-USD", "1d", d, q)  # 23:30 UTC is still Dec 4 (it is already Dec 5 in Tokyo, Dec 4 in New York)
    assert len(out) == 2 and out[-1]["c"] == 105.0 and out[-1]["h"] == 152.0 and out[-1]["v"] == 1000  # 24h volume not mixed in
    nxt = rec("BTC-USD", "1d", d, {**q, "ts": utc(2026, 12, 5, 0, 10), "price": 107.0})
    assert len(nxt) == 3 and nxt[-1]["t"] == utc(2026, 12, 5) and nxt[-1]["c"] == 107.0 and nxt[-1]["v"] == 0
    # New York evening of Dec 4 == UTC Dec 5: crypto bar belongs to Dec 5
    ev = rec("BTC-USD", "1d", d, {**q, "ts": ny(2026, 12, 4, 20, 0)})
    assert ev[-1]["t"] == utc(2026, 12, 5)


def test_other_exchange_timezones_and_24h_markets():
    lon = [bar(int(datetime(2026, 12, 2, tzinfo=ZoneInfo("Europe/London")).timestamp()))]
    q = {"price": 8000.0, "ts": int(datetime(2026, 12, 3, 15, 0, tzinfo=ZoneInfo("Europe/London")).timestamp())}
    assert len(rec("^FTSE", "1d", lon, q)) == 2
    tky = [bar(int(datetime(2026, 12, 3, tzinfo=ZoneInfo("Asia/Tokyo")).timestamp()))]
    qt = {"price": 50000.0, "ts": int(datetime(2026, 12, 4, 14, 0, tzinfo=ZoneInfo("Asia/Tokyo")).timestamp())}
    assert rec("^N225", "1d", tky, qt)[-1]["t"] == int(datetime(2026, 12, 4, tzinfo=ZoneInfo("Asia/Tokyo")).timestamp())
    assert rec("ES=F", "1d", DAILY, {"price": 1.0, "ts": ny(2026, 12, 4, 12)}) is DAILY  # futures/FX bar boundaries: untouched


# ---------------------------------------------------------------- service path
@pytest.fixture
def raw_daily(monkeypatch):
    calls = {"candles": 0}

    async def ycandles(symbol, interval, rng, prepost=False):
        calls["candles"] += 1
        return [dict(b) for b in DAILY]

    monkeypatch.setattr(yahoo, "candles", ycandles)
    return calls


async def test_service_appends_from_cached_quote_without_mutating_cache(monkeypatch, raw_daily):
    qcalls = []

    async def gq(symbols, *a, **k):
        qcalls.append(symbols)
        return [quote(ny(2026, 12, 4, 16, 0))], False

    monkeypatch.setattr(services, "get_quotes", gq)
    r = await services.get_candles_full("NVDA", "1d", "1y")
    assert r["candles"][-1]["c"] == 138.81 and len(r["candles"]) == 3 and qcalls == [["NVDA"]]
    # second read: served from the candle cache, reconciled again against the (changed) quote, cache not polluted
    monkeypatch.setattr(services, "get_quotes", lambda s, *a, **k: _co([quote(ny(2026, 12, 4, 16, 0), price=139.5)], False))
    r2 = await services.get_candles_full("NVDA", "1d", "1y")
    assert raw_daily["candles"] == 1 and len(r2["candles"]) == 3 and r2["candles"][-1]["c"] == 139.5
    raw, _ = await services.get_candles("NVDA", "1d", "1y")  # internal callers: raw bars, no quote lookups
    assert len(raw) == 2


async def _co(*v):
    return v


async def test_service_quote_failure_or_stale_quote_returns_candles_unchanged(monkeypatch, raw_daily):
    async def boom(symbols, *a, **k):
        raise UpstreamError("quotes down")

    monkeypatch.setattr(services, "get_quotes", boom)
    r = await services.get_candles_full("NVDA", "1d", "1y")
    assert r["candles"] == DAILY and r["stale"] is False

    async def stale(symbols, *a, **k):
        return [quote(ny(2026, 12, 4, 16, 0))], True

    monkeypatch.setattr(services, "get_quotes", stale)
    assert (await services.get_candles_full("NVDA", "1d", "1y"))["candles"] == DAILY
    monkeypatch.setattr(services, "get_quotes", lambda *a, **k: _co([], False))
    assert (await services.get_candles_full("NVDA", "1d", "1y"))["candles"] == DAILY


def test_legacy_cached_quote_gets_freshness_fields():
    """Pre-v4 quotes in a persistent SQLite cache lack source/session/asOf (prod bug: ribbon KeyError 'source')."""
    from openview import services

    q = {"symbol": "^GSPC", "price": 1.0}
    services._upgrade_legacy_quote(q, "^GSPC", 1796434125)
    assert q["source"] == "yahoo" and q["session"] in ("pre", "regular", "after", "closed") and q["asOf"].endswith("Z")
    q2 = {"symbol": "NVDA", "source": "finnhub", "session": "after", "asOf": "x"}
    services._upgrade_legacy_quote(q2, "NVDA", 0)
    assert q2["source"] == "finnhub" and q2["session"] == "after" and q2["asOf"] == "x"
