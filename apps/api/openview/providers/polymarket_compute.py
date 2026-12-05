"""Polymarket v4: GPU compute rental-price ladders (Ornn OCPI indices), FOMC decision odds, event lookup.

Gamma `https://gamma-api.polymarket.com` (no key). Probabilities are 0..1, timestamps unix seconds. The maths
(monotone fix, bucket distribution, implied mean/median) are pure functions so they can be unit tested offline.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from statistics import median
from typing import Any
from urllib.parse import unquote, urlparse
from zoneinfo import ZoneInfo

import httpx

from ..cache import UpstreamError, swr
from ..db import now
from ..freshness import meta

log = logging.getLogger("openview.polymarket")

GAMMA = "https://gamma-api.polymarket.com"
SITE = "https://polymarket.com"
HEADERS = {"User-Agent": "OpenView/0.4 (+self-hosted market dashboard)", "Accept": "application/json"}
TIMEOUT = httpx.Timeout(12.0, connect=6.0)

TTL = 180
TTL_INDEX = 3600
CHIPS = ("B300", "B200", "H200", "H100")
DEFAULT_CHIP = "B300"
DEFAULT_MONTH = "2026-12"
MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
               "november", "december"]
_MONTH_BY_PREFIX = {n[:3]: i + 1 for i, n in enumerate(MONTH_NAMES)} | {"sept": 9}
SLUG_RE = re.compile(r"^(b300|b200|h200|h100)-average-rental-price-in-([a-z]+)-(\d{4})$")
MONTH_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
SLUG_SAFE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,200}$")
ET = ZoneInfo("America/New_York")

FOMC_OUTCOMES: list[tuple[str, str]] = [
    ("cut50", "Cut 50+ bps"), ("cut25", "Cut 25 bps"), ("hold", "No change"), ("hike25", "Hike 25 bps"), ("hike50", "Hike 50+ bps"),
]
FOMC_LABELS = dict(FOMC_OUTCOMES)


# ---------------------------------------------------------------- tiny helpers
def num(v: Any) -> float | None:
    if v is None or isinstance(v, bool) or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f or f in (float("inf"), float("-inf")) else f


def jlist(v: Any) -> list[Any]:
    if isinstance(v, list):
        return v
    if isinstance(v, str) and v.strip():
        try:
            out = json.loads(v)
        except ValueError:
            return []
        return out if isinstance(out, list) else []
    return []


def to_ts(v: Any) -> int | None:
    """ISO-8601 string -> unix seconds."""
    if not v or not isinstance(v, str):
        return None
    try:
        d = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return int(d.timestamp())


def event_url(slug: str) -> str:
    return f"{SITE}/event/{slug}"


async def get_json(path: str, params: dict[str, Any] | None = None) -> Any:
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as c:
        r = await c.get(GAMMA + path, params=params)
    if r.status_code >= 400:
        raise UpstreamError(f"polymarket gamma {path} -> HTTP {r.status_code}", 404 if r.status_code == 404 else 503)
    return r.json()


# ---------------------------------------------------------------- slugs / URLs
def compute_slug(chip: str, month: str) -> str:
    m = MONTH_RE.match(month)
    if chip.upper() not in CHIPS or not m:
        raise ValueError(f"invalid chip/month: {chip}/{month}")
    return f"{chip.lower()}-average-rental-price-in-{MONTH_NAMES[int(m.group(2)) - 1]}-{m.group(1)}"


def parse_compute_slug(slug: str) -> tuple[str, str] | None:
    """`b300-average-rental-price-in-december-2026` -> ("B300", "2026-12")."""
    m = SLUG_RE.match(slug.lower())
    if not m or m.group(2) not in MONTH_NAMES:
        return None
    return m.group(1).upper(), f"{m.group(3)}-{MONTH_NAMES.index(m.group(2)) + 1:02d}"


def _month_from_url_part(part: str) -> str | None:
    """`dec-2026` / `december-2026` / `2026-12` -> `2026-12`."""
    p = part.lower().strip()
    if MONTH_RE.match(p):
        return p
    m = re.match(r"^([a-z]+)[-_ ]?(\d{4})$", p)
    if m and m.group(1)[:3] in _MONTH_BY_PREFIX:
        return f"{m.group(2)}-{_MONTH_BY_PREFIX[m.group(1)[:3]]:02d}"
    return None


def slug_from_url(url: str) -> str:
    """Accept polymarket.com/event/<slug>[/<market>], /tech/compute/<chip>/<mon-yyyy> (any host path) or a bare slug.
    Raises ValueError if nothing usable."""
    raw = (url or "").strip()
    if not raw:
        raise ValueError("empty url")
    if "/" not in raw and "." not in raw:
        if SLUG_SAFE_RE.match(raw):
            return raw
        raise ValueError("invalid slug")
    if not re.match(r"^https?://", raw, re.I):
        raw = "https://" + raw.lstrip("/")
    u = urlparse(raw)
    host = (u.hostname or "").lower()
    if host != "polymarket.com" and not host.endswith(".polymarket.com"):
        raise ValueError("not a polymarket.com url")
    parts = [unquote(p) for p in u.path.split("/") if p]
    if not parts:
        raise ValueError("url has no event path")
    low = [p.lower() for p in parts]
    if "compute" in low:  # /tech/compute/b300/dec-2026
        rest = parts[low.index("compute") + 1:]
        if len(rest) >= 2 and rest[0].upper() in CHIPS:
            month = _month_from_url_part(rest[1])
            if month:
                return compute_slug(rest[0], month)
        raise ValueError("unrecognised compute url (expected /compute/<chip>/<mon-yyyy>)")
    if "event" in low:
        i = low.index("event")
        if i + 1 < len(parts) and SLUG_SAFE_RE.match(parts[i + 1]):
            return parts[i + 1]
        raise ValueError("url has no event slug")
    if low[0] == "market" and len(parts) > 1 and SLUG_SAFE_RE.match(parts[1]):
        return parts[1]
    raise ValueError("unrecognised polymarket url")


# ---------------------------------------------------------------- pure maths
def parse_strike(market: dict[str, Any]) -> float | None:
    """`groupItemTitle` "Above $11.50" (fallback: question text / slug `above-14pt50`)."""
    for text in (market.get("groupItemTitle"), market.get("question")):
        if isinstance(text, str):
            m = re.search(r"(?:above|over|>)\s*\$?\s*([\d,]+(?:\.\d+)?)", text, re.I)
            if m:
                return num(m.group(1).replace(",", ""))
    slug = market.get("slug")
    if isinstance(slug, str):
        m = re.search(r"above-(\d+)(?:pt(\d+))?$", slug)
        if m:
            return float(f"{m.group(1)}.{m.group(2) or 0}")
    return None


def yes_prob(market: dict[str, Any]) -> float | None:
    prices = jlist(market.get("outcomePrices"))
    p = num(prices[0]) if prices else None
    return None if p is None else min(1.0, max(0.0, p))


def enforce_monotone(probs: list[float]) -> list[float]:
    """Closest non-increasing sequence (isotonic regression / pool-adjacent-violators). `probs` is ordered by strike
    ascending, P(index > strike) must not increase with strike."""
    blocks: list[list[float]] = []  # [sum, count]
    for p in probs:
        blocks.append([p, 1])
        while len(blocks) > 1 and blocks[-2][0] / blocks[-2][1] < blocks[-1][0] / blocks[-1][1]:
            s, c = blocks.pop()
            blocks[-1][0] += s
            blocks[-1][1] += c
    out: list[float] = []
    for s, c in blocks:
        out += [s / c] * c
    return out


def distribution(strikes: list[float], probs: list[float]) -> list[dict[str, Any]]:
    """Probability mass per bucket: below the first strike (lo=None), between strikes, above the last (hi=None).
    `probs` must already be monotone non-increasing; masses sum to 1."""
    if not strikes:
        return []
    out: list[dict[str, Any]] = [{"lo": None, "hi": strikes[0], "prob": 1.0 - probs[0]}]
    for i in range(len(strikes) - 1):
        out.append({"lo": strikes[i], "hi": strikes[i + 1], "prob": probs[i] - probs[i + 1]})
    out.append({"lo": strikes[-1], "hi": None, "prob": probs[-1]})
    for b in out:
        b["prob"] = max(0.0, b["prob"])
    return out


def implied_price(buckets: list[dict[str, Any]], strikes: list[float]) -> float | None:
    """Σ midpoint × mass; open tails sit at first strike - step/2 and last strike + step/2 (step = median spacing)."""
    if len(strikes) < 2:
        return None
    step = median(b - a for a, b in zip(strikes, strikes[1:]))
    total = 0.0
    for b in buckets:
        lo, hi = b["lo"], b["hi"]
        mid = hi - step / 2 if lo is None else lo + step / 2 if hi is None else (lo + hi) / 2
        total += mid * b["prob"]
    mass = sum(b["prob"] for b in buckets)
    return total / mass if mass > 0 else None


def implied_median(strikes: list[float], probs: list[float]) -> float | None:
    """Strike where P(above) crosses 0.5 by linear interpolation; None if it never crosses inside the ladder."""
    for i in range(len(strikes) - 1):
        a, b = probs[i], probs[i + 1]
        if a >= 0.5 > b:
            return strikes[i] + (a - 0.5) / (a - b) * (strikes[i + 1] - strikes[i])
    if strikes and probs[-1] == 0.5:
        return strikes[-1]
    return None


def ladder_from_markets(markets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """[{strike, probAbove (monotone), change24h, volume24h}] strike ascending (duplicate strikes collapsed)."""
    rows: dict[float, dict[str, Any]] = {}
    for m in markets:
        k, p = parse_strike(m), yes_prob(m)
        if k is None or p is None:
            continue
        rows[k] = {"strike": k, "p": p, "change24h": num(m.get("oneDayPriceChange")), "volume24h": num(m.get("volume24hr"))}
    ordered = [rows[k] for k in sorted(rows)]
    mono = enforce_monotone([r["p"] for r in ordered])
    return [{"strike": r["strike"], "probAbove": round(p, 6), "change24h": r["change24h"], "volume24h": r["volume24h"]}
            for r, p in zip(ordered, mono)]


def analyse_ladder(ladder: list[dict[str, Any]]) -> dict[str, Any]:
    strikes = [r["strike"] for r in ladder]
    probs = [r["probAbove"] for r in ladder]
    buckets = distribution(strikes, probs)
    price = implied_price(buckets, strikes)
    med = implied_median(strikes, probs)
    return {"distribution": [{"lo": b["lo"], "hi": b["hi"], "prob": round(b["prob"], 6)} for b in buckets],
            "impliedPrice": None if price is None else round(price, 4), "impliedMedian": None if med is None else round(med, 4)}


def fomc_key(label: str) -> str | None:
    """"50+ bps decrease" -> cut50, "25 bps increase" -> hike25, "No change" -> hold."""
    t = (label or "").lower()
    if "no change" in t or "unchanged" in t:
        return "hold"
    m = re.search(r"(\d+)\s*\+?\s*(?:bps|bp|basis)", t)
    if not m:
        return None
    big = int(m.group(1)) >= 50
    if re.search(r"decrease|cut|lower", t):
        return "cut50" if big else "cut25"
    if re.search(r"increase|hike|raise", t):
        return "hike50" if big else "hike25"
    return None


def fomc_outcomes(markets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for m in markets:
        key = fomc_key(m.get("groupItemTitle") or m.get("question") or "")
        p = yes_prob(m)
        if key and p is not None and key not in found:
            found[key] = {"key": key, "label": FOMC_LABELS[key], "probability": p,
                          "change24h": num(m.get("oneDayPriceChange")), "volume24h": num(m.get("volume24hr"))}
    return [found[k] for k, _ in FOMC_OUTCOMES if k in found]


def meeting_date(end_ts: int | None) -> int | None:
    """Event end (23:59 ET on the decision day) -> that decision day as 12:00 UTC unix seconds."""
    if end_ts is None:
        return None
    d = datetime.fromtimestamp(end_ts - 60, ET).date()
    return int(datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc).timestamp())


def pick_fomc_event(events: list[dict[str, Any]], ts_now: int | None = None) -> dict[str, Any] | None:
    """The next not-yet-ended `fed-decision-in-*` decision event (earliest endDate in the future)."""
    t = ts_now if ts_now is not None else now()
    best: tuple[int, dict[str, Any]] | None = None
    for e in events:
        slug = str(e.get("slug") or "")
        if not slug.startswith("fed-decision-in-") or e.get("closed") or e.get("archived"):
            continue
        end = to_ts(e.get("endDate"))
        if end is None or end < t:
            continue
        if best is None or end < best[0]:
            best = (end, e)
    return best[1] if best else None


# ---------------------------------------------------------------- upstream fetch (cached)
def _slim_market(m: dict[str, Any]) -> dict[str, Any]:
    keys = ("id", "slug", "question", "groupItemTitle", "outcomes", "outcomePrices", "volume24hr", "volume", "oneDayPriceChange",
            "closed", "endDate")
    return {k: m.get(k) for k in keys}


def _slim_event(e: dict[str, Any]) -> dict[str, Any]:
    keys = ("id", "slug", "title", "endDate", "volume", "volume24hr", "image", "closed", "archived")
    out = {k: e.get(k) for k in keys}
    out["markets"] = [_slim_market(m) for m in (e.get("markets") or []) if isinstance(m, dict)]
    return out


async def _fetch_event(slug: str) -> dict[str, Any]:
    data = await get_json("/events", {"slug": slug})
    if isinstance(data, list) and data:
        return _slim_event(data[0])
    # a market slug (…/event/<event>/<market> style links) -> the event that owns it
    mk = await get_json("/markets", {"slug": slug})
    if isinstance(mk, list) and mk:
        evs = mk[0].get("events") or []
        if evs and evs[0].get("slug") and evs[0]["slug"] != slug:
            return await _fetch_event(evs[0]["slug"])
    raise UpstreamError(f"polymarket event not found: {slug}", 404)


async def get_event(slug: str, force: bool = False) -> tuple[dict[str, Any], bool]:
    return await swr(f"pm4:event:{slug}", TTL, lambda: _fetch_event(slug), force, inline_timeout=10.0)


async def _search_events(q: str, pages: int = 3) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for page in range(1, pages + 1):
        data = await get_json("/public-search", {"q": q, "limit_per_type": 50, "page": page})
        out += [e for e in (data.get("events") or []) if isinstance(e, dict)]
        if not (data.get("pagination") or {}).get("hasMore"):
            break
    return out


async def _fetch_compute_index() -> dict[str, list[str]]:
    avail: dict[str, set[str]] = {}
    for e in await _search_events("average rental price"):
        parsed = parse_compute_slug(str(e.get("slug") or ""))
        if parsed and not e.get("closed"):
            avail.setdefault(parsed[0], set()).add(parsed[1])
    if not avail:
        raise UpstreamError("polymarket: no compute events discovered")
    return {c: sorted(avail[c]) for c in CHIPS if c in avail}


async def compute_index(force: bool = False) -> tuple[dict[str, list[str]], bool]:
    return await swr("pm4:compute:index", TTL_INDEX, _fetch_compute_index, force, inline_timeout=12.0)


async def _fetch_fomc_events() -> list[dict[str, Any]]:
    evs = await _search_events("fed decision")
    return [{k: e.get(k) for k in ("slug", "title", "endDate", "closed", "archived")} for e in evs
            if str(e.get("slug") or "").startswith("fed-decision-in-")]


async def fomc_events(force: bool = False) -> tuple[list[dict[str, Any]], bool]:
    return await swr("pm4:fomc:index", 1800, _fetch_fomc_events, force, inline_timeout=12.0)


# ---------------------------------------------------------------- public payload builders
async def build_curve(chip: str, months: list[str], force: bool = False) -> tuple[list[dict[str, Any]], bool]:
    async def one(month: str) -> dict[str, Any]:
        slug = compute_slug(chip, month)
        ev, stale = await get_event(slug, force)
        a = analyse_ladder(ladder_from_markets(ev["markets"]))
        return {"month": month, "impliedPrice": a["impliedPrice"], "impliedMedian": a["impliedMedian"], "slug": slug, "_stale": stale}

    res = await asyncio.gather(*[one(m) for m in sorted(months)], return_exceptions=True)
    curve: list[dict[str, Any]] = []
    stale = False
    for month, r in zip(sorted(months), res):
        if isinstance(r, asyncio.CancelledError):
            raise r
        if isinstance(r, BaseException):
            log.info("compute curve %s %s unavailable: %s", chip, month, r)
            stale = True
            continue
        stale = stale or r.pop("_stale")
        curve.append(r)
    return curve, stale


async def compute_payload(chip: str = DEFAULT_CHIP, month: str = DEFAULT_MONTH, force: bool = False) -> dict[str, Any]:
    chip = chip.upper()
    slug = compute_slug(chip, month)  # ValueError on bad input (router -> 400)
    ev, stale = await get_event(slug, force)
    try:
        avail, s2 = await compute_index(force)
    except UpstreamError as e:
        log.warning("compute index unavailable: %s", e)
        avail, s2 = {}, True
    ladder = ladder_from_markets(ev["markets"])
    if not ladder:
        raise UpstreamError(f"polymarket event {slug} has no priced strikes", 404)
    a = analyse_ladder(ladder)
    months = avail.get(chip) or [month]
    curve, s3 = await build_curve(chip, months, force)
    return {
        "chip": chip, "month": month, "title": ev.get("title"), "slug": slug, "url": event_url(slug),
        "endDate": to_ts(ev.get("endDate")), "volume": num(ev.get("volume")), "volume24h": num(ev.get("volume24hr")),
        "impliedPrice": a["impliedPrice"], "impliedMedian": a["impliedMedian"], "unit": "$/GPU-hr",
        "ladder": ladder, "distribution": a["distribution"], "curve": curve, "available": avail,
        **meta("polymarket", session="regular", stale=stale or s2 or s3),
    }


async def fomc_payload(force: bool = False) -> dict[str, Any]:
    events, s1 = await fomc_events(force)
    ev = pick_fomc_event(events)
    if ev is None:
        raise UpstreamError("no upcoming Polymarket FOMC decision event found", 404)
    full, s2 = await get_event(ev["slug"], force)
    outcomes = fomc_outcomes(full["markets"])
    if not outcomes:
        raise UpstreamError(f"polymarket event {ev['slug']} has no recognisable FOMC outcomes", 404)
    end = to_ts(full.get("endDate"))
    return {"title": full.get("title"), "slug": full["slug"], "url": event_url(full["slug"]), "endDate": end,
            "meetingDate": meeting_date(end), "outcomes": outcomes, "volume": num(full.get("volume")),
            "volume24h": num(full.get("volume24hr")), **meta("polymarket", session="regular", stale=s1 or s2)}


async def event_payload(slug: str, force: bool = False) -> dict[str, Any]:
    ev, stale = await get_event(slug, force)
    markets = [m for m in ev["markets"] if yes_prob(m) is not None]
    multi = len(markets) > 1
    out = []
    for m in markets:
        label = (m.get("groupItemTitle") or m.get("question") or "Yes") if multi else (m.get("question") or m.get("groupItemTitle") or "Yes")
        out.append({"id": str(m.get("id")), "label": label, "probability": yes_prob(m),
                    "change24h": num(m.get("oneDayPriceChange")), "volume24h": num(m.get("volume24hr"))})
    return {"slug": ev["slug"], "title": ev.get("title"), "url": event_url(ev["slug"]), "endDate": to_ts(ev.get("endDate")),
            "volume": num(ev.get("volume")), "volume24h": num(ev.get("volume24hr")),
            "kind": "multi" if multi else "binary", "markets": out, **meta("polymarket", session="regular", stale=stale)}


async def search_payload(q: str) -> dict[str, Any]:
    q = q.strip()
    data, stale = await swr(f"pm4:search:{q.lower()}", TTL, lambda: _search_events_once(q), inline_timeout=10.0)
    return {"results": data, **meta("polymarket", session="regular", stale=stale)}


async def _search_events_once(q: str) -> list[dict[str, Any]]:
    data = await get_json("/public-search", {"q": q, "limit_per_type": 12})
    out = []
    for e in data.get("events") or []:
        if not isinstance(e, dict) or not e.get("slug") or e.get("closed"):
            continue
        out.append({"slug": e["slug"], "title": e.get("title"), "url": event_url(e["slug"]), "endDate": to_ts(e.get("endDate")),
                    "volume": num(e.get("volume")), "image": e.get("image") or e.get("icon")})
    return out


async def warm() -> None:
    """Refresh the B300 default view + curve + FOMC (called by the background warmer; never raises)."""
    for name, coro in (("compute", compute_payload(DEFAULT_CHIP, DEFAULT_MONTH, force=True)), ("fomc", fomc_payload(force=True))):
        try:
            await coro
        except Exception as e:  # noqa: BLE001
            log.warning("polymarket warm %s failed: %s", name, e)
