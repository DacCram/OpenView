import os

os.environ["OPENVIEW_NO_BACKGROUND"] = "1"
os.environ["OPENVIEW_DB_PATH"] = ":memory:"

import pytest

from openview import cache
from openview.db import Database, set_db


@pytest.fixture(autouse=True)
def fresh_db(monkeypatch):
    from openview.config import settings
    from openview.providers import market_router

    # never let a developer's local .env key make the suite call Finnhub; tests that need a key set it themselves
    monkeypatch.setattr(settings, "finnhub_api_key", "")
    market_router.reset_state()
    db = Database(":memory:")
    set_db(db)
    cache._inflight.clear()
    cache._failed.clear()
    yield db
    set_db(None)


@pytest.fixture
def client():
    from fastapi.testclient import TestClient
    from openview.main import app

    with TestClient(app) as c:
        yield c


def make_quote(symbol: str, price: float = 100.0, pct: float = 1.0, volume: float = 1e6) -> dict:
    return {"symbol": symbol, "name": symbol, "price": price, "change": price * pct / 100, "changePct": pct,
            "prevClose": price, "open": price, "high": price, "low": price, "volume": volume, "avgVolume30d": volume,
            "marketCap": 1e9, "pe": 20.0, "forwardPe": 18.0, "high52w": price * 1.2, "low52w": price * 0.8,
            "currency": "USD", "marketState": "REGULAR", "ts": 1700000000}


def make_candles(n: int = 260, start: float = 100.0, step: float = 0.5) -> list[dict]:
    return [{"t": 1700000000 + i * 86400, "o": start + i * step, "h": start + i * step + 1, "l": start + i * step - 1,
             "c": start + i * step, "v": 1000 + i} for i in range(n)]
