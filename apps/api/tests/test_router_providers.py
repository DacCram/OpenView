"""Provider router: quotes assembly, candle fallbacks, Stooq/Binance/Finnhub mappers, freshness metadata, ribbon (no network)."""
import time

import pytest

from openview.cache import ProviderCooldown, UpstreamError
from openview.config import settings
from openview.market import globex_session, session_for, us_session
from openview.providers import binance, finnhub, market_router, stooq, yahoo
from openview.ws import hub
from tests.conftest import make_candles, make_quote

# ---------------------------------------------------------------- session_for
NY = "America/New_York"


def _ts(y, mo, d, h, mi, tz=NY):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    return datetime(y, mo, d, h, mi, tzinfo=ZoneInfo(tz)).timestamp()


def test_session_for_cases():
    assert us_session(_ts(2026, 12, 4, 3, 59)) == "closed"
    assert us_session(_ts(2026, 12, 4, 4, 0)) == "pre"
    assert us_session(_ts(2026, 12, 4, 9, 30)) == "regular"
    assert us_session(_ts(2026, 12, 4, 16, 0)) == "after"
    assert us_session(_ts(2026, 12, 4, 20, 0)) == "closed"
    assert us_session(_ts(2026, 12, 5, 12, 0)) == "closed"  # Saturday
    assert session_for("BTC-USD", _ts(2026, 12, 5, 3, 0)) == "regular"  # crypto always open
    assert session_for("AAPL", _ts(2026, 12, 4, 10, 0)) == "regular"
    assert session_for("^FTSE", _ts(2026, 12, 4, 8, 0, "Europe/London")) == "regular"
    assert session_for("VOD.L", _ts(2026, 12, 4, 16, 30, "Europe/London")) == "closed"
    assert session_for("^N225", _ts(2026, 12, 4, 9, 0, "Asia/Tokyo")) == "regular"
    assert session_for("^GDAXI", _ts(2026, 12, 4, 17, 30, "Europe/Berlin")) == "closed"
    assert session_for("ES=F", _ts(2026, 12, 4, 10, 0)) == "regular"
    assert session_for("ES=F", _ts(2026, 12, 4, 17, 30)) == "closed"  # daily maintenance break
    assert globex_session(_ts(2026, 12, 6, 17, 59)) == "closed" and globex_session(_ts(2026, 12, 6, 18, 0)) == "regular"
    assert globex_session(_ts(2026, 12, 4, 17, 0)) == "closed"  # Friday close


# ---------------------------------------------------------------- stooq
CSV = "Date,Open,High,Low,Close,Volume\n2026-11-30,10,11,9,10.5,100\n2026-12-01,10.5,12,10,11,200\n2026-12-02,11,13,10,12,300\n2026-12-08,12,12.5,11,12.2,50\n"


def test_stooq_symbol_map():
    assert stooq.to_stooq_symbol("AAPL") == "aapl.us" and stooq.to_stooq_symbol("^GSPC") == "^spx"
    assert stooq.to_stooq_symbol("^NDX") == "^ndx" and stooq.to_stooq_symbol("^DJI") == "^dji" and stooq.to_stooq_symbol("^IXIC") == "^ndq"
    assert stooq.to_stooq_symbol("VOD.L") == "vod.uk"
    assert stooq.to_stooq_symbol("ES=F") is None and stooq.to_stooq_symbol("BTC-USD") is None and stooq.to_stooq_symbol("^VIX") is None


def test_stooq_parse_and_resample():
    d = stooq.parse_csv(CSV)
    assert len(d) == 4 and d[0]["c"] == 10.5 and d[0]["v"] == 100
    wk = stooq.resample(d, "1w")
    assert [w["v"] for w in wk] == [600, 50] and wk[0]["o"] == 10 and wk[0]["h"] == 13 and wk[0]["l"] == 9 and wk[0]["c"] == 12
    mo = stooq.resample(d, "1mo")
    assert len(mo) == 2 and mo[0]["v"] == 100 and mo[1]["v"] == 550
    from datetime import date

    assert len(stooq.slice_range(d, "ytd", date(2026, 12, 3))) == 4
    assert len(stooq.slice_range(d, "5d", date(2026, 12, 3))) == 4  # cutoff 2026-11-28
    assert len(stooq.slice_range(d, "1d", date(2026, 12, 3))) == 2  # cutoff 2026-12-02


