from __future__ import annotations

from typing import Sequence


def sma(values: Sequence[float], n: int) -> float | None:
    if len(values) < n:
        return None
    return sum(values[-n:]) / n


def rsi(values: Sequence[float], n: int = 14) -> float | None:
    """Wilder's RSI."""
    if len(values) < n + 1:
        return None
    gains = losses = 0.0
    for i in range(1, n + 1):
        d = values[i] - values[i - 1]
        gains += max(d, 0)
        losses += max(-d, 0)
    avg_g, avg_l = gains / n, losses / n
    for i in range(n + 1, len(values)):
        d = values[i] - values[i - 1]
        avg_g = (avg_g * (n - 1) + max(d, 0)) / n
        avg_l = (avg_l * (n - 1) + max(-d, 0)) / n
    if avg_l == 0:
        return 100.0 if avg_g > 0 else 50.0
    rs = avg_g / avg_l
    return 100 - 100 / (1 + rs)


def rel_volume(volumes: Sequence[float], window: int = 30) -> float | None:
    """Last volume divided by mean of the preceding `window` sessions."""
    if len(volumes) < 6:
        return None
    prior = [v for v in volumes[-window - 1 : -1] if v]
    if not prior:
        return None
    avg = sum(prior) / len(prior)
    return volumes[-1] / avg if avg else None


def pct_from_high(closes: Sequence[float], highs: Sequence[float], lookback: int = 252) -> float | None:
    if not closes or not highs:
        return None
    hi = max(highs[-lookback:])
    return (closes[-1] / hi - 1) * 100 if hi else None


def pct_diff(price: float | None, ref: float | None) -> float | None:
    if price is None or not ref:
        return None
    return (price / ref - 1) * 100


def atr(highs: Sequence[float], lows: Sequence[float], closes: Sequence[float], n: int = 14) -> float | None:
    """Wilder's Average True Range (last value). Needs n+1 bars."""
    if len(closes) < n + 1 or len(highs) != len(closes) or len(lows) != len(closes):
        return None
    tr = [max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1])) for i in range(1, len(closes))]
    a = sum(tr[:n]) / n
    for x in tr[n:]:
        a = (a * (n - 1) + x) / n
    return a
