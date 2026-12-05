"""Prediction markets: parsing, classification, selection, routes (mocked HTTP) and live smoke tests."""
from __future__ import annotations

import json
from typing import Callable

import httpx
import pytest

from openview import cache
from openview.db import get_db
from openview.providers import predictions as pred

_RealAsyncClient = httpx.AsyncClient


# ---------------------------------------------------------------- fixtures (trimmed real payload shapes)
def gamma_events() -> list[dict]:
    return [
        {  # multi-market event; list-ish fields are JSON *strings*, numbers sometimes strings
            "id": "770450", "slug": "fed-decision-in-december", "title": "Fed Decision in December?",
            "endDate": "2026-12-10T04:59:00Z", "liquidity": 3860247.6, "volume24hr": 6736472.4,
            "tags": [{"id": "159", "label": "Fed"}, {"id": "126", "label": "Trump"}, {"id": "100328", "label": "Economy"},
                     {"id": "1", "label": "Fed Rates"}],
            "markets": [
                {"id": "3215005", "question": "Will the Fed decrease interest rates by 50+ bps?", "groupItemTitle": "50+ bps decrease",
                 "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"0.0005\", \"0.9995\"]", "volume24hr": "700000.0",
                 "liquidity": "1238563.1", "clobTokenIds": "[\"111\", \"112\"]", "endDate": "2026-12-09T23:59:00Z", "closed": False},
                {"id": "3215007", "question": "Will the Fed keep rates unchanged?", "groupItemTitle": "No change",
                 "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"0.9635\", \"0.0365\"]", "volume24hr": "2262842.0",
                 "liquidity": "900000", "clobTokenIds": "[\"211\", \"212\"]", "closed": False},
                {"id": "3215008", "question": "Will the Fed hike?", "groupItemTitle": "25 bps increase",
                 "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"0.01\", \"0.99\"]", "volume24hr": "100.0",
                 "clobTokenIds": "[\"311\", \"312\"]", "closed": False},
                {"id": "3215009", "question": "closed one", "outcomes": "[\"Yes\", \"No\"]", "outcomePrices": "[\"1\", \"0\"]",
                 "volume24hr": "99999999", "closed": True},
            ],
        },
        {  # single market, real lists instead of JSON strings, Yes/No reversed, null liquidity
            "id": "900", "slug": "will-btc-hit-150k", "title": "Will Bitcoin hit $150k?", "volume24hr": 5000, "liquidity": 42,
            "endDate": None, "tags": ["Crypto", "Bitcoin"],
            "markets": [{"id": "901", "question": "Will Bitcoin hit $150k?", "outcomes": ["No", "Yes"], "outcomePrices": ["0.7", "0.3"],
                         "clobTokenIds": ["a", "b"], "volume24hr": None, "liquidity": None}],
        },
        {  # esports noise, non-yes/no outcomes
            "id": "950", "slug": "cs-fut-spirit", "title": "Counter-Strike: FUT vs Spirit (BO3)", "volume24hr": 5687027.4,
            "tags": [{"label": "Esports"}, {"label": "Games"}],
            "markets": [{"id": "951", "question": "Counter-Strike: FUT vs Spirit", "outcomes": "[\"FUT\", \"Spirit\"]",
                         "outcomePrices": "[\"0.4\", \"0.6\"]", "clobTokenIds": "[\"x1\", \"x2\"]", "volume24hr": "5687027.4"}],
        },
        {"id": "bad", "title": "Garbage", "markets": [{"id": "1", "outcomePrices": "not json", "outcomes": None, "clobTokenIds": 5}]},
        "not-a-dict", {"id": "empty", "title": "no markets", "markets": []},
    ]


