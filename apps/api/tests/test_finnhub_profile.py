"""Finnhub profile2 provider + /api/profile/{symbol} (mocked HTTP and yfinance; no network, no real key)."""
from __future__ import annotations

import asyncio
import logging

import httpx
import pytest

from openview import services
from openview.cache import UpstreamError
from openview.config import redact, settings
from openview.db import get_db
from openview.providers import finnhub, yahoo
from openview.providers.finnhub import FinnhubError, fetch_profile, from_finnhub_symbol, is_us_equity, to_finnhub_symbol
from .conftest import make_quote

KEY = "TESTKEY123"
_RealAsyncClient = httpx.AsyncClient

AAPL_FH = {
    "country": "US", "currency": "USD", "exchange": "NASDAQ NMS - GLOBAL MARKET", "ipo": "1980-12-12",
    "marketCapitalization": 3000000.5, "name": "Apple Inc", "phone": "1", "shareOutstanding": 15000.0,
    "ticker": "AAPL", "weburl": "https://www.apple.com/", "logo": "https://static2.finnhub.io/file/publicdatany/finnhubimage/stock_logo/AAPL.png",
    "finnhubIndustry": "Technology",
}


@pytest.fixture
def keyed(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", KEY)


@pytest.fixture
def unkeyed(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "")


@pytest.fixture
def mock_http(monkeypatch):
    seen: list[httpx.Request] = []

    def install(handler):
        def wrapped(req):
            seen.append(req)
            return handler(req)

        def factory(*a, **kw):
            kw["transport"] = httpx.MockTransport(wrapped)
            return _RealAsyncClient(*a, **kw)

        monkeypatch.setattr(httpx, "AsyncClient", factory)
        return seen

    return install


@pytest.fixture
def yf(monkeypatch):
    """Mock yfinance info + quotes. Mutate the returned dict to change what is served."""
    state = {
        "info": {"description": "Makes phones.", "sector": "Technology", "industry": "Consumer Electronics",
                 "metrics": {"marketCap": 2.9e12}},
        "quote": make_quote("AAPL") | {"name": "Apple Inc.", "marketCap": 3.1e12},
        "info_calls": 0, "quote_calls": 0, "info_exc": None, "quote_exc": None,
    }

    async def profile(symbol):
        state["info_calls"] += 1
        if state["info_exc"]:
            raise state["info_exc"]
        return state["info"]

    async def get_quotes(symbols, force=False):
        state["quote_calls"] += 1
        if state["quote_exc"]:
            raise state["quote_exc"]
        q = state["quote"]
        return ([q | {"symbol": symbols[0]}] if q else []), False

    monkeypatch.setattr(yahoo, "profile", profile)
    monkeypatch.setattr(services, "get_quotes", get_quotes)
    return state


# ---------------------------------------------------------------- symbol helpers
def test_symbol_mapping_and_eligibility():
    assert to_finnhub_symbol("brk-b") == "BRK.B" and to_finnhub_symbol("AAPL") == "AAPL"
    assert to_finnhub_symbol("BTC-USD") == "BTC-USD"  # not a share class
    assert from_finnhub_symbol("BRK.B") == "BRK-B" and from_finnhub_symbol("AAPL") == "AAPL"
    for ok in ("AAPL", "brk-b", "BRK.B", "SPY", "F"):
        assert is_us_equity(ok), ok
    for bad in ("BTC-USD", "^GSPC", "GC=F", "EURUSD=X", "RELIANCE.NS", "7203.T", "TOOLONGX", "", "DX-Y.NYB"):
        assert not is_us_equity(bad), bad


def test_redact_hides_key_and_tokens(keyed):
    assert KEY not in redact(f"GET https://x?a=1&token={KEY} failed {KEY}")
    assert "SOMEOTHER" not in redact("wss://ws.finnhub.io?token=SOMEOTHER")
    assert "SOMEOTHER" not in redact("X-Finnhub-Token: SOMEOTHER")


def test_log_records_never_contain_key(keyed, caplog):
    with caplog.at_level(logging.INFO):
        logging.getLogger("httpx").info("HTTP Request: GET https://finnhub.io/api/v1/news?token=%s", KEY)
    assert caplog.records and KEY not in caplog.text and "***" in caplog.text


# ---------------------------------------------------------------- provider
async def test_fetch_profile_maps_fields_and_uses_header_not_query(keyed, mock_http):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    p = await fetch_profile("aapl")
    assert p == {
        "symbol": "AAPL", "name": "Apple Inc", "logo": AAPL_FH["logo"], "industry": "Technology",
        "exchange": "NASDAQ NMS - GLOBAL MARKET", "country": "US", "weburl": "https://www.apple.com/",
        "currency": "USD", "marketCap": 3000000.5 * 1e6, "ipo": "1980-12-12",
    }
    req = seen[0]
    assert req.url.path == "/api/v1/stock/profile2" and req.url.params["symbol"] == "AAPL"
    assert req.headers["x-finnhub-token"] == KEY and "token" not in req.url.params


async def test_fetch_profile_maps_share_class_symbol(keyed, mock_http):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH | {"name": "Berkshire"}))
    p = await fetch_profile("BRK-B")
    assert seen[0].url.params["symbol"] == "BRK.B" and p["symbol"] == "BRK-B"


