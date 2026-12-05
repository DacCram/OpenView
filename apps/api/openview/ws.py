"""WebSocket hub: client subscriptions + upstream tick sources (Binance for crypto, Finnhub for equities if key)."""
from __future__ import annotations

import asyncio
import json
import logging
import time

import websockets
from fastapi import WebSocket, WebSocketDisconnect

from .providers.finnhub import FinnhubStream, is_us_equity

log = logging.getLogger("openview.ws")

BINANCE_URLS = [
    "wss://data-stream.binance.vision:9443/ws",
    "wss://stream.binance.com:9443/ws",
    "wss://stream.binance.us:9443/ws",
]


MAX_CLIENT_SYMBOLS = 200


def is_crypto(symbol: str) -> bool:
    return symbol.upper().endswith("-USD")


def is_finnhub_streamable(symbol: str) -> bool:
    """Only plain US equities/ETFs stream via Finnhub; crypto goes via Binance and indices (^), futures (=F),
    FX (=X) and foreign exchange suffixes are not streamed at all (the client polls)."""
    return not is_crypto(symbol) and is_us_equity(symbol)


def to_binance(symbol: str) -> str:
    return symbol.upper().replace("-USD", "USDT").lower()


class BinanceStream:
    def __init__(self, on_tick):
        self.on_tick = on_tick
        self.symbols: set[str] = set()  # openview symbols (BTC-USD)
        self._ws = None
        self._task: asyncio.Task | None = None
        self._url_idx = 0

    def _streams(self, syms) -> list[str]:
        return [f"{to_binance(s)}@trade" for s in syms]

    async def set_symbols(self, symbols: set[str]) -> None:
        old, self.symbols = self.symbols, set(symbols)
        if self._ws is not None:
            try:
                add, rem = self.symbols - old, old - self.symbols
                if add:
                    await self._ws.send(json.dumps({"method": "SUBSCRIBE", "params": self._streams(add), "id": 1}))
                if rem:
                    await self._ws.send(json.dumps({"method": "UNSUBSCRIBE", "params": self._streams(rem), "id": 2}))
            except Exception:  # noqa: BLE001
                pass
        if self.symbols and (self._task is None or self._task.done()):
            self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        backoff = 1
        while self.symbols:
            url = BINANCE_URLS[self._url_idx % len(BINANCE_URLS)]
            try:
                async with websockets.connect(url, open_timeout=10) as ws:
                    self._ws = ws
                    await ws.send(json.dumps({"method": "SUBSCRIBE", "params": self._streams(self.symbols), "id": 1}))
                    backoff = 1
                    async for raw in ws:
                        m = json.loads(raw)
                        if m.get("e") == "trade":
                            sym = m["s"].replace("USDT", "-USD")
                            await self.on_tick(sym, float(m["p"]), int(m["T"] / 1000), float(m["q"]))
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log.warning("binance ws (%s) error: %s", url, e)
                self._url_idx += 1
            finally:
                self._ws = None
            await asyncio.sleep(min(backoff, 30))
            backoff *= 2

    async def stop(self) -> None:
        self.symbols = set()
        if self._task:
            self._task.cancel()


class Hub:
    def __init__(self) -> None:
        self.clients: dict[WebSocket, set[str]] = {}
        self._last_sent: dict[tuple[int, str], float] = {}
        self.binance = BinanceStream(self.publish_tick)
        self.finnhub = FinnhubStream(self.publish_tick)
        self._sync_lock = asyncio.Lock()
        self._last: dict[str, tuple[float, int, float]] = {}  # symbol -> (price, trade ts, local wall time received)

    def last_tick(self, symbol: str, max_age_s: float = 120.0) -> tuple[float, int] | None:
        """Most recent upstream trade (price, unix ts) for `symbol` if one arrived within `max_age_s`; used by the provider
        router to overlay a live price on cached/REST quotes."""
        hit = self._last.get(symbol.upper())
        if hit is None or time.time() - hit[2] > max_age_s:
            return None
        return hit[0], hit[1]

    async def _sync_upstream(self) -> None:
        async with self._sync_lock:
            wanted = set().union(*self.clients.values()) if self.clients else set()
            await self.binance.set_symbols({s for s in wanted if is_crypto(s)})
            await self.finnhub.set_symbols({s for s in wanted if is_finnhub_streamable(s)})

    async def publish_tick(self, symbol: str, price: float, ts: int, volume: float | None = None) -> None:
        self._last[symbol.upper()] = (price, ts, time.time())
        if len(self._last) > 1000:  # bounded: drop the oldest quarter
            for k in sorted(self._last, key=lambda k: self._last[k][2])[:250]:
                del self._last[k]
        msg = {"type": "tick", "symbol": symbol, "price": price, "ts": ts}
        if volume is not None:
            msg["volume"] = volume
        text = json.dumps(msg)
        mono = time.monotonic()
        for ws, subs in list(self.clients.items()):
            if symbol not in subs:
                continue
            k = (id(ws), symbol)
            if mono - self._last_sent.get(k, 0) < 0.5:  # throttle chatty streams
                continue
            self._last_sent[k] = mono
            await self._send(ws, text)

    async def broadcast_alert(self, event: dict) -> None:
        text = json.dumps({"type": "alert", "event": event})
        for ws in list(self.clients):
            await self._send(ws, text)

    async def _send(self, ws: WebSocket, text: str) -> None:
        try:
            await ws.send_text(text)
        except Exception:  # noqa: BLE001
            self.clients.pop(ws, None)

    async def handle(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients[ws] = set()
        try:
            while True:
                try:
                    msg = json.loads(await ws.receive_text())
                    op = msg.get("op")
                    raw_syms = msg.get("symbols", [])
                    syms = {str(s).strip().upper()[:20] for s in raw_syms if s}
                except (ValueError, AttributeError, TypeError):
                    continue  # malformed frame: ignore, keep the connection
                mine = self.clients.get(ws)
                if mine is None:  # dropped after a failed send
                    break
                if op == "subscribe":
                    if len(mine | syms) > MAX_CLIENT_SYMBOLS:
                        syms = set(sorted(syms)[: max(0, MAX_CLIENT_SYMBOLS - len(mine))])
                    mine |= syms
                elif op == "unsubscribe":
                    mine -= syms
                else:
                    continue
                await self._sync_upstream()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            self.clients.pop(ws, None)
            for k in [k for k in self._last_sent if k[0] == id(ws)]:
                del self._last_sent[k]
            await self._sync_upstream()

    async def stop(self) -> None:
        await self.binance.stop()
        await self.finnhub.stop()


hub = Hub()
