"""Optional Finnhub websocket for US equity ticks."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Awaitable, Callable

import websockets

from ..config import settings

log = logging.getLogger("openview.finnhub")
TickCb = Callable[[str, float, int, float | None], Awaitable[None]]


class FinnhubStream:
    def __init__(self, on_tick: TickCb):
        self.on_tick = on_tick
        self.symbols: set[str] = set()
        self._ws = None
        self._task: asyncio.Task | None = None

    @property
    def enabled(self) -> bool:
        return bool(settings.finnhub_api_key)

    async def set_symbols(self, symbols: set[str]) -> None:
        if not self.enabled:
            return
        old = self.symbols
        self.symbols = set(symbols)
        if self._ws is not None:
            try:
                for s in self.symbols - old:
                    await self._ws.send(json.dumps({"type": "subscribe", "symbol": s}))
                for s in old - self.symbols:
                    await self._ws.send(json.dumps({"type": "unsubscribe", "symbol": s}))
            except Exception:  # noqa: BLE001
                pass
        if self.symbols and (self._task is None or self._task.done()):
            self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        backoff = 1
        while self.symbols:
            try:
                async with websockets.connect(f"wss://ws.finnhub.io?token={settings.finnhub_api_key}") as ws:
                    self._ws = ws
                    backoff = 1
                    for s in self.symbols:
                        await ws.send(json.dumps({"type": "subscribe", "symbol": s}))
                    async for raw in ws:
                        msg = json.loads(raw)
                        if msg.get("type") == "trade":
                            for t in msg.get("data", []):
                                await self.on_tick(t["s"], float(t["p"]), int(t["t"] / 1000), t.get("v"))
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log.warning("finnhub ws error: %s", e)
            finally:
                self._ws = None
            await asyncio.sleep(min(backoff, 30))
            backoff *= 2

    async def stop(self) -> None:
        self.symbols = set()
        if self._task:
            self._task.cancel()