def kalshi_events() -> list[dict]:
    return [
        {  # dollars-string version of the API
            "event_ticker": "KXFEDDECISION-26DEC", "series_ticker": "KXFEDDECISION", "title": "Fed decision in Dec 2026?",
            "category": "Economics",
            "markets": [
                {"ticker": "KXFEDDECISION-26DEC-H0", "title": "Will the Fed hold?", "yes_sub_title": "Fed maintains rate", "status": "active",
                 "yes_bid_dollars": "0.0200", "yes_ask_dollars": "0.0300", "last_price_dollars": "0.0300",
                 "volume_24h_fp": "1630222.10", "close_time": "2026-12-10T19:00:00Z", "liquidity_dollars": "12000.00"},
                {"ticker": "KXFEDDECISION-26DEC-C25", "title": "Will the Fed cut 25?", "yes_sub_title": "Cut 25bps", "status": "active",
                 "yes_bid_dollars": "0.9400", "yes_ask_dollars": "0.9600", "volume_24h_fp": "1400000.0", "close_time": "2026-12-10T19:00:00Z"},
                {"ticker": "KXFEDDECISION-26DEC-OLD", "title": "settled", "yes_sub_title": "x", "status": "finalized", "volume_24h_fp": "9e9"},
            ],
        },
        {  # legacy cents version, wide spread -> falls back to last price
            "event_ticker": "KXBTCD-26DEC04", "series_ticker": "KXBTCD", "title": "BTC price on Dec 4?", "category": "Crypto",
            "markets": [{"ticker": "KXBTCD-26DEC04-T100000", "title": "BTC above 100000?", "status": "open", "yes_bid": 10, "yes_ask": 60,
                         "last_price": 35, "volume_24h": 500, "close_time": "2026-12-04T22:00:00Z"}],
        },
        {  # sports + no price at all
            "event_ticker": "KXNFL-1", "series_ticker": "KXNFL", "title": "NFL game", "category": "Sports",
            "markets": [{"ticker": "KXNFL-1-A", "title": "Team A wins?", "status": "active", "volume_24h_fp": "10"}],
        },
        {"event_ticker": "X", "markets": None}, None,
    ]


def pm_history() -> dict:
    return {"history": [{"t": 1796396414, "p": 0.017}, {"t": 1796310914, "p": 0.012}, {"t": "bad", "p": 0.5}, {"t": 5, "p": None}]}


def kalshi_candles() -> dict:
    return {"candlesticks": [
        {"end_period_ts": 1796306400, "price": {"previous_dollars": "0.9920"}, "yes_bid": {"close_dollars": "0.9900"}},
        {"end_period_ts": 1796310000, "price": {"close_dollars": "0.9930", "previous_dollars": "0.9920"}},
        {"end_period_ts": 1796313600, "price": {}, "yes_bid": {"close_dollars": "0.40"}, "yes_ask": {"close_dollars": "0.50"}},
        {"end_period_ts": 1796317200, "price": {}},
    ]}


# ---------------------------------------------------------------- parsing
def test_parse_polymarket_flattens_and_normalises():
    items, tokens = pred.parse_polymarket(gamma_events())
    by = {i["id"]: i for i in items}
    # multi-market event: top market + those >= 25% of its volume; the 100-volume market and the closed one are dropped
    assert "pm:3215007" in by and "pm:3215005" in by and "pm:3215008" not in by and "pm:3215009" not in by
    top = by["pm:3215007"]
    assert top["title"] == "Fed Decision in December? — No change"
    assert top["source"] == "polymarket" and top["yesProb"] == 0.9635 and top["volume24h"] == 2262842.0
    assert top["outcomes"] == [{"label": "Yes", "probability": 0.9635}, {"label": "No", "probability": 0.0365}]
    assert top["url"] == "https://polymarket.com/event/fed-decision-in-december" and top["slug"] == "fed-decision-in-december"
    assert top["endDate"] == 1796878740 and top["liquidity"] == 900000.0 and "Fed" in top["tags"]
    assert tokens["pm:3215007"] == "211"
    # single-market event with real lists, "Yes" listed second -> yesProb and token use the Yes index
    btc = by["pm:901"]
    assert btc["title"] == "Will Bitcoin hit $150k?" and btc["yesProb"] == 0.3 and tokens["pm:901"] == "b"
    assert btc["volume24h"] == 5000 and btc["liquidity"] == 42.0 and btc["endDate"] is None
    # non yes/no outcome list: first outcome is the "yes" side
    cs = by["pm:951"]
    assert cs["yesProb"] == 0.4 and tokens["pm:951"] == "x1" and cs["category"] == "other"
    # garbage markets produce no crash; outcome-less market is kept with null yesProb
    assert by["pm:1"]["yesProb"] is None and by["pm:1"]["outcomes"] == []
    for i in items:
        assert set(i) >= {"id", "source", "title", "category", "outcomes", "yesProb", "volume24h", "liquidity", "endDate", "url", "slug", "tags"}


