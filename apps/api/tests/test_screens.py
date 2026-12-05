"""Saved screener screens CRUD."""


def test_screens_crud_and_duplicate(client):
    assert client.get("/api/screens").json() == {"screens": []}
    a = client.post("/api/screens", json={"name": "  Cheap  growth ", "query": "?pe=lt:20&sector=Tech"}).json()
    assert a["name"] == "Cheap growth" and a["query"] == "pe=lt:20&sector=Tech" and isinstance(a["id"], int) and isinstance(a["createdAt"], int)
    b = client.post("/api/screens", json={"name": "Dividend", "query": "yield=gt:3"}).json()
    assert [s["name"] for s in client.get("/api/screens").json()["screens"]] == ["Cheap growth", "Dividend"]
    r = client.post("/api/screens", json={"name": "Cheap growth", "query": "x=1"})
    assert r.status_code == 409 and r.json()["error"] == "duplicate_name" and "Cheap growth" in r.json()["detail"]
    assert client.delete(f"/api/screens/{a['id']}").json() == {"ok": True}
    assert client.delete(f"/api/screens/{a['id']}").status_code == 404
    assert [s["id"] for s in client.get("/api/screens").json()["screens"]] == [b["id"]]
    # the name is free again
    assert client.post("/api/screens", json={"name": "Cheap growth", "query": ""}).status_code == 200


def test_screens_validation(client):
    assert client.post("/api/screens", json={"name": "   ", "query": ""}).status_code == 400
    assert client.post("/api/screens", json={"name": "x" * 61, "query": ""}).status_code == 400
    assert client.post("/api/screens", json={"query": "a=1"}).status_code == 422
