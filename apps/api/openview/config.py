from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path


def _load_dotenv() -> None:
    """Minimal .env loader (no dependency). Looks in cwd, apps/api and repo root."""
    here = Path(__file__).resolve()
    parents = here.parents  # shallow in containers (/app/openview/config.py)
    candidates = [Path.cwd() / ".env"] + [parents[i] / ".env" for i in (1, 3) if i < len(parents)]
    for p in candidates:
        try:
            if not p.is_file():
                continue
            for line in p.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
        except OSError:
            pass


_load_dotenv()


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, "") or default)
    except ValueError:
        return default


@dataclass
class Settings:
    finnhub_api_key: str = field(default_factory=lambda: os.environ.get("FINNHUB_API_KEY", ""))
    ntfy_topic: str = field(default_factory=lambda: os.environ.get("NTFY_TOPIC", ""))
    discord_webhook_url: str = field(default_factory=lambda: os.environ.get("DISCORD_WEBHOOK_URL", ""))
    telegram_bot_token: str = field(default_factory=lambda: os.environ.get("TELEGRAM_BOT_TOKEN", ""))
    telegram_chat_id: str = field(default_factory=lambda: os.environ.get("TELEGRAM_CHAT_ID", ""))
    sec_user_agent: str = field(
        default_factory=lambda: os.environ.get("SEC_USER_AGENT", "OpenView personal-dashboard admin@example.com")
    )
    db_path: str = field(default_factory=lambda: os.environ.get("OPENVIEW_DB_PATH", "./data/openview.db"))
    cors_origins: list[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.environ.get("CORS_ORIGINS", "http://localhost:5173").split(",")
            if o.strip()
        ]
    )
    alert_interval_market: int = field(default_factory=lambda: _int("ALERT_INTERVAL_MARKET_SEC", 60))
    alert_interval_off: int = field(default_factory=lambda: _int("ALERT_INTERVAL_OFFHOURS_SEC", 300))
    disable_background: bool = field(default_factory=lambda: os.environ.get("OPENVIEW_NO_BACKGROUND", "") == "1")

    @property
    def notifiers(self) -> list[str]:
        out = []
        if self.ntfy_topic:
            out.append("ntfy")
        if self.discord_webhook_url:
            out.append("discord")
        if self.telegram_bot_token and self.telegram_chat_id:
            out.append("telegram")
        return out


settings = Settings()


_TOKEN_RE = re.compile(r"(token=|apikey=|api_key=|X-Finnhub-Token['\": ]+)[^&\s'\"]+", re.I)


def redact(text: str) -> str:
    """Strip the Finnhub key (and any token=... query value) from a string before it is logged or returned."""
    key = settings.finnhub_api_key
    if key:
        text = text.replace(key, "***")
    return _TOKEN_RE.sub(lambda m: m.group(1) + "***", text)


def install_log_redaction() -> None:
    """Wrap the log record factory so no log line from any library (httpx, websockets, ...) can carry the key."""
    old = logging.getLogRecordFactory()
    if getattr(old, "_openview_redacting", False):
        return

    def factory(*args, **kwargs):  # type: ignore[no-untyped-def]
        rec = old(*args, **kwargs)
        try:
            msg = rec.getMessage()
            red = redact(msg)
            if red != msg:
                rec.msg, rec.args = red, ()
        except Exception:  # noqa: BLE001
            pass
        return rec

    factory._openview_redacting = True  # type: ignore[attr-defined]
    logging.setLogRecordFactory(factory)


install_log_redaction()
