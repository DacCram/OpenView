"""Market-hours helpers (US regular session, approximate, no holiday calendar)."""
from __future__ import annotations

from datetime import datetime, time as dtime
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")


def us_market_open(ts: float | None = None) -> bool:
    d = datetime.fromtimestamp(ts, NY) if ts else datetime.now(NY)
    if d.weekday() >= 5:
        return False
    return dtime(9, 30) <= d.time() < dtime(16, 0)


def quote_ttl() -> int:
    return 20 if us_market_open() else 300
