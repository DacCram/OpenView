"""Dossier: pure helpers, mocked end-to-end assembly, failure isolation, and live smoke tests."""
from datetime import datetime, timezone

import pytest

from openview import services
from openview.cache import UpstreamError
from openview.config import settings
from openview.providers import dossier as d, edgar, finnhub, yahoo
from tests.conftest import make_candles, make_quote


def ts(y, m, day):
    return int(datetime(y, m, day, 5, tzinfo=timezone.utc).timestamp())  # NY-midnight-ish daily stamp


def daily(points):
    return [{"t": ts(*dt), "o": c, "h": c, "l": c, "c": c, "v": 1} for dt, c in points]


# ---------------------------------------------------------------- dividend normalisation (yfinance changed units)
def test_dividend_yield_units():
    # modern yfinance: percent already
    assert d.normalize_dividend_yield({"dividendYield": 0.52, "dividendRate": 1.0, "currentPrice": 190.0}) == pytest.approx(0.52)
    # old yfinance: fraction, reference says ~0.52%
    assert d.normalize_dividend_yield({"dividendYield": 0.0052, "dividendRate": 1.0, "currentPrice": 190.0}) == pytest.approx(0.52)
    assert d.normalize_dividend_yield({"dividendYield": 0.0224, "trailingAnnualDividendYield": 0.0221}) == pytest.approx(2.24)
    assert d.normalize_dividend_yield({"dividendYield": 2.24, "trailingAnnualDividendYield": 0.0221}) == pytest.approx(2.24)
    # no reference: percent assumed, tiny values treated as fractions
    assert d.normalize_dividend_yield({"dividendYield": 0.66}) == pytest.approx(0.66)
    assert d.normalize_dividend_yield({"dividendYield": 0.0066}) == pytest.approx(0.66)
    assert d.normalize_dividend_yield({"dividendYield": 4.5}) == 4.5
    assert d.normalize_dividend_yield({}) is None
    assert d.normalize_dividend_yield({"dividendYield": 0}) == 0.0
    assert d.normalize_dividend_yield({"dividendYield": None, "dividendRate": 2.0, "currentPrice": 100.0}) == pytest.approx(2.0)
    assert d.normalize_dividend_yield({"dividendYield": 500.0}) is None  # absurd


def test_peg_fallbacks():
    assert d.normalize_peg({"pegRatio": 1.5, "trailingPegRatio": 9}) == 1.5
    assert d.normalize_peg({"pegRatio": None, "trailingPegRatio": 2.2}) == 2.2
    assert d.normalize_peg({"forwardPE": 30, "earningsGrowth": 0.15}) == pytest.approx(2.0)
    assert d.normalize_peg({"forwardPE": 30, "earningsGrowth": -0.1}) is None


def test_map_stats_units():
    s = d.map_stats({"profitMargins": 0.25, "grossMargins": 0.5, "operatingMargins": 0.3, "revenueGrowth": 0.117,
                     "returnOnEquity": 1.42, "debtToEquity": 154.5, "shortPercentOfFloat": 0.0132, "trailingPE": 30.123456,
                     "averageVolume": 1000, "marketCap": 3e12})
    assert s["netMargin"] == 25.0 and s["grossMargin"] == 50.0 and s["roe"] == 142.0 and s["revenueGrowth"] == 11.7
    assert s["debtEquity"] == 1.545 and s["shortPctFloat"] == 1.32 and s["pe"] == 30.1235 and s["avgVolume30d"] == 1000
    assert s["nextEarnings"] == {"date": None, "daysUntil": None, "epsEstimate": None, "time": None}


