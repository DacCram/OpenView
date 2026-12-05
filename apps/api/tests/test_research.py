from datetime import date

import pandas as pd
import pytest

from openview import cache, screener_build as sb
from openview.providers import research as r, yahoo
from tests.conftest import make_candles, make_quote

PERIODS = ["0q", "+1q", "0y", "+1y"]


def fake_bundle() -> dict:
    est = pd.DataFrame({"avg": [2.88, 3.32, 9.66, 16.6], "low": [2.8, 2.98, 9.39, 12.27], "high": [3.11, 3.63, 10.1, 18.79],
                        "yearAgoEps": [1.62, 1.87, 4.77, 9.66], "numberOfAnalysts": [41, 39, 52, 55],
                        "growth": [0.7775, 0.7732, 1.0244, 0.7197], "currency": ["USD"] * 4}, index=PERIODS)
    rev = pd.DataFrame({"avg": [130.8e9, 147.3e9, 423.8e9, 725.0e9], "low": [128e9, 126.8e9, 412.4e9, 546e9],
                        "high": [138e9, 161.7e9, 431.7e9, 778.5e9], "numberOfAnalysts": [40, 38, 53, 58],
                        "yearAgoRevenue": [68.1e9, 81.6e9, 215.9e9, 423.8e9], "growth": [0.9203, 0.8051, 0.9626, 0.7107],
                        "currency": ["USD"] * 4}, index=PERIODS)
    trend = pd.DataFrame({"current": [2.88, 3.32, 9.66, 16.6], "7daysAgo": [2.88, 3.32, 9.66, 15.9], "30daysAgo": [2.75, 3.2, 9.31, 15.91],
                          "60daysAgo": [2.74, 3.17, 9.31, 15.68], "90daysAgo": [2.75, 3.18, 9.31, 13.0]}, index=PERIODS)
    revs = pd.DataFrame({"upLast7days": [32, 27, 42, 43], "upLast30days": [33, 27, 43, 38], "downLast30days": [5, 7, 1, 3],
                         "downLast7Days": [5, 7, 1, 2]}, index=PERIODS)
    return {"est": r.df_records(est), "rev": r.df_records(rev), "trend": r.df_records(trend), "revisions": r.df_records(revs),
            "growth": {}, "endDates": {"0q": "2027-01-31", "+1q": "2027-04-30", "0y": "2027-01-31", "+1y": "2028-01-31"},
            "history": [{"quarter": "2026-07-31", "epsActual": 2.22, "epsEstimate": 2.09, "surprisePct": 6.16},
                        {"quarter": "2026-10-31", "epsActual": 2.68, "epsEstimate": 2.48, "surprisePct": 8.27}], "src": ["yahoo"]}


def fake_cal() -> dict:
    return {"dates": [{"ts": 1_800_000_000, "time": "amc", "epsEstimate": 2.88, "epsActual": None, "surprisePct": None},
                      {"ts": 1_795_000_000, "time": "amc", "epsEstimate": 2.48, "epsActual": 2.68, "surprisePct": 8.27},
                      {"ts": 1_787_000_000, "time": "amc", "epsEstimate": 2.09, "epsActual": 2.22, "surprisePct": 6.16}],
            "exDividend": 1_790_000_000, "dividend": 1_791_000_000}


def test_df_records_nan_to_none():
    df = pd.DataFrame({"a": [1.0, float("nan")], "currency": ["USD", "USD"]}, index=["0y", "+1y"])
    assert r.df_records(df) == {"0y": {"a": 1.0, "currency": "USD"}, "+1y": {"a": None, "currency": "USD"}}


def test_fiscal_labels():
    assert r.fy_label("2027-01-31") == "FY2027"
    assert r.fq_label("2027-01-31", 1) == "Q4 FY27" and r.fq_label("2027-04-30", 1) == "Q1 FY28"
    assert r.fq_label("2026-09-30", 9) == "Q4 FY26" and r.fq_label("2026-12-31", 9) == "Q1 FY27"
    assert r.fq_label("2026-12-31", None) is None


