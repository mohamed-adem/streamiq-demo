"""Public demo compute limits and forecast reuse."""

from threading import BoundedSemaphore
from unittest.mock import Mock

from fastapi.testclient import TestClient

import demo
import forecast
import main


def test_repeat_plan_reuses_simulation_until_inputs_or_score_change(monkeypatch):
    snapshot = dict(demo.example(), stamp=None)
    monkeypatch.setattr(main, "store", lambda: snapshot)
    simulate = Mock(wraps=forecast.simulate)
    monkeypatch.setattr(forecast, "simulate", simulate)
    main.plan_with_odds.cache_clear()
    client = TestClient(main.app)
    query = dict(start=1, budget=4, flexible=["Eli Vale", "Noah Cross"])
    first = client.post("/api/plan", json=query).json()
    assert first["total"] == 1476.5
    assert sum(len(day["starts"]) for day in first["daily"]) == 49
    assert first == client.post("/api/plan", json=query).json()
    assert simulate.call_count == 1

    hold = client.post("/api/plan", json=dict(query, budget=0)).json()
    assert hold["total"] == 1329
    assert sum(len(day["starts"]) for day in hold["daily"]) == 43
    assert simulate.call_count == 2

    snapshot["matchup"]["score"] += 100
    updated = client.post("/api/plan", json=query).json()
    assert updated["odds"] != first["odds"]
    assert simulate.call_count == 3


def test_busy_solver_leaves_team_available_and_releases_capacity(monkeypatch):
    slots = BoundedSemaphore(1)
    monkeypatch.setattr(main, "compute_slots", slots)
    monkeypatch.setattr(main, "QUEUE_SECONDS", 0)
    monkeypatch.setattr(main, "profile", None)
    client = TestClient(main.app)
    query = dict(start=1, budget=0, flexible=[])
    with slots:
        for path, body in [
            ("plan", query),
            ("budgets", query),
            ("models", query),
            ("outlook", dict(query, nextBudget=1)),
            ("windows", dict(start=1, drop="Eli Vale", picks=["Cole Reed"])),
            ("trade", dict(start=1, day=1, send=["Eli Vale"], receive=["Dev Reed"])),
        ]:
            response = client.post("/api/" + path, json=body)
            assert response.status_code == 503
            assert response.headers["Retry-After"] == "2"
        assert client.get("/api/team").json()["demo"]
    stale = client.post("/api/plan", json=dict(query, stamp="stale"))
    assert stale.status_code == 409
    assert client.post("/api/plan", json=query).is_success
    assert client.post("/api/plan", json=query).is_success


def test_oversized_planner_inputs_are_not_cached():
    client = TestClient(main.app)
    query = dict(start=1, budget=0, flexible=[])
    for fields in [
        {"flexible": ["Eli Vale"] * 14},
        {"exclude": ["Cole Reed"] * 151},
        {"availability": {"x" * 81: {"absent": [1]}}},
    ]:
        assert client.post("/api/plan", json=query | fields).status_code == 422


def test_oversized_scenarios_are_rejected():
    client = TestClient(main.app)
    windows = dict(start=1, drop="Eli Vale", picks=["Cole Reed"])
    trade = dict(start=1, day=1, send=["Eli Vale"], receive=["Dev Reed"])
    absent = {f"Player {n}": {"absent": [1]} for n in range(167)}
    for path, body in [
        ("windows", windows | {"picks": ["x" * 81]}),
        ("windows", windows | {"availability": absent}),
        ("trade", trade | {"send": ["x" * 81]}),
        ("trade", trade | {"availability": absent}),
    ]:
        response = client.post("/api/" + path, json=body)
        assert response.status_code == 422
        assert isinstance(response.json()["detail"], list)
