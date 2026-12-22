from copy import deepcopy
from fastapi.testclient import TestClient
import main
import demo
from engine import solve
from forecast import simulate


def setup(monkeypatch):
    snapshot = deepcopy(demo.example())
    snapshot["following"] = deepcopy(snapshot["schedule"])
    roster = [dict(snapshot["players"][0], name="Rival", status="O")]
    # The opponent returns on Friday.
    assert snapshot["schedule"][roster[0]["team"]][4] != "-"
    snapshot["matchup"] = dict(
        name="Opponent",
        remaining=3,
        firstDay=1,
        score=10,
        opponentScore=25,
        players=roster,
    )
    monkeypatch.setattr(main, "store", lambda: snapshot)
    return TestClient(main.app), snapshot


def test_injury_and_return(monkeypatch):
    client, snapshot = setup(monkeypatch)
    request = dict(start=1, budget=0, flexible=[])
    before = client.post("/api/plan", json=request).json()
    assert "Evan Ridge" in before["daily"][0]["starts"]
    after = client.post(
        "/api/plan",
        json=dict(
            request,
            availability={
                "Evan Ridge": {"absent": [1]},
                "Rival": {"returns": 4},
            },
        ),
    ).json()
    assert after["base"] == round(before["base"] - 42, 1)
    assert (
        not after["opponent"][1]["starts"] and "Rival" in after["opponent"][3]["starts"]
    )
    assert "Evan Ridge" not in after["daily"][0]["starts"]
    assert after["odds"]["trials"] == 20000
    assert "odds" not in client.post("/api/plan", json=dict(request, start=2)).json()
    assert (
        client.post(
            "/api/plan", json=dict(request, availability={"Rival": {"absent": [14]}})
        ).status_code
        == 422
    )
    assert before == client.post("/api/plan", json=request).json()


def test_replacement_under_congestion():
    players = [
        dict(
            demo.example()["players"][0],
            name=str(i),
            avg=i + 1,
            pos="C",
            absent=[0] if i == 4 else [],
        )
        for i in range(5)
    ]
    data = dict(demo.example(), players=players)
    starts = solve(data, 0, 0, [])[0]["starts"]
    assert set(starts) == {"0", "1", "2", "3"}


def test_odds_reproducible():
    event = lambda n: [dict(day=0, starts={n: "C"})]
    plan = dict(prior=event("A"), daily=event("A"), opponent=event("B"))
    players = [dict(name=n, avg=30) for n in "AB"]
    out = simulate(plan, players, 0)
    assert out == simulate(plan, players, 0)
    assert len(out["scenarios"]) == 12
    assert all(t["baseline"] == t["plan"] for t in out["scenarios"])
    assert 48 < out["scenarios"][0]["plan"]["win"] < 52
    assert out["scenarios"][1]["plan"]["win"] < out["scenarios"][0]["plan"]["win"]


def test_joint_optimization(monkeypatch):
    client, snapshot = setup(monkeypatch)
    snapshot.pop("matchup")
    snapshot["players"] = [
        dict(demo.example()["players"][0], name=t, team=t, owned=t == "A", avg=v)
        for t, v in zip("ABC", [10, 20, 16])
    ]
    snapshot["schedule"] = {
        "A": ["-"] * 7,
        "B": ["-"] * 6 + ["X"],
        "C": ["-"] * 6 + ["X"],
    }
    snapshot["following"] = {"A": ["-"] * 7, "B": ["-"] * 7, "C": ["X"] + ["-"] * 6}
    req = dict(start=6, flexible=["A"], budget=1, nextBudget=0)
    out = client.post("/api/outlook", json=req).json()
    assert out["joint"][0]["moves"][0]["picks"] == ["C"]
    assert out["separate"][0]["moves"][0]["picks"] == ["B"]
    assert out["delta"] == 12
    for cap in [0, 1]:
        r = client.post("/api/outlook", json=dict(req, budget=cap, nextBudget=1)).json()
        assert len(r["joint"][0]["moves"]) <= cap
        assert r["joint"][1]["moves"][0]["day"] == 7
        assert r["delta"] == 0
    assert client.post("/api/outlook", json=dict(req, nextBudget=5)).status_code == 422
    snapshot.pop("following")
    assert client.post("/api/outlook", json=req).status_code == 422


def test_odds_hold_baseline_constant_across_moves():
    def event(n):
        return [dict(day=2, starts={n: "SF"})]

    inputs = dict(prior=event("A"), daily=event("A"), opponent=event("B"))
    players = [dict(name=n, avg=31) for n in "ABC"]
    initial = simulate(inputs, players, 18)
    changed = simulate(dict(inputs, daily=event("C")), players, 18)
    for a, b in zip(initial["scenarios"], changed["scenarios"]):
        assert a["baseline"] == b["baseline"]
