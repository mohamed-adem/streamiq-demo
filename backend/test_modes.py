"""End-to-end boundaries for a clone with and without a local profile."""

import pytest
from fastapi.testclient import TestClient

import espn
import main
import demo
import settings
from test_espn import payload, now


def test_default_demo_is_read_only_and_can_recalculate(monkeypatch, tmp_path):
    target = main.profile.model_dump()
    monkeypatch.setattr(main, "profile", None)
    monkeypatch.setenv("ESPN_S2", "unused")
    monkeypatch.setenv("ESPN_SWID", "unused")
    client = TestClient(main.app)
    data = client.get("/api/team").json()
    assert data["demo"] and not data["personal"] and data["stamp"] is None
    assert all("espnId" not in player for player in data["players"])
    assert not client.get("/api/espn/status").json()["configured"]
    assert client.get("/api/tracking").json()["entries"] == []
    request = dict(start=1, budget=4, flexible=["Eli Vale", "Noah Cross"])
    plan = client.post("/api/plan", json=request).json()
    assert plan["net"] > 0 and plan["moves"] <= 4
    assert plan["odds"]["trials"] == 20000
    assert client.post("/api/outlook", json=dict(request, nextBudget=4)).is_success
    assert (
        client.post("/api/sync", json=dict(demo.example(), **target)).status_code == 403
    )
    assert (
        client.post("/api/espn/refresh", headers={"X-StreamIQ": "refresh"}).status_code
        == 403
    )
    assert (
        client.post(
            "/api/espn/browser", json=dict(target, league={}, agents={})
        ).status_code
        == 403
    )
    assert client.post("/api/tracking", json=request).status_code == 403
    assert (
        client.post(
            "/api/daily",
            headers={"X-StreamIQ": "daily"},
            json=dict(target, league={}, agents={}, pro={}, captured=now.isoformat()),
        ).status_code
        == 403
    )
    assert client.get("/api/team").json() == data
    assert not list(tmp_path.glob("*.db"))


def test_personal_import_uses_selected_team_and_isolated_history(monkeypatch):
    profile = settings.Profile(leagueId=654321, season=2027, teamId=6)
    monkeypatch.setattr(main, "profile", profile)
    monkeypatch.setattr(espn, "LEAGUE", profile.leagueId)
    monkeypatch.setattr(espn, "TEAM", profile.teamId)
    league, agents, pro = payload()
    league["teams"][0].update(id=6, name="West Park")
    monkeypatch.setattr(espn, "public_schedule", lambda _: pro)
    normalize = espn.normalize
    monkeypatch.setattr(espn, "normalize", lambda *args: normalize(*args, now=now))
    client = TestClient(main.app)
    assert client.get("/api/team").json()["demo"]
    body = dict(league=league, agents=agents, **profile.model_dump())
    assert (
        client.post("/api/espn/browser", json=dict(body, teamId=1)).status_code == 422
    )
    result = client.post("/api/espn/browser", json=body).json()
    assert result["teamName"] == "West Park" and not result["demo"]
    assert result["personal"] and result["stamp"]
    monkeypatch.setattr(main, "profile", profile.model_copy(update={"teamId": 7}))
    assert client.get("/api/team").json()["demo"]
    monkeypatch.setattr(main, "profile", None)
    assert client.get("/api/team").json()["demo"]


def test_profile_validation(tmp_path, monkeypatch):
    path = tmp_path / "personal.json"
    monkeypatch.delenv("STREAMIQ_DEMO")
    assert settings.load(path) is None
    path.write_text('{"season":2027,"leagueId":654321,"teamId":3}')
    assert settings.load(path).teamId == 3
    monkeypatch.setenv("STREAMIQ_DEMO", "1")
    assert settings.load(path) is None
    monkeypatch.delenv("STREAMIQ_DEMO")
    path.write_text('{"season":2027,"leagueId":"bad","teamId":3}')
    with pytest.raises(SystemExit):
        settings.load(path)
