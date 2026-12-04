"""Smoke tests against real upstreams. Run with: pytest -m live"""
import pytest

from openview.providers import edgar, news, yahoo

pytestmark = pytest.mark.live


async def test_live_quotes():
    qs = await yahoo.quotes(["AAPL", "^GSPC", "BTC-USD"])
    assert {q["symbol"] for q in qs} == {"AAPL", "^GSPC", "BTC-USD"} and all(q["price"] for q in qs)


async def test_live_candles():
    c = await yahoo.candles("AAPL", "1d", "1y")
    assert len(c) > 200 and c[-1]["t"] > c[0]["t"]
    assert len(await yahoo.candles("AAPL", "4h", "1mo")) > 10


async def test_live_news():
    assert len(await news.fetch_news(None)) > 0


async def test_live_edgar():
    m = await edgar.fundamentals("AAPL")
    assert m.get("revenue") and m.get("netIncome")
