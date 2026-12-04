"""Pure technical-indicator maths + TradingView-style Buy/Sell/Neutral summary (no I/O).

All series functions return a list the same length as the input, with None where the indicator is not yet defined.
"""
from __future__ import annotations

from typing import Any, Sequence

MA_PERIODS = (10, 20, 30, 50, 100, 200)


# ------------------------------------------------------------------ moving averages
def sma_series(values: Sequence[float], n: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if n <= 0 or len(values) < n:
        return out
    s = sum(values[:n])
    out[n - 1] = s / n
    for i in range(n, len(values)):
        s += values[i] - values[i - n]
        out[i] = s / n
    return out


def ema_series(values: Sequence[float], n: int) -> list[float | None]:
    """EMA seeded with the SMA of the first n values (standard / TradingView convention)."""
    out: list[float | None] = [None] * len(values)
    if n <= 0 or len(values) < n:
        return out
    k = 2 / (n + 1)
    prev = sum(values[:n]) / n
    out[n - 1] = prev
    for i in range(n, len(values)):
        prev = values[i] * k + prev * (1 - k)
        out[i] = prev
    return out


# ------------------------------------------------------------------ oscillators
def rsi_series(closes: Sequence[float], n: int = 14) -> list[float | None]:
    """Wilder's RSI."""
    out: list[float | None] = [None] * len(closes)
    if len(closes) < n + 1:
        return out
    gains = losses = 0.0
    for i in range(1, n + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0.0)
        losses += max(-d, 0.0)
    ag, al = gains / n, losses / n

    def val(g: float, l: float) -> float:
        if l == 0:
            return 100.0 if g > 0 else 50.0
        return 100 - 100 / (1 + g / l)

    out[n] = val(ag, al)
    for i in range(n + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (n - 1) + max(d, 0.0)) / n
        al = (al * (n - 1) + max(-d, 0.0)) / n
        out[i] = val(ag, al)
    return out


def stoch_series(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float], k_period: int = 14,
                 smooth_k: int = 3, d_period: int = 3) -> tuple[list[float | None], list[float | None]]:
    """Slow Stochastic: %K = SMA(raw %K, smooth_k), %D = SMA(%K, d_period). Defaults give Stoch(14,3,3)."""
    n = len(closes)
    raw: list[float | None] = [None] * n
    for i in range(k_period - 1, n):
        hh = max(highs[i - k_period + 1 : i + 1])
        ll = min(lows[i - k_period + 1 : i + 1])
        raw[i] = 50.0 if hh == ll else (closes[i] - ll) / (hh - ll) * 100
    k = _sma_opt(raw, smooth_k) if smooth_k > 1 else raw
    return k, _sma_opt(k, d_period)


def _sma_opt(values: Sequence[float | None], n: int) -> list[float | None]:
    """SMA over a series that starts with Nones."""
    out: list[float | None] = [None] * len(values)
    for i in range(len(values)):
        win = values[i - n + 1 : i + 1] if i - n + 1 >= 0 else None
        if win and all(v is not None for v in win):
            out[i] = sum(win) / n  # type: ignore[arg-type]
    return out


def cci_series(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float], n: int = 20) -> list[float | None]:
    tp = [(h + l + c) / 3 for h, l, c in zip(highs, lows, closes)]
    out: list[float | None] = [None] * len(tp)
    for i in range(n - 1, len(tp)):
        win = tp[i - n + 1 : i + 1]
        m = sum(win) / n
        md = sum(abs(x - m) for x in win) / n
        out[i] = 0.0 if md == 0 else (tp[i] - m) / (0.015 * md)
    return out


def adx_series(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float], n: int = 14
               ) -> tuple[list[float | None], list[float | None], list[float | None]]:
    """Wilder's ADX with +DI / -DI. Returns (adx, plus_di, minus_di)."""
    length = len(closes)
    adx: list[float | None] = [None] * length
    pdi: list[float | None] = [None] * length
    mdi: list[float | None] = [None] * length
    if length < 2 * n:
        return adx, pdi, mdi
    tr = [0.0] * length
    pdm = [0.0] * length
    mdm = [0.0] * length
    for i in range(1, length):
        up, dn = highs[i] - highs[i - 1], lows[i - 1] - lows[i]
        pdm[i] = up if up > dn and up > 0 else 0.0
        mdm[i] = dn if dn > up and dn > 0 else 0.0
        tr[i] = max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
    atr, sp, sm = sum(tr[1 : n + 1]), sum(pdm[1 : n + 1]), sum(mdm[1 : n + 1])
    dx: list[float | None] = [None] * length

    def di(i: int) -> None:
        p = 100 * sp / atr if atr else 0.0
        m = 100 * sm / atr if atr else 0.0
        pdi[i], mdi[i] = p, m
        dx[i] = 0.0 if p + m == 0 else 100 * abs(p - m) / (p + m)

    di(n)
    for i in range(n + 1, length):
        atr = atr - atr / n + tr[i]
        sp = sp - sp / n + pdm[i]
        sm = sm - sm / n + mdm[i]
        di(i)
    first = 2 * n - 1
    prev = sum(dx[n : 2 * n]) / n  # type: ignore[arg-type]
    adx[first] = prev
    for i in range(first + 1, length):
        prev = (prev * (n - 1) + dx[i]) / n  # type: ignore[operator]
        adx[i] = prev
    return adx, pdi, mdi