# ---------------------------------------------------------------- performance / seasonals
def test_performance_known_answer():
    c = daily([((2025, 12, 31), 100.0), ((2026, 6, 4), 110.0), ((2026, 9, 3), 120.0), ((2026, 11, 4), 130.0),
               ((2026, 11, 27), 140.0), ((2026, 12, 3), 150.0), ((2026, 12, 4), 160.0), ((2025, 12, 4), 100.0)])
    c.sort(key=lambda x: x["t"])
    p = d.compute_performance(c)
    assert p["YTD"] == pytest.approx(60.0) and p["1W"] == pytest.approx((160 / 140 - 1) * 100, abs=1e-2)  # 11-27 on/before 11-27
    assert p["1M"] == pytest.approx(160 / 130 * 100 - 100, abs=1e-2)  # 2026-11-04
    assert p["3M"] == pytest.approx(160 / 120 * 100 - 100, abs=1e-2)  # 2026-09-04 -> close of 09-03
    assert p["6M"] == pytest.approx(160 / 110 * 100 - 100, abs=1e-2)
    assert p["1Y"] == pytest.approx(60.0, abs=1e-2)  # 2025-12-04 close


def test_performance_1y_uses_on_or_before_and_short_history():
    c = daily([((2024, 12, 4), 80.0), ((2025, 12, 31), 100.0), ((2026, 12, 4), 160.0)])
    p = d.compute_performance(c)
    assert p["1Y"] == pytest.approx(100.0)  # target 2025-12-04: last bar on/before is 2024-12-04 (80)
    short = d.compute_performance(daily([((2026, 12, 3), 10.0), ((2026, 12, 4), 11.0)]))
    assert short["1W"] is None and short["YTD"] is None and short["1Y"] is None
    assert d.compute_performance([]) == {k: None for k in d.PERF_KEYS}


def test_month_arithmetic_clamps():
    from datetime import date

    assert d._minus_months(date(2026, 3, 31), 1) == date(2026, 2, 28)
    assert d._minus_months(date(2026, 1, 15), 3) == date(2025, 10, 15)
    assert d._minus_months(date(2026, 12, 4), 12) == date(2025, 12, 4)


def test_bar_date_is_exchange_date_for_far_timezones():
    tokyo_midnight = int(datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc).timestamp())  # 2026-12-04 00:00 JST
    assert str(d.bar_date(tokyo_midnight)) == "2026-12-04"
    ny_midnight = int(datetime(2026, 12, 4, 5, 0, tzinfo=timezone.utc).timestamp())
    assert str(d.bar_date(ny_midnight)) == "2026-12-04"


def test_seasonals_three_series_base_and_current_year_ends_today():
    c = daily([((2024, 12, 30), 50.0), ((2025, 1, 2), 55.0), ((2025, 12, 31), 100.0), ((2026, 1, 2), 110.0), ((2026, 12, 4), 150.0)])
    s = d.compute_seasonals(c)["series"]
    assert [x["year"] for x in s] == [2026, 2025, 2024]
    cur = s[0]["points"]
    assert cur[0] == {"doy": 2, "pct": 10.0} and cur[-1] == {"doy": 338, "pct": 50.0}  # from 2025 last close
    assert s[1]["points"][-1]["pct"] == pytest.approx(100.0)  # 2025 end vs 2024-12-30 close (50)
    # no previous year: first close of the year is the base
    s2 = d.compute_seasonals(daily([((2026, 1, 2), 10.0), ((2026, 1, 3), 11.0)]))["series"]
    assert s2[0]["points"][0]["pct"] == 0.0 and s2[0]["points"][1]["pct"] == pytest.approx(10.0)
    assert d.compute_seasonals([]) == {"series": []}
    three = d.compute_seasonals(daily([((2024, 6, 1), 1.0), ((2025, 6, 1), 2.0), ((2026, 6, 1), 3.0)]))["series"]
    assert [x["year"] for x in three] == [2026, 2025, 2024]


# ---------------------------------------------------------------- analyst
def test_rating_from_mean_thresholds():
    r = d.rating_from_mean
    assert [r(1.0), r(1.5), r(1.51), r(2.5), r(2.51), r(3.5), r(3.51), r(4.5), r(4.51), r(None)] == [
        "Strong Buy", "Strong Buy", "Buy", "Buy", "Neutral", "Neutral", "Sell", "Sell", "Strong Sell", None]


