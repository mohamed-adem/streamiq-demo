from copy import deepcopy
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

import espn
import main
import projections
import tracking
from test_research import fixture


def test_trend_separates_role_and_scoring_and_limits_small_samples():
    p = dict(avg=20, mpg=20, recent=30, recentMpg=30, recentGames=4)
    trend = projections.estimate(p)
    assert (
        trend["minutes"] == 25 and trend["expectedMinutes"] == 25 and trend["rate"] == 1
    )
    assert trend["recent"] == 23
    assert projections.estimate(dict(p, recentMpg=20))["minutes"] == 22
    assert projections.estimate(dict(p, recent=100, recentMpg=45))["minutes"] == 25
    assert projections.estimate(dict(p, recent=0, recentMpg=6))["minutes"] == 15
    for extra in [
        dict(recentGames=2),
        dict(mpg=0),
        dict(recentMpg=None),
        dict(recent=None),
    ]:
        simple = projections.estimate(dict(p, **extra))
        assert simple["minutes"] == 20 and simple["reason"]


def test_same_model_in_all_optimizations(monkeypatch):
    client, s = fixture(monkeypatch)
    s["players"][2].update(mpg=20, recentMpg=30, recentGames=4)
    s["opponentAdjustments"] = {"X": {"change": 0.04}}
    q = dict(stamp="v1", start=0, model="minutes")
    req = dict(**q, flexible=["A"], budget=1)

    def post(path, params):
        response = client.post("/api/" + path, json=params)
        assert response.is_success
        return response.json()

    result = post("plan", req)
    assert result["gain"] == result["net"] == 52
    assert result["daily"][2]["points"] == 26
    assert result["base"] == 20.8
    assert post("budgets", req)[1]["gain"] == 52
    assert post("windows", dict(**q, drop="A", picks=["FA"]))["FA"]["net"] == 52
    assert post("outlook", dict(**req, nextBudget=0))["joint"][1]["points"] == 52
    assert [r["net"] for r in post("models", req)] == [40, 46, 52]
    trades = post("trade", dict(**q, send=["A"], receive=["B"], day=2))
    assert trades["yours"]["weeks"][0]["net"] == 41.6
    assert client.post("/api/plan", json=dict(req, model="other")).status_code == 422
    assert client.post("/api/models", json=dict(req, stamp="stale")).status_code == 409
    assert post("plan", dict(req, model=None, weighted=True))["net"] == 46


def test_minutes_limit_never_activates_a_player(monkeypatch):
    c, s = fixture(monkeypatch)
    s["players"][0].update(mpg=20, status="O")
    q = dict(stamp="v1", start=0, model="minutes", budget=0, flexible=[])

    def run(case, model="minutes"):
        return c.post("/api/plan", json=dict(q, availability={"A": case}, model=model))

    assert run(dict(minuteLimit=10)).json()["total"] == 0
    assert run(dict(minuteLimit=10, returns=1)).json()["total"] == 5
    assert run(dict(minuteLimit=10, returns=1, absent=[1])).json()["total"] == 0
    assert run(dict(minuteLimit=10, returns=1), "season").json()["total"] == 10
    assert run(dict(minuteLimit=49)).status_code == 422


def history():
    start = datetime(2026, 12, 14, 10, tzinfo=espn.EAST)
    result = {}
    for i in range(4):
        t = start + timedelta(days=i)
        roster = [
            dict(
                name=str(j),
                espnId=j,
                seasonGames=10 + i,
                seasonTotal=200 + i * 40,
                avg=20,
                team="ATL",
            )
            for j in range(1, 5)
        ]
        for p in roster:
            p["estimates"] = projections.estimate(p)
        result[t.date().isoformat()] = dict(
            stamp=t.isoformat(),
            week="2026-12-14",
            schedule={"ATL": ["@BOS"] * 7},
            players=roster,
        )
    return result


def test_opponent_adjustment_needs_distinct_games_and_ignores_missing_days():
    samples = history()
    assert projections.factors(samples) == {
        "BOS": dict(change=0.05, samples=12, days=3)
    }
    missed = deepcopy(samples)
    del missed["2026-12-15"]
    assert projections.factors(missed) == {}
    samples["2026-12-17"]["players"][0]["seasonGames"] -= 1
    assert projections.factors(samples) == {}


def test_matched_accuracy_uses_frozen_values_and_excludes_absences():
    samples = history()
    s = samples["2026-12-14"]
    s["opponentAdjustments"] = {"BOS": {"change": 0.05}}
    s["players"][0]["avg"] = 999
    second = samples["2026-12-15"]
    second["players"][1]["seasonGames"] -= 1
    observed = {day: tracking.totals(snap) for day, snap in samples.items()}
    rows = [(dict(kind="daily", date=s["week"]), s)]
    scores = tracking.accuracy(rows, observed)
    assert [x["count"] for x in scores] == [3, 3, 3]
    assert [x["error"] for x in scores] == [20, 20, 19]
    assert scores[-1]["bias"] == -19
    assert tracking.accuracy([], observed) == []


def test_per_game_values_drive_odds_and_starts(monkeypatch):
    c, s = fixture(monkeypatch)
    s["matchup"].update(score=0, opponentScore=0, firstDay=0)
    s["opponentAdjustments"] = {"X": {"change": -0.05}}
    import forecast

    values = []
    monkeypatch.setattr(
        forecast,
        "simulate",
        lambda result, players, lead: values.extend(
            projections.points(p, 0 if p["team"] == "A" else 2)
            for p in players
            if p["owned"] and p["status"] != "IR"
        ),
    )
    q = dict(start=0, model="minutes", budget=0, flexible=[])
    out = c.post("/api/plan", json=q).json()
    assert values == [9.5, 19]
    assert out["total"] == 19 and out["opponent"][2]["points"] == 19
