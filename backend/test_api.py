import main
import demo
from fastapi.testclient import TestClient

client = TestClient(main.app)


def test_api(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "root", tmp_path)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert client.post(
        "/api/sync", json=dict(demo.example(), **main.profile.model_dump())
    ).is_success
    assert client.get("/api/team").json()["stamp"]
    q = dict(
        start=1,
        flexible=["Eli Vale"],
        budget=1,
        forced=dict(day=3, drop="Eli Vale", pick="Cole Reed"),
    )
    r = client.post("/api/plan", json=q).json()
    assert r["plan"][2]["picks"] == ["Cole Reed"] and r["plan"][1]["picks"] == []
    assert client.post("/api/plan", json=dict(q, budget=5)).status_code == 422
    assert (
        client.post("/api/sync", json=dict(demo.example(), schedule={})).status_code
        == 422
    )