async def test_fetch_profile_none_cases(keyed, unkeyed, mock_http, monkeypatch):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    assert await fetch_profile("AAPL") is None and seen == []  # no key -> no request
    monkeypatch.setattr(settings, "finnhub_api_key", KEY)
    for sym in ("BTC-USD", "^GSPC", "GC=F", "RELIANCE.NS"):
        assert await fetch_profile(sym) is None
    assert seen == []  # ineligible symbols never hit Finnhub
    mock_http(lambda req: httpx.Response(200, json={}))
    assert await fetch_profile("ZZZZ") is None  # unknown symbol -> {}
    mock_http(lambda req: httpx.Response(403, json={"error": "no access"}))
    assert await fetch_profile("AAPL") is None


async def test_fetch_profile_errors_are_sanitized(keyed, mock_http):
    mock_http(lambda req: httpx.Response(429, text="slow down"))
    with pytest.raises(FinnhubError) as e:
        await fetch_profile("AAPL")
    assert e.value.status == 429 and KEY not in str(e.value)

    mock_http(lambda req: httpx.Response(401, json={"error": "Invalid API key"}))
    with pytest.raises(FinnhubError):
        await fetch_profile("AAPL")

    def boom(req):
        raise httpx.ConnectError(f"cannot connect to {req.url}?token={KEY}", request=req)

    mock_http(boom)
    with pytest.raises(FinnhubError) as e:
        await fetch_profile("AAPL")
    assert KEY not in str(e.value)

    mock_http(lambda req: httpx.Response(200, text="<html>"))
    with pytest.raises(FinnhubError):
        await fetch_profile("AAPL")


def test_map_profile_handles_missing_fields():
    p = finnhub.map_profile("X", {"name": "X Corp", "logo": "", "marketCapitalization": None})
    assert p["logo"] is None and p["marketCap"] is None and p["industry"] is None and p["name"] == "X Corp"
    assert finnhub.map_profile("X", {"marketCapitalization": "abc"})["marketCap"] is None


# ---------------------------------------------------------------- endpoint
KEYS = {"symbol", "name", "logo", "sector", "industry", "exchange", "country", "weburl", "currency", "marketCap",
        "ipo", "description", "source", "stale"}


def test_profile_finnhub_merged_with_yfinance(client, keyed, mock_http, yf):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    r = client.get("/api/profile/aapl")
    assert r.status_code == 200
    p = r.json()
    assert set(p) == KEYS
    assert p["source"] == "finnhub" and p["symbol"] == "AAPL" and p["name"] == "Apple Inc"
    assert p["logo"].startswith("https://static2.finnhub.io/")
    assert p["marketCap"] == 3000000.5e6          # Finnhub wins over yfinance 3.1e12
    assert p["sector"] == "Technology" and p["description"] == "Makes phones."  # filled from yfinance
    assert p["industry"] == "Technology"          # Finnhub's finnhubIndustry wins over yfinance's
    assert p["ipo"] == "1980-12-12" and p["stale"] is False
    # cached 7 days: second call makes no further upstream requests
    n = len(seen)
    assert client.get("/api/profile/AAPL").json()["source"] == "finnhub"
    assert len(seen) == n and yf["info_calls"] == 1
    ttl = get_db().query("SELECT ttl FROM cache WHERE key='profile2:AAPL'")[0]["ttl"]
    assert ttl == 7 * 86400