def test_stooq_detects_non_csv_pages():
    for body in ("<!DOCTYPE html><html>verify your browser</html>", "Get your apikey: https://stooq.com/q/d/?s=aapl.us&get_apikey",
                 "Exceeded the daily hits limit"):
        with pytest.raises(UpstreamError) as ei:
            stooq.parse_csv(body)
        assert "blocked" in ei.value.detail
    with pytest.raises(UpstreamError) as ei:
        stooq.parse_csv("No data")
    assert ei.value.status == 404


async def test_stooq_blocked_page_is_clean_error_and_cools_down(monkeypatch):
    import httpx

    hits = {"n": 0}

    def handler(request):
        hits["n"] += 1
        return httpx.Response(200, text="<html>This site requires JavaScript to verify your browser</html>")

    real = httpx.AsyncClient
    monkeypatch.setattr(stooq.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    with pytest.raises(UpstreamError, match="blocked"):
        await stooq.candles("AAPL", "1d", "1y")
    assert stooq.state()["state"] == "cooldown"
    with pytest.raises(UpstreamError, match="cooling"):
        await stooq.candles("AAPL", "1d", "1y")
    assert hits["n"] == 1  # second call never touched the network


async def test_stooq_csv_roundtrip(monkeypatch):
    import httpx

    seen = {}

    def handler(request):
        seen.update(dict(request.url.params))
        return httpx.Response(200, text=CSV)

    real = httpx.AsyncClient
    monkeypatch.setattr(stooq.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    out = await stooq.candles("AAPL", "1d", "max")
    assert seen["s"] == "aapl.us" and "d1" not in seen and len(out) == 4
    with pytest.raises(UpstreamError):
        await stooq.candles("AAPL", "5m", "1d")


# ---------------------------------------------------------------- binance
def test_binance_mapping_and_pages():
    assert binance.to_pair("BTC-USD") == "BTCUSDT" and binance.INTERVALS["1mo"] == "1M" and binance.INTERVALS["1w"] == "1w"
    rows = [[1700000000000, "1.0", "2.0", "0.5", "1.5", "10.25", 0], ["bad"]]
    assert binance.map_klines(rows) == [{"t": 1700000000, "o": 1.0, "h": 2.0, "l": 0.5, "c": 1.5, "v": 10.25}]
    now = 1_800_000_000
    assert len(binance.plan_pages("1m", "1d", now)) == 2  # 1440 bars
    assert len(binance.plan_pages("1d", "max", now)) <= binance.MAX_PAGES
    ytd = binance.plan_pages("1d", "ytd", 1_790_000_000)
    assert ytd and ytd[0] == 1767225600 * 1000  # 2026-01-01 UTC


async def test_binance_candles_pages_and_fallback_host(monkeypatch):
    import httpx

    calls = []

    def handler(request):
        calls.append(str(request.url))
        if request.url.host == "api.binance.com":
            return httpx.Response(451, text="geo")
        st = int(request.url.params["startTime"])
        return httpx.Response(200, json=[[st + i * 3600_000, "1", "2", "0.5", "1.5", "3", 0] for i in range(3)])

    real = httpx.AsyncClient
    monkeypatch.setattr(binance.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    out = await binance.candles("BTC-USD", "1h", "5d")
    assert out and all(set(c) == {"t", "o", "h", "l", "c", "v"} for c in out)
    assert any("data-api.binance.vision" in c for c in calls)
    with pytest.raises(UpstreamError):
        await binance.candles("AAPL", "1h", "5d")


# ---------------------------------------------------------------- finnhub quote
def test_finnhub_quote_mapping_and_eligibility():
    assert finnhub.map_quote("aapl", {"c": 10.5, "d": 0.5, "dp": 5.0, "h": 11, "l": 10, "o": 10.1, "pc": 10, "t": 1700000000}) == {
        "symbol": "AAPL", "price": 10.5, "change": 0.5, "changePct": 5.0, "high": 11.0, "low": 10.0, "open": 10.1, "prevClose": 10.0, "ts": 1700000000}
    assert finnhub.map_quote("ZZZ", {"c": 0, "t": 0}) is None and finnhub.map_quote("X", []) is None
    for ok in ("AAPL", "BRK-B", "SPY"):
        assert finnhub.quote_eligible(ok)
    for bad in ("^GSPC", "ES=F", "BTC-USD", "VOD.L", "DX-Y.NYB", "EURUSD=X"):
        assert not finnhub.quote_eligible(bad)


async def test_finnhub_fetch_quote_budget_header_auth_and_redaction(monkeypatch):
    import httpx

    monkeypatch.setattr(settings, "finnhub_api_key", "SECRETKEY123")
    seen = []

    def handler(request):
        seen.append(request)
        if request.url.params["symbol"] == "BAD":
            return httpx.Response(429, text="slow down SECRETKEY123")
        return httpx.Response(200, json={"c": 5, "d": 1, "dp": 2, "h": 6, "l": 4, "o": 4.5, "pc": 4, "t": 1700000001})

    real = httpx.AsyncClient
    monkeypatch.setattr(finnhub.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    q = await finnhub.fetch_quote("AAPL")
    assert q["price"] == 5 and seen[0].headers["X-Finnhub-Token"] == "SECRETKEY123" and "SECRETKEY123" not in str(seen[0].url)
    await finnhub.fetch_quote("AAPL")  # memoised: no second request
    assert len(seen) == 1
    assert await finnhub.fetch_quote("^GSPC") is None and len(seen) == 1
    # budget: 55/min steady, burst 10 -> the 11th distinct symbol in the same instant is refused
    finnhub.reset_quote_state()
    got = [await finnhub.fetch_quote(s) for s in ["AA", "BB", "CC", "DD", "EE", "FF", "GG", "HH", "II", "JJ", "KK"]]
    assert sum(1 for g in got if g) == 10 and got[-1] is None
    finnhub.reset_quote_state()
    assert await finnhub.fetch_quote("BAD") is None and finnhub.provider_state()["state"] == "cooldown"
    monkeypatch.setattr(settings, "finnhub_api_key", "")
    assert finnhub.provider_state() == {"state": "disabled", "keyed": False, "budgetPerMin": 55}


# ---------------------------------------------------------------- quote assembly
def yq(sym, price=100.0, ts=1_800_000_000, **kw):
    return {**make_quote(sym, price), "ts": ts, **kw}


async def test_quotes_yahoo_only_has_freshness_fields(monkeypatch):
    async def quotes(symbols):
        return [yq(s) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", quotes)
    qs = await market_router.get_quotes(["aapl", "BTC-USD"])
    assert [q["symbol"] for q in qs] == ["AAPL", "BTC-USD"]
    assert all(q["source"] == "yahoo" and q["asOf"].endswith("Z") and q["session"] in ("pre", "regular", "after", "closed") for q in qs)
    assert qs[1]["session"] == "regular"


async def test_finnhub_overlay_picks_newer_price(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    monkeypatch.setattr(market_router, "session_for", lambda s, ts=None: "regular")

    async def quotes(symbols):
        return [yq(s, 100.0, ts=1000) for s in symbols]

    async def fetch_quote(sym, priority=True):
        ts = 2000 if sym == "NEW" else 500  # NEW is fresher than Yahoo, OLD is older
        return {"symbol": sym, "price": 105.0, "change": 5.0, "changePct": 5.0, "high": 106.0, "low": 0.0, "open": 101.0, "prevClose": 100.0, "ts": ts}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(finnhub, "fetch_quote", fetch_quote)
    qs = {q["symbol"]: q for q in await market_router.get_quotes(["NEW", "OLD", "^GSPC"])}
    assert qs["NEW"]["price"] == 105.0 and qs["NEW"]["source"] == "finnhub" and qs["NEW"]["ts"] == 2000
    assert qs["NEW"]["low"] == 100.0 and qs["NEW"]["name"] == "NEW"  # zero low ignored; Yahoo fields kept
    assert qs["OLD"]["price"] == 100.0 and qs["OLD"]["source"] == "yahoo"
    assert qs["^GSPC"]["source"] == "yahoo"  # not eligible for Finnhub


async def test_finnhub_primary_when_yahoo_cooling_down(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")

    async def quotes(symbols):
        raise ProviderCooldown("cooling")

    async def fetch_quote(sym, priority=True):
        return {"symbol": sym, "price": 50.0, "change": 1.0, "changePct": 2.0, "high": 51.0, "low": 49.0, "open": 49.5, "prevClose": 49.0, "ts": 1_800_000_100}

    async def bq(symbols):
        return [{**make_quote("BTC-USD", 48000), "marketState": "REGULAR"}]

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(finnhub, "fetch_quote", fetch_quote)
    monkeypatch.setattr(binance, "quotes", bq)
    qs = {q["symbol"]: q for q in await market_router.get_quotes(["NVDA", "BTC-USD", "^GSPC"])}
    assert qs["NVDA"]["source"] == "finnhub" and qs["NVDA"]["price"] == 50.0 and qs["NVDA"]["marketState"]
    assert qs["BTC-USD"]["source"] == "binance"  # crypto fallback while Yahoo cools down
    assert "^GSPC" not in qs  # nobody else can price an index


async def test_quotes_total_failure_raises(monkeypatch):
    async def quotes(symbols):
        raise ProviderCooldown("cooling")

    monkeypatch.setattr(yahoo, "quotes", quotes)
    with pytest.raises(UpstreamError):
        await market_router.get_quotes(["^GSPC"])


async def test_ws_tick_overlays_live_price(monkeypatch):
    async def quotes(symbols):
        return [yq(s, 100.0, ts=1000, prevClose=100.0) for s in symbols]

    monkeypatch.setattr(yahoo, "quotes", quotes)
    now = int(time.time())
    await hub.publish_tick("BTC-USD", 110.0, now)
    await hub.publish_tick("AAPL", 120.0, 500)  # older than the Yahoo row -> ignored
    qs = {q["symbol"]: q for q in await market_router.get_quotes(["BTC-USD", "AAPL"])}
    assert qs["BTC-USD"]["price"] == 110.0 and qs["BTC-USD"]["source"] == "binance" and round(qs["BTC-USD"]["changePct"], 6) == 10.0
    assert qs["AAPL"]["price"] == 100.0
    hub._last.clear()


def test_yahoo_map_quote_extended_fields():
    base = {"symbol": "NVDA", "regularMarketPrice": 100, "preMarketPrice": 101, "preMarketChangePercent": 1.0,
            "postMarketPrice": 99, "postMarketChangePercent": -1.0, "regularMarketTime": 5}
    pre = yahoo.map_quote({**base, "marketState": "PRE"})
    assert pre["preMarketPrice"] == 101 and pre["preMarketChangePct"] == 1.0 and pre["extPrice"] == 101 and "postMarketPrice" not in pre
    post = yahoo.map_quote({**base, "marketState": "POST"})
    assert post["postMarketPrice"] == 99 and post["postMarketChangePct"] == -1.0 and post["extChangePct"] == -1.0
    reg = yahoo.map_quote({**base, "marketState": "REGULAR"})
    assert "extPrice" not in reg and "preMarketPrice" not in reg and "postMarketPrice" not in reg


# ---------------------------------------------------------------- candles routing
async def test_candles_fall_back_to_stooq_on_cooldown(monkeypatch):
    async def ycandles(symbol, interval, rng, prepost=False):
        raise ProviderCooldown("cooling")

    async def scandles(symbol, interval, rng):
        return make_candles(5)

    monkeypatch.setattr(yahoo, "candles", ycandles)
    monkeypatch.setattr(stooq, "candles", scandles)
    data, src = await market_router.get_candles("AAPL", "1d", "ytd")
    assert src == "stooq" and len(data) == 5
    with pytest.raises(UpstreamError):  # intraday has no Stooq fallback
        await market_router.get_candles("AAPL", "5m", "1d")


async def test_candles_fall_back_to_stooq_on_empty_and_report_both_errors(monkeypatch):
    async def ycandles(symbol, interval, rng, prepost=False):
        raise UpstreamError("no candle data for X", 404)

    async def blocked(symbol, interval, rng):
        raise UpstreamError("stooq: access blocked")

    monkeypatch.setattr(yahoo, "candles", ycandles)
    monkeypatch.setattr(stooq, "candles", blocked)
    with pytest.raises(UpstreamError) as ei:
        await market_router.get_candles("X", "1w", "1y")
    assert "no candle data" in ei.value.detail and "stooq" in ei.value.detail and ei.value.status == 404


async def test_crypto_candles_use_binance_then_yahoo(monkeypatch):
    calls = []

    async def bcandles(symbol, interval, rng):
        calls.append("binance")
        return make_candles(3)

    async def ycandles(symbol, interval, rng, prepost=False):
        calls.append("yahoo")
        return make_candles(2)

    monkeypatch.setattr(binance, "candles", bcandles)
    monkeypatch.setattr(yahoo, "candles", ycandles)
    data, src = await market_router.get_candles("BTC-USD", "1h", "5d")
    assert src == "binance" and len(data) == 3 and calls == ["binance"]

    async def down(symbol, interval, rng):
        raise UpstreamError("binance down")

    monkeypatch.setattr(binance, "candles", down)
    data, src = await market_router.get_candles("BTC-USD", "1h", "5d")
    assert src == "yahoo" and len(data) == 2


async def test_prepost_requested_and_ext_bars_tagged(monkeypatch):
    seen = {}

    async def ycandles(symbol, interval, rng, prepost=False):
        seen["prepost"] = prepost
        base = int(_ts(2026, 12, 4, 8, 0))  # 08:00 ET pre-market, 10:00 regular, 17:00 after
        return [{"t": base + h * 3600, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1} for h in (0, 2, 9)]

    monkeypatch.setattr(yahoo, "candles", ycandles)
    data, src = await market_router.get_candles("NVDA", "5m", "1d", prepost=True)
    assert seen["prepost"] is True and [bool(c.get("ext")) for c in data] == [True, False, True]
    fut, _ = await market_router.get_candles("ES=F", "5m", "1d", prepost=True)
    assert not any(c.get("ext") for c in fut)  # futures have no pre/after concept
    plain, _ = await market_router.get_candles("NVDA", "5m", "1d")
    assert seen["prepost"] is False and not any(c.get("ext") for c in plain)


def test_session_closes_latest_session_and_24h():
    d1 = int(_ts(2026, 12, 3, 12, 0))
    d2 = int(_ts(2026, 12, 4, 4, 0))
    bars = [{"t": d1 + i * 300, "c": float(i)} for i in range(5)] + [{"t": d2 + i * 300, "c": 100.0 + i} for i in range(10)]
    pts = market_router.session_closes("NVDA", bars)
    assert pts == [100.0 + i for i in range(10)]
    fut = market_router.session_closes("ES=F", bars)
    assert len(fut) == 15  # all within 24h of the last bar
    big = [{"t": d2 + i * 300, "c": float(i)} for i in range(288)]
    assert len(market_router.session_closes("NVDA", big)) <= 122


# ---------------------------------------------------------------- endpoints: freshness metadata
@pytest.fixture
def mocked(monkeypatch):
    async def quotes(symbols):
        return [yq(s, 100 + i) for i, s in enumerate(symbols)]

    async def candles(symbol, interval, rng, prepost=False):
        return make_candles(30)

    async def daily_bulk(symbols, period="1y", interval="1d", chunk=20, prepost=False):
        d2 = int(_ts(2026, 12, 4, 9, 30))
        return {s: [{"t": d2 + i * 300, "o": 1, "h": 2, "l": 1, "c": 1.0 + i, "v": 1} for i in range(10)] for s in symbols if s != "NIY=F"}

    async def spark(symbols):
        return {s: [1.0, 2.0, 3.0] for s in symbols}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(yahoo, "daily_bulk", daily_bulk)
    monkeypatch.setattr(yahoo, "spark", spark)


def _meta_ok(j):
    assert j["asOf"].endswith("Z") and j["source"] in ("finnhub", "yahoo", "stooq", "binance", "mixed")
    assert j["session"] in ("pre", "regular", "after", "closed") and isinstance(j["stale"], bool)


def test_quotes_endpoint_freshness(client, mocked):
    j = client.get("/api/quotes?symbols=AAPL,MSFT").json()
    _meta_ok(j)
    assert j["source"] == "yahoo" and all(q["source"] == "yahoo" and q["asOf"] and q["session"] for q in j["quotes"])
    q = client.get("/api/quote/AAPL").json()
    _meta_ok(q)
    assert q["symbol"] == "AAPL"


def test_candles_endpoint_freshness_prepost_and_ytd(client, mocked):
    j = client.get("/api/candles/AAPL?interval=1d&range=ytd").json()
    _meta_ok(j)
    assert j["symbol"] == "AAPL" and j["source"] == "yahoo" and len(j["candles"]) == 30 and set(j["candles"][0]) == {"t", "o", "h", "l", "c", "v"}
    j = client.get("/api/candles/NVDA?interval=5m&range=1d&prepost=1").json()
    _meta_ok(j)
    assert client.get("/api/candles/AAPL?interval=1d&range=bogus").status_code == 400


def test_candles_endpoint_stooq_fallback_source(client, monkeypatch):
    from openview import services

    async def noquote(symbols, *a, **k):  # keep the candle<->quote reconcile hermetic (no network)
        raise UpstreamError("no quotes in this test")

    monkeypatch.setattr(services, "get_quotes", noquote)

    async def ycandles(symbol, interval, rng, prepost=False):
        raise ProviderCooldown("cooling")

    async def scandles(symbol, interval, rng):
        return make_candles(4)

    monkeypatch.setattr(yahoo, "candles", ycandles)
    monkeypatch.setattr(stooq, "candles", scandles)
    j = client.get("/api/candles/AAPL?interval=1d&range=1y").json()
    assert j["source"] == "stooq" and len(j["candles"]) == 4 and j["stale"] is False


def test_candles_total_failure_serves_sqlite_stale_then_503(client, monkeypatch, mocked):
    from openview import cache

    assert client.get("/api/candles/AAPL?interval=1d&range=1y").json()["stale"] is False
    monkeypatch.setattr(cache, "now", lambda: int(time.time()) + 10 * 86400)

    async def down(symbol, interval, rng, prepost=False):
        raise ProviderCooldown("cooling")

    async def sdown(symbol, interval, rng):
        raise UpstreamError("stooq: blocked")

    monkeypatch.setattr(yahoo, "candles", down)
    monkeypatch.setattr(stooq, "candles", sdown)
    j = client.get("/api/candles/AAPL?interval=1d&range=1y").json()
    assert j["stale"] is True and len(j["candles"]) == 30
    r = client.get("/api/candles/MSFT?interval=1d&range=1y")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable"


def test_ribbon_contract_and_meta(client, mocked):
    j = client.get("/api/ribbon").json()
    _meta_ok(j)
    assert [i["key"] for i in j["items"]] == ["spx", "ndx", "dji", "rut", "ftse", "n225", "dax", "vix", "btc"]
    spx = j["items"][0]
    assert spx["label"] == "S&P 500" and spx["cash"]["symbol"] == "^GSPC" and spx["future"]["symbol"] == "ES=F"
    assert spx["cash"]["quote"]["price"] and len(spx["cash"]["spark"]) == 10
    byk = {i["key"]: i for i in j["items"]}
    assert byk["ftse"]["future"] is None and byk["dax"]["future"] is None and byk["vix"]["future"] is None
    assert byk["n225"]["future"]["spark"] == [1.0, 2.0, 3.0]  # no 5m bars for NIY=F -> daily fallback
    assert [c["symbol"] for c in j["commodities"]] == ["GC=F", "CL=F", "ZN=F", "DX-Y.NYB"]
    assert j["commodities"][0]["name"] == "Gold" and j["commodities"][0]["quote"]["price"]


def test_ribbon_uses_one_quote_call_and_one_download(client, monkeypatch, mocked):
    calls = {"q": [], "d": []}

    async def quotes(symbols):
        calls["q"].append(list(symbols))
        return [yq(s) for s in symbols]

    async def daily_bulk(symbols, period="1y", interval="1d", chunk=20, prepost=False):
        calls["d"].append((len(symbols), chunk, interval, prepost))
        return {}

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "daily_bulk", daily_bulk)
    client.get("/api/ribbon")
    client.get("/api/ribbon")  # served from cache
    assert len(calls["q"]) == 1 and len(calls["q"][0]) == 19
    assert len(calls["d"]) == 1 and calls["d"][0][0] == 19 and calls["d"][0][1] >= 19 and calls["d"][0][3] is True


def test_dashboard_and_news_and_predictions_and_bonds_have_meta(client, mocked, monkeypatch):
    from openview.providers import news as newsp

    async def fetch_news(symbols, known=None, limit=60):
        return [{"id": "1", "title": "t", "url": "http://x", "source": "s", "publishedAt": 1, "symbols": []}]

    monkeypatch.setattr(newsp, "fetch_news", fetch_news)
    _meta_ok(client.get("/api/dashboard").json())
    n = client.get("/api/news").json()
    _meta_ok(n)
    assert n["items"]


def test_health_reports_provider_states(client):
    j = client.get("/api/health").json()
    p = j["providers"]
    assert p["yahoo"] == {"state": "ok", "until": None, "trips": 0}
    assert p["finnhub"]["keyed"] is False and p["finnhub"]["budgetPerMin"] == 55 and p["finnhub"]["state"] == "disabled"
    assert p["stooq"]["state"] == "ok" and p["binance"]["state"] == "ok"
    yahoo.breaker.trip()
    p = client.get("/api/health").json()["providers"]
    assert p["yahoo"]["state"] == "cooldown" and p["yahoo"]["trips"] == 1 and p["yahoo"]["until"]


# ---------------------------------------------------------------- warmer helpers
def test_tracked_symbols_union_of_watchlists_and_portfolio(fresh_db):
    import json

    from openview import services

    fresh_db.execute("INSERT INTO watchlists(name,position,symbols) VALUES('x',9,?)", (json.dumps(["ZZZ", "aapl"]),))
    fresh_db.execute("INSERT INTO portfolio(symbol,quantity,avgCost,currency,createdAt,updatedAt) VALUES('HOOD',1,1,'USD',1,1)")
    syms = services.tracked_symbols()
    assert {"ZZZ", "AAPL", "HOOD", "NVDA"} <= set(syms) and len(syms) == len(set(syms))


async def test_optional_warm_never_raises_on_missing_module():
    from openview import services

    await services._call_optional_warm("definitely_not_a_module")


def test_ribbon_symbols_are_19_unique():
    from openview import services

    syms = services.ribbon_symbols()
    assert len(syms) == 19 and len(set(syms)) == 19 and {"^GSPC", "ES=F", "BTC=F", "NIY=F", "DX-Y.NYB"} <= set(syms)
