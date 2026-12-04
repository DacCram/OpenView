"""RSS news (Yahoo Finance, MarketWatch) with optional Finnhub."""
from __future__ import annotations

import asyncio
import hashlib
import re
import xml.etree.ElementTree as ET
from calendar import timegm
from email.utils import parsedate_to_datetime
from typing import Any
from datetime import datetime

import httpx

from ..config import settings

UA = {"User-Agent": "Mozilla/5.0 (compatible; OpenView/0.1)"}
MARKET_FEEDS = [
    ("Yahoo Finance", "https://finance.yahoo.com/news/rssindex"),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_marketpulse"),
]
SYMBOL_FEED = "https://feeds.finance.yahoo.com/rss/2.0/headline?s={s}&region=US&lang=en-US"
_TAG = re.compile(r"<[^>]+>")
_NS = {"media": "http://search.yahoo.com/mrss/"}


def _ts(s: str | None) -> int:
    if not s:
        return 0
    try:
        return int(parsedate_to_datetime(s).timestamp())
    except (TypeError, ValueError):
        try:
            return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
        except ValueError:
            return 0


def parse_rss(xml_text: str, source: str, symbols: list[str] | None = None, known: set[str] | None = None) -> list[dict[str, Any]]:
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        if not title or not link:
            continue
        desc = _TAG.sub("", it.findtext("description") or "").strip()
        img = None
        for tag in ("media:content", "media:thumbnail"):
            el = it.find(tag, _NS)
            if el is not None and el.get("url"):
                img = el.get("url")
                break
        syms = list(symbols or [])
        if known:
            for m in re.findall(r"\b[A-Z]{2,5}\b", title):
                if m in known and m not in syms:
                    syms.append(m)
        d: dict[str, Any] = {
            "id": hashlib.sha1(link.encode()).hexdigest()[:16],
            "title": title,
            "url": link,
            "source": source,
            "publishedAt": _ts(it.findtext("pubDate")),
            "symbols": syms,
        }
        if desc:
            d["summary"] = desc[:400]
        if img:
            d["imageUrl"] = img
        items.append(d)
    return items


async def _get(client: httpx.AsyncClient, url: str) -> str | None:
    try:
        r = await client.get(url, headers=UA, timeout=10, follow_redirects=True)
        return r.text if r.status_code == 200 else None
    except httpx.HTTPError:
        return None


async def _finnhub(client: httpx.AsyncClient, symbol: str | None) -> list[dict[str, Any]]:
    if not settings.finnhub_api_key:
        return []
    try:
        if symbol:
            from datetime import date, timedelta

            r = await client.get("https://finnhub.io/api/v1/company-news", params={
                "symbol": symbol, "from": str(date.today() - timedelta(days=7)), "to": str(date.today()),
                "token": settings.finnhub_api_key}, timeout=10)
        else:
            r = await client.get("https://finnhub.io/api/v1/news", params={"category": "general", "token": settings.finnhub_api_key}, timeout=10)
        r.raise_for_status()
        payload = r.json()
        if not isinstance(payload, list):
            return []
    except (httpx.HTTPError, ValueError):
        return []
    out: list[dict[str, Any]] = []
    for n in payload[:40]:
        try:
            out.append({
                "id": f"fh{n['id']}", "title": n["headline"], "url": n["url"], "source": n.get("source") or "Finnhub",
                "publishedAt": int(n["datetime"]), "symbols": [symbol] if symbol else [],
                **({"summary": n["summary"][:400]} if n.get("summary") else {}),
                **({"imageUrl": n["image"]} if n.get("image") else {}),
            })
        except (KeyError, ValueError, TypeError, AttributeError):
            continue  # skip malformed item, keep the rest
    return out


async def fetch_news(symbols: list[str] | None, known: set[str] | None = None, limit: int = 60) -> list[dict[str, Any]]:
    """symbols None/empty => market-wide feeds; otherwise per-symbol Yahoo feeds."""
    async with httpx.AsyncClient() as client:
        if symbols:
            tasks = [_get(client, SYMBOL_FEED.format(s=s)) for s in symbols]
            texts = await asyncio.gather(*tasks)
            items: list[dict[str, Any]] = []
            for s, t in zip(symbols, texts):
                if t:
                    items += parse_rss(t, "Yahoo Finance", [s])
            for s, extra in zip(symbols[:5], await asyncio.gather(*[_finnhub(client, s) for s in symbols[:5]])):
                items += extra
        else:
            texts = await asyncio.gather(*[_get(client, u) for _, u in MARKET_FEEDS])
            items = []
            for (src, _), t in zip(MARKET_FEEDS, texts):
                if t:
                    items += parse_rss(t, src, None, known)
            items += await _finnhub(client, None)
    seen: dict[str, dict[str, Any]] = {}
    for i in items:
        key = i["url"]
        if key in seen:
            for s in i["symbols"]:
                if s not in seen[key]["symbols"]:
                    seen[key]["symbols"].append(s)
        else:
            seen[key] = i
    out = sorted(seen.values(), key=lambda x: x["publishedAt"], reverse=True)
    return out[:limit]