def test_profile_no_key_is_yfinance_only(client, unkeyed, mock_http, yf):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    p = client.get("/api/profile/AAPL").json()
    assert seen == []
    assert p["source"] == "yfinance" and p["logo"] is None
    assert p["name"] == "Apple Inc." and p["sector"] == "Technology" and p["marketCap"] == 3.1e12
    assert p["currency"] == "USD" and p["exchange"] is None and p["ipo"] is None


def test_profile_finnhub_failure_falls_back_and_is_cached_short(client, keyed, mock_http, yf, caplog):
    mock_http(lambda req: httpx.Response(429, text="limit"))
    with caplog.at_level(logging.WARNING):
        r = client.get("/api/profile/AAPL")
    assert r.status_code == 200
    p = r.json()
    assert p["source"] == "yfinance" and p["logo"] is None and p["name"] == "Apple Inc."
    assert KEY not in caplog.text and KEY not in r.text
    assert get_db().query("SELECT ttl FROM cache WHERE key='profile2:AAPL'")[0]["ttl"] == 3600


def test_profile_crypto_and_index_skip_finnhub(client, keyed, mock_http, yf):
    seen = mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    yf["info"] = {"description": None, "sector": None, "industry": None, "metrics": {}}
    for s, name in (("BTC-USD", "Bitcoin USD"), ("^GSPC", "S&P 500")):
        yf["quote"] = make_quote(s) | {"name": name, "marketCap": None}
        p = client.get(f"/api/profile/{s}").json()
        assert p["source"] == "yfinance" and p["logo"] is None and p["name"] == name and p["symbol"] == s
    assert seen == []


def test_profile_unknown_symbol_returns_nulls_never_500(client, keyed, mock_http, yf):
    mock_http(lambda req: httpx.Response(200, json={}))
    yf["info_exc"] = UpstreamError("yfinance: boom")
    yf["quote"] = None
    r = client.get("/api/profile/NOPE")
    assert r.status_code == 200
    p = r.json()
    assert set(p) == KEYS and p["symbol"] == "NOPE" and p["source"] == "yfinance"
    assert all(p[k] is None for k in ("name", "logo", "sector", "industry", "exchange", "country", "weburl",
                                      "currency", "marketCap", "ipo", "description"))
    yf["quote_exc"] = RuntimeError("everything is on fire")
    assert client.get("/api/profile/NOPE2").status_code == 200


def test_profile_invalid_symbol_400(client):
    assert client.get("/api/profile/" + "A" * 21).status_code == 400


def test_profile_stale_served_then_refreshed_in_background(client, keyed, mock_http, yf):
    mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    client.get("/api/profile/AAPL")
    get_db().execute("UPDATE cache SET fetched_at=fetched_at-? WHERE key='profile2:AAPL'", (8 * 86400,))
    mock_http(lambda req: httpx.Response(200, json=AAPL_FH | {"name": "Apple Inc NEW"}))
    r = client.get("/api/profile/AAPL").json()
    assert r["stale"] is True and r["name"] == "Apple Inc"  # stale served immediately


def test_profile_refresh_keeps_finnhub_data_when_refresh_degrades(client, keyed, mock_http, yf):
    mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    client.get("/api/profile/AAPL")
    mock_http(lambda req: httpx.Response(500, text="oops"))
    p = client.get("/api/profile/AAPL?refresh=1").json()
    assert p["source"] == "finnhub" and p["logo"] is not None and p["name"] == "Apple Inc"


async def test_stale_background_refresh_updates_cache(keyed, mock_http, yf):
    from openview.routers import terminal

    mock_http(lambda req: httpx.Response(200, json=AAPL_FH))
    first = await terminal.profile("AAPL")
    assert first["name"] == "Apple Inc"
    get_db().execute("UPDATE cache SET fetched_at=fetched_at-? WHERE key='profile2:AAPL'", (8 * 86400,))
    mock_http(lambda req: httpx.Response(200, json=AAPL_FH | {"name": "Apple Inc NEW"}))
    stale = await terminal.profile("AAPL")
    assert stale["stale"] is True and stale["name"] == "Apple Inc"
    await asyncio.gather(*list(terminal._bg))
    fresh = await terminal.profile("AAPL")
    assert fresh["stale"] is False and fresh["name"] == "Apple Inc NEW"