def test_build_analyst_merge_and_upside():
    info = {"recommendationMean": 1.67, "numberOfAnalystOpinions": 58, "targetLowPrice": 130.0, "targetMeanPrice": 240.0,
            "targetMedianPrice": 235.0, "targetHighPrice": 369.0, "currentPrice": 150.0}
    yc = {"strongBuy": 10, "buy": 39, "hold": 12, "sell": 2, "strongSell": 0}
    a = d.build_analyst(info, yc, {"strongBuy": 1, "buy": 1, "hold": 1, "sell": 0, "strongSell": 0}, 200.0)
    assert a["rating"] == "Buy" and a["counts"] == yc and a["numAnalysts"] == 58 and a["source"] == "yahoo+finnhub"
    assert a["target"]["current"] == 200.0 and a["target"]["upsidePct"] == 20.0 and a["target"]["mean"] == 240.0
    # Yahoo has nothing, Finnhub counts only: mean derived from counts
    fc = {"strongBuy": 5, "buy": 5, "hold": 0, "sell": 0, "strongSell": 0}
    b = d.build_analyst({}, None, fc, None)
    assert b["recommendationMean"] == 1.5 and b["rating"] == "Strong Buy" and b["target"] is None and b["source"] == "finnhub"
    assert b["numAnalysts"] == 10
    assert d.build_analyst({}, None, None, 10.0) is None


# ---------------------------------------------------------------- news / filings
def test_merge_news_dedup_sort_cap():
    mk = lambda i, title, url, t: {"id": i, "title": title, "url": url, "source": "s", "publishedAt": t}
    a = [mk("fh:1", "NVDA beats!", "https://www.x.com/a?utm=1", 100), mk("fh:2", "Other", "https://x.com/b", 300)]
    b = [mk("yf:1", "Nvda beats", "https://y.com/zzz", 200), mk("yf:2", "Third", "https://x.com/a/", 50)]
    out = d.merge_news(a, b)
    # fh:1 is dropped as a title duplicate of the newer yf:1; yf:2 survives (its URL only matched the dropped fh:1)
    assert [i["id"] for i in out] == ["fh:2", "yf:1", "yf:2"]
    assert d.merge_news([mk("a", "Same", "https://q.com/1?x=1", 5), mk("b", "Diff", "https://www.q.com/1/", 4)]) == [mk("a", "Same", "https://q.com/1?x=1", 5)]
    many = [mk(f"i{n}", f"t{n}", f"https://z/{n}", n) for n in range(40)]
    top = d.merge_news(many)
    assert len(top) == 20 and top[0]["publishedAt"] == 39


def test_parse_filings():
    sub = {"filings": {"recent": {
        "form": ["4", "8-K", "10-Q", "10-K", "8-K"], "filingDate": ["2026-12-01", "2026-11-20", "2026-11-02", "2025-10-31", "2025-09-01"],
        "accessionNumber": ["0001-26-1", "0000320193-26-000100", "0000320193-26-000090", "0000320193-25-000080", "0000320193-25-000070"],
        "primaryDocument": ["f4.xml", "a8k.htm", "q.htm", "k.htm", "b8k.htm"],
        "primaryDocDescription": ["x", "8-K", "10-Q", "Annual report", ""], "items": ["", "2.02,9.01", "", "", "5.02"]}}}
    f = edgar.parse_filings(sub, 320193, 8)
    assert [x["form"] for x in f] == ["8-K", "10-Q", "10-K", "8-K"]
    assert f[0]["url"] == "https://www.sec.gov/Archives/edgar/data/320193/000032019326000100/a8k.htm"
    assert f[0]["description"] == "Items 2.02,9.01" and f[1]["description"] is None and f[2]["description"] == "Annual report"
    assert len(edgar.parse_filings(sub, 320193, 2)) == 2