def test_parse_polymarket_non_list_input():
    assert pred.parse_polymarket({"error": "x"}) == ([], {})
    assert pred.parse_polymarket(None) == ([], {})


def test_kalshi_price_variants():
    assert pred.kalshi_yes_prob({"yes_bid_dollars": "0.02", "yes_ask_dollars": "0.03"}) == pytest.approx(0.025)
    assert pred.kalshi_yes_prob({"yes_bid": 40, "yes_ask": 44}) == pytest.approx(0.42)  # cents
    assert pred.kalshi_yes_prob({"yes_bid": 1, "yes_ask": 90, "last_price": 35}) == pytest.approx(0.35)  # wide spread
    assert pred.kalshi_yes_prob({"last_price_dollars": "0.1000"}) == pytest.approx(0.1)
    assert pred.kalshi_yes_prob({}) is None


def test_parse_kalshi():
    items = pred.parse_kalshi(kalshi_events())
    by = {i["id"]: i for i in items}
    assert "ka:KXFEDDECISION-26DEC-OLD" not in by  # finalized market skipped
    h0 = by["ka:KXFEDDECISION-26DEC-H0"]
    assert h0["title"] == "Fed decision in Dec 2026? — Fed maintains rate" and h0["category"] == "macro"
    assert h0["yesProb"] == pytest.approx(0.025) and h0["volume24h"] == 1630222.1 and h0["liquidity"] == 12000.0
    assert h0["url"] == "https://kalshi.com/markets/kxfeddecision" and h0["endDate"] == 1796929200
    assert h0["outcomes"][0] == {"label": "Yes", "probability": pytest.approx(0.025)}
    btc = by["ka:KXBTCD-26DEC04-T100000"]
    assert btc["yesProb"] == pytest.approx(0.35) and btc["volume24h"] == 500 and btc["category"] == "crypto"
    nfl = by["ka:KXNFL-1-A"]
    assert nfl["yesProb"] is None and nfl["outcomes"] == [] and nfl["category"] == "other"


def test_parse_histories():
    assert pred.parse_pm_history(pm_history()) == [{"t": 1796310914, "p": 0.012}, {"t": 1796396414, "p": 0.017}]
    assert pred.parse_pm_history({"nope": 1}) == [] and pred.parse_pm_history(None) == []
    pts = pred.parse_kalshi_candles(kalshi_candles())
    assert [p["p"] for p in pts] == [0.992, 0.993, pytest.approx(0.45)]


# ---------------------------------------------------------------- classification / selection
@pytest.mark.parametrize("title,tags,expect", [
    ("Will the Fed cut rates in March?", [], "macro"),
    ("US CPI inflation above 3%?", [], "macro"),
    ("Bitcoin above $100k on Friday?", [], "crypto"),
    ("Will ETH flip BTC?", ["Crypto"], "crypto"),
    ("Will Apple launch a foldable iPhone?", [], "tech"),
    ("OpenAI releases GPT-6 before July?", [], "tech"),
    ("Russia x Ukraine ceasefire in 2026?", [], "geopolitics"),
    ("Who wins the 2028 presidential election?", [], "geopolitics"),
    ("S&P 500 closes above 7000?", [], "finance"),
    ("Lakers vs Celtics", ["NBA", "Sports"], "other"),
    ("Taylor Swift engaged?", [], "other"),
])
def test_classify(title, tags, expect):
    cat, members = pred.classify(title, tags)
    assert cat == expect
    assert (cat in members) or cat == "other"


