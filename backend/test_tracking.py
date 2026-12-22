from datetime import datetime, timedelta
import json

import pytest
from fastapi.testclient import TestClient

import main
import tracking
from test_espn import payload, now


@pytest.fixture
def client(monkeypatch, tmp_path):
    class TestClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(days=2)).astimezone(tz)

    monkeypatch.setattr(main, "datetime", TestClock)
    monkeypatch.setattr(main, "root", tmp_path)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    return TestClient(main.app)


def capture(c, at, games=0):
    league, agents, pro = payload()
    starter = league["teams"][0]["roster"]["entries"][0]["playerPoolEntry"]["player"]
    player = agents["players"][0]["player"]
    for n, p, total, avg in [
        (1, starter, 200 + games * 13, 20),
        (2, player, 300 + games * 35, 30),
    ]:
        p["id"] = n
        p["stats"] = [
            dict(
                id="002027",
                appliedAverage=avg,
                appliedTotal=total,
                stats={"42": 10 + games},
            ),
            dict(id="022027", appliedAverage=avg + n * 5, stats={"42": 4}),
        ]
    return c.post(
        "/api/daily",
        json=dict(
            **main.profile.model_dump(),
            captured=at.isoformat(),
            league=league,
            agents=agents,
            pro=pro
        ),
        headers={"x-streamiq": "daily"},
    )


def test_snapshot_delivery_is_idempotent_and_scores_later(client):
    at = now.replace(hour=9)
    assert capture(client, at).json() == dict(saved=True, duplicate=False)
    assert capture(client, at + timedelta(hours=1)).json()["duplicate"]
    assert main.store()["players"][0]["espnId"] == 1
    assert main.store()["players"][0]["seasonTotal"] == 200
    status = client.get("/api/tracking").json()
    assert status["stats"] == [] and len(status["entries"]) == 1
    p, q, minutes = status["entries"][0]["plans"]
    assert minutes["model"] == "Minutes trend" and minutes["projection"]["net"] == 10
    assert p["projection"]["net"] == 10 and q["projection"]["net"] == 11.5
    assert p["moves"][0]["picks"] == ["Candidate"] and p["actual"] is None
    assert p["query"]["flexible"] == ["Starter"]
    with main.database() as (db, _):
        old = json.loads(db.execute("SELECT record FROM tracking").fetchone()[0])
    assert old["plans"][0]["lineups"][0]["starts"].keys() == {"Candidate"}
    assert old["plans"][0]["baseline"][0]["starts"].keys() == {"Starter"}
    assert capture(client, at + timedelta(days=1), 1).is_success
    graded = client.get("/api/tracking").json()
    graded_plan = graded["entries"][-1]["plans"][0]
    assert graded_plan["actual"] == dict(gain=35, loss=13, net=22)
    assert graded_plan["projection"] == p["projection"]
    assert graded["stats"][0] == dict(
        model="Season", count=1, positive=1, average=22, error=12
    )


def test_delayed_delivery_never_overwrites_fresher_data(client):
    newer = now.replace(hour=9) + timedelta(days=1)
    assert capture(client, newer).is_success
    latest = main.store()
    assert capture(client, now.replace(hour=9)).is_success
    assert main.store() == latest
    assert (
        client.post(
            "/api/daily",
            json=dict(
                **main.profile.model_dump(),
                captured=now.isoformat(),
                league={},
                agents={},
                pro={}
            ),
        ).status_code
        == 422
    )
    assert capture(client, now.replace(tzinfo=None)).status_code == 422


def test_incomplete_games_stay_ungraded():
    plan = dict(changes=[dict(day="2026-12-31", espnId=123, direction="in")])
    for value in [None, (12, 220), (9, 88), (10, 101)]:
        observed = {"2026-12-31": {123: (10, 100)}, "2027-01-01": {123: value}}
        assert tracking.grade(plan, observed)["actual"] is None
    observed["2027-01-01"][123] = (10, 100)
    assert tracking.grade(plan, observed)["actual"]["net"] == 0
    assert tracking.grade(dict(changes=[]), observed)["actual"] is None


def test_manual_saves_validate_start_and_query(client, monkeypatch):
    at = now.replace(hour=9)
    capture(client, at)

    class TestClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return at.astimezone(tz)

    monkeypatch.setattr(main, "datetime", TestClock)
    req = dict(
        stamp=main.store()["stamp"],
        start=0,
        budget=1,
        flexible=["Starter"],
        forced=dict(day=0, drop="Starter", pick="Candidate"),
    )
    assert (
        client.post("/api/tracking", json=dict(req, stamp="stale")).status_code == 409
    )
    assert client.post("/api/tracking", json=req).json() == dict(
        saved=True, duplicate=False
    )
    assert client.post("/api/tracking", json=req).json()["duplicate"]
    at = now.replace(hour=23)
    assert client.post("/api/tracking", json=req).status_code == 422
    assert len(client.get("/api/tracking").json()["entries"]) == 2


def test_no_grading_with_partial_scores():
    s = dict(
        week="2026-12-14",
        stamp=now.isoformat(),
        players=[dict(espnId=1, seasonGames=3, seasonTotal=58)],
        matchup=dict(firstDay=1),
    )
    assert tracking.totals(s) == {}
    assert tracking.first_day(s, now) == 1
    assert tracking.first_day(s, now + timedelta(days=7)) == 7


def test_legacy_plan_uses_unambiguous_player_ids():
    s = dict(
        week="2026-12-14",
        stamp=now.replace(hour=9).isoformat(),
        players=[
            dict(name="Old entry", team="GS", espnId=321, seasonGames=3, seasonTotal=58)
        ],
    )
    plan = dict(
        changes=[
            dict(
                day=s["week"], name="Old entry", team="GS", espnId=None, direction="in"
            )
        ]
    )
    seen = {s["week"]: tracking.totals(s), "2026-12-15": {321: (4, 84)}}
    assert tracking.grade(plan, seen)["actual"]["net"] == 26
    s["players"].append(dict(s["players"][0], espnId=456))
    seen[s["week"]] = tracking.totals(s)
    assert tracking.grade(plan, seen)["actual"] is None