def test_finnhub_mappers_and_yahoo_news_mapper():
    n = finnhub.map_company_news([{"id": 7, "headline": "H", "url": "https://u", "datetime": 1700000000, "source": "S", "summary": "sum", "image": "i"},
                                  {"headline": "", "url": "u", "datetime": 1}])
    assert n == [{"id": "fh:7", "title": "H", "url": "https://u", "source": "S", "publishedAt": 1700000000, "summary": "sum", "imageUrl": "i"}]
    assert finnhub.map_recommendation([{"period": "2026-11-01", "strongBuy": 1, "buy": 2, "hold": 3, "sell": 4, "strongSell": 5},
                                       {"period": "2026-12-01", "strongBuy": 9, "buy": 8, "hold": 7, "sell": 6, "strongSell": 5}]) == {
        "strongBuy": 9, "buy": 8, "hold": 7, "sell": 6, "strongSell": 5}
    y = yahoo._news_item({"id": "u1", "content": {"title": "T", "summary": "S", "pubDate": "2026-12-04T17:28:56Z",
                                                  "canonicalUrl": {"url": "https://f.com/a"}, "provider": {"displayName": "Yahoo Finance"}}})
    assert y["id"] == "yf:u1" and y["publishedAt"] == 1796405336 and y["source"] == "Yahoo Finance" and "imageUrl" not in y
    assert yahoo._news_item({"content": {"title": "no url"}}) is None


# ---------------------------------------------------------------- endpoint (mocked upstreams)
INFO = {"shortName": "NVIDIA Corporation", "fullExchangeName": "NasdaqGS", "sector": "Technology", "industry": "Semiconductors",
        "currentPrice": 138.29, "marketCap": 3.3e12, "trailingPE": 14.85, "forwardPE": 8.3, "pegRatio": 0.17, "dividendYield": 0.66,
        "dividendRate": 1.0, "profitMargins": 0.625, "debtToEquity": 14.3, "recommendationMean": 1.67, "numberOfAnalystOpinions": 58,
        "targetMeanPrice": 239.1, "targetLowPrice": 130.0, "targetMedianPrice": 235.0, "targetHighPrice": 369.0, "beta": 2.3}


@pytest.fixture
def up(monkeypatch):
    async def info(symbol):
        return dict(INFO)

    async def candles(symbol, interval, rng):
        return make_candles(260 if rng == "2y" else 1300, start=50.0, step=0.1)

    async def counts(symbol):
        return {"strongBuy": 10, "buy": 39, "hold": 12, "sell": 2, "strongSell": 0}

    async def tnews(symbol):
        return [{"id": "yf:1", "title": "Yahoo story", "url": "https://finance.yahoo.com/a", "source": "Yahoo", "publishedAt": 1_700_000_100}]

    async def earn(symbol):
        return [{"ts": 4_000_000_000, "time": "amc", "epsEstimate": 2.9}]

    async def quotes(symbols):
        return [make_quote(s, 140.0) for s in symbols]

    async def filings(symbol, limit=8):
        return [{"form": "10-K", "date": "2026-02-20", "url": "https://www.sec.gov/Archives/x/y", "description": None}]

    monkeypatch.setattr(yahoo, "info", info)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(yahoo, "recommendation_counts", counts)
    monkeypatch.setattr(yahoo, "ticker_news", tnews)
    monkeypatch.setattr(yahoo, "earnings", earn)
    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(edgar, "filings", filings)
    monkeypatch.setattr(settings, "finnhub_api_key", "")


def test_dossier_full_shape(client, up):
    j = client.get("/api/dossier/nvda").json()
    assert set(j) == {"symbol", "name", "exchange", "sector", "industry", "asOf", "stats", "performance", "seasonals", "technicals",
                      "analyst", "news", "filings", "stale", "source", "session"}
    assert j["symbol"] == "NVDA" and j["name"] == "NVIDIA Corporation" and j["exchange"] == "NasdaqGS" and j["stale"] is False
    st = j["stats"]
    assert st["pe"] == 14.85 and st["dividendYield"] == pytest.approx(0.66) and st["netMargin"] == 62.5 and st["debtEquity"] == 0.143
    assert st["nextEarnings"]["date"] == 4_000_000_000 and st["nextEarnings"]["time"] == "amc" and st["nextEarnings"]["epsEstimate"] == 2.9
    assert set(j["performance"]) == {"1W", "1M", "3M", "6M", "YTD", "1Y"}
    assert j["technicals"]["summary"] in ("Buy", "Strong Buy") and len(j["technicals"]["oscillators"]["items"]) == 7
    assert j["analyst"]["rating"] == "Buy" and j["analyst"]["target"]["current"] == 140.0 and j["analyst"]["target"]["upsidePct"] == pytest.approx(70.79, abs=0.01)
    assert [n["id"] for n in j["news"]] == ["yf:1"] and j["filings"][0]["form"] == "10-K"
    assert 1 <= len(j["seasonals"]["series"]) <= 3