def test_estimates_mapping_and_implied_multiples():
    e = r.map_estimates(fake_bundle(), fake_cal(), price=200.0, quote_ccy="USD", market_cap=4.8e12, shares=24.3e9)
    assert [x["period"] for x in e["annual"]] == ["0y", "+1y"]  # no +2y: yfinance does not return it, never extrapolated
    assert [x["period"] for x in e["quarterly"]] == ["0q", "+1q"]
    fy0, fy1 = e["annual"]
    assert fy0["label"] == "FY2027" and fy0["endDate"] == "2027-01-31" and fy1["label"] == "FY2028"
    assert fy1["eps"] == {"low": 12.27, "avg": 16.6, "high": 18.79, "yoyPct": 71.97, "analysts": 55}
    assert fy1["revenue"]["avg"] == 725.0e9 and fy1["revenue"]["yoyPct"] == 71.07
    assert fy1["forwardPe"] == pytest.approx(200 / 16.6, abs=1e-3)
    assert fy1["peg"] == pytest.approx(200 / 16.6 / 71.97, abs=1e-3)  # forward P/E / EPS growth %
    assert fy1["forwardPs"] == pytest.approx(4.8e12 / 725.0e9, abs=1e-3)
    assert fy1["netIncome"] == pytest.approx(16.6 * 24.3e9, rel=1e-6)  # implied: eps.avg x shares
    assert e["quarterly"][0]["label"] == "Q4 FY27" and e["quarterly"][0]["forwardPe"] is None  # quarters are not annualised
    rev0 = e["revisions"][0]
    assert rev0["period"] == "0q" and rev0["up30d"] == 33 and rev0["down7d"] == 5
    assert e["revisions"][-1]["trend"] == {"current": 16.6, "d7": 15.9, "d30": 15.91, "d60": 15.68, "d90": 13.0}


def test_estimates_currency_guard():
    b = fake_bundle()
    for row in b["est"].values():
        row["currency"] = "GBP"
    e = r.map_estimates(b, None, price=2000.0, quote_ccy="GBp", market_cap=None, shares=None)
    assert e["annual"][1]["forwardPe"] == pytest.approx(20.0 / 16.6, abs=1e-3)  # pence -> pounds
    e2 = r.map_estimates(b, None, price=200.0, quote_ccy="USD", market_cap=None, shares=None)
    assert e2["annual"][1]["forwardPe"] is None  # unreconcilable currencies: honest null, not a wrong multiple
    assert r.map_estimates({}, None, price=1, quote_ccy="USD", market_cap=None, shares=None) is None


def test_surprises_oldest_to_newest_and_labelled():
    s = r.map_surprises(fake_bundle(), fake_cal())
    assert [x["epsActual"] for x in s] == [2.22, 2.68] and s[0]["date"] < s[1]["date"]
    assert s[1]["surprisePct"] == 8.27 and s[1]["epsEstimate"] == 2.48
    assert s[0]["period"] and s[1]["period"]
    # without dated rows fall back to Yahoo earnings history; then to Finnhub
    h = r.map_surprises(fake_bundle(), {"dates": []})
    assert [x["period"] for x in h] == ["Q2 FY27", "Q3 FY27"]
    fh = r.map_finnhub_surprises([{"actual": 2.0, "estimate": 1.0, "period": "2026-09-30"}, {"actual": 1.0, "estimate": None, "period": "x"}])
    assert fh[-1]["surprisePct"] == 100.0 and fh[0]["surprisePct"] is None


