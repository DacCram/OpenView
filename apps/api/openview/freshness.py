"""v4 freshness metadata helpers (orchestrator-owned contract; see ARCHITECTURE.md "v4 / Freshness metadata")."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

Source = Literal["finnhub", "yahoo", "stooq", "fred", "polymarket", "binance", "sec", "mixed"]
Session = Literal["pre", "regular", "after", "closed"]


def iso(ts: float | int | None = None) -> str:
    """Unix seconds (default: now) -> ISO-8601 UTC string, e.g. 2026-12-04T14:02:31Z."""
    d = datetime.fromtimestamp(ts, timezone.utc) if ts else datetime.now(timezone.utc)
    return d.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def meta(source: Source | str, *, as_of: float | int | None = None, session: Session | str | None = None,
         stale: bool = False, error: str | None = None, symbol: str | None = None) -> dict[str, Any]:
    """Build the mandatory {asOf, source, session, stale, error?} block. `session` defaults to the symbol's session
    (or the US equity session when no symbol is given)."""
    if session is None:
        from .market import session_for

        session = session_for(symbol or "SPY")
    out: dict[str, Any] = {"asOf": iso(as_of), "source": source, "session": session, "stale": bool(stale)}
    if error:
        out["error"] = error
    return out


def with_meta(payload: dict[str, Any], source: Source | str, **kw: Any) -> dict[str, Any]:
    """Return payload merged with meta(...). An existing payload['stale'] is respected (OR-ed)."""
    stale = bool(kw.pop("stale", False) or payload.get("stale"))
    return {**payload, **meta(source, stale=stale, **kw)}
