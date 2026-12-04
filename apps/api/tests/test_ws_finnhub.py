"""WS hub + Finnhub stream behaviour with a fake websocket (no network, no real key)."""
from __future__ import annotations

import asyncio
import json
import logging

import pytest
from fastapi import WebSocketDisconnect

from openview import ws as ws_mod
from openview.config import settings
from openview.providers import finnhub
from openview.providers.finnhub import FinnhubStream
from openview.ws import Hub, is_finnhub_streamable

KEY = "SECRETKEY999"


@pytest.fixture
def keyed(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", KEY)


class FakeUpstream:
    """Fake Finnhub websocket: scripted frames, records what was sent."""

    def __init__(self, frames=(), stay_open=False):
        self.frames = list(frames)
        self.sent: list[dict] = []
        self.closed = False
        self.stay_open = stay_open
        self._closed_evt = asyncio.Event()

    async def send(self, text):
        self.sent.append(json.loads(text))

    async def close(self):
        self.closed = True
        self._closed_evt.set()

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for f in self.frames:
            yield f
        if self.stay_open:
            await self._closed_evt.wait()


class Connect:
    def __init__(self, ws=None, exc=None):
        self.ws, self.exc = ws, exc

    async def __aenter__(self):
        if self.exc:
            raise self.exc
        return self.ws

    async def __aexit__(self, *a):
        return False


def trade(*items):
    return json.dumps({"type": "trade", "data": list(items)})


class Client:
    """Stand-in for a FastAPI WebSocket client of the hub."""

    def __init__(self, incoming=()):
        self.out: list[dict] = []
        self.incoming = asyncio.Queue()
        for m in incoming:
            self.incoming.put_nowait(m)

    async def accept(self):
        pass

    async def send_text(self, t):
        self.out.append(json.loads(t))

    async def receive_text(self):
        m = await self.incoming.get()
        if m is None:
            raise WebSocketDisconnect()
        return m if isinstance(m, str) else json.dumps(m)


# ---------------------------------------------------------------- routing
def test_streamable_classification():
    for s in ("AAPL", "SPY", "BRK-B", "BRK.B", "F"):
        assert is_finnhub_streamable(s), s
    for s in ("BTC-USD", "^GSPC", "^VIX", "GC=F", "CL=F", "EURUSD=X", "RELIANCE.NS", "DX-Y.NYB", "7203.T"):
        assert not is_finnhub_streamable(s), s


async def test_hub_routes_only_streamable_to_finnhub(keyed, monkeypatch):
    h = Hub()
    calls = {}

    async def fin(s):
        calls["fin"] = s

    async def bin_(s):
        calls["bin"] = s

    monkeypatch.setattr(h.finnhub, "set_symbols", fin)
    monkeypatch.setattr(h.binance, "set_symbols", bin_)
    h.clients[object()] = {"AAPL", "BTC-USD", "^GSPC", "GC=F", "EURUSD=X", "RELIANCE.NS", "BRK-B"}
    await h._sync_upstream()
    assert calls == {"fin": {"AAPL", "BRK-B"}, "bin": {"BTC-USD"}}


# ---------------------------------------------------------------- cap / LRU / refcount
async def test_cap_keeps_newest_and_readmits_when_room_frees(keyed, monkeypatch):
    s = FinnhubStream(lambda *a: None)
    s.max_symbols = 3
    s._task = asyncio.get_running_loop().create_future()
    s._task.set_result(None)  # pretend a run loop exists
    s._ws = FakeUpstream()
    monkeypatch.setattr(s, "_run", lambda: asyncio.sleep(0))

    await s.set_symbols({"AAA", "BBB", "CCC"})
    assert s.symbols == {"AAA", "BBB", "CCC"} and not s.dropped
    s._ws.sent.clear()

    await s.set_symbols({"AAA", "BBB", "CCC", "DDD"})  # newest wins: oldest (AAA) is evicted
    assert s.symbols == {"BBB", "CCC", "DDD"} and s.dropped == {"AAA"}
    assert s._ws.sent == [{"type": "subscribe", "symbol": "DDD"}, {"type": "unsubscribe", "symbol": "AAA"}]
    s._ws.sent.clear()

    await s.set_symbols({"AAA", "CCC", "DDD"})  # BBB no longer wanted by anybody -> unsubscribed; AAA fits again
    assert s.symbols == {"AAA", "CCC", "DDD"} and not s.dropped
    assert {json.dumps(m, sort_keys=True) for m in s._ws.sent} == {
        json.dumps({"symbol": "AAA", "type": "subscribe"}), json.dumps({"symbol": "BBB", "type": "unsubscribe"})}


async def test_default_cap_is_50(keyed):
    assert FinnhubStream(lambda *a: None).max_symbols == 50 == finnhub.MAX_SYMBOLS
    s = FinnhubStream(lambda *a: None)
    s._task = asyncio.get_running_loop().create_future()
    s._task.set_result(None)
    s._run = lambda: asyncio.sleep(0)  # type: ignore[assignment]
    await s.set_symbols({f"S{chr(65 + i // 26)}{chr(65 + i % 26)}" for i in range(60)})
    assert len(s.symbols) == 50 and len(s.dropped) == 10


async def test_unsubscribe_all_closes_connection_and_exits_loop(keyed):
    s = FinnhubStream(lambda *a: None)
    s._ws = FakeUpstream()
    s._task = asyncio.get_running_loop().create_future()
    s._task.set_result(None)
    s.symbols = {"AAPL"}
    await s.set_symbols(set())
    assert s._ws.closed and s._ws.sent == [{"type": "unsubscribe", "symbol": "AAPL"}]
    assert s.symbols == set() and s._lru == {}


async def test_share_class_symbols_are_mapped_both_ways(keyed, monkeypatch):
    got = []

    async def on_tick(*a):
        got.append(a)

    s = FinnhubStream(on_tick)
    up = FakeUpstream([trade({"s": "BRK.B", "p": 400.5, "t": 1700000000999, "v": 2})])
    s.symbols = {"BRK-B"}
    s._lru = {"BRK-B": None}

    orig = up._gen

    def gen():
        async def g():
            async for x in orig():
                yield x
            s.symbols = set()
        return g()

    up._gen = gen

    async def nosleep(d):
        pass

    monkeypatch.setattr(finnhub.websockets, "connect", lambda *a, **k: Connect(up))
    monkeypatch.setattr(finnhub.asyncio, "sleep", nosleep)
    await s._run()
    assert up.sent == [{"type": "subscribe", "symbol": "BRK.B"}]
    assert got == [("BRK-B", 400.5, 1700000000, 2)]


# ---------------------------------------------------------------- frames / errors / reconnect
async def test_error_frames_do_not_crash_nor_leak_token(keyed, caplog):
    got = []

    async def on_tick(*a):
        got.append(a)

    s = FinnhubStream(on_tick)
    with caplog.at_level(logging.WARNING, logger="openview.finnhub"):
        await s._handle(json.dumps({"type": "error", "msg": f"Subscribing to too many symbols token={KEY}"}))
        await s._handle(json.dumps({"type": "error", "msg": "again"}))  # rate-limited logging
        await s._handle(json.dumps({"type": "error"}))
        await s._handle(trade({"s": "AAPL", "p": 1, "t": 1000}))
    assert got == [("AAPL", 1.0, 1, None)]
    assert KEY not in caplog.text and caplog.text.count("error frame") == 1
    assert s._rate_limited is True and s.last_error is not None and KEY not in s.last_error
    assert s._healthy is True  # the trade after the error frames


async def test_reconnect_resubscribes_and_backoff_resets_only_after_healthy_connection(keyed, monkeypatch):
    s = FinnhubStream(lambda *a: None)
    s.symbols = {"AAPL", "MSFT"}
    s._lru = dict.fromkeys(s.symbols)
    conns = []
    sleeps = []
    plan = [
        FakeUpstream([]),                                                # connects, no frames -> not healthy
        FakeUpstream([]),                                                # same
        FakeUpstream([trade({"s": "AAPL", "p": 1, "t": 1000})]),         # healthy -> backoff resets
        FakeUpstream([]),
    ]

    def connect(url, *a, **kw):
        assert url == f"wss://ws.finnhub.io?token={KEY}"
        up = plan[len(conns)]
        conns.append(up)
        if len(conns) == len(plan):
            s.symbols = set()
        return Connect(up)

    async def fake_sleep(d):
        sleeps.append(d)

    monkeypatch.setattr(finnhub.websockets, "connect", connect)
    monkeypatch.setattr(finnhub.asyncio, "sleep", fake_sleep)
    async def on_tick(*a):
        pass

    s.on_tick = on_tick
    await s._run()
    assert sleeps == [1, 2, 1, 2]
    for up in plan[:3]:
        assert sorted(m["symbol"] for m in up.sent) == ["AAPL", "MSFT"] and {m["type"] for m in up.sent} == {"subscribe"}
    assert s._ws is None


async def test_http_429_on_handshake_waits_at_least_a_minute_and_hides_token(keyed, monkeypatch, caplog):
    class Resp:
        status_code = 429

    class Rejected(Exception):
        response = Resp()

    s = FinnhubStream(lambda *a: None)
    s.symbols = {"AAPL"}
    sleeps = []
    attempts = []

    def connect(url, *a, **kw):
        attempts.append(1)
        if len(attempts) >= 2:
            s.symbols = set()
        return Connect(exc=Rejected(f"server rejected WebSocket connection: HTTP 429 {url}"))

    async def fake_sleep(d):
        sleeps.append(d)

    monkeypatch.setattr(finnhub.websockets, "connect", connect)
    monkeypatch.setattr(finnhub.asyncio, "sleep", fake_sleep)
    with caplog.at_level(logging.WARNING):
        await s._run()
    assert sleeps == [60, 60]
    assert KEY not in caplog.text and KEY not in (s.last_error or "")


async def test_bad_frames_are_survived(keyed):
    got = []

    async def on_tick(*a):
        got.append(a)

    s = FinnhubStream(on_tick)
    for raw in ("", b"\xff\xfe", "null", "[]", "12", json.dumps({"type": "trade", "data": [None, 1, "x", {}]}), json.dumps({"type": "weird"})):
        await s._handle(raw)
    assert got == []


async def test_status_values(monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "")
    s = FinnhubStream(lambda *a: None)
    assert s.status == "disabled"
    monkeypatch.setattr(settings, "finnhub_api_key", KEY)
    assert s.status == "disconnected"
    s._ws = object()
    assert s.status == "connected"


# ---------------------------------------------------------------- end to end through the hub
async def test_end_to_end_client_subscribes_and_gets_finnhub_tick(keyed, monkeypatch):
    """Client -> hub.handle -> FinnhubStream._run (fake upstream) -> publish_tick -> client."""
    monkeypatch.setattr(ws_mod.BinanceStream, "set_symbols", lambda self, syms: asyncio.sleep(0))
    h = Hub()
    release = asyncio.Event()

    class Up(FakeUpstream):
        async def _gen(self):
            await release.wait()
            yield trade({"s": "AAPL", "p": 191.25, "t": 1700000005000, "v": 7}, {"s": "ZZZ", "p": 1, "t": 1000},
                        {"s": "AAPL", "p": "bad"})
            yield json.dumps({"type": "error", "msg": "boom"})
            yield "not json"
            await self._closed_evt.wait()

    up = Up()
    monkeypatch.setattr(finnhub.websockets, "connect", lambda *a, **k: Connect(up))

    c = Client([{"op": "subscribe", "symbols": ["aapl", "BTC-USD", "^GSPC", "GC=F"]}])
    handler = asyncio.create_task(h.handle(c))
    for _ in range(50):
        await asyncio.sleep(0.01)
        if up.sent:
            break
    assert up.sent == [{"type": "subscribe", "symbol": "AAPL"}]  # only the US equity went upstream
    assert h.finnhub.status == "connected"
    release.set()
    for _ in range(50):
        await asyncio.sleep(0.01)
        if c.out:
            break
    assert c.out == [{"type": "tick", "symbol": "AAPL", "price": 191.25, "ts": 1700000005, "volume": 7}]

    c.incoming.put_nowait(None)  # disconnect -> nobody wants AAPL -> upstream unsubscribes
    await asyncio.wait_for(handler, 2)
    assert {"type": "unsubscribe", "symbol": "AAPL"} in up.sent and up.closed
    await h.stop()


async def test_hub_handle_survives_malformed_client_frames(keyed, monkeypatch):
    h = Hub()
    seen = {}

    async def fin(s):
        seen["fin"] = set(s)

    async def bin_(s):
        seen["bin"] = set(s)

    monkeypatch.setattr(h.finnhub, "set_symbols", fin)
    monkeypatch.setattr(h.binance, "set_symbols", bin_)
    c = Client(["not json", "[1,2]", json.dumps({"op": "subscribe", "symbols": 5}), json.dumps({"op": "nope"}),
                {"op": "subscribe", "symbols": ["msft", "", None, "BTC-USD"]}, None])
    await asyncio.wait_for(h.handle(c), 2)
    assert seen == {"fin": set(), "bin": set()}  # after disconnect everything is released
    assert c not in h.clients


async def test_hub_caps_symbols_per_client(keyed, monkeypatch):
    h = Hub()

    async def noop(s):
        pass

    monkeypatch.setattr(h.finnhub, "set_symbols", noop)
    monkeypatch.setattr(h.binance, "set_symbols", noop)
    big = [f"S{i}" for i in range(500)]
    c = Client([{"op": "subscribe", "symbols": big}])
    t = asyncio.create_task(h.handle(c))
    await asyncio.sleep(0.05)
    assert len(h.clients[c]) == ws_mod.MAX_CLIENT_SYMBOLS
    c.incoming.put_nowait(None)
    await asyncio.wait_for(t, 2)


async def test_crypto_ticks_still_flow_via_publish(keyed):
    h = Hub()
    c = Client()
    h.clients[c] = {"BTC-USD"}
    await h.publish_tick("BTC-USD", 65000.5, 1700000000, 0.1)
    assert c.out == [{"type": "tick", "symbol": "BTC-USD", "price": 65000.5, "ts": 1700000000, "volume": 0.1}]
