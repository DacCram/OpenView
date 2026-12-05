"""Polymarket v4: compute maths, slug/URL parsing, FOMC mapping, routes (mocked Gamma) and pins CRUD."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest

from openview.providers import polymarket_compute as pm


def mk(strike: float, p: float, v: float | None = 100.0, ch: float | None = -0.01) -> dict:
    return {"id": f"m{strike}", "groupItemTitle": f"Above ${strike:.2f}", "outcomePrices": f'["{p}", "{1 - p}"]',
            "volume24hr": v, "oneDayPriceChange": ch, "closed": False}


def event(slug: str, markets: list[dict], end: str = "2027-01-01T04:59:00Z", title: str = "T") -> dict:
    return {"id": "1", "slug": slug, "title": title, "endDate": end, "volume": 1234.5, "volume24hr": 99.0, "markets": markets}


# ---------------------------------------------------------------- pure maths
def test_enforce_monotone_pools_violations():
    assert pm.enforce_monotone([0.9, 0.5, 0.6, 0.2]) == [0.9, 0.55, 0.55, 0.2]
    assert pm.enforce_monotone([0.9, 0.5, 0.1]) == [0.9, 0.5, 0.1]
    assert pm.enforce_monotone([]) == []
    out = pm.enforce_monotone([0.2, 0.5, 0.9])
    assert all(a >= b for a, b in zip(out, out[1:]))
    assert sum(out) == pytest.approx(1.6)  # mass preserved


def test_distribution_sums_to_one_with_open_tails():
    strikes, probs = [10.0, 11.0, 12.0], [0.9, 0.5, 0.1]
    d = pm.distribution(strikes, probs)
    assert d[0] == {"lo": None, "hi": 10.0, "prob": pytest.approx(0.1)}
    assert d[-1] == {"lo": 12.0, "hi": None, "prob": pytest.approx(0.1)}
    assert [b["prob"] for b in d[1:-1]] == [pytest.approx(0.4), pytest.approx(0.4)]
    assert sum(b["prob"] for b in d) == pytest.approx(1.0)


def test_implied_price_and_median():
    strikes, probs = [10.0, 11.0, 12.0], [0.9, 0.5, 0.1]
    d = pm.distribution(strikes, probs)
    # tails at 9.5 and 12.5, mids 10.5 / 11.5: 0.1*9.5 + 0.4*10.5 + 0.4*11.5 + 0.1*12.5
    assert pm.implied_price(d, strikes) == pytest.approx(0.95 + 4.2 + 4.6 + 1.25)
    assert pm.implied_median(strikes, probs) == pytest.approx(11.0)
    # linear interpolation between strikes
    assert pm.implied_median([10.0, 11.0], [0.7, 0.3]) == pytest.approx(10.5)
    assert pm.implied_median([10.0, 11.0], [0.4, 0.1]) is None  # never above 0.5
    assert pm.implied_median([10.0, 11.0], [0.9, 0.8]) is None  # never crosses
    assert pm.implied_price(pm.distribution([10.0], [0.5]), [10.0]) is None  # need a step


def test_ladder_from_markets_sorted_monotone_and_nullable():
    ladder = pm.ladder_from_markets([mk(11.0, 0.4), mk(10.0, 0.3), mk(12.0, 0.1, v=None, ch=None), {"groupItemTitle": "Other"}])
    assert [r["strike"] for r in ladder] == [10.0, 11.0, 12.0]
    assert [r["probAbove"] for r in ladder] == [0.35, 0.35, 0.1]  # 0.3<0.4 pooled
    assert ladder[2]["change24h"] is None and ladder[2]["volume24h"] is None
    a = pm.analyse_ladder(ladder)
    assert sum(b["prob"] for b in a["distribution"]) == pytest.approx(1.0, abs=1e-4)
    assert a["impliedPrice"] and a["impliedMedian"] is None  # P(above) never reaches 0.5 inside this ladder


def test_parse_strike_variants():
    assert pm.parse_strike({"groupItemTitle": "Above $11.50"}) == 11.5
    assert pm.parse_strike({"question": "Will the average Ornn B300 rental price in December 2026 be above $14.50?"}) == 14.5
    assert pm.parse_strike({"slug": "b300-average-rental-price-in-december-2026-above-14pt50"}) == 14.5
    assert pm.parse_strike({"groupItemTitle": "Above $1,200"}) == 1200.0
    assert pm.parse_strike({"groupItemTitle": "No change"}) is None


# ---------------------------------------------------------------- slugs / URLs
def test_compute_slug_roundtrip():
    assert pm.compute_slug("B300", "2026-12") == "b300-average-rental-price-in-december-2026"
    assert pm.parse_compute_slug("h100-average-rental-price-in-march-2027") == ("H100", "2027-03")
    assert pm.parse_compute_slug("fed-decision-in-december") is None
    with pytest.raises(ValueError):
        pm.compute_slug("X1", "2026-12")
    with pytest.raises(ValueError):
        pm.compute_slug("B300", "2026-13")


@pytest.mark.parametrize("url,slug", [
    ("https://polymarket.com/event/fed-decision-in-march-2027", "fed-decision-in-march-2027"),
    ("https://polymarket.com/event/fed-decision-in-march-2027/will-x?tid=1", "fed-decision-in-march-2027"),
    ("polymarket.com/event/abc-def", "abc-def"),
    ("https://polymarket.com/tech/compute/b300/dec-2026", "b300-average-rental-price-in-december-2026"),
    ("https://www.polymarket.com/tech/compute/H100/mar-2027/", "h100-average-rental-price-in-march-2027"),
    ("https://polymarket.com/tech/compute/b200/september-2027", "b200-average-rental-price-in-september-2027"),
    ("some-bare-slug", "some-bare-slug"),
])
def test_slug_from_url(url, slug):
    assert pm.slug_from_url(url) == slug


@pytest.mark.parametrize("bad", ["", "https://evil.com/event/x", "https://polymarket.com/", "https://polymarket.com/tech/compute/zz/dec-2026",
                                 "bad slug!"])
def test_slug_from_url_rejects(bad):
    with pytest.raises(ValueError):
        pm.slug_from_url(bad)


# ---------------------------------------------------------------- FOMC
def test_fomc_key_mapping():
    assert [pm.fomc_key(t) for t in ["50+ bps decrease", "25 bps decrease", "No change", "25 bps increase", "50+ bps increase", "Nonsense"]] == [
        "cut50", "cut25", "hold", "hike25", "hike50", None]


def fomc_markets() -> list[dict]:
    rows = [("50+ bps decrease", 0.0005), ("25 bps decrease", 0.0015), ("No change", 0.0155), ("25 bps increase", 0.9655), ("50+ bps increase", 0.018)]
    return [{"id": str(i), "groupItemTitle": t, "outcomePrices": f'["{p}", "{1 - p}"]', "volume24hr": 10.0 * i, "oneDayPriceChange": None if i == 0 else 0.01}
            for i, (t, p) in enumerate(rows)]


def test_fomc_outcomes_order_and_labels():
    out = pm.fomc_outcomes(list(reversed(fomc_markets())))
    assert [o["key"] for o in out] == ["cut50", "cut25", "hold", "hike25", "hike50"]
    assert [o["label"] for o in out] == ["Cut 50+ bps", "Cut 25 bps", "No change", "Hike 25 bps", "Hike 50+ bps"]
    assert out[3]["probability"] == pytest.approx(0.9655) and out[0]["change24h"] is None


def test_pick_fomc_event_next_not_ended():
    t = int(datetime(2026, 12, 4, tzinfo=timezone.utc).timestamp())
    evs = [
        {"slug": "fed-decision-in-january", "endDate": "2026-01-28T00:00:00Z", "closed": True},  # stale
        {"slug": "fed-decision-in-january-20260729233815502", "endDate": "2027-01-28T04:59:00Z"},
        {"slug": "fed-decision-in-december-20260729232808632", "endDate": "2026-12-10T04:59:00Z"},
        {"slug": "fed-decision-in-old", "endDate": "2026-10-29T03:59:00Z", "closed": False},  # ended but not flagged closed
        {"slug": "how-many-dissent-at-the-december-fed-meeting", "endDate": "2026-12-10T04:59:00Z"},
    ]
    assert pm.pick_fomc_event(evs, t)["slug"] == "fed-decision-in-december-20260729232808632"
    assert pm.pick_fomc_event(evs[:1], t) is None


def test_meeting_date_is_et_calendar_day():
    end = pm.to_ts("2026-12-10T04:59:00Z")  # 23:59 ET on Dec 9
    assert datetime.fromtimestamp(pm.meeting_date(end), timezone.utc).date().isoformat() == "2026-12-09"
    assert pm.meeting_date(None) is None


# ---------------------------------------------------------------- routes with mocked Gamma
@pytest.fixture
def gamma(monkeypatch):
    calls: list[tuple[str, dict]] = []
    far = "2030-01-01T04:59:00Z"
    events = {
        "b300-average-rental-price-in-december-2026": event("b300-average-rental-price-in-december-2026", [
            mk(10.0, 0.8), mk(11.0, 0.5), mk(12.0, 0.1)], title="B300 average rental price in December 2026?"),
        "b300-average-rental-price-in-march-2027": event("b300-average-rental-price-in-march-2027", [mk(9.0, 0.9), mk(10.0, 0.6), mk(11.0, 0.2)]),
        "fed-decision-in-december-20260729232808632": event("fed-decision-in-december-20260729232808632", fomc_markets(), end=far, title="Fed Decision in December?"),
        "will-x": event("will-x", [{"id": "1", "question": "Will X?", "outcomePrices": '["0.3","0.7"]', "volume24hr": 5}], title="Will X?"),
    }

    async def get_json(path, params=None):
        calls.append((path, dict(params or {})))
        if path == "/events":
            ev = events.get(params["slug"])
            return [ev] if ev else []
        if path == "/markets":
            return []
        if path == "/public-search":
            q = params["q"]
            if "rental" in q:
                return {"events": [{"slug": s, "closed": False} for s in events if "rental" in s], "pagination": {"hasMore": False}}
            if "fed decision" in q:
                return {"events": [{"slug": "fed-decision-in-december-20260729232808632", "endDate": far, "closed": False},
                                   {"slug": "fed-decision-in-january", "endDate": "2026-01-28T00:00:00Z", "closed": True}], "pagination": {}}
            return {"events": [{"slug": "will-x", "title": "Will X?", "endDate": far, "volume": 1, "image": "i.png", "closed": False}]}
        raise AssertionError(path)

    monkeypatch.setattr(pm, "get_json", get_json)
    return calls


def test_compute_route(client, gamma):
    j = client.get("/api/polymarket/compute").json()
    assert j["chip"] == "B300" and j["month"] == "2026-12" and j["unit"] == "$/GPU-hr"
    assert j["slug"] == "b300-average-rental-price-in-december-2026" and j["url"].endswith("/event/" + j["slug"])
    assert j["impliedMedian"] == pytest.approx(11.0) and 10.0 < j["impliedPrice"] < 12.0
    assert [r["strike"] for r in j["ladder"]] == [10.0, 11.0, 12.0]
    assert sum(b["prob"] for b in j["distribution"]) == pytest.approx(1.0, abs=1e-3)
    assert j["available"] == {"B300": ["2026-12", "2027-03"]}
    assert [c["month"] for c in j["curve"]] == ["2026-12", "2027-03"]
    assert j["curve"][1]["impliedMedian"] == pytest.approx(10.25)
    assert j["source"] == "polymarket" and j["stale"] is False and j["asOf"].endswith("Z") and j["session"] == "regular"
    assert isinstance(j["endDate"], int) and j["volume"] == 1234.5
    n = len(gamma)
    client.get("/api/polymarket/compute")
    assert len(gamma) == n  # cached


def test_compute_route_validation_and_missing(client, gamma):
    assert client.get("/api/polymarket/compute?chip=Z9").status_code == 400
    assert client.get("/api/polymarket/compute?month=2026-13").status_code == 400
    r = client.get("/api/polymarket/compute?chip=H100&month=2030-01")
    assert r.status_code == 404 and r.json()["error"] == "not_found"


def test_fomc_route(client, gamma):
    j = client.get("/api/polymarket/fomc").json()
    assert j["slug"].startswith("fed-decision-in-december") and len(j["outcomes"]) == 5
    assert {o["key"]: o["probability"] for o in j["outcomes"]}["hike25"] == pytest.approx(0.9655)
    assert j["source"] == "polymarket" and isinstance(j["meetingDate"], int)


def test_event_route_by_url_slug_and_search(client, gamma):
    j = client.get("/api/polymarket/event", params={"url": "https://polymarket.com/tech/compute/b300/dec-2026"}).json()
    assert j["slug"] == "b300-average-rental-price-in-december-2026" and j["kind"] == "multi" and len(j["markets"]) == 3
    j = client.get("/api/polymarket/event?slug=will-x").json()
    assert j["kind"] == "binary" and j["markets"][0]["probability"] == pytest.approx(0.3) and j["markets"][0]["label"] == "Will X?"
    assert client.get("/api/polymarket/event").status_code == 400
    assert client.get("/api/polymarket/event", params={"url": "https://evil.com/event/x"}).status_code == 400
    s = client.get("/api/polymarket/search?q=will x").json()
    assert s["results"][0]["slug"] == "will-x" and s["results"][0]["image"] == "i.png"
    assert client.get("/api/polymarket/search?q=").json()["results"] == []


async def test_warm_never_raises(monkeypatch):
    async def boom(path, params=None):
        raise RuntimeError("down")

    monkeypatch.setattr(pm, "get_json", boom)
    await pm.warm()


# ---------------------------------------------------------------- pins
def test_pins_seed_once_and_crud(client):
    pins = client.get("/api/polymarket/pins").json()["pins"]
    assert [(p["kind"], p["config"]) for p in pins] == [("compute", {"chip": "B300", "month": "2026-12"}), ("fomc", {})]
    assert [p["position"] for p in pins] == [0, 1]
    for p in pins:
        client.delete(f"/api/polymarket/pins/{p['id']}")
    assert client.get("/api/polymarket/pins").json()["pins"] == []  # not re-seeded after the user cleared them

    a = client.post("/api/polymarket/pins", json={"kind": "compute", "config": {"chip": "h100", "month": "2027-03"}}).json()
    assert a["config"] == {"chip": "H100", "month": "2027-03"} and a["position"] == 0
    b = client.post("/api/polymarket/pins", json={"kind": "event", "ref": "https://polymarket.com/event/will-x/yes"}).json()
    assert b["ref"] == "will-x" and b["position"] == 1
    assert client.post("/api/polymarket/pins", json={"kind": "event"}).status_code == 400
    assert client.post("/api/polymarket/pins", json={"kind": "compute", "config": {"chip": "ZZ"}}).status_code == 400
    assert client.post("/api/polymarket/pins", json={"kind": "bogus"}).status_code == 422

    p = client.patch(f"/api/polymarket/pins/{a['id']}", json={"config": {"chip": "B200", "month": "2027-06"}}).json()
    assert p["config"]["chip"] == "B200"
    assert client.patch("/api/polymarket/pins/999", json={"position": 1}).status_code == 404
    assert client.delete("/api/polymarket/pins/999").status_code == 404


def test_pins_reorder(client):
    ids = [p["id"] for p in client.get("/api/polymarket/pins").json()["pins"]]
    c = client.post("/api/polymarket/pins", json={"kind": "event", "ref": "will-x"}).json()["id"]
    r = client.put("/api/polymarket/pins/order", json={"ids": [c, ids[1], 12345]}).json()["pins"]
    assert [p["id"] for p in r] == [c, ids[1], ids[0]]  # unknown ignored, unlisted keep relative order at the end
    assert [p["position"] for p in r] == [0, 1, 2]
    assert [p["id"] for p in client.get("/api/polymarket/pins").json()["pins"]] == [c, ids[1], ids[0]]