def test_dossier_part_failure_isolated(client, up, monkeypatch):
    async def bad_info(symbol):
        raise UpstreamError("info down")

    async def bad_news(symbol):
        raise UpstreamError("news down")

    monkeypatch.setattr(yahoo, "info", bad_info)
    monkeypatch.setattr(yahoo, "ticker_news", bad_news)
    r = client.get("/api/dossier/NVDA")
    assert r.status_code == 200
    j = r.json()
    assert j["stats"]["pe"] is None and j["news"] == [] and j["technicals"] is not None and j["name"] == "NVDA"  # quote fallback name
    assert j["performance"]["1M"] is not None and j["filings"]


def test_dossier_everything_down_still_200(client, monkeypatch):
    async def boom(*a, **k):
        raise UpstreamError("down")

    for mod, names in ((yahoo, ("info", "candles", "recommendation_counts", "ticker_news", "earnings", "quotes")), (edgar, ("filings",))):
        for n in names:
            monkeypatch.setattr(mod, n, boom)
    monkeypatch.setattr(settings, "finnhub_api_key", "")
    r = client.get("/api/dossier/AAPL")
    assert r.status_code == 200
    j = r.json()
    assert j["stats"]["pe"] is None and j["technicals"] is None and j["analyst"] is None and j["news"] == [] and j["filings"] == []
    assert j["seasonals"] == {"series": []} and all(v is None for v in j["performance"].values()) and j["stale"] is True


def test_dossier_crypto_and_index_valid_with_nulls(client, up, monkeypatch):
    async def info(symbol):
        return {"shortName": "Bitcoin USD", "marketCap": 1.5e12, "currentPrice": 90000.0, "quoteType": "CRYPTOCURRENCY"}

    async def earn(symbol):
        raise AssertionError("must not look up earnings for non-equities")

    monkeypatch.setattr(yahoo, "info", info)
    monkeypatch.setattr(yahoo, "earnings", earn)
    for sym in ("BTC-USD", "^GSPC", "GC=F"):
        r = client.get(f"/api/dossier/{sym}")
        assert r.status_code == 200, sym
        j = r.json()
        assert j["analyst"] is None and j["filings"] == [] and j["stats"]["pe"] is None and j["stats"]["nextEarnings"]["date"] is None
        assert j["stats"]["dividendYield"] is None


def test_dossier_validates_symbol(client):
    assert client.get("/api/dossier/bad%20sym!").status_code == 400
    assert client.get("/api/dossier/" + "A" * 40).status_code == 400


# ---------------------------------------------------------------- live smoke tests (pytest -m live)
@pytest.mark.live
async def test_live_dossier_aapl_nvda():
    for sym in ("AAPL", "NVDA"):
        j = await d.build_dossier(sym)
        assert j["name"] and j["stats"]["pe"] and 1 < j["stats"]["pe"] < 500
        assert j["stats"]["marketCap"] > 1e11 and j["stats"]["dividendYield"] is None or 0 <= j["stats"]["dividendYield"] < 10
        assert all(j["performance"][k] is not None for k in d.PERF_KEYS)
        assert all(-95 < j["performance"][k] < 1000 for k in d.PERF_KEYS)
        assert len(j["seasonals"]["series"]) == 3 and j["technicals"]["summary"]
        assert j["analyst"] and j["analyst"]["target"]["mean"] and len(j["news"]) >= 1
    assert len((await d.build_dossier("AAPL"))["filings"]) == 8


@pytest.mark.live
async def test_live_dossier_crypto_index_no_crash():
    for sym in ("BTC-USD", "^GSPC"):
        j = await d.build_dossier(sym)
        assert j["analyst"] is None and j["filings"] == [] and j["technicals"]["summary"]