def test_targets_calendar_mapping():
    raw = {"info": {"targetLowPrice": 150, "targetHighPrice": 300, "targetMeanPrice": 250, "targetMedianPrice": 255,
                    "numberOfAnalystOpinions": 60, "recommendationMean": 1.4}, "counts": {"strongBuy": 10, "buy": 40, "hold": 8, "sell": 1, "strongSell": 0}}
    t = r.map_targets(raw, 200.0)
    assert t["upsidePct"] == 25.0 and t["analysts"] == 60 and t["rating"]["label"] == "Strong Buy" and t["rating"]["buy"] == 40
    assert r.map_targets({"info": {}, "counts": None}, 10.0) is None
    c = r.map_calendar(fake_cal(), {"dividendRate": 0.04, "dividendYield": 0.02, "currentPrice": 200, "payoutRatio": 0.0123}, ts_now=1_796_000_000)
    assert c["earningsDate"] == 1_800_000_000 and c["earningsTime"] == "amc" and c["exDividendDate"] == 1_790_000_000
    assert c["dividendRate"] == 0.04 and c["payoutRatioPct"] == 1.23 and c["dividendYieldPct"] == pytest.approx(0.02, abs=0.001)


# ---------------------------------------------------------------- statements
def test_statement_yoy_annual_and_quarterly_lag():
    cols = [pd.Timestamp("2026-01-31"), pd.Timestamp("2025-01-31"), pd.Timestamp("2024-01-31")]
    inc = pd.DataFrame([[200.0, 100.0, 50.0], [60.0, 50.0, 40.0]], index=["Total Revenue", "Net Income"], columns=cols)
    raw = {"income": r.frame_to_table(inc), "balance": {}, "cashflow": {}}
    out = r.map_financials(raw, "annual", "USD")
    assert out["periods"] == ["2026-01-31", "2025-01-31", "2024-01-31"]
    rev = next(x for x in out["income"] if x["key"] == "totalRevenue")
    assert rev["values"] == [200.0, 100.0, 50.0] and rev["yoy"] == [100.0, 100.0, None]
    ni = next(x for x in out["income"] if x["key"] == "netIncome")
    assert ni["yoy"][0] == 20.0
    assert next(x for x in out["income"] if x["key"] == "dilutedEps")["values"] == [None, None, None]
    assert {x["key"] for x in out["balance"]} == {"totalCash", "totalDebt", "totalAssets", "totalLiabilities", "stockholdersEquity"}
    assert {x["key"] for x in out["cashflow"]} == {"operatingCashFlow", "capitalExpenditure", "freeCashFlow", "shareRepurchases", "dividendsPaid"}
    # quarterly: YoY compares with the same quarter one year earlier (4 columns back)
    qs = [pd.Timestamp(d) for d in ("2026-10-31", "2026-07-31", "2026-04-30", "2026-01-31", "2025-10-31")]
    q = pd.DataFrame([[150.0, 130.0, 120.0, 110.0, 100.0], [10.0, 10.0, 10.0, 10.0, 10.0]], index=["Total Revenue", "Diluted Average Shares"], columns=qs)
    qo = r.map_financials({"income": r.frame_to_table(q)}, "quarterly", None)
    assert next(x for x in qo["income"] if x["key"] == "totalRevenue")["yoy"] == [50.0, None, None, None, None]


def test_negative_base_yoy_uses_abs():
    assert r.yoy_series([5.0, -10.0], 1) == [150.0, None]


def test_eps_from_net_income_and_shares_when_row_missing():
    cols = [pd.Timestamp("2026-01-31"), pd.Timestamp("2025-01-31")]
    inc = pd.DataFrame([[100.0, 50.0], [10.0, 10.0]], index=["Net Income", "Diluted Average Shares"], columns=cols)
    out = r.map_financials({"income": r.frame_to_table(inc)}, "annual", None)
    assert next(x for x in out["income"] if x["key"] == "dilutedEps")["values"] == [10.0, 5.0]


# ---------------------------------------------------------------- signals
def bars_from(closes, vols=None, opens=None):
    return [{"t": 1_700_000_000 + i * 86400, "o": (opens[i] if opens else c), "h": c + 0.5, "l": c - 0.5, "c": c, "v": (vols[i] if vols else 1000)}
            for i, c in enumerate(closes)]


def ids(bars):
    return {s["id"]: s for s in r.detect_signals(bars)}