def macd_series(closes: Sequence[float], fast: int = 12, slow: int = 26, signal: int = 9
                ) -> tuple[list[float | None], list[float | None], list[float | None]]:
    """Returns (macd, signal, histogram)."""
    ef, es = ema_series(closes, fast), ema_series(closes, slow)
    macd = [None if a is None or b is None else a - b for a, b in zip(ef, es)]
    sig: list[float | None] = [None] * len(closes)
    start = next((i for i, v in enumerate(macd) if v is not None), None)
    if start is not None:
        sub = ema_series([v for v in macd[start:]], signal)  # type: ignore[misc]
        for j, v in enumerate(sub):
            sig[start + j] = v
    hist = [None if m is None or s is None else m - s for m, s in zip(macd, sig)]
    return macd, sig, hist


def momentum_series(closes: Sequence[float], n: int = 10) -> list[float | None]:
    return [None if i < n else closes[i] - closes[i - n] for i in range(len(closes))]


def williams_r_series(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float], n: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    for i in range(n - 1, len(closes)):
        hh, ll = max(highs[i - n + 1 : i + 1]), min(lows[i - n + 1 : i + 1])
        out[i] = -50.0 if hh == ll else (hh - closes[i]) / (hh - ll) * -100
    return out


# ------------------------------------------------------------------ rating
def rating_from_score(score: float) -> str:
    if score >= 0.5:
        return "Strong Buy"
    if score >= 0.1:
        return "Buy"
    if score > -0.1:
        return "Neutral"
    if score > -0.5:
        return "Sell"
    return "Strong Sell"


def _last(s: Sequence[float | None], back: int = 0) -> float | None:
    i = len(s) - 1 - back
    return s[i] if 0 <= i < len(s) else None


def _round(v: float | None, d: int = 4) -> float | None:
    return None if v is None else round(v, d)


def compute_technicals(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float]) -> dict[str, Any] | None:
    """TradingView-style technicals from daily bars. Returns the camelCase `Technicals` object, or None if too short."""
    if len(closes) < 30 or not (len(highs) == len(lows) == len(closes)):
        return None
    price = closes[-1]
    osc: list[dict[str, Any]] = []

    def add(name: str, value: float | None, action: str) -> None:
        osc.append({"name": name, "value": _round(value), "action": action if value is not None else "Neutral"})

    rsi = rsi_series(closes, 14)
    r, rp = _last(rsi), _last(rsi, 1)
    a = "Neutral"
    if r is not None and rp is not None:
        a = "Buy" if r < 30 and r > rp else "Sell" if r > 70 and r < rp else "Neutral"
    add("RSI (14)", r, a)

    k, d = stoch_series(highs, lows, closes, 14, 3, 3)
    kv, dv, kp, dp = _last(k), _last(d), _last(k, 1), _last(d, 1)
    a = "Neutral"
    if None not in (kv, dv, kp, dp):
        a = "Buy" if kv < 20 and dv < 20 and kv > dv and kp <= dp else "Sell" if kv > 80 and dv > 80 and kv < dv and kp >= dp else "Neutral"  # type: ignore[operator]
    add("Stochastic %K (14, 3, 3)", kv, a)

    cci = cci_series(highs, lows, closes, 20)
    c, cp = _last(cci), _last(cci, 1)
    a = "Neutral"
    if c is not None and cp is not None:
        a = "Buy" if c < -100 and c > cp else "Sell" if c > 100 and c < cp else "Neutral"
    add("CCI (20)", c, a)

    adx, pdi, mdi = adx_series(highs, lows, closes, 14)
    av, pv, mv = _last(adx), _last(pdi), _last(mdi)
    a = "Neutral"
    if None not in (av, pv, mv):
        a = "Buy" if av > 20 and pv > mv else "Sell" if av > 20 and pv < mv else "Neutral"  # type: ignore[operator]
    add("ADX (14)", av, a)

    macd, sig, _ = macd_series(closes)
    mv_, sv = _last(macd), _last(sig)
    a = "Neutral"
    if mv_ is not None and sv is not None:
        a = "Buy" if mv_ > sv else "Sell" if mv_ < sv else "Neutral"
    add("MACD (12, 26, 9)", mv_, a)

    mom = momentum_series(closes, 10)
    m, mp = _last(mom), _last(mom, 1)
    a = "Neutral"
    if m is not None and mp is not None:
        a = "Buy" if m > mp else "Sell" if m < mp else "Neutral"
    add("Momentum (10)", m, a)

    wr = williams_r_series(highs, lows, closes, 14)
    w, wp = _last(wr), _last(wr, 1)
    a = "Neutral"
    if w is not None and wp is not None:
        a = "Buy" if w < -80 and w > wp else "Sell" if w > -20 and w < wp else "Neutral"
    add("Williams %R (14)", w, a)

    mas: list[dict[str, Any]] = []
    for kind, fn in (("SMA", sma_series), ("EMA", ema_series)):
        for n in MA_PERIODS:
            v = _last(fn(closes, n))
            action = "Neutral" if v is None else "Buy" if price > v else "Sell" if price < v else "Neutral"
            mas.append({"name": f"{kind} {n}", "value": _round(v), "action": action})

    def group(items: list[dict[str, Any]]) -> dict[str, Any]:
        cnt = {x: sum(1 for i in items if i["action"] == x) for x in ("Buy", "Neutral", "Sell")}
        return {"buy": cnt["Buy"], "neutral": cnt["Neutral"], "sell": cnt["Sell"], "items": items}

    og, mg = group(osc), group(mas)
    buy, neu, sell = og["buy"] + mg["buy"], og["neutral"] + mg["neutral"], og["sell"] + mg["sell"]
    total = buy + neu + sell
    score = (buy - sell) / total if total else 0.0
    return {
        "summary": rating_from_score(score), "score": round(score, 4),
        "oscillators": og, "movingAverages": mg, "overall": {"buy": buy, "neutral": neu, "sell": sell},
    }
