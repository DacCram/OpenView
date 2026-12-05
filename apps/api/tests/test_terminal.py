"""Drawings CRUD + validation, compare (partial failure), health finnhubWs. No network."""
from __future__ import annotations

import json

import pytest

from openview import services
from openview.cache import UpstreamError
from openview.config import settings
from openview.db import Database
from .conftest import make_candles, make_quote


# ---------------------------------------------------------------- drawings
def test_drawings_crud_roundtrip(client):
    r = client.get("/api/drawings/aapl")
    assert r.status_code == 200 and r.json() == {"symbol": "AAPL", "json": None, "updatedAt": None}

    doc = json.dumps({"version": 1, "drawings": [{"type": "trendline", "points": [[1, 2], [3, 4]]}]})
    r = client.put("/api/drawings/aapl", json={"json": doc})
    assert r.status_code == 200 and r.json()["ok"] is True and isinstance(r.json()["updatedAt"], int)

    got = client.get("/api/drawings/AAPL").json()
    assert got["symbol"] == "AAPL" and got["json"] == doc and got["updatedAt"] == r.json()["updatedAt"]

    # upsert replaces
    client.put("/api/drawings/AAPL", json={"json": "[]"})
    assert client.get("/api/drawings/AAPL").json()["json"] == "[]"

    assert client.delete("/api/drawings/aapl").json() == {"ok": True}
    assert client.get("/api/drawings/AAPL").json()["json"] is None
    assert client.delete("/api/drawings/AAPL").json() == {"ok": True}  # idempotent


def test_drawings_symbols_are_isolated_and_special_chars_ok(client):
    for s in ("BTC-USD", "^GSPC", "GC=F", "BRK.B"):
        assert client.put(f"/api/drawings/{s}", json={"json": json.dumps({"s": s})}).status_code == 200
    assert json.loads(client.get("/api/drawings/BTC-USD").json()["json"]) == {"s": "BTC-USD"}
    assert json.loads(client.get("/api/drawings/%5EGSPC").json()["json"]) == {"s": "^GSPC"}
    assert client.get("/api/drawings/GC=F").json()["symbol"] == "GC=F"


def test_drawings_validation_errors(client):
    r = client.put("/api/drawings/AAPL", json={"json": "{not json"})
    assert r.status_code == 422 and r.json()["error"] == "http_error" and "valid JSON" in r.json()["detail"]
    assert client.put("/api/drawings/AAPL", json={"json": {"a": 1}}).status_code == 422  # must be a string
    assert client.put("/api/drawings/AAPL", json={"nope": "[]"}).status_code == 422
    assert client.put("/api/drawings/AAPL", content=b"garbage", headers={"content-type": "application/json"}).status_code == 422
    assert client.put("/api/drawings/AAPL", json=[1]).status_code == 422
    # nothing was stored by the failed attempts
    assert client.get("/api/drawings/AAPL").json()["json"] is None


def test_drawings_size_cap(client):
    ok = json.dumps({"p": "x" * (512 * 1024 - 20)})
    assert len(ok.encode()) <= 512 * 1024
    assert client.put("/api/drawings/AAPL", json={"json": ok}).status_code == 200
    big = json.dumps({"p": "x" * (512 * 1024)})
    r = client.put("/api/drawings/AAPL", json={"json": big})
    assert r.status_code == 413 and "512KB" in r.json()["detail"]
    huge = client.put("/api/drawings/AAPL", content=b"x" * (3 * 1024 * 1024), headers={"content-type": "application/json"})
    assert huge.status_code == 413
    assert client.get("/api/drawings/AAPL").json()["json"] == ok  # previous value survives


def test_drawings_symbol_sanity(client):
    assert client.get("/api/drawings/" + "A" * 21).status_code == 400
    assert client.get("/api/drawings/" + "A" * 20).status_code == 200
    assert client.put("/api/drawings/AA%20PL", json={"json": "{}"}).status_code == 400
    assert client.put("/api/drawings/A$B", json={"json": "{}"}).status_code == 400
    assert client.delete("/api/drawings/A;B").status_code == 400