def test_golden_and_death_cross_within_ten_sessions():
    up = [100.0] * 240 + [100.0 + 2 * i for i in range(1, 6)]  # flat then a rally: sma50 crosses above sma200
    s = ids(bars_from(up))
    assert "golden_cross" in s and s["golden_cross"]["tone"] == "bull" and "death_cross" not in s
    down = [100.0] * 240 + [100.0 - 2 * i for i in range(1, 6)]
    s = ids(bars_from(down))
    assert "death_cross" in s and s["death_cross"]["tone"] == "bear" and "below_sma200" in s
    stale_cross = [100.0] * 200 + [100.0 + 2 * i for i in range(1, 41)] + [180.0] * 10  # cross happened > 10 sessions ago
    assert "golden_cross" not in ids(bars_from(stale_cross))


def test_rsi_52w_volume_sma200_and_macd():
    ramp = [100.0 + i for i in range(260)]
    vols = [1000] * 259 + [5000]
    s = ids(bars_from(ramp, vols))
    assert "rsi_overbought" in s and "near_52w_high" in s and "unusual_volume" in s and "above_sma200" in s
    fall = [400.0 - i for i in range(260)]
    s = ids(bars_from(fall))
    assert "rsi_oversold" in s and "near_52w_low" in s and "below_sma200" in s and "above_sma200" not in s
    # MACD: long decline then a sharp 2-bar bounce -> bullish cross inside the 3-session window
    bounce = [200.0 - 0.001 * i * i for i in range(250)] + [132.0, 140.0, 150.0]
    sig = ids(bars_from(bounce))
    assert "macd_bull_cross" in sig and sig["macd_bull_cross"]["tone"] == "bull"


def test_gap_signals_and_short_history():
    closes = [100.0] * 60
    opens = closes[:-1] + [104.0]
    assert ids(bars_from(closes, opens=opens))["gap_up"]["tone"] == "bull"
    opens = closes[:-1] + [96.0]
    assert "gap_down" in ids(bars_from(closes, opens=opens))
    assert r.detect_signals(bars_from([1.0] * 10)) == []


# ---------------------------------------------------------------- ownership
def test_ownership_mapping():
    df = pd.DataFrame({"Shares": [30000, 100, 5000], "Value": [4_500_000, 0, 0], "Text": ["Sale at price 146.03 - 157.49 per share.",
                       "Stock Award(Grant) at price 0.00 per share.", "Purchase at price 10.00 per share."],
                       "Insider": ["TETER TIMOTHY S", "PARKER NICHOLAS P", "Jane Roe"], "Position": ["General Counsel", "Officer", ""],
                       "Start Date": [pd.Timestamp("2026-11-19"), pd.Timestamp("2026-09-09"), pd.Timestamp("2026-11-01")]})
    tx = r.map_yahoo_insiders(df)
    assert [t["type"] for t in tx] == ["sell", "other", "buy"]
    assert tx[0]["name"] == "Teter Timothy S" and tx[0]["price"] == 150.0 and tx[0]["value"] == 4_500_000 and tx[0]["date"] == "2026-11-19"
    assert tx[2]["price"] == 10.0 and tx[2]["value"] == 50_000.0
    fh = r.map_finnhub_insiders({"data": [{"name": "TETER TIMOTHY S", "change": -30000, "transactionCode": "S", "transactionPrice": 150.0,
                                            "transactionDate": "2026-11-19"}, {"name": "Z", "change": 5, "transactionCode": "P", "transactionPrice": 2.0,
                                            "transactionDate": "2026-10-01"}]})
    assert fh[0]["type"] == "sell" and fh[0]["shares"] == 30000 and fh[1]["type"] == "buy"
    merged = r.merge_insiders(tx, fh)
    assert len(merged) == 4  # the Teter sale appears in both sources and is de-duplicated
    s = r.insider_sentiment(merged, 180, today=date(2026, 12, 4))
    assert s["buys"] == 2 and s["sells"] == 1 and s["windowDays"] == 180 and s["netShares"] == 5000 + 5 - 30000
    assert r.insider_sentiment([], 180) is None
    own = r.map_ownership({"insidersPercentHeld": 0.04, "institutionsPercentHeld": 0.716, "institutionsCount": 7819.0},
                          [{"holder": f"H{i}"} for i in range(12)], tx, ["yahoo"])
    assert own["insidersPct"] == 4.0 and own["institutionsPct"] == 71.6 and own["institutionsCount"] == 7819 and len(own["topHolders"]) == 10