def test_classify_secondary_memberships_need_weight():
    cat, members = pred.classify("Fed Decision in December? — No change", ["Fed", "fomc", "Trump", "Economy", "Fed Rates"])
    assert cat == "macro" and members == ["macro"]  # stray Trump tag must not leak it into geopolitics
    cat, members = pred.classify("Will Trump impose tariffs on China before July?", [])
    assert cat in ("macro", "geopolitics") and set(members) == {"macro", "geopolitics"}


@pytest.fixture(autouse=True)
def _pin_clock(monkeypatch):
    """Fixtures hold end dates around 2026-12-04; pin `now` so the 'drop ended markets' filter is deterministic."""
    monkeypatch.setattr(pred, "now", lambda: 1796300000)  # 2026-12-03


def _all_items() -> list[dict]:
    pm, _ = pred.parse_polymarket(gamma_events())
    return pm + pred.parse_kalshi(kalshi_events())


def test_select_category_sort_limit():
    items = _all_items()
    out = pred.select(items, "all", None, 100)
    vols = [i["volume24h"] or 0 for i in out]
    assert vols == sorted(vols, reverse=True) and len(out) == len(items)
    macro = pred.select(items, "macro", None, 100)
    assert macro and all("macro" in i["_cats"] for i in macro)
    assert {i["id"] for i in macro} >= {"pm:3215007", "ka:KXFEDDECISION-26DEC-H0"}
    assert len(pred.select(items, "all", None, 2)) == 2
    assert pred.select(items, "tech", None, 10) == []


def test_symbol_terms_and_matching():
    assert "nvidia" in pred.symbol_terms("NVDA") and "nvda" in pred.symbol_terms("nvda")
    assert "bitcoin" in pred.symbol_terms("BTC-USD")
    assert "s&p" in pred.symbol_terms("^GSPC")
    assert "lockheed martin" in pred.symbol_terms("LMT") or "lockheed" in pred.symbol_terms("LMT")
    assert pred.matches_symbol({"title": "Nvidia market cap?", "tags": []}, pred.symbol_terms("NVDA"))
    assert not pred.matches_symbol({"title": "Will Metabolism research win?", "tags": []}, pred.symbol_terms("META"))  # word boundaries


def test_select_symbol_match_first_and_macro_fallback():
    items = _all_items()
    out = pred.select(items, "all", "BTC-USD", 100)
    assert out[0]["id"] in {"pm:901", "ka:KXBTCD-26DEC04-T100000"} and out[1]["id"] in {"pm:901", "ka:KXBTCD-26DEC04-T100000"}
    # no match -> macro items first
    out = pred.select(items, "all", "ZZZZ", 100)
    assert "macro" in out[0]["_cats"]


# ---------------------------------------------------------------- mocked HTTP routes
@pytest.fixture
def mock_http(monkeypatch):
    seen: list[httpx.Request] = []

    def install(handler: Callable[[httpx.Request], httpx.Response]) -> list[httpx.Request]:
        def wrapped(req: httpx.Request) -> httpx.Response:
            seen.append(req)
            return handler(req)

        def factory(*a, **kw):
            kw["transport"] = httpx.MockTransport(wrapped)
            return _RealAsyncClient(*a, **kw)

        monkeypatch.setattr(httpx, "AsyncClient", factory)
        return seen

    monkeypatch.setattr(pred, "KALSHI_SERIES", ["KXFEDDECISION"])
    monkeypatch.setattr(pred, "KALSHI_GENERIC_PAGES", 1)
    return install


