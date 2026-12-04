"""Mocked (no network, no live keys) tests: notifiers, Finnhub stream/news, EDGAR."""
from __future__ import annotations

import asyncio
import json
from typing import Callable

import httpx
import pytest

from openview import notifiers
from openview.cache import UpstreamError
from openview.config import settings
from openview.providers import edgar, finnhub, news
from openview.providers.finnhub import FinnhubStream

_RealAsyncClient = httpx.AsyncClient


@pytest.fixture
def mock_http(monkeypatch):
    """Route every httpx.AsyncClient through a MockTransport handler; returns the list of seen requests."""
    seen: list[httpx.Request] = []

    def install(handler: Callable[[httpx.Request], httpx.Response]) -> list[httpx.Request]:
        def wrapped(req: httpx.Request) -> httpx.Response:
            seen.append(req)
            return handler(req)

        def factory(*a, **kw):
            kw["transport"] = httpx.MockTransport(wrapped)
            return _RealAsyncClient(*a, **kw)

        monkeypatch.setattr(httpx, "AsyncClient", factory)
        return seen

    return install


@pytest.fixture
def no_keys(monkeypatch):
    for k in ("ntfy_topic", "discord_webhook_url", "telegram_bot_token", "telegram_chat_id", "finnhub_api_key"):
        monkeypatch.setattr(settings, k, "")


def _ok(_req):
    return httpx.Response(200, json={"ok": True})


# ---------------------------------------------------------------- notifiers

async def test_notify_none_configured_makes_no_requests(no_keys, mock_http):
    seen = mock_http(_ok)
    assert await notifiers.notify_all("t", "m") == []
    assert seen == []


async def test_ntfy_success_and_formatting(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "ntfy_topic", "my-topic")
    seen = mock_http(_ok)
    assert await notifiers.notify_all("AAPL up", "AAPL > 200") == ["ntfy"]
    (req,) = seen
    assert req.method == "POST" and str(req.url) == "https://ntfy.sh/my-topic"
    assert req.content == b"AAPL > 200"
    assert req.headers["Title"] == "AAPL up"
    assert req.headers["Tags"] == "chart_with_upwards_trend"


async def test_ntfy_non_ascii_title_is_rfc2047_encoded(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "ntfy_topic", "t")
    seen = mock_http(_ok)
    assert await notifiers.notify_all("Alert \U0001f680 café", "body ✓") == ["ntfy"]
    title = seen[0].headers["Title"]
    assert title.startswith("=?UTF-8?B?") and title.endswith("?=")
    import base64
    assert base64.b64decode(title[10:-2]).decode() == "Alert \U0001f680 café"
    assert seen[0].content.decode() == "body ✓"


async def test_discord_success_and_formatting(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "discord_webhook_url", "https://discord.test/api/webhooks/1/abc")
    seen = mock_http(lambda r: httpx.Response(204))
    assert await notifiers.notify_all("Title", "Body") == ["discord"]
    assert str(seen[0].url) == "https://discord.test/api/webhooks/1/abc"
    assert json.loads(seen[0].content) == {"content": "**Title**\nBody"}


async def test_discord_truncates_to_2000(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "discord_webhook_url", "https://discord.test/h")
    seen = mock_http(lambda r: httpx.Response(204))
    await notifiers.notify_all("T", "x" * 5000)
    content = json.loads(seen[0].content)["content"]
    assert len(content) == notifiers.DISCORD_MAX and content.endswith("…")


async def test_telegram_success_and_formatting(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "telegram_bot_token", "123:ABC")
    monkeypatch.setattr(settings, "telegram_chat_id", "-100")
    seen = mock_http(_ok)
    assert await notifiers.notify_all("Title", "Body") == ["telegram"]
    assert str(seen[0].url) == "https://api.telegram.org/bot123:ABC/sendMessage"
    assert json.loads(seen[0].content) == {"chat_id": "-100", "text": "Title\nBody"}


