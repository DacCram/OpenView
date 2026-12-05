import pytest

from openview.cache import UpstreamError
from openview.providers import yahoo, news as newsp
from tests.conftest import make_candles, make_quote


@pytest.fixture
def mocked(monkeypatch):
    async def quotes(symbols):
        return [make_quote(s, 100 + i, pct=(i % 7) - 3) for i, s in enumerate(symbols)]

    async def candles(symbol, interval, rng):
        return make_candles(30)

    async def daily_bulk(symbols, period="1y", interval="1d", chunk=20):
        return {s: make_candles(260) for s in symbols[:-1]}  # last symbol missing

    async def spark(symbols):
        return {s: [1.0, 2.0, 3.0] for s in symbols}

    async def fetch_news(symbols, known=None, limit=60):
        return [{"id": "1", "title": "t", "url": "http://x", "source": "s", "publishedAt": 1, "symbols": symbols or []}]

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(yahoo, "daily_bulk", daily_bulk)
    monkeypatch.setattr(yahoo, "spark", spark)
    monkeypatch.setattr(newsp, "fetch_news", fetch_news)


def test_health(client):
    j = client.get("/api/health").json()
    assert j["status"] == "ok" and j["db"] is True and isinstance(j["notifiers"], list)


def test_watchlist_seed_and_put(client):
    syms = client.get("/api/watchlist").json()["symbols"]
    assert syms[:3] == ["NVDA", "AAPL", "MSFT"] and syms[-1] == "BTC-USD" and len(syms) == 11
    assert client.put("/api/watchlist", json={"symbols": ["tsla", "AAPL", "TSLA"]}).json() == {"symbols": ["TSLA", "AAPL"]}
    assert client.get("/api/watchlist").json() == {"symbols": ["TSLA", "AAPL"]}
    assert client.put("/api/watchlist", json={"symbols": ["bad symbol!"]}).status_code == 400


def test_quotes_candles(client, mocked):
    r = client.get("/api/quotes?symbols=AAPL,MSFT").json()
    assert [q["symbol"] for q in r["quotes"]] == ["AAPL", "MSFT"] and r["stale"] is False
    c = client.get("/api/candles/AAPL?interval=1d&range=1y").json()
    assert c["symbol"] == "AAPL" and len(c["candles"]) == 30 and set(c["candles"][0]) == {"t", "o", "h", "l", "c", "v"}
    assert client.get("/api/candles/AAPL?interval=2d").status_code == 400
    assert client.get("/api/quote/AAPL").json()["symbol"] == "AAPL"


def test_dashboard(client, mocked):
    d = client.get("/api/dashboard").json()
    assert d["indices"] and d["hero"]["symbol"] == "^GSPC" and len(d["yieldCurve"]) == 4
    assert set(d["movers"]) == {"gainers", "losers", "active"} and "btc" in d["macro"]


def test_screener(client, mocked):
    r = client.get("/api/screener").json()
    assert r["stale"] is False and r["updatedAt"] > 0
    from openview.universe import SEED

    assert len(SEED) >= 120 and len(r["rows"]) == len(SEED) - 1  # one symbol had no bars
    assert {"rsi14", "sma50", "sma200", "relVolume", "pctFrom52wHigh"} <= set(r["rows"][0])
    assert client.post("/api/screener/refresh").json() == {"started": True}
    assert len(client.get("/api/screener/universe").json()["symbols"]) == len(SEED)
    assert client.post("/api/screener/universe", json={"symbol": "PANW", "sector": "Tech/AI"}).status_code == 200
    assert client.delete("/api/screener/universe?symbol=PANW").json() == {"deleted": "PANW"}


def test_news(client, mocked):
    assert client.get("/api/news").json()["items"]
    assert client.get("/api/news?scope=watchlist").json()["items"]
    assert client.get("/api/news?symbol=NVDA").json()["items"][0]["symbols"] == ["NVDA"]
    assert client.get("/api/news?scope=bogus").status_code == 400


def test_alerts_crud(client, mocked):
    a = client.post("/api/alerts", json={"symbol": "aapl", "type": "price_above", "threshold": 200}).json()
    assert a["symbol"] == "AAPL" and a["active"] is True and a["cooldownSec"] == 3600
    assert client.post("/api/alerts", json={"symbol": "AAPL", "type": "price_above"}).status_code == 422
    assert client.post("/api/alerts", json={"symbol": "AAPL", "type": "rsi_overbought"}).status_code == 201
    p = client.patch(f"/api/alerts/{a['id']}", json={"active": False, "threshold": 250}).json()
    assert p["active"] is False and p["threshold"] == 250
    assert len(client.get("/api/alerts").json()["alerts"]) == 2
    assert client.get("/api/alerts/events?since=0").json() == {"events": []}
    assert client.patch("/api/alerts/999", json={"active": True}).status_code == 404
    client.delete(f"/api/alerts/{a['id']}")
    assert len(client.get("/api/alerts").json()["alerts"]) == 1


def test_presets_prefs(client):
    p = client.post("/api/presets", json={"kind": "screener", "name": "n", "json": {"a": 1}}).json()
    assert client.get("/api/presets?kind=screener").json()["presets"][0]["json"] == {"a": 1}
    assert client.get("/api/presets?kind=indicators").json()["presets"] == []
    client.delete(f"/api/presets/{p['id']}")
    assert client.get("/api/presets").json()["presets"] == []
    client.put("/api/prefs/k", json={"json": {"x": [1]}})
    assert client.get("/api/prefs/k").json()["json"] == {"x": [1]}


def test_upstream_failure_is_typed_503(client, monkeypatch):
    async def bad(symbols):
        raise UpstreamError("down")

    monkeypatch.setattr(yahoo, "quotes", bad)
    r = client.get("/api/quotes?symbols=AAPL")
    assert r.status_code == 503 and r.json()["error"] == "upstream_unavailable" and r.json()["detail"] == "down"


def test_websocket_subscribe(client):
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"op": "subscribe", "symbols": ["AAPL"]})
        ws.send_json({"op": "unsubscribe", "symbols": ["AAPL"]})


def test_cors(client):
    r = client.options("/api/health", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"