def test_drawings_table_migrates_existing_db(tmp_path):
    import sqlite3

    p = tmp_path / "old.db"
    c = sqlite3.connect(p)
    from openview.db import MIGRATIONS

    c.executescript(MIGRATIONS[0])  # exactly what a v1 deployment has: no drawings table
    c.execute("PRAGMA user_version=1")
    c.execute("INSERT INTO watchlist VALUES('AAPL',0)")
    c.close()
    db = Database(str(p))
    assert db.query("SELECT COUNT(*) AS n FROM drawings")[0]["n"] == 0
    assert "AAPL" in [r["symbol"] for r in db.query("SELECT symbol FROM watchlist")]  # existing data kept
    db.migrate()  # idempotent
    assert db.query("PRAGMA user_version")[0]["user_version"] >= 2
    cols = {r["name"]: r for r in db.query("PRAGMA table_info(drawings)")}
    assert set(cols) == {"symbol", "json", "updatedAt"} and cols["symbol"]["pk"] == 1
    db.close()


# ---------------------------------------------------------------- compare
@pytest.fixture
def fake_data(monkeypatch):
    """Candles for SPY/QQQ/IWM; ZZZ raises, EMPTY returns no bars."""
    calls: list[tuple] = []

    async def get_candles(symbol, interval, rng, force=False, reconcile=False):
        calls.append((symbol, interval, rng))
        if symbol == "ZZZ":
            raise UpstreamError("no candle data for ZZZ", 404)
        if symbol == "EMPTY":
            return [], False
        return make_candles(5, start=100.0 + len(symbol)), symbol == "IWM"

    async def get_quotes(symbols, force=False):
        return [make_quote(s) | {"name": f"{s} Name"} for s in symbols if s != "ZZZ"], False

    monkeypatch.setattr(services, "get_candles", get_candles)
    monkeypatch.setattr(services, "get_quotes", get_quotes)
    return calls


def test_compare_basic_shape_and_case(client, fake_data):
    r = client.get("/api/compare?symbols=spy,qqq&interval=1d&range=1y")
    assert r.status_code == 200
    b = r.json()
    assert b["interval"] == "1d" and b["range"] == "1y" and b["stale"] is False
    assert [s["symbol"] for s in b["series"]] == ["SPY", "QQQ"]
    s0 = b["series"][0]
    assert s0["name"] == "SPY Name" and len(s0["points"]) == 5
    assert set(s0["points"][0]) == {"t", "c"} and s0["points"][0]["t"] == 1700000000
    assert ("SPY", "1d", "1y") in fake_data


def test_compare_partial_failure_omits_symbol(client, fake_data):
    b = client.get("/api/compare?symbols=SPY,ZZZ,EMPTY,IWM").json()
    assert [s["symbol"] for s in b["series"]] == ["SPY", "IWM"]
    assert b["stale"] is True  # IWM came from stale cache


def test_compare_all_fail_503(client, fake_data):
    r = client.get("/api/compare?symbols=ZZZ,EMPTY")
    assert r.status_code == 503
    assert r.json()["error"] == "upstream_unavailable" and "ZZZ" in r.json()["detail"]


def test_compare_caps_dedupes_and_validates(client, fake_data):
    b = client.get("/api/compare?symbols=a,b,c,d,e,f,g,h,a").json()
    assert [s["symbol"] for s in b["series"]] == list("ABCDEF")
    assert client.get("/api/compare?symbols=SPY&interval=2d").status_code == 400
    assert client.get("/api/compare?symbols=SPY&range=7y").status_code == 400
    assert client.get("/api/compare?symbols=,,").status_code == 400
    assert client.get("/api/compare?symbols=A$B").status_code == 400
    assert client.get("/api/compare").status_code == 422


def test_compare_name_lookup_failure_does_not_fail_request(client, fake_data, monkeypatch):
    async def boom(symbols, force=False):
        raise UpstreamError("quotes down")

    monkeypatch.setattr(services, "get_quotes", boom)
    b = client.get("/api/compare?symbols=SPY").json()
    assert b["series"][0]["name"] == "SPY"


# ---------------------------------------------------------------- health
def test_health_exposes_finnhub_ws_status(client, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "")
    h = client.get("/api/health").json()
    assert h["finnhub"] is False and h["finnhubWs"] == "disabled" and h["db"] is True
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    h = client.get("/api/health").json()
    assert h["finnhub"] is True and h["finnhubWs"] == "disconnected"