async def test_telegram_truncates_to_4096(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "telegram_bot_token", "1:A")
    monkeypatch.setattr(settings, "telegram_chat_id", "1")
    seen = mock_http(_ok)
    await notifiers.notify_all("T", "y" * 9000)
    assert len(json.loads(seen[0].content)["text"]) == notifiers.TELEGRAM_MAX


@pytest.mark.parametrize("token,chat", [("123:ABC", ""), ("", "-100")])
async def test_telegram_needs_both_token_and_chat(no_keys, mock_http, monkeypatch, token, chat):
    monkeypatch.setattr(settings, "telegram_bot_token", token)
    monkeypatch.setattr(settings, "telegram_chat_id", chat)
    seen = mock_http(_ok)
    assert await notifiers.notify_all("t", "m") == []
    assert seen == []


@pytest.mark.parametrize("attr,value,status", [
    ("ntfy_topic", "t", 500),
    ("discord_webhook_url", "https://discord.test/h", 429),
    ("telegram_bot_token", "1:A", 401),
])
async def test_http_error_swallowed(no_keys, mock_http, monkeypatch, attr, value, status):
    monkeypatch.setattr(settings, attr, value)
    monkeypatch.setattr(settings, "telegram_chat_id", "1")
    mock_http(lambda r: httpx.Response(status))
    assert await notifiers.notify_all("t", "m") == []


@pytest.mark.parametrize("exc", [httpx.ReadTimeout("slow"), httpx.ConnectError("down"), RuntimeError("boom")])
async def test_timeout_and_exceptions_swallowed(no_keys, mock_http, monkeypatch, exc):
    monkeypatch.setattr(settings, "ntfy_topic", "t")
    monkeypatch.setattr(settings, "discord_webhook_url", "https://discord.test/h")
    monkeypatch.setattr(settings, "telegram_bot_token", "1:A")
    monkeypatch.setattr(settings, "telegram_chat_id", "1")

    def handler(req):
        raise exc

    mock_http(handler)
    assert await notifiers.notify_all("t", "m") == []


async def test_failure_log_does_not_leak_secrets(no_keys, mock_http, monkeypatch, caplog):
    monkeypatch.setattr(settings, "telegram_bot_token", "SECRET-TOKEN")
    monkeypatch.setattr(settings, "telegram_chat_id", "1")
    mock_http(lambda r: httpx.Response(500))
    with caplog.at_level("WARNING", logger="openview.notify"):
        await notifiers.notify_all("t", "m")
    assert "telegram" in caplog.text and "SECRET-TOKEN" not in caplog.text


async def test_fan_out_all_three(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "ntfy_topic", "t")
    monkeypatch.setattr(settings, "discord_webhook_url", "https://discord.test/h")
    monkeypatch.setattr(settings, "telegram_bot_token", "1:A")
    monkeypatch.setattr(settings, "telegram_chat_id", "1")
    seen = mock_http(_ok)
    assert sorted(await notifiers.notify_all("t", "m")) == ["discord", "ntfy", "telegram"]
    assert {r.url.host for r in seen} == {"ntfy.sh", "discord.test", "api.telegram.org"}


async def test_fan_out_partial_failure_does_not_block_others(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "ntfy_topic", "t")
    monkeypatch.setattr(settings, "discord_webhook_url", "https://discord.test/h")
    monkeypatch.setattr(settings, "telegram_bot_token", "1:A")
    monkeypatch.setattr(settings, "telegram_chat_id", "1")

    def handler(req):
        if req.url.host == "discord.test":
            raise httpx.ConnectTimeout("t/o")
        return httpx.Response(200 if req.url.host == "api.telegram.org" else 503)

    mock_http(handler)
    assert await notifiers.notify_all("t", "m") == ["telegram"]


def test_settings_notifiers_property(no_keys, monkeypatch):
    assert settings.notifiers == []
    monkeypatch.setattr(settings, "ntfy_topic", "t")
    monkeypatch.setattr(settings, "discord_webhook_url", "u")
    monkeypatch.setattr(settings, "telegram_bot_token", "x")
    assert settings.notifiers == ["ntfy", "discord"]  # telegram needs chat id too
    monkeypatch.setattr(settings, "telegram_chat_id", "c")
    assert settings.notifiers == ["ntfy", "discord", "telegram"]


