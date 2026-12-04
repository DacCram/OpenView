from __future__ import annotations

from openview.db import DEFAULT_WATCHLIST, Database, get_db
from openview.routers import watchlists as wl


def _lists(client):
    return client.get("/api/watchlists").json()["lists"]


def test_seeded_lists(client):
    lists = _lists(client)
    assert [x["name"] for x in lists] == ["Core", "AI & Semis", "Macro & Rates"]
    assert [x["position"] for x in lists] == [0, 1, 2]
    assert lists[0]["symbols"] == DEFAULT_WATCHLIST
    assert lists[1]["symbols"] == ["NVDA", "AMD", "TSM", "AVGO", "ASML", "SMCI", "MU", "ARM"]
    assert "DX-Y.NYB" in lists[2]["symbols"] and "^TNX" in lists[2]["symbols"]
    assert set(lists[0]) == {"id", "name", "symbols", "position"}


def test_core_seeded_from_existing_legacy_rows(tmp_path):
    """A pre-v3 database (legacy table filled, no watchlists table) migrates `Core` from the legacy rows, once."""
    import sqlite3
    p = str(tmp_path / "old.db")
    con = sqlite3.connect(p)
    con.executescript("CREATE TABLE watchlist(symbol TEXT PRIMARY KEY, position INTEGER NOT NULL);"
                      "INSERT INTO watchlist VALUES('ZZZ',0),('AAA',1);"
                      "CREATE TABLE prefs(key TEXT PRIMARY KEY, json TEXT NOT NULL); PRAGMA user_version=2;")
    con.close()
    db = Database(p)
    rows = db.query("SELECT name,symbols FROM watchlists ORDER BY position")
    assert rows[0]["name"] == "Core" and rows[0]["symbols"] == '["ZZZ", "AAA"]'
    db.close()
    db = Database(p)  # idempotent: re-open does not reseed / duplicate
    assert db.query("SELECT COUNT(*) c FROM watchlists")[0]["c"] == 3
    db.close()


def test_create_normalises_and_validates(client):
    r = client.post("/api/watchlists", json={"name": "  Banks  ", "symbols": ["jpm", "JPM", " bac ", "brk-b"]})
    assert r.status_code == 200
    d = r.json()
    assert d["name"] == "Banks" and d["symbols"] == ["JPM", "BAC", "BRK-B"] and d["position"] == 3
    assert client.post("/api/watchlists", json={"name": "x", "symbols": ["a b"]}).status_code == 400
    assert client.post("/api/watchlists", json={"name": "x", "symbols": ["<script>"]}).status_code == 400
    assert client.post("/api/watchlists", json={"name": "  "}).status_code == 400
    assert client.post("/api/watchlists", json={"name": "y" * 41}).status_code == 400
    r = client.post("/api/watchlists", json={"name": "Empty"})
    assert r.status_code == 200 and r.json()["symbols"] == []


def test_name_unique_and_max_lists(client):
    assert client.post("/api/watchlists", json={"name": "core"}).status_code == 409  # case-insensitive
    for i in range(9):
        assert client.post("/api/watchlists", json={"name": f"L{i}"}).status_code == 200
    r = client.post("/api/watchlists", json={"name": "overflow"})
    assert r.status_code == 409 and r.json()["error"] == "http_error"
    lid = _lists(client)[1]["id"]
    assert client.patch(f"/api/watchlists/{lid}", json={"name": "Core"}).status_code == 409
    assert client.patch(f"/api/watchlists/{lid}", json={"name": "AI & Semis"}).status_code == 200  # own name ok


def test_max_symbols(client):
    ok = [f"S{i}" for i in range(100)]
    assert client.post("/api/watchlists", json={"name": "big", "symbols": ok}).status_code == 200
    assert client.post("/api/watchlists", json={"name": "bigger", "symbols": ok + ["X"]}).status_code == 400


def test_patch_symbols_name_position(client):
    ids = [x["id"] for x in _lists(client)]
    r = client.patch(f"/api/watchlists/{ids[1]}", json={"symbols": ["nvda", "nvda", "amd"], "name": "Chips"})
    assert r.json()["symbols"] == ["NVDA", "AMD"] and r.json()["name"] == "Chips"
    client.patch(f"/api/watchlists/{ids[2]}", json={"position": 0})
    assert [x["id"] for x in _lists(client)] == [ids[2], ids[0], ids[1]]
    assert [x["position"] for x in _lists(client)] == [0, 1, 2]
    assert client.patch("/api/watchlists/9999", json={"name": "q"}).status_code == 404
    assert client.patch(f"/api/watchlists/{ids[0]}", json={"symbols": ["bad sym"]}).status_code == 400


def test_delete_and_last_list_protected(client):
    ids = [x["id"] for x in _lists(client)]
    assert client.delete(f"/api/watchlists/{ids[0]}").json() == {"ok": True}
    assert [x["position"] for x in _lists(client)] == [0, 1]
    assert client.delete(f"/api/watchlists/{ids[1]}").status_code == 200
    r = client.delete(f"/api/watchlists/{ids[2]}")
    assert r.status_code == 409
    assert len(_lists(client)) == 1
    assert client.delete("/api/watchlists/9999").status_code == 404


def test_legacy_maps_to_first_list_and_mirrors(client):
    assert client.get("/api/watchlist").json()["symbols"] == DEFAULT_WATCHLIST
    assert client.put("/api/watchlist", json={"symbols": ["tsla", "AAPL", "tsla"]}).json() == {"symbols": ["TSLA", "AAPL"]}
    assert _lists(client)[0]["symbols"] == ["TSLA", "AAPL"]
    assert client.put("/api/watchlist", json={"symbols": ["bad symbol!"]}).status_code == 400
    # legacy table (read directly by news/alerts/ws code) mirrors the first list
    rows = get_db().query("SELECT symbol FROM watchlist ORDER BY position")
    assert [r["symbol"] for r in rows] == ["TSLA", "AAPL"]
    # reorder: another list becomes first -> legacy view follows
    ids = [x["id"] for x in _lists(client)]
    client.patch(f"/api/watchlists/{ids[1]}", json={"position": 0})
    assert client.get("/api/watchlist").json()["symbols"][0] == "NVDA"
    assert [r["symbol"] for r in get_db().query("SELECT symbol FROM watchlist ORDER BY position")][0] == "NVDA"
    # patch the first list's symbols -> legacy mirrors too
    client.patch(f"/api/watchlists/{ids[1]}", json={"symbols": ["MSFT"]})
    assert client.get("/api/watchlist").json()["symbols"] == ["MSFT"]


async def test_all_watchlist_symbols_union(client):
    syms = await wl.all_watchlist_symbols()
    assert syms[: len(DEFAULT_WATCHLIST)] == DEFAULT_WATCHLIST
    assert "ASML" in syms and "^TNX" in syms
    assert len(syms) == len(set(syms))
