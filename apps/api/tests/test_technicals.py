"""Known-answer tests for the pure technical indicators (synthetic series with analytically known results)."""
import math

import pytest

from openview import indicators as ind
from openview.providers import technicals as t

# Wilder's classic RSI(14) worked example (StockCharts "RSI" article data)
WILDER = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28,
          46.00, 46.03, 46.41, 46.22, 45.64]


def test_sma_ema_exact():
    v = list(range(1, 11))
    s = t.sma_series(v, 4)
    assert s[:3] == [None] * 3 and s[3] == 2.5 and s[-1] == 8.5
    e = t.ema_series([5.0] * 30, 10)
    assert e[8] is None and e[9] == 5.0 and e[-1] == 5.0
    e2 = t.ema_series(v, 3)  # seed SMA(1,2,3)=2, k=.5 -> 3, 4, ...
    assert e2[2] == 2.0 and e2[3] == 3.0 and e2[4] == 4.0


def test_ema_lag_on_ramp():
    ramp = [float(i) for i in range(200)]
    # EMA(n) of a unit ramp lags by (n-1)/2 once converged
    assert t.ema_series(ramp, 10)[-1] == pytest.approx(199 - 4.5, abs=1e-6)


def test_rsi_wilder_example_and_extremes():
    r = t.rsi_series(WILDER, 14)
    assert r[13] is None and r[14] == pytest.approx(70.46, abs=0.1)
    assert r[-1] == pytest.approx(ind.rsi(WILDER, 14))  # agrees with the existing screener implementation
    assert t.rsi_series([float(i) for i in range(30)], 14)[-1] == 100.0
    assert t.rsi_series([float(30 - i) for i in range(30)], 14)[-1] == pytest.approx(0.0)
    assert t.rsi_series([5.0] * 30, 14)[-1] == 50.0


def test_stochastic_known_answer():
    n = 40
    closes = [float(i) for i in range(n)]
    highs, lows = closes[:], [c - 10 for c in closes]  # close == high -> raw %K = (c-ll)/(hh-ll)
    k, d = t.stoch_series(highs, lows, closes, 14, 3, 3)
    # close == high of the window -> raw %K = 100 everywhere
    assert k[-1] == pytest.approx(100.0) and d[-1] == pytest.approx(100.0)
    assert k[14] is None  # needs 14 + 2 bars
    flat = [10.0] * 40
    k2, _ = t.stoch_series(flat, flat, flat)
    assert k2[-1] == 50.0
    down = [float(40 - i) for i in range(40)]
    k3, _ = t.stoch_series([c + 10 for c in down], down, down)  # close == low -> 0
    assert k3[-1] == pytest.approx(0.0)


def test_cci_known_answer():
    flat = [10.0] * 40
    assert t.cci_series(flat, flat, flat, 20)[-1] == 0.0
    # tp window [1..20]: mean 10.5, MAD 5 -> last (20-10.5)/(0.015*5) = 126.666...
    v = [float(i) for i in range(1, 21)]
    assert t.cci_series(v, v, v, 20)[-1] == pytest.approx(9.5 / 0.075)


def test_adx_trend_and_range():
    up = [float(i) for i in range(1, 80)]
    adx, pdi, mdi = t.adx_series([c + 0.5 for c in up], [c - 0.5 for c in up], up, 14)
    assert adx[26] is None and adx[27] is not None
    assert adx[-1] == pytest.approx(100.0, abs=0.5) and pdi[-1] > 40 and mdi[-1] == pytest.approx(0.0, abs=1e-9)
    dn = up[::-1]
    adx2, p2, m2 = t.adx_series([c + 0.5 for c in dn], [c - 0.5 for c in dn], dn, 14)
    assert adx2[-1] > 90 and m2[-1] > p2[-1]
    osc = [10 + (1 if i % 2 else -1) for i in range(80)]
    adx3, _, _ = t.adx_series([c + 0.5 for c in osc], [c - 0.5 for c in osc], osc, 14)
    assert adx3[-1] < 20


def test_macd_known_answer():
    ramp = [float(i) for i in range(300)]
    macd, sig, hist = t.macd_series(ramp)
    assert macd[24] is None and macd[25] is not None
    # unit ramp: EMA12 lags 5.5, EMA26 lags 12.5 -> MACD converges to 7; signal follows
    assert macd[-1] == pytest.approx(7.0, abs=1e-6) and sig[-1] == pytest.approx(7.0, abs=1e-6) and hist[-1] == pytest.approx(0, abs=1e-6)
    m0, s0, h0 = t.macd_series([100.0] * 60)
    assert m0[-1] == 0.0 and s0[-1] == 0.0 and h0[-1] == 0.0
    assert sig[32] is None and sig[33] is not None  # 26-1 + 9


def test_momentum_and_williams():
    ramp = [float(i) for i in range(30)]
    assert t.momentum_series(ramp, 10)[-1] == 10.0 and t.momentum_series(ramp, 10)[9] is None
    hi = [c for c in ramp]
    lo = [c - 14 for c in ramp]
    assert t.williams_r_series(hi, lo, ramp, 14)[-1] == pytest.approx(0.0)  # close at the high -> 0
    dn = [float(30 - i) for i in range(30)]
    assert t.williams_r_series([c + 14 for c in dn], dn, dn, 14)[-1] == pytest.approx(-100.0)  # close at the low
    assert t.williams_r_series([5.0] * 20, [5.0] * 20, [5.0] * 20)[-1] == -50.0


def test_rating_thresholds():
    r = t.rating_from_score
    assert [r(0.5), r(0.49), r(0.1), r(0.09), r(-0.09), r(-0.1), r(-0.49), r(-0.5), r(-1)] == [
        "Strong Buy", "Buy", "Buy", "Neutral", "Neutral", "Sell", "Sell", "Strong Sell", "Strong Sell"]


def test_compute_technicals_uptrend_downtrend_and_short():
    up = [100 + i * 0.5 + math.sin(i / 3) for i in range(260)]
    h, l = [c + 1 for c in up], [c - 1 for c in up]
    res = t.compute_technicals(h, l, up)
    assert res and res["summary"] in ("Buy", "Strong Buy") and res["score"] > 0.1
    assert len(res["oscillators"]["items"]) == 7 and len(res["movingAverages"]["items"]) == 12
    assert [i["name"] for i in res["movingAverages"]["items"]][:2] == ["SMA 10", "SMA 20"]
    o, m, tot = res["oscillators"], res["movingAverages"], res["overall"]
    assert o["buy"] + o["neutral"] + o["sell"] == 7 and m["buy"] + m["neutral"] + m["sell"] == 12
    assert tot["buy"] == o["buy"] + m["buy"] and tot["sell"] == o["sell"] + m["sell"]
    assert res["score"] == pytest.approx((tot["buy"] - tot["sell"]) / 19, abs=1e-3)
    assert all(i["action"] == "Buy" for i in m["items"])  # price above every MA in a steady uptrend
    dn = up[::-1]
    r2 = t.compute_technicals([c + 1 for c in dn], [c - 1 for c in dn], dn)
    assert r2 and r2["summary"] in ("Sell", "Strong Sell") and r2["movingAverages"]["sell"] == 12
    assert t.compute_technicals([1.0] * 10, [1.0] * 10, [1.0] * 10) is None
    # 60 bars: SMA 100/200 undefined -> Neutral with value None
    r3 = t.compute_technicals(h[:60], l[:60], up[:60])
    sma200 = next(i for i in r3["movingAverages"]["items"] if i["name"] == "SMA 200")
    assert sma200 == {"name": "SMA 200", "value": None, "action": "Neutral"}
