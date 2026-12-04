from __future__ import annotations

import asyncio
import base64
import logging

import httpx

from .config import settings

log = logging.getLogger("openview.notify")

DISCORD_MAX = 2000
TELEGRAM_MAX = 4096


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _header_safe(value: str) -> str:
    """HTTP headers must be latin-safe; ntfy accepts RFC 2047 encoded words for non-ASCII titles."""
    try:
        value.encode("ascii")
        return value
    except UnicodeEncodeError:
        return "=?UTF-8?B?" + base64.b64encode(value.encode("utf-8")).decode("ascii") + "?="


async def notify_all(title: str, message: str) -> list[str]:
    """Send to every configured notifier concurrently; returns names that succeeded. Never raises."""
    ok: list[str] = []
    async with httpx.AsyncClient(timeout=10) as c:
        jobs: list[tuple[str, dict]] = []
        if settings.ntfy_topic:
            jobs.append(("ntfy", dict(
                url=f"https://ntfy.sh/{settings.ntfy_topic}", content=message.encode("utf-8"),
                headers={"Title": _header_safe(title), "Tags": "chart_with_upwards_trend"})))
        if settings.discord_webhook_url:
            jobs.append(("discord", dict(
                url=settings.discord_webhook_url, json={"content": _clip(f"**{title}**\n{message}", DISCORD_MAX)})))
        if settings.telegram_bot_token and settings.telegram_chat_id:
            jobs.append(("telegram", dict(
                url=f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage",
                json={"chat_id": settings.telegram_chat_id, "text": _clip(f"{title}\n{message}", TELEGRAM_MAX)})))

        async def send(name: str, kwargs: dict) -> str | None:
            try:
                r = await c.post(**kwargs)
                r.raise_for_status()
                return name
            except Exception as e:  # noqa: BLE001
                log.warning("notifier %s failed: %s", name, type(e).__name__)
                return None

        results = await asyncio.gather(*[send(n, kw) for n, kw in jobs])
        ok = [n for n in results if n]
    return ok
