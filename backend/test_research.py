from copy import deepcopy

from fastapi.testclient import TestClient

import espn
import main
from research import backtest
from test_espn import now, payload


def test_splits_and_minimal_history():
    league, agents, pro = payload()
    agents["players"][0]["player"]["stats"] = [
        dict(id="002027", appliedAverage=12, stats={"42": 10, "40": 155}),
        dict(id="022027", appliedTotal=64, stats={"42": 4, "40": 100}),
    ]
    agents["players"][1]["player"]["stats"].append(
        dict(id="022027", appliedAverage=80, stats={"42": 2})
    )
    game = dict(
        matchupPeriodId=8,
        home=dict(teamId=1, totalPoints=45, totalPointsLive=2),
        away=dict(teamId=2, pointsByScoringPeriod={"1": 16, "2": 17}),
    )
    league["schedule"] = [
        game,
        dict(game, matchupPeriodId=10),
        dict(game, matchupPeriodId=9),
        dict(game, winner="UNDECIDED"),
        dict(game, away={}),
    ]
    data = espn.normalize(league, agents, pro, now)
    main.Snapshot.model_validate(data)
    assert data["history"] == [
        dict(period=8, home=1, homePoints=45, away=2, awayPoints=33)
    ]
    p = data["players"][2]
    assert (p["mpg"], p["recentMpg"], p["recent"], p["recentGames"]) == (
        15.5,
        25,
        16,
        4,
    )
    assert data["players"][3]["recent"] is None


def test_rolling_scores_train_only_on_prior_periods():
    games = [
        dict(period=i, home=2, away=1, homePoints=20, awayPoints=x)
        for i, x in enumerate([30, 30, 30, 0, 20], 1)
    ]
    result = backtest(games[::-1], 1)
    assert result["games"] == 2
    assert result["weeks"][0]["season"]["points"] == 30
    assert result["weeks"][0]["season"]["hit"] is False
    assert result["weeks"][1]["season"]["points"] == 22.5
    assert result["weeks"][1]["lastThree"]["points"] == 20
    assert result["summary"]["season"] == dict(correct=0, picks=1, mae=8.1)
    assert backtest([], 1)["games"] == 0


def fixture(monkeypatch):
    def player(name, team, avg, owned=True, status="OK"):
        return dict(name=name, team=team, pos="PG", avg=avg, owned=owned, status=status)

    grid = dict(A=["X", "X"] + ["-"] * 5, B=["-", "-", "X", "X"] + ["-"] * 3)
    snapshot = dict(
        stamp="v1",
        remaining=1,
        schedule=grid,
        following=grid,
        players=[
            player("A", "A", 10),
            player("IR", "A", 90, status="IR"),
            dict(player("FA", "B", 20, False), recent=30),
            player("WA", "B", 80, False, "WA"),
        ],
        matchup=dict(firstDay=1, players=[dict(player("B", "B", 20), recent=30)]),
    )
    monkeypatch.setattr(main, "store", lambda: deepcopy(snapshot))
    return TestClient(main.app), snapshot


def test_windows_match_optimizer_and_ignore_waivers(monkeypatch):
    c, s = fixture(monkeypatch)
    q = dict(stamp="v1", start=0, weighted=True, drop="A", picks=["FA", "WA", "IR"])
    rows = c.post("/api/windows", json=q).json()
    assert list(rows) == ["FA"]
    assert rows["FA"]["day"] == 2 and rows["FA"]["net"] == 46
    forced = dict(stamp="v1", start=0, budget=1, flexible=["A"], weighted=True)
    plans = [
        c.post(
            "/api/plan", json=dict(forced, forced=dict(day=d, drop="A", pick="FA"))
        ).json()
        for d in range(7)
    ]
    assert rows["FA"]["net"] == max(r["net"] for r in plans)
    assert all(
        rows["FA"][k] == plans[2][k]
        for k in ["added", "lost", "extra", "missed", "gain", "loss"]
    )
    assert c.post("/api/windows", json=dict(q, drop="IR")).status_code == 422
    s["remaining"] = 0
    assert c.post("/api/windows", json=q).status_code == 422


def test_trade_only_after_effective_date_and_absences_follow_players(monkeypatch):
    c, s = fixture(monkeypatch)
    q = dict(
        stamp="v1",
        start=0,
        day=8,
        send=["A"],
        receive=["B"],
        weighted=True,
        availability={"B": {"absent": [9]}},
    )
    r = c.post("/api/trade", json=q).json()
    assert r["yours"]["weeks"][0]["net"] == 0
    assert r["yours"]["total"]["net"] == 13
    assert r["theirs"]["total"]["net"] == -13
    assert r["yours"]["total"]["loss"] == 10
    assert r["yours"]["changes"] == [
        dict(day=8, added=[], lost=["A"], net=-10),
        dict(day=10, added=["B"], lost=[], net=23),
    ]
    assert c.post("/api/trade", json=dict(q, stamp="old")).status_code == 409
    for bad in [
        dict(send=["A", "A"]),
        dict(send=["IR"]),
        dict(receive=["FA"]),
        dict(day=1, start=2),
        dict(send=[]),
    ]:
        assert c.post("/api/trade", json={**q, **bad}).status_code == 422
    s.pop("following")
    assert c.post("/api/trade", json=q).status_code == 422
    assert len(c.post("/api/trade", json=dict(q, day=1)).json()["yours"]["weeks"]) == 1
    s.pop("matchup")
    assert c.post("/api/trade", json=q).status_code == 422


def test_congested_trade_counts_displaced_starters(monkeypatch):
    c, s = fixture(monkeypatch)
    # Only four center slots including utility. A high-scoring arrival
    # replaces the weakest center even when outgoing A has no game.
    s["players"] += [
        dict(s["players"][0], pos="C", team="B", name=str(i), avg=i)
        for i in range(1, 5)
    ]
    s["matchup"]["players"][0]["pos"] = "C"
    q = dict(stamp="v1", start=0, day=2, send=["A"], receive=["B"])
    r = c.post("/api/trade", json=q).json()["yours"]
    assert r["weeks"][0]["added"] == 2
    assert r["weeks"][0]["missed"] == r["weeks"][0]["extra"] == 2
    assert r["changes"][0]["lost"] == ["1"]


def test_window_matches_best_sequence_when_extra_starts_break_a_tie(monkeypatch):
    client, snapshot = fixture(monkeypatch)
    snapshot["players"][0]["avg"] = 40
    snapshot["schedule"].update(A=["-", "X"] + ["-"] * 5, B=["X"] * 3 + ["-"] * 4)
    # Monday and Wednesday both gain 20. Monday gains two starts, Wednesday one.
    window = client.post(
        "/api/windows", json=dict(stamp="v1", start=0, drop="A", picks=["FA"])
    ).json()["FA"]
    plan = client.post("/api/plan", json=dict(start=0, budget=1, flexible=["A"])).json()
    assert window["day"] == 0 and plan["plan"][0]["picks"] == ["FA"]
    for row in (window, plan):
        assert row["net"] == 20 and row["extra"] - row["missed"] == 2
