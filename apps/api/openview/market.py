"""Market-hours helpers (approximate, no holiday calendar) + v4 per-symbol session state."""
from __future__ import annotations

from datetime import datetime, time as dtime
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
LDN = ZoneInfo("Europe/London")
TKY = ZoneInfo("Asia/Tokyo")
FRA = ZoneInfo("Europe/Berlin")


def us_market_open(ts: float | None = None) -> bool:
    d = datetime.fromtimestamp(ts, NY) if ts else datetime.now(NY)
    if d.weekday() >= 5:
        return False
    return dtime(9, 30) <= d.time() < dtime(16, 0)


def quote_ttl() -> int:
    return 20 if us_market_open() else 300


def _local(tz: ZoneInfo, ts: float | None) -> datetime:
    return datetime.fromtimestamp(ts, tz) if ts else datetime.now(tz)


def us_session(ts: float | None = None) -> str:
    d = _local(NY, ts)
    if d.weekday() >= 5:
        return "closed"
    t = d.time()
    if dtime(4, 0) <= t < dtime(9, 30):
        return "pre"
    if dtime(9, 30) <= t < dtime(16, 0):
        return "regular"
    if dtime(16, 0) <= t < dtime(20, 0):
        return "after"
    return "closed"


def _simple(tz: ZoneInfo, start: dtime, end: dtime, ts: float | None) -> str:
    d = _local(tz, ts)
    return "regular" if d.weekday() < 5 and start <= d.time() < end else "closed"


def globex_session(ts: float | None = None) -> str:
    """CME Globex: Sun 18:00 -> Fri 17:00 ET with a daily 17:00-18:00 maintenance break."""
    d = _local(NY, ts)
    wd, t = d.weekday(), d.time()
    if wd == 5:  # Saturday
        return "closed"
    if wd == 6:  # Sunday
        return "regular" if t >= dtime(18, 0) else "closed"
    if wd == 4 and t >= dtime(17, 0):  # Friday after close
        return "closed"
    return "closed" if dtime(17, 0) <= t < dtime(18, 0) else "regular"


def session_for(symbol: str, ts: float | None = None) -> str:
    s = (symbol or "").upper()
    if s.endswith("-USD") or s.endswith("USDT"):
        return "regular"
    if s.endswith("=F"):
        return globex_session(ts)
    if s.endswith("=X") or s == "DX-Y.NYB":
        return globex_session(ts)  # FX/DXY trade ~24x5 on the same weekly schedule
    if s.endswith(".L") or s == "^FTSE":
        return _simple(LDN, dtime(8, 0), dtime(16, 30), ts)
    if s.endswith(".T") or s == "^N225":
        return _simple(TKY, dtime(9, 0), dtime(15, 30), ts)
    if s.endswith(".DE") or s in ("^GDAXI", "^FCHI", "^STOXX50E"):
        return _simple(FRA, dtime(9, 0), dtime(17, 30), ts)
    return us_session(ts)