def make_handler(pm: bool = True, kalshi: bool = True, kalshi_primary: bool = True) -> Callable[[httpx.Request], httpx.Response]:
    def h(req: httpx.Request) -> httpx.Response:
        host, path = req.url.host, req.url.path
        if host == "gamma-api.polymarket.com" and path == "/events":
            return httpx.Response(200, json=gamma_events()) if pm else httpx.Response(500, text="boom")
        if host == "gamma-api.polymarket.com" and path.startswith("/markets/"):
            mid = path.rsplit("/", 1)[1]
            if mid == "3215007":
                return httpx.Response(200, json={"id": mid, "outcomes": "[\"Yes\",\"No\"]", "clobTokenIds": "[\"211\",\"212\"]"})
            return httpx.Response(404, json={"error": "nf"})
        if host == "clob.polymarket.com" and path == "/prices-history":
            return httpx.Response(200, json=pm_history()) if pm else httpx.Response(502, text="bad gateway")
        if host in ("external-api.kalshi.com", "api.elections.kalshi.com"):
            if not kalshi or (host == "external-api.kalshi.com" and not kalshi_primary):
                return httpx.Response(503, text="down")
            if path.endswith("/candlesticks"):
                return httpx.Response(200, json=kalshi_candles())
            if path.endswith("/events"):
                return httpx.Response(200, json={"events": kalshi_events(), "cursor": ""})
        return httpx.Response(404, json={})
    return h


def test_route_predictions_both_sources(client, mock_http):
    seen = mock_http(make_handler())
    r = client.get("/api/predictions?category=macro&limit=10")
    assert r.status_code == 200
    j = r.json()
    assert j["stale"] is False and isinstance(j["updatedAt"], int)
    ids = [i["id"] for i in j["items"]]
    assert "pm:3215007" in ids and "ka:KXFEDDECISION-26DEC-H0" in ids
    assert not any(k.startswith("_") for i in j["items"] for k in i)
    vols = [i["volume24h"] for i in j["items"]]
    assert vols == sorted(vols, reverse=True)
    assert all("User-Agent" in req.headers and "OpenView" in req.headers["User-Agent"] for req in seen)
    n = len(seen)
    client.get("/api/predictions")  # cached (3 min SWR) -> no new upstream calls
    assert len(seen) == n


def test_route_predictions_validation_and_limit(client, mock_http):
    mock_http(make_handler())
    assert client.get("/api/predictions?category=bogus").status_code == 422
    assert client.get("/api/predictions?limit=101").status_code == 422
    assert len(client.get("/api/predictions?limit=1").json()["items"]) == 1
    sym = client.get("/api/predictions?symbol=BTC-USD&limit=3").json()["items"]
    assert sym[0]["id"] in {"pm:901", "ka:KXBTCD-26DEC04-T100000"}


def test_route_one_source_down(client, mock_http):
    mock_http(make_handler(kalshi=False))
    j = client.get("/api/predictions").json()
    assert j["items"] and all(i["source"] == "polymarket" for i in j["items"])
    cache._inflight.clear()
    get_db().execute("DELETE FROM cache")
    mock_http(make_handler(pm=False))
    j = client.get("/api/predictions").json()
    assert j["items"] and all(i["source"] == "kalshi" for i in j["items"])


def test_route_kalshi_host_fallback(client, mock_http):
    seen = mock_http(make_handler(kalshi_primary=False))
    j = client.get("/api/predictions").json()
    assert any(i["source"] == "kalshi" for i in j["items"])
    assert {"external-api.kalshi.com", "api.elections.kalshi.com"} <= {r.url.host for r in seen}


def test_route_both_down_no_cache_is_typed_503(client, mock_http):
    mock_http(make_handler(pm=False, kalshi=False))
    r = client.get("/api/predictions")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable" and r.json()["detail"]


def test_route_both_down_serves_stale_cache(client, mock_http):
    mock_http(make_handler())
    assert client.get("/api/predictions").json()["stale"] is False
    get_db().execute("UPDATE cache SET fetched_at = fetched_at - 100000 WHERE key IN ('pred:pm','pred:ka')")  # expire
    mock_http(make_handler(pm=False, kalshi=False))
    j = client.get("/api/predictions").json()  # returns stale immediately, refresh fails in background
    assert j["stale"] is True and j["items"]
    j = client.get("/api/predictions?refresh=1").json()  # forced refresh fails -> still stale cache, never an error
    assert j["stale"] is True and j["items"]