# ---------------------------------------------------------------- endpoints (no network)
INFO = {"shortName": "NVIDIA", "longName": "NVIDIA Corporation", "sector": "Technology", "industry": "Semiconductors", "currency": "USD",
        "marketCap": 4.8e12, "forwardPE": 12.0, "trailingPE": 45.0, "sharesOutstanding": 24.3e9, "revenueGrowth": 0.62, "earningsGrowth": 0.9,
        "grossMargins": 0.75, "operatingMargins": 0.6, "profitMargins": 0.55, "returnOnEquity": 1.0, "beta": 1.8, "priceToBook": 40.0,
        "priceToSalesTrailing12Months": 22.0, "enterpriseToEbitda": 35.0, "shortPercentOfFloat": 0.012, "floatShares": 24.0e9,
        "dividendRate": 0.04, "dividendYield": 0.02, "currentPrice": 200.0, "payoutRatio": 0.01, "averageVolume": 1e6}


@pytest.fixture
def up(monkeypatch):
    async def quotes(symbols):
        return [make_quote(s, 200.0, 1.0) for s in symbols]

    async def candles(symbol, interval, rng):
        return make_candles(300)

    async def fund(symbol):
        return dict(INFO)

    async def analysis(symbol):
        return fake_bundle()

    async def cal(symbol):
        return fake_cal(), False

    async def targets(symbol):
        return {"info": {"targetMeanPrice": 250.0, "targetLowPrice": 150, "targetHighPrice": 300, "numberOfAnalystOpinions": 50,
                         "recommendationMean": 1.5}, "counts": {"strongBuy": 5, "buy": 40, "hold": 5, "sell": 0, "strongSell": 0}, "src": ["yahoo"]}

    async def fin(symbol, freq):
        return r.map_financials({"income": {"Total Revenue": {"2026-01-31": 2.0, "2025-01-31": 1.0}}}, freq, "USD")

    async def own(symbol):
        return r.map_ownership({"insidersPercentHeld": 0.04}, [], [], ["yahoo", "finnhub"])

    monkeypatch.setattr(yahoo, "quotes", quotes)
    monkeypatch.setattr(yahoo, "candles", candles)
    monkeypatch.setattr(sb, "fetch_fundamentals", fund)
    monkeypatch.setattr(r, "fetch_analysis", analysis)
    monkeypatch.setattr(r, "get_calendar_bundle", cal)
    monkeypatch.setattr(r, "fetch_targets_raw", targets)
    monkeypatch.setattr(r, "fetch_financials", fin)
    monkeypatch.setattr(r, "fetch_ownership", own)