# ---------------------------------------------------------------- Finnhub websocket stream

class FakeWS:
    def __init__(self, frames=(), fail_send=False):
        self.frames = list(frames)
        self.sent: list[dict] = []
        self.fail_send = fail_send

    async def send(self, text):
        if self.fail_send:
            raise ConnectionError("closed")
        self.sent.append(json.loads(text))

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for f in self.frames:
            yield f


class FakeConnect:
    def __init__(self, ws=None, exc=None, on_enter=None):
        self.ws, self.exc, self.on_enter = ws, exc, on_enter

    async def __aenter__(self):
        if self.on_enter:
            self.on_enter()
        if self.exc:
            raise self.exc
        return self.ws

    async def __aexit__(self, *a):
        return False


def trade(*items):
    return json.dumps({"type": "trade", "data": list(items)})


async def test_stream_disabled_without_key(no_keys):
    ticks = []
    s = FinnhubStream(lambda *a: None)
    assert s.enabled is False
    await s.set_symbols({"AAPL"})
    assert s.symbols == set() and s._task is None


async def test_stream_enabled_with_key(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    assert FinnhubStream(lambda *a: None).enabled is True


async def test_handle_parses_trades_and_skips_garbage(no_keys):
    got = []

    async def on_tick(*a):
        got.append(a)

    s = FinnhubStream(on_tick)
    await s._handle(trade({"s": "AAPL", "p": 190.5, "t": 1700000123456, "v": 10},
                          {"s": "MSFT", "p": "400.25", "t": 1700000124000}))
    assert got == [("AAPL", 190.5, 1700000123, 10), ("MSFT", 400.25, 1700000124, None)]
    got.clear()
    await s._handle(json.dumps({"type": "ping"}))                       # non-trade
    await s._handle(json.dumps({"type": "error", "msg": "limit"}))
    await s._handle("not json{")                                        # invalid JSON
    await s._handle(json.dumps([1, 2]))                                 # non-dict
    await s._handle(json.dumps({"type": "trade", "data": None}))        # bad data type
    await s._handle(json.dumps({"type": "trade"}))                      # missing data
    await s._handle(trade({"p": 1, "t": 1}, {"s": "X", "p": "abc", "t": 1}, {"s": "X", "p": 1, "t": None}, 5))
    assert got == []
    # a bad tick doesn't prevent good ones in the same frame
    await s._handle(trade({"s": "BAD"}, {"s": "OK", "p": 1.0, "t": 2000, "v": 1}))
    assert got == [("OK", 1.0, 2, 1)]


async def test_handle_swallows_callback_errors(no_keys):
    calls = []

    async def on_tick(sym, *a):
        calls.append(sym)
        if sym == "A":
            raise RuntimeError("cb")

    await FinnhubStream(on_tick)._handle(trade({"s": "A", "p": 1, "t": 1000}, {"s": "B", "p": 1, "t": 1000}))
    assert calls == ["A", "B"]


async def test_set_symbols_subscribe_unsubscribe_diff(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    s = FinnhubStream(lambda *a: None)
    s.symbols = {"AAPL", "MSFT"}
    s._ws = FakeWS()
    s._task = asyncio.get_running_loop().create_future()
    s._task.set_result(None)
    monkeypatch.setattr(s, "_run", lambda: asyncio.sleep(0))
    await s.set_symbols({"MSFT", "TSLA"})
    assert s._ws.sent == [{"type": "subscribe", "symbol": "TSLA"}, {"type": "unsubscribe", "symbol": "AAPL"}]
    await asyncio.sleep(0)


async def test_set_symbols_send_failure_swallowed_and_task_started(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    s = FinnhubStream(lambda *a: None)
    s._ws = FakeWS(fail_send=True)
    started = []

    async def fake_run():
        started.append(1)

    monkeypatch.setattr(s, "_run", fake_run)
    await s.set_symbols({"AAPL"})
    assert s.symbols == {"AAPL"} and s._task is not None
    await s._task
    assert started == [1]
    await s.stop()


async def test_run_connects_subscribes_and_dispatches_ticks(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "SECRETKEY")
    got, urls = [], []
    s = FinnhubStream(None)

    async def on_tick(*a):
        got.append(a)

    s.on_tick = on_tick
    ws = FakeWS([trade({"s": "AAPL", "p": 1.5, "t": 1700000000000, "v": 3}), json.dumps({"type": "ping"}), "garbage"])
    s.symbols = {"AAPL"}

    def connect(url, *a, **kw):
        urls.append(url)
        return FakeConnect(ws)

    sleeps = []

    async def fake_sleep(d):
        sleeps.append(d)

    monkeypatch.setattr(finnhub.websockets, "connect", connect)
    monkeypatch.setattr(finnhub.asyncio, "sleep", fake_sleep)
    # keep symbols for subscribe: clear them only after the connection finished
    ws_iter_done = ws._gen

    def gen_then_clear():
        async def g():
            async for x in ws_iter_done():
                yield x
            s.symbols = set()
        return g()

    ws._gen = gen_then_clear
    await s._run()
    assert urls == ["wss://ws.finnhub.io?token=SECRETKEY"]
    assert ws.sent == [{"type": "subscribe", "symbol": "AAPL"}]
    assert got == [("AAPL", 1.5, 1700000000, 3)]
    assert s._ws is None and sleeps == [1]


async def test_run_reconnects_with_backoff_after_errors_and_never_leaks_key(no_keys, monkeypatch, caplog):
    monkeypatch.setattr(settings, "finnhub_api_key", "SECRETKEY")
    s = FinnhubStream(lambda *a: None)
    s.symbols = {"AAPL"}
    attempts, sleeps = [], []

    def connect(url, *a, **kw):
        attempts.append(url)
        if len(attempts) >= 4:
            s.symbols = set()  # stop the loop after this attempt
        return FakeConnect(exc=OSError("refused"))

    async def fake_sleep(d):
        sleeps.append(d)

    monkeypatch.setattr(finnhub.websockets, "connect", connect)
    monkeypatch.setattr(finnhub.asyncio, "sleep", fake_sleep)
    with caplog.at_level("WARNING", logger="openview.finnhub"):
        await s._run()
    assert len(attempts) == 4 and sleeps == [1, 2, 4, 8]
    assert "finnhub ws error" in caplog.text and "SECRETKEY" not in caplog.text


async def test_run_propagates_cancellation(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    s = FinnhubStream(lambda *a: None)
    s.symbols = {"AAPL"}
    monkeypatch.setattr(finnhub.websockets, "connect", lambda *a, **k: FakeConnect(exc=asyncio.CancelledError()))
    with pytest.raises(asyncio.CancelledError):
        await s._run()
    assert s._ws is None


async def test_stop_cancels_task(no_keys, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "k")
    s = FinnhubStream(lambda *a: None)
    await s.stop()  # no task: fine
    s._task = asyncio.create_task(asyncio.sleep(60))
    s.symbols = {"A"}
    await s.stop()
    assert s.symbols == set()
    with pytest.raises(asyncio.CancelledError):
        await s._task


async def test_hub_without_key_never_starts_finnhub(no_keys):
    from openview.ws import Hub

    h = Hub()
    h.clients[object()] = {"AAPL", "^GSPC"}
    await h._sync_upstream()
    assert h.finnhub.symbols == set() and h.finnhub._task is None


async def test_hub_routes_symbols_between_binance_and_finnhub(no_keys, monkeypatch):
    from openview.ws import Hub

    h = Hub()
    calls = {}

    async def fin(s):
        calls["fin"] = s

    async def bin_(s):
        calls["bin"] = s

    monkeypatch.setattr(h.finnhub, "set_symbols", fin)
    monkeypatch.setattr(h.binance, "set_symbols", bin_)
    h.clients[object()] = {"AAPL", "BTC-USD", "^GSPC", "MSFT"}
    await h._sync_upstream()
    assert calls == {"fin": {"AAPL", "MSFT"}, "bin": {"BTC-USD"}}


async def test_finnhub_ticks_reach_subscribed_client(no_keys):
    from openview.ws import Hub

    class Client:
        def __init__(self):
            self.out = []

        async def send_text(self, t):
            self.out.append(json.loads(t))

    h = Hub()
    c = Client()
    h.clients[c] = {"AAPL"}
    await h.finnhub._handle(trade({"s": "AAPL", "p": 10.0, "t": 5000, "v": 2}, {"s": "ZZZ", "p": 1, "t": 1000}))
    assert c.out == [{"type": "tick", "symbol": "AAPL", "price": 10.0, "ts": 5, "volume": 2}]


# ---------------------------------------------------------------- Finnhub news (+ RSS fallback)

FH_NEWS = [
    {"id": 1, "headline": "Fed holds", "url": "https://x.test/1", "datetime": 1700000500, "source": "Reuters",
     "summary": "s" * 600, "image": "https://img.test/1.png"},
    {"id": 2, "headline": "No extras", "url": "https://x.test/2", "datetime": 1700000400, "source": "", "summary": ""},
    {"headline": "missing id", "url": "https://x.test/3", "datetime": 1},          # malformed -> skipped
    {"id": 4, "headline": "bad time", "url": "https://x.test/4", "datetime": "n/a"},  # malformed -> skipped
    "garbage",
]


async def test_finnhub_news_no_key_makes_no_request(no_keys, mock_http):
    seen = mock_http(_ok)
    async with httpx.AsyncClient() as c:
        assert await news._finnhub(c, None) == []
        assert await news._finnhub(c, "AAPL") == []
    assert seen == []


async def test_finnhub_news_general_parsing(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")
    seen = mock_http(lambda r: httpx.Response(200, json=FH_NEWS))
    async with httpx.AsyncClient() as c:
        out = await news._finnhub(c, None)
    assert seen[0].url.path == "/api/v1/news" and seen[0].url.params["category"] == "general"
    assert seen[0].url.params["token"] == "K"
    assert [n["id"] for n in out] == ["fh1", "fh2"]
    a, b = out
    assert a["title"] == "Fed holds" and a["source"] == "Reuters" and a["publishedAt"] == 1700000500
    assert a["symbols"] == [] and len(a["summary"]) == 400 and a["imageUrl"] == "https://img.test/1.png"
    assert b["source"] == "Finnhub" and "summary" not in b and "imageUrl" not in b


async def test_finnhub_news_company_params(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")
    seen = mock_http(lambda r: httpx.Response(200, json=FH_NEWS[:1]))
    async with httpx.AsyncClient() as c:
        out = await news._finnhub(c, "AAPL")
    p = seen[0].url.params
    assert seen[0].url.path == "/api/v1/company-news" and p["symbol"] == "AAPL" and "from" in p and "to" in p
    assert out[0]["symbols"] == ["AAPL"]


@pytest.mark.parametrize("handler", [
    lambda r: httpx.Response(401, json={"error": "bad key"}),
    lambda r: httpx.Response(429),
    lambda r: httpx.Response(200, text="<html>not json"),
    lambda r: httpx.Response(200, json={"error": "dict not list"}),
    lambda r: httpx.Response(200, json=None),
    lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("slow")),
    lambda r: (_ for _ in ()).throw(httpx.ConnectError("down")),
])
async def test_finnhub_news_errors_fall_back_to_empty(no_keys, mock_http, monkeypatch, handler):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")
    mock_http(handler)
    async with httpx.AsyncClient() as c:
        assert await news._finnhub(c, None) == []
        assert await news._finnhub(c, "AAPL") == []


RSS = """<rss><channel><item><title>Rss story</title><link>https://rss.test/a</link>
<pubDate>Tue, 14 Nov 2023 22:13:20 GMT</pubDate></item></channel></rss>"""


def _news_handler(finnhub_status=200):
    def h(req: httpx.Request) -> httpx.Response:
        if req.url.host == "finnhub.io":
            if finnhub_status != 200:
                return httpx.Response(finnhub_status)
            return httpx.Response(200, json=[{"id": 9, "headline": "FH story", "url": "https://fh.test/9", "datetime": 1700000999}])
        return httpx.Response(200, text=RSS)
    return h


async def test_fetch_news_zero_key_rss_only(no_keys, mock_http):
    seen = mock_http(_news_handler())
    out = await news.fetch_news(None)
    assert [n["title"] for n in out] == ["Rss story"]
    assert all(r.url.host != "finnhub.io" for r in seen)


async def test_fetch_news_merges_finnhub_when_key_present(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")
    mock_http(_news_handler())
    out = await news.fetch_news(None)
    assert [n["title"] for n in out] == ["FH story", "Rss story"]  # sorted by recency


async def test_fetch_news_finnhub_error_falls_back_to_rss(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")
    mock_http(_news_handler(finnhub_status=500))
    out = await news.fetch_news(None)
    assert [n["title"] for n in out] == ["Rss story"]


async def test_fetch_news_per_symbol_with_finnhub_and_rss_failure(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")

    def h(req):
        if req.url.host == "finnhub.io":
            return httpx.Response(200, json=[{"id": 9, "headline": "FH AAPL", "url": "https://fh.test/9", "datetime": 5}])
        raise httpx.ConnectError("rss down")

    mock_http(h)
    out = await news.fetch_news(["AAPL"])
    assert [(n["title"], n["symbols"]) for n in out] == [("FH AAPL", ["AAPL"])]


async def test_fetch_news_everything_down_returns_empty(no_keys, mock_http):
    def h(req):
        raise httpx.ConnectError("down")

    mock_http(h)
    assert await news.fetch_news(None) == []
    assert await news.fetch_news(["AAPL"]) == []


async def test_fetch_news_dedupes_by_url_merging_symbols(no_keys, mock_http, monkeypatch):
    monkeypatch.setattr(settings, "finnhub_api_key", "K")

    def h(req):
        if req.url.host == "finnhub.io":
            return httpx.Response(200, json=[{"id": 1, "headline": "Same", "url": "https://rss.test/a", "datetime": 1}])
        return httpx.Response(200, text=RSS)

    mock_http(h)
    out = await news.fetch_news(["AAPL"])
    assert len(out) == 1 and out[0]["symbols"] == ["AAPL"]


# ---------------------------------------------------------------- EDGAR

TICKERS = {"0": {"cik_str": 320193, "ticker": "AAPL", "title": "Apple"},
           "1": {"cik_str": 1067983, "ticker": "BRK-B", "title": "Berkshire"}}


def _fact(val, end="2023-09-30", fp="FY", form="10-K", filed="2023-11-01"):
    return {"val": val, "end": end, "fp": fp, "form": form, "filed": filed}


FACTS = {"facts": {
    "us-gaap": {
        "Revenues": {"units": {"USD": [_fact(300, "2022-09-30"), _fact(400), _fact(90, "2023-12-31", "Q1", "10-Q")]}},
        "NetIncomeLoss": {"units": {"USD": [_fact(100)]}},
        "EarningsPerShareDiluted": {"units": {"USD/shares": [_fact(6.13)]}},
        "Cash": {"units": {"EUR": [_fact(1)]}},  # wrong unit / unmapped
        "CashAndCashEquivalentsAtCarryingValue": {"units": {"EUR": [_fact(1)]}},  # wrong unit -> ignored
        "GrossProfit": {"units": {"USD": [_fact(7, "2023-12-31", "Q1", "10-Q")]}},  # no annual -> falls back to all
    },
    "dei": {"EntityCommonStockSharesOutstanding": {"units": {"shares": [_fact(15_000_000)]}}},
}}


def test_extract_metrics_picks_latest_annual_and_margin():
    m = edgar.extract_metrics(FACTS)
    assert m["revenue"] == 400 and m["revenueAsOf"] == "2023-09-30"
    assert m["netIncome"] == 100 and m["netMargin"] == 0.25
    assert m["epsDiluted"] == 6.13
    assert m["sharesOutstanding"] == 15_000_000
    assert m["grossProfit"] == 7  # only quarterly data available -> fallback
    assert "cash" not in m and "totalAssets" not in m


def test_extract_metrics_empty_and_no_margin_without_revenue():
    assert edgar.extract_metrics({}) == {}
    assert edgar.extract_metrics({"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": [_fact(5)]}}}}}) == {
        "netIncome": 5, "netIncomeAsOf": "2023-09-30"}


def _edgar_handler(facts=FACTS, facts_status=200, tickers_status=200):
    def h(req):
        if req.url.host == "www.sec.gov":
            return httpx.Response(tickers_status, json=TICKERS)
        assert req.url.path.endswith("CIK0000320193.json") or req.url.path.endswith("CIK0001067983.json")
        return httpx.Response(facts_status, json=facts)
    return h


async def test_edgar_fundamentals_success_sends_user_agent_and_caches_tickers(no_keys, mock_http):
    seen = mock_http(_edgar_handler())
    m = await edgar.fundamentals("aapl")
    assert m["revenue"] == 400
    assert all(r.headers["User-Agent"] == settings.sec_user_agent for r in seen)
    n = len(seen)
    await edgar.fundamentals("AAPL")  # ticker map now cached -> only the facts call
    assert len(seen) == n + 1 and seen[-1].url.host == "data.sec.gov"


@pytest.mark.parametrize("sym", ["BRK-B", "BRK.B", "brk-b"])
async def test_edgar_share_class_symbols(no_keys, mock_http, sym):
    mock_http(_edgar_handler())
    assert (await edgar.fundamentals(sym))["revenue"] == 400


async def test_edgar_unknown_symbol_404(no_keys, mock_http):
    mock_http(_edgar_handler())
    with pytest.raises(UpstreamError) as ei:
        await edgar.fundamentals("ZZZZ")
    assert ei.value.status == 404


async def test_edgar_no_facts_404(no_keys, mock_http):
    mock_http(_edgar_handler(facts={"facts": {}}))
    with pytest.raises(UpstreamError) as ei:
        await edgar.fundamentals("AAPL")
    assert ei.value.status == 404


async def test_edgar_http_errors_propagate(no_keys, mock_http):
    mock_http(_edgar_handler(tickers_status=503))
    with pytest.raises(httpx.HTTPStatusError):
        await edgar.fundamentals("AAPL")


async def test_edgar_facts_http_error_propagates(no_keys, mock_http):
    mock_http(_edgar_handler(facts_status=500))
    with pytest.raises(httpx.HTTPStatusError):
        await edgar.fundamentals("AAPL")


def test_fundamentals_endpoint_yahoo_fail_uses_edgar(client, monkeypatch):
    from openview.providers import yahoo

    async def yfail(sym):
        raise UpstreamError("yahoo down")

    async def ok(sym):
        return {"revenue": 1}

    monkeypatch.setattr(yahoo, "profile", yfail)
    monkeypatch.setattr(edgar, "fundamentals", ok)
    j = client.get("/api/fundamentals/AAPL?refresh=1").json()
    assert j["source"] == "edgar" and j["metrics"] == {"revenue": 1} and j["stale"] is False


def test_fundamentals_endpoint_all_upstreams_fail_gives_typed_error(client, monkeypatch):
    from openview.providers import yahoo

    async def yfail(sym):
        raise UpstreamError("yahoo down")

    async def boom(sym):
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(yahoo, "profile", yfail)
    monkeypatch.setattr(edgar, "fundamentals", boom)
    r = client.get("/api/fundamentals/AAPL?refresh=1")
    assert r.status_code == 503 and "error" in r.json() and "detail" in r.json()