def test_route_history_polymarket_uses_token_map(client, mock_http):
    seen = mock_http(make_handler())
    client.get("/api/predictions")  # populates the id -> yes-token map
    r = client.get("/api/predictions/pm:3215007/history?window=1w")
    assert r.status_code == 200
    j = r.json()
    assert j["id"] == "pm:3215007" and j["stale"] is False
    assert j["points"] == [{"t": 1796310914, "p": 0.012}, {"t": 1796396414, "p": 0.017}]
    clob = [q for q in seen if q.url.host == "clob.polymarket.com"]
    assert clob[-1].url.params["market"] == "211" and clob[-1].url.params["interval"] == "1w"
    assert "fidelity" in clob[-1].url.params


def test_route_history_polymarket_lazy_resolve_and_unknown(client, mock_http):
    mock_http(make_handler())
    # nothing cached yet: token resolved lazily via Gamma /markets/<id>
    assert client.get("/api/predictions/pm:3215007/history?window=1d").json()["points"]
    r = client.get("/api/predictions/pm:424242/history")
    assert r.status_code == 404 and r.json()["error"] == "not_found"
    assert client.get("/api/predictions/xx:1/history").status_code == 400
    assert client.get("/api/predictions/pm:3215007/history?window=5y").status_code == 422


def test_route_history_polymarket_upstream_down(client, mock_http):
    mock_http(make_handler(pm=False))
    get_db().execute("INSERT INTO cache(key,value,fetched_at,ttl) VALUES('pred:tokens',?,1,1000000)", (json.dumps({"pm:7": "tok"}),))
    r = client.get("/api/predictions/pm:7/history")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable"


def test_route_history_kalshi_and_best_effort(client, mock_http):
    seen = mock_http(make_handler())
    j = client.get("/api/predictions/ka:KXFEDDECISION-26DEC-H0/history?window=1w").json()
    assert [p["p"] for p in j["points"]][:2] == [0.992, 0.993]
    assert "/series/KXFEDDECISION/markets/KXFEDDECISION-26DEC-H0/candlesticks" in [q.url.path for q in seen][-1]
    mock_http(make_handler(kalshi=False))
    cache._inflight.clear()
    j = client.get("/api/predictions/ka:KXOTHER-1/history?window=1d").json()
    assert j["points"] == [] and j["id"] == "ka:KXOTHER-1"  # never errors


# ---------------------------------------------------------------- live smoke tests (pytest -m live)
@pytest.mark.live
async def test_live_polymarket_parses():
    items, tokens = await pred.fetch_polymarket()
    assert len(items) >= 10 and len(tokens) >= 10
    assert all(0 <= (i["yesProb"] if i["yesProb"] is not None else 0) <= 1 for i in items)
    assert any(i["category"] != "other" for i in items)
    pid = next(i["id"] for i in items if i["id"] in tokens)
    pts = await pred.fetch_pm_history(tokens[pid], "1w")
    assert len(pts) > 5 and all(0 <= p["p"] <= 1 for p in pts)


@pytest.mark.live
async def test_live_kalshi_parses():
    items = await pred.fetch_kalshi()
    assert len(items) >= 20
    priced = [i for i in items if i["yesProb"] is not None]
    assert priced and all(0 <= i["yesProb"] <= 1 for i in priced)
    top = max(priced, key=lambda i: i["volume24h"] or 0)
    pts = await pred.fetch_kalshi_history(top["id"][3:], "1w")
    assert isinstance(pts, list)


def test_select_drops_ended_markets():
    from openview.providers import predictions as p
    t = p.now()
    items = [
        {"id": "a", "title": "old", "volume24h": 9, "endDate": t - 86400, "_cats": ["macro"]},
        {"id": "b", "title": "live", "volume24h": 1, "endDate": t + 86400, "_cats": ["macro"]},
        {"id": "c", "title": "open-ended", "volume24h": 2, "endDate": None, "_cats": ["macro"]},
    ]
    assert [i["id"] for i in p.select(items, "all", None, 10)] == ["c", "b"]