def test_research_endpoint_full_shape(client, up):
    j = client.get("/api/research/nvda").json()
    assert set(j) == {"symbol", "name", "price", "currency", "sector", "estimates", "targets", "calendar", "snapshot", "signals", "grades",
                      "errors", "asOf", "source", "session", "stale"}
    assert j["symbol"] == "NVDA" and j["price"] == 200.0 and j["source"] == "yahoo" and j["stale"] is False and j["asOf"].endswith("Z")
    assert j["sector"] == "Semis"  # Yahoo sector/industry mapped to the universe vocabulary
    assert j["estimates"]["annual"][1]["forwardPe"] == pytest.approx(200 / 16.6, abs=1e-3)
    assert j["targets"]["upsidePct"] == 25.0 and j["calendar"]["earningsTime"] == "amc"
    snap = j["snapshot"]
    assert snap["forwardPe"] == 18.0 and snap["shortFloatPct"] == 1.2 and snap["debtToEquity"] is None and snap["atr14"] > 0
    assert set(snap) == {"marketCap", "beta", "shortFloatPct", "relVolume", "atr14", "atrPct", "rsi14", "sma20Pct", "sma50Pct", "sma200Pct",
                         "from52wHighPct", "from52wLowPct", "perf1w", "perf1m", "perf3m", "perf6m", "perfYtd", "perf1y", "avgVolume",
                         "sharesFloat", "pe", "forwardPe", "peg", "ps", "pb", "evEbitda", "roePct", "grossMarginPct", "operatingMarginPct",
                         "netMarginPct", "debtToEquity"}
    assert any(s["id"] == "rsi_overbought" for s in j["signals"])
    assert j["errors"].get("grades") == "screener snapshot not built yet" and j["grades"] is None


def test_research_parts_fail_independently(client, up, monkeypatch):
    async def boom(symbol):
        raise RuntimeError("yahoo down")

    monkeypatch.setattr(r, "fetch_analysis", boom)
    monkeypatch.setattr(r, "fetch_targets_raw", boom)
    resp = client.get("/api/research/NVDA")
    assert resp.status_code == 200
    j = resp.json()
    assert j["estimates"] is None and j["targets"] is None and "estimates" in j["errors"] and "targets" in j["errors"]
    assert j["snapshot"] is not None and j["calendar"] is not None  # untouched parts survive
    assert client.get("/api/research/bad symbol!").status_code in (400, 404)


def test_research_graded_against_screener_peers(client, up, monkeypatch):
    # a cached screener snapshot with 8 'Semis' peers + NVDA out-of-universe is graded on the fly against them
    peers = [{"symbol": f"P{i}", "sector": "Semis", "forwardPe": 20.0 + i * 5, "revenueGrowthPct": 5.0 + i, "grossMarginPct": 40.0 + i,
              "perf3m": float(i), "name": "p"} for i in range(8)]
    cache._write(sb.SCREENER_KEY, {"rows": peers, "extras": {}, "updatedAt": 1, "barsAt": 1}, 3600)
    j = client.get("/api/research/NVDA").json()
    g = j["grades"]
    assert g["sector"] == "Semis" and g["peers"] == 8 and "wholeUniverse" not in g
    val = next(f for f in g["factors"] if f["key"] == "valuation")
    assert val["metrics"][0]["key"] == "forwardPe" and val["metrics"][0]["percentile"] == 100.0  # 12x is cheaper than every peer
    assert g["overall"] is not None


def test_financials_and_ownership_endpoints(client, up):
    f = client.get("/api/research/NVDA/financials?freq=annual").json()
    assert f["freq"] == "annual" and f["periods"] == ["2026-01-31", "2025-01-31"] and f["source"] == "yahoo"
    assert f["income"][0]["key"] == "totalRevenue" and f["income"][0]["yoy"] == [100.0, None]
    assert client.get("/api/research/NVDA/financials?freq=weekly").status_code == 422
    o = client.get("/api/research/NVDA/ownership").json()
    assert o["source"] == "mixed" and o["insidersPct"] == 4.0 and o["topHolders"] == [] and o["insiderSentiment"] is None and "src" not in o


def test_surprise_label_uses_nearest_preceding_quarter():
    b = fake_bundle()
    b["history"] = [{"quarter": "2026-04-30", "epsActual": 1.87, "epsEstimate": 1.77, "surprisePct": 5.5},
                    {"quarter": "2026-07-31", "epsActual": 2.22, "epsEstimate": 2.09, "surprisePct": 6.2}]
    cal = {"dates": [{"ts": 1787774400, "time": "amc", "epsEstimate": 2.09, "epsActual": 2.22, "surprisePct": 6.2}]}  # 2026-08-26
    assert r.map_surprises(b, cal)[0]["period"] == "Q2 FY27"
