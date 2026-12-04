"""Prediction markets: Polymarket (Gamma + CLOB) and Kalshi public REST. No API keys required.

Everything is normalised to the v2 `PredictionMarket` contract (camelCase, probabilities 0..1, unix seconds).
Parsing is deliberately defensive: Polymarket returns many list fields as JSON-encoded strings, Kalshi has
shipped cents ints (`yes_bid`) and dollar strings (`yes_bid_dollars`) in different API versions.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

import httpx

from ..cache import UpstreamError, cache_get, cache_set
from ..db import now

log = logging.getLogger("openview.predictions")

UA = {"User-Agent": "OpenView/0.2 (+self-hosted market dashboard; contact: none)", "Accept": "application/json"}
TIMEOUT = httpx.Timeout(12.0, connect=6.0)

GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"
KALSHI_HOSTS = ["https://external-api.kalshi.com/trade-api/v2", "https://api.elections.kalshi.com/trade-api/v2"]

CATEGORIES = ("macro", "finance", "crypto", "tech", "geopolitics")
CACHE_TTL = 180
TOKEN_MAP_KEY = "pred:tokens"
TOKEN_MAP_MAX = 1500

# Kalshi series that carry most of the macro / market volume (the generic event listing is unsorted and huge).
KALSHI_SERIES = [
    "KXFEDDECISION", "KXFED", "KXCPI", "KXCPIYOY", "KXPAYROLLS", "KXGDP", "KXRECSSNBER",
    "KXBTCD", "KXBTC", "KXETHD", "KXINXU", "KXNASDAQ100U",
]
KALSHI_GENERIC_PAGES = 4
KALSHI_PAGE = 200

# window -> (polymarket interval, fidelity minutes, kalshi lookback seconds, kalshi period minutes)
WINDOWS: dict[str, tuple[str, int, int, int]] = {
    "1d": ("1d", 15, 86400, 60),
    "1w": ("1w", 60, 7 * 86400, 60),
    "1m": ("1m", 360, 30 * 86400, 1440),
    "max": ("max", 1440, 365 * 86400, 1440),
}


# ---------------------------------------------------------------- generic parsing helpers
def _num(v: Any) -> float | None:
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f or f in (float("inf"), float("-inf")) else f


def _jlist(v: Any) -> list[Any]:
    """Polymarket sends lists as JSON strings; accept real lists too. Never raises."""
    if isinstance(v, list):
        return v
    if isinstance(v, str) and v.strip():
        try:
            out = json.loads(v)
        except ValueError:
            return []
        return out if isinstance(out, list) else []
    return []


def _ts(v: Any) -> int | None:
    """ISO-8601 string / epoch (s or ms) -> unix seconds."""
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        f = float(v)
        return int(f / 1000) if f > 1e11 else int(f)
    if isinstance(v, str):
        s = v.strip()
        if re.fullmatch(r"\d{9,13}(\.\d+)?", s):
            return _ts(float(s))
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return int(d.timestamp())
    return None


def _prob(v: Any) -> float | None:
    f = _num(v)
    if f is None:
        return None
    return min(1.0, max(0.0, f))


# ---------------------------------------------------------------- classification
_KW: dict[str, list[str]] = {
    "macro": ["fed", "fomc", "rates?", "rate cuts?", "rate hikes?", "cpi", "inflation", "gdp", "recession", "unemployment",
              "jobs", "payrolls?", "tariffs?", "treasury", "powell", "interest", "economy", "economic", "debt ceiling",
              "shutdown", "yield", "deflation", "stimulus", "bls"],
    "finance": [r"s&p", "nasdaq", "dow jones", "stocks?", "earnings", "ipo", "oil", "crude", "gold", "silver", "market cap",
                "spx", "nyse", "bank", "stock market", "wall street", "bonds?", "etf", "vix", "largest company",
                "dollar", "forex"],
    "crypto": ["bitcoin", "btc", "ethereum", "eth", "solana", "sol", "crypto", "xrp", "dogecoin", "doge", "stablecoin",
               "coinbase", "binance", "defi", "altcoin", "microstrategy", "tether", "usdt", "megaeth"],
    "tech": ["ai", "openai", "anthropic", "nvidia", "apple", "tesla", "google", "microsoft", "spacex", "meta", "amazon",
             "chatgpt", "gemini", "grok", "xai", "starship", "robotaxi", "semiconductors?", "tiktok", "iphone", "gpt-?\\d*",
             "deepseek", "elon musk", "intel", "amd", "tsmc", "chips?", "quantum", "starlink", "neuralink", "waymo"],
    "geopolitics": ["war", "election", "elections", "president", "presidential", "ukraine", "china", "israel", "russia", "iran",
                    "gaza", "taiwan", "nato", "putin", "zelensky", "trump", "biden", "ceasefire", "sanctions?", "prime minister",
                    "congress", "senate", "invade", "invasion", "north korea", "hamas", "hezbollah", "venezuela", "xi jinping",
                    "supreme court", "impeach\\w*", "nuclear", "military", "pope", "parliament", "governor", "democrat\\w*", "republican\\w*"],
}
_RX = {c: re.compile(r"(?<![a-z0-9])(?:" + "|".join(kws) + r")(?![a-z0-9])", re.I) for c, kws in _KW.items()}
_KALSHI_CAT = {
    "economics": "macro", "financials": "finance", "companies": "finance", "crypto": "crypto",
    "science and technology": "tech", "elections": "geopolitics", "politics": "geopolitics", "world": "geopolitics",
}
_NOISE_TAGS = {"sports", "esports", "games", "nba", "nfl", "mlb", "nhl", "soccer", "epl", "ufc", "tennis", "golf", "nascar",
               "f1", "cricket", "counter strike 2", "dota 2", "league of legends", "valorant", "entertainment", "movies",
               "music", "pop culture", "celebrities", "mentions"}
_PRIORITY = ["macro", "crypto", "finance", "tech", "geopolitics"]


def classify(title: str, tags: list[str] | None = None, hint: str | None = None) -> tuple[str, list[str]]:
    """Return (best single category, all matching categories). Unclassifiable / sports -> ('other', [])."""
    tags = tags or []
    tag_l = {t.lower() for t in tags}
    if tag_l & _NOISE_TAGS:
        return "other", []
    text = f"{title} {' '.join(tags)}"
    score: dict[str, int] = {}
    for c, rx in _RX.items():
        hits = len(set(m.group(0).lower() for m in rx.finditer(text)))
        if hits:
            score[c] = hits
    if hint and hint.lower() in _KALSHI_CAT:
        c = _KALSHI_CAT[hint.lower()]
        score[c] = score.get(c, 0) + 1
    if not score:
        return "other", []
    best = max(score, key=lambda c: (score[c], -_PRIORITY.index(c)))
    # secondary memberships only when reasonably strong (a stray "Trump" tag must not make a Fed market geopolitics)
    members = [c for c in score if score[c] * 2 >= score[best]]
    return best, sorted(members, key=lambda c: (-score[c], _PRIORITY.index(c)))


# ---------------------------------------------------------------- symbol aliases
ALIASES: dict[str, list[str]] = {
    "NVDA": ["nvidia"], "AAPL": ["apple", "iphone"], "TSLA": ["tesla", "elon musk"], "MSFT": ["microsoft"],
    "GOOGL": ["google", "alphabet"], "GOOG": ["google", "alphabet"], "AMZN": ["amazon"], "META": ["meta", "facebook"],
    "NFLX": ["netflix"], "AMD": ["amd", "advanced micro"], "INTC": ["intel"], "TSM": ["tsmc", "taiwan semiconductor"],
    "AVGO": ["broadcom"], "ORCL": ["oracle"], "PLTR": ["palantir"], "COIN": ["coinbase"], "MSTR": ["microstrategy", "strategy"],
    "HOOD": ["robinhood"], "JPM": ["jpmorgan", "jp morgan"], "GS": ["goldman"], "BAC": ["bank of america"],
    "XOM": ["exxon"], "CVX": ["chevron"], "BA": ["boeing"], "LMT": ["lockheed"], "DIS": ["disney"], "UBER": ["uber"],
    "SPY": ["s&p", "stocks", "stock market", "spx"], "^GSPC": ["s&p", "stocks", "stock market", "spx"],
    "VOO": ["s&p"], "QQQ": ["nasdaq"], "^IXIC": ["nasdaq"], "^NDX": ["nasdaq"], "DIA": ["dow jones", "dow"],
    "^DJI": ["dow jones", "dow"], "IWM": ["russell"], "^VIX": ["vix", "volatility"],
    "BTC-USD": ["bitcoin", "btc"], "ETH-USD": ["ethereum", "eth"], "SOL-USD": ["solana", "sol"],
    "XRP-USD": ["xrp", "ripple"], "DOGE-USD": ["dogecoin", "doge"], "IBIT": ["bitcoin", "btc"], "ETHA": ["ethereum", "eth"],
    "GLD": ["gold"], "GC=F": ["gold"], "CL=F": ["oil", "crude"], "USO": ["oil", "crude"], "XLE": ["oil", "crude"],
    "TLT": ["treasury", "fed", "rate"], "^TNX": ["treasury", "fed", "rate"], "DX-Y.NYB": ["dollar"],
}


def symbol_terms(symbol: str) -> list[str]:
    s = symbol.strip().upper()
    terms: list[str] = list(ALIASES.get(s, []))
    base = s.split("-")[0].lstrip("^").split(".")[0].split("=")[0]
    if len(base) >= 2 and base.lower() not in terms:
        terms.append(base.lower())
    if s not in ALIASES:
        try:  # fall back to the universe name (e.g. "Lockheed Martin")
            from ..universe import SEED

            for sym, name, _sector in SEED:
                if sym.upper() == s:
                    n = re.sub(r"\s*\(.*?\)", "", name).strip().lower()
                    if len(n) >= 3 and n not in terms:
                        terms.append(n)
                    break
        except Exception:  # noqa: BLE001
            pass
    return terms


def matches_symbol(item: dict[str, Any], terms: list[str]) -> bool:
    text = f"{item.get('title', '')} {' '.join(item.get('tags') or [])}".lower()
    for t in terms:
        if re.search(r"(?<![a-z0-9])" + re.escape(t) + r"(?![a-z0-9])", text):
            return True
    return False


# ---------------------------------------------------------------- Polymarket
def _tag_labels(tags: Any) -> list[str]:
    out: list[str] = []
    for t in _jlist(tags) if isinstance(tags, str) else (tags or []):
        label = t.get("label") if isinstance(t, dict) else t
        if isinstance(label, str) and label and label not in out:
            out.append(label)
    return out


def _yes_index(labels: list[Any]) -> int:
    for i, lab in enumerate(labels):
        if str(lab).strip().lower() == "yes":
            return i
    return 0


def parse_polymarket(events: Any) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """Flatten Gamma events into PredictionMarket dicts plus {id: yes clob token} map."""
    items: list[dict[str, Any]] = []
    tokens: dict[str, str] = {}
    if not isinstance(events, list):
        return items, tokens
    for ev in events:
        if not isinstance(ev, dict):
            continue
        try:
            markets = [m for m in (ev.get("markets") or []) if isinstance(m, dict) and not m.get("closed")]
        except Exception:  # noqa: BLE001
            continue
        if not markets:
            continue
        ev_title = str(ev.get("title") or "").strip()
        ev_vol = _num(ev.get("volume24hr"))
        tags = _tag_labels(ev.get("tags"))
        slug = ev.get("slug") or ""
        scored: list[tuple[float, dict[str, Any]]] = []
        for m in markets:
            v = _num(m.get("volume24hr"))
            if v is None:
                v = ev_vol if len(markets) == 1 else None
            scored.append((v or 0.0, m))
        scored.sort(key=lambda x: -x[0])
        top = scored[0][0]
        chosen = [scored[0]] + [x for x in scored[1:3] if top > 0 and x[0] >= 0.25 * top]
        for vol, m in chosen:
            mid = m.get("id")
            if mid is None:
                continue
            labels = [str(x) for x in _jlist(m.get("outcomes"))]
            prices = [_prob(x) for x in _jlist(m.get("outcomePrices"))]
            outcomes = [{"label": labels[i] if i < len(labels) else f"Outcome {i + 1}", "probability": p}
                        for i, p in enumerate(prices) if p is not None]
            yi = _yes_index(labels)
            yes_prob = prices[yi] if yi < len(prices) else None
            q = str(m.get("groupItemTitle") or m.get("question") or "").strip()
            title = ev_title if (len(markets) == 1 or not q or q.lower() == ev_title.lower()) else f"{ev_title} — {q}"
            title = title or q or str(slug)
            cat, cats = classify(title, tags)
            item = {
                "id": f"pm:{mid}", "source": "polymarket", "title": title, "category": cat,
                "outcomes": outcomes, "yesProb": yes_prob,
                "volume24h": vol if (vol or _num(m.get("volume24hr")) is not None) else None,
                "liquidity": _num(m.get("liquidityNum") if m.get("liquidityNum") is not None else m.get("liquidity")),
                "endDate": _ts(m.get("endDate") or ev.get("endDate")),
                "url": f"https://polymarket.com/event/{slug}" if slug else "https://polymarket.com",
                "slug": str(slug), "tags": tags[:12], "_cats": cats,
            }
            if item["liquidity"] is None and len(markets) == 1:
                item["liquidity"] = _num(ev.get("liquidity"))
            items.append(item)
            toks = [str(t) for t in _jlist(m.get("clobTokenIds"))]
            if yi < len(toks):
                tokens[item["id"]] = toks[yi]
    return items, tokens


async def fetch_polymarket() -> tuple[list[dict[str, Any]], dict[str, str]]:
    async with httpx.AsyncClient(headers=UA, timeout=TIMEOUT) as c:
        r = await c.get(f"{GAMMA}/events", params={"closed": "false", "limit": 50, "order": "volume24hr", "ascending": "false"})
        r.raise_for_status()
        return parse_polymarket(r.json())


# ---------------------------------------------------------------- Kalshi
def _kprice(m: dict[str, Any], base: str) -> float | None:
    """Price in 0..1 from `<base>_dollars` (string/number) or legacy `<base>` (cents int)."""
    d = _num(m.get(f"{base}_dollars"))
    if d is not None:
        return d
    c = _num(m.get(base))
    if c is None:
        return None
    return c / 100.0 if c > 1.0 or (c == 1.0 and isinstance(m.get(base), int)) else c


def kalshi_yes_prob(m: dict[str, Any]) -> float | None:
    bid, ask, last = _kprice(m, "yes_bid"), _kprice(m, "yes_ask"), _kprice(m, "last_price")
    if bid is not None and ask is not None and ask > 0 and ask - bid <= 0.2:
        return _prob((bid + ask) / 2)
    if last is not None and last > 0:
        return _prob(last)
    if bid is not None and bid > 0:
        return _prob(bid)
    return _prob(ask) if ask is not None and ask > 0 else None


def _kvol(m: dict[str, Any]) -> float | None:
    for k in ("volume_24h_fp", "volume_24h"):
        v = _num(m.get(k))
        if v is not None:
            return v
    return None


def parse_kalshi(events: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    if not isinstance(events, list):
        return items
    for ev in events:
        if not isinstance(ev, dict):
            continue
        markets = [m for m in (ev.get("markets") or []) if isinstance(m, dict) and (m.get("status") in (None, "active", "open"))]
        if not markets:
            continue
        ev_title = str(ev.get("title") or "").strip()
        series = str(ev.get("series_ticker") or str(ev.get("event_ticker") or "").split("-")[0])
        cat_hint = ev.get("category")
        scored = sorted(((_kvol(m) or 0.0, m) for m in markets), key=lambda x: -x[0])
        top = scored[0][0]
        chosen = [scored[0]] + [x for x in scored[1:3] if top > 0 and x[0] >= 0.25 * top]
        for vol, m in chosen:
            ticker = m.get("ticker")
            if not ticker:
                continue
            sub = str(m.get("yes_sub_title") or "").strip()
            mtitle = str(m.get("title") or "").strip()
            if len(markets) == 1:
                title = mtitle or ev_title
            else:
                title = f"{ev_title} — {sub or mtitle}" if (sub or mtitle) and (sub or mtitle) != ev_title else ev_title
            yp = kalshi_yes_prob(m)
            tags = [str(cat_hint)] if cat_hint else []
            cat, cats = classify(title, tags, str(cat_hint) if cat_hint else None)
            items.append({
                "id": f"ka:{ticker}", "source": "kalshi", "title": title, "category": cat,
                "outcomes": [{"label": "Yes", "probability": yp}, {"label": "No", "probability": round(1 - yp, 6)}] if yp is not None else [],
                "yesProb": yp, "volume24h": vol if _kvol(m) is not None else None,
                "liquidity": _num(m.get("liquidity_dollars") if m.get("liquidity_dollars") is not None else m.get("liquidity")),
                "endDate": _ts(m.get("close_time") or m.get("expiration_time") or m.get("expected_expiration_time")),
                "url": f"https://kalshi.com/markets/{series.lower()}" if series else "https://kalshi.com/markets",
                "slug": str(ticker).lower(), "tags": tags, "_cats": cats,
            })
    return items


async def _kalshi_get(c: httpx.AsyncClient, host_idx: list[int], path: str, params: dict[str, Any]) -> dict[str, Any]:
    """GET with host fallback; `host_idx` is shared mutable state so a working host sticks for the batch."""
    last: Exception | None = None
    for off in range(len(KALSHI_HOSTS)):
        i = (host_idx[0] + off) % len(KALSHI_HOSTS)
        try:
            r = await c.get(KALSHI_HOSTS[i] + path, params=params)
            if r.status_code == 429:
                await asyncio.sleep(0.8)
                r = await c.get(KALSHI_HOSTS[i] + path, params=params)
            r.raise_for_status()
            host_idx[0] = i
            return r.json()
        except (httpx.HTTPError, ValueError) as e:
            last = e
    raise UpstreamError(f"kalshi: {last}")


async def fetch_kalshi() -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    host = [0]
    errors = 0
    async with httpx.AsyncClient(headers=UA, timeout=TIMEOUT) as c:
        # curated high-volume series (Kalshi throttles bursts hard; keep this gentle)
        for s in KALSHI_SERIES:
            try:
                d = await _kalshi_get(c, host, "/events", {"series_ticker": s, "status": "open", "with_nested_markets": "true", "limit": 40})
                events += [e for e in (d.get("events") or []) if isinstance(e, dict)]
            except UpstreamError as e:
                errors += 1
                log.info("kalshi series %s failed: %s", s, e)
                if errors >= 3 and not events:
                    raise
            await asyncio.sleep(0.15)
        cursor: str | None = None
        for _ in range(KALSHI_GENERIC_PAGES):
            params: dict[str, Any] = {"status": "open", "with_nested_markets": "true", "limit": KALSHI_PAGE}
            if cursor:
                params["cursor"] = cursor
            try:
                d = await _kalshi_get(c, host, "/events", params)
            except UpstreamError as e:
                log.info("kalshi generic page failed: %s", e)
                break
            events += [e for e in (d.get("events") or []) if isinstance(e, dict)]
            cursor = d.get("cursor") or None
            if not cursor:
                break
            await asyncio.sleep(0.15)
    if not events:
        raise UpstreamError("kalshi: no events returned")
    seen: set[str] = set()
    uniq = []
    for e in events:
        k = e.get("event_ticker")
        if k and k in seen:
            continue
        if k:
            seen.add(k)
        uniq.append(e)
    items = parse_kalshi(uniq)
    items.sort(key=lambda x: -(x["volume24h"] or 0))
    return items[:250]


# ---------------------------------------------------------------- token map (id -> yes token)
async def remember_tokens(tokens: dict[str, str]) -> None:
    if not tokens:
        return
    hit = await cache_get(TOKEN_MAP_KEY)
    cur: dict[str, str] = dict(hit[0]) if hit and isinstance(hit[0], dict) else {}
    cur.update(tokens)
    if len(cur) > TOKEN_MAP_MAX:
        cur = dict(list(cur.items())[-TOKEN_MAP_MAX:])
    await cache_set(TOKEN_MAP_KEY, cur, 7 * 86400)


async def fetch_pm_cached() -> list[dict[str, Any]]:
    """swr fetch function for the Polymarket list; side effect: persists the id -> token map."""
    items, tokens = await fetch_polymarket()
    if not items:
        raise UpstreamError("polymarket: empty response")
    await remember_tokens(tokens)
    return items


async def resolve_pm_token(pid: str) -> str | None:
    hit = await cache_get(TOKEN_MAP_KEY)
    if hit and isinstance(hit[0], dict) and hit[0].get(pid):
        return hit[0][pid]
    mid = pid.split(":", 1)[1]
    if not re.fullmatch(r"[0-9]{1,12}", mid):
        return None
    try:  # lazy: ask Gamma for the single market
        async with httpx.AsyncClient(headers=UA, timeout=TIMEOUT) as c:
            r = await c.get(f"{GAMMA}/markets/{mid}")
            r.raise_for_status()
            m = r.json()
        if isinstance(m, list):
            m = m[0] if m else {}
        toks = [str(t) for t in _jlist(m.get("clobTokenIds"))]
        yi = _yes_index([str(x) for x in _jlist(m.get("outcomes"))])
        if yi < len(toks):
            await remember_tokens({pid: toks[yi]})
            return toks[yi]
    except (httpx.HTTPError, ValueError, AttributeError, IndexError) as e:
        log.info("gamma market lookup %s failed: %s", pid, e)
    return None


# ---------------------------------------------------------------- history
def parse_pm_history(data: Any) -> list[dict[str, float]]:
    pts: list[dict[str, float]] = []
    hist = data.get("history") if isinstance(data, dict) else None
    for h in hist or []:
        if not isinstance(h, dict):
            continue
        t, p = _ts(h.get("t")), _prob(h.get("p"))
        if t is not None and p is not None:
            pts.append({"t": t, "p": p})
    pts.sort(key=lambda x: x["t"])
    return pts


async def fetch_pm_history(token: str, window: str) -> list[dict[str, float]]:
    interval, fidelity, _lb, _pm = WINDOWS[window]
    async with httpx.AsyncClient(headers=UA, timeout=TIMEOUT) as c:
        r = await c.get(f"{CLOB}/prices-history", params={"market": token, "interval": interval, "fidelity": fidelity})
        r.raise_for_status()
        return parse_pm_history(r.json())


def parse_kalshi_candles(data: Any) -> list[dict[str, float]]:
    pts: list[dict[str, float]] = []
    cs = data.get("candlesticks") if isinstance(data, dict) else None
    for c in cs or []:
        if not isinstance(c, dict):
            continue
        t = _ts(c.get("end_period_ts"))
        price = c.get("price") if isinstance(c.get("price"), dict) else {}
        p = None
        for src in (price.get("close_dollars"), price.get("close"), price.get("previous_dollars")):
            p = _num(src)
            if p is not None:
                break
        if p is not None and p > 1.0:
            p /= 100.0  # legacy cents
        if p is None:
            bid = c.get("yes_bid") if isinstance(c.get("yes_bid"), dict) else {}
            ask = c.get("yes_ask") if isinstance(c.get("yes_ask"), dict) else {}
            b = _num(bid.get("close_dollars", bid.get("close")))
            a = _num(ask.get("close_dollars", ask.get("close")))
            if b is not None and a is not None:
                p = (b + a) / 2
                if p > 1.0:
                    p /= 100.0
        if t is not None and p is not None:
            pts.append({"t": t, "p": min(1.0, max(0.0, p))})
    pts.sort(key=lambda x: x["t"])
    return pts


async def fetch_kalshi_history(ticker: str, window: str) -> list[dict[str, float]]:
    """Best-effort: any failure returns []."""
    series = ticker.split("-")[0]
    _i, _f, lookback, period = WINDOWS[window]
    end = now()
    params = {"start_ts": end - lookback, "end_ts": end, "period_interval": period}
    try:
        async with httpx.AsyncClient(headers=UA, timeout=TIMEOUT) as c:
            d = await _kalshi_get(c, [0], f"/series/{series}/markets/{ticker}/candlesticks", params)
        return parse_kalshi_candles(d)
    except Exception as e:  # noqa: BLE001
        log.info("kalshi candlesticks %s failed: %s", ticker, e)
        return []


# ---------------------------------------------------------------- selection (category / symbol / limit)
def select(items: list[dict[str, Any]], category: str, symbol: str | None, limit: int) -> list[dict[str, Any]]:
    t_now = now()
    # drop markets whose end date has already passed (resolved/ended but still listed upstream)
    out = [i for i in items if not (i.get("endDate") and i["endDate"] < t_now - 3600)]
    if category != "all":
        out = [i for i in out if category in i.get("_cats", [])]
    out.sort(key=lambda i: -(i.get("volume24h") or 0))
    if symbol:
        terms = symbol_terms(symbol)
        hit = [i for i in out if matches_symbol(i, terms)]
        if hit:
            rest = [i for i in out if i not in hit]
        else:
            hit = [i for i in out if "macro" in i.get("_cats", [])]
            rest = [i for i in out if i not in hit]
        out = hit + rest
    return out[:limit]


def public(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if not k.startswith("_")}
