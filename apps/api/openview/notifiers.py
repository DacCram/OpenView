from __future__ import annotations

import logging

import httpx

from .config import settings

log = logging.getLogger("openview.notify")


async def notify_all(title: str, message: str) -> list[str]:
    """Send to every configured notifier; returns names that succeeded. Never raises."""
    ok: list[str] = []
    async with httpx.AsyncClient(timeout=10) as c:
        jobs = []
        if settings.ntfy_topic:
            jobs.append(("ntfy", c.post(f"https://ntfy.sh/{settings.ntfy_topic}", content=message.encode(), headers={"Title": title, "Tags": "chart_with_upwards_trend"})))
        if settings.discord_webhook_url:
            jobs.append(("discord", c.post(settings.discord_webhook_url, json={"content": f"**{title}**\n{message}"})))
        if settings.telegram_bot_token and settings.telegram_chat_id:
            jobs.append(("telegram", c.post(f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage", json={"chat_id": settings.telegram_chat_id, "text": f"{title}\n{message}"})))
        for name, coro in jobs:
            try:
                r = await coro
                r.raise_for_status()
                ok.append(name)
            except Exception as e:  # noqa: BLE001
                log.warning("notifier %s failed: %s", name, type(e).__name__)
    return ok
