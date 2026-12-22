from datetime import datetime
import httpx
import json
import espn
import main
import demo
import pytest
from fastapi.testclient import TestClient

now = datetime(2026, 12, 14, 22, tzinfo=espn.EAST)


def pool(name, team, status="FREEAGENT"):
    return dict(
        status=status,
        player=dict(
            fullName=name,
            proTeamId=team,
            eligibleSlots=[0, 1, 5, 11, 12],
            injuryStatus="ACTIVE",
            stats=[
                dict(id="102027", appliedAverage=85),
                dict(id="002027", appliedAverage=23.64),
            ],
        ),
    )


def payload():
    codes = list(demo.example()["schedule"])
    game = dict(date=now.timestamp() * 1000, id=1, homeProTeamId=1, awayProTeamId=2)
    pro = dict(
        settings=dict(
            proTeams=[
                dict(
                    id=i,
                    abbrev=c.replace("WAS", "WSH"),
                    proGamesByScoringPeriod={"56": [game]} if i <= 2 else {},
                )
                for i, c in enumerate(codes, 1)
            ]
        )
    )
    team = dict(
        id=1,
        transactionCounter=dict(matchupAcquisitionTotals={"8": 4, "9": 1}),
        roster=dict(
            entries=[
                dict(lineupSlotId=0, playerPoolEntry=pool("Starter", 1)),
                dict(lineupSlotId=13, playerPoolEntry=pool("Injured", 2)),
            ]
        ),
    )
    league = dict(
        id=espn.LEAGUE,
        seasonId=2027,
        status=dict(currentMatchupPeriod=9),
        settings=dict(
            rosterSettings=dict(
                lineupSlotCounts={**dict.fromkeys(range(7), 1), 11: 3, 12: 3, 13: 2}
            ),
            acquisitionSettings=dict(
                matchupLimitPerScoringPeriod=True, matchupAcquisitionLimit=4 / 7
            ),
            scheduleSettings=dict(matchupPeriodLength=1),
        ),
        teams=[team],
    )
    agents = dict(players=[pool("Candidate", 2), pool("Claim", 1, "WAIVERS")])
    return league, agents, pro


def test_league():
    league, agents, pro = payload()
    d = espn.normalize(league, agents, pro, now)
    main.Snapshot.model_validate(d)
    assert d["remaining"] == 3 and d["week"] == "2026-12-14"
    assert d["schedule"]["BOS"][0] == "@ATL"
    assert d["players"][0]["avg"] == 23.6 and d["players"][0]["pos"] == "PG,SG"
    assert [p["status"] for p in d["players"]] == ["OK", "IR", "OK", "WA"]
    league["teams"][0]["transactionCounter"]["matchupAcquisitionTotals"] = {"8": 4}
    assert espn.normalize(league, agents, pro, now)["remaining"] == 4
    agents["players"][1]["status"] = "ONTEAM"
    with pytest.raises(espn.SyncError):
        espn.normalize(league, agents, pro, now)


def test_reads(monkeypatch):
    league, agents, pro = payload()
    monkeypatch.setenv("ESPN_S2", "s2-test")
    monkeypatch.setenv("ESPN_SWID", "swid-test")

    def handle(req):
        assert req.method == "GET"
        if req.url.params["view"] == "proTeamSchedules_wl":
            assert "cookie" not in req.headers
            return httpx.Response(200, json=pro)
        assert req.headers["cookie"] == "espn_s2=s2-test; SWID=swid-test"
        if "kona_player_info" in str(req.url):
            assert json.loads(req.headers["x-fantasy-filter"]) == espn.FILTER
            return httpx.Response(200, json=agents)
        return httpx.Response(200, json=league)

    normal = espn.normalize
    monkeypatch.setattr(espn, "normalize", lambda *args: normal(*args, now=now))
    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        assert espn.fetch(client)["remaining"] == 3


def test_browser_import(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "root", tmp_path)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    league, agents, pro = payload()
    monkeypatch.setattr(espn, "public_schedule", lambda _: pro)
    normal = espn.normalize
    monkeypatch.setattr(espn, "normalize", lambda *args: normal(*args, now=now))
    client = TestClient(main.app)
    body = dict(league=league, agents=agents, **main.profile.model_dump())
    result = client.post("/api/espn/browser", json=body).json()
    assert (
        result["source"] == "ESPN API"
        and result["remaining"] == 3
        and "league" not in result
    )
    league["id"] = 0
    assert client.post("/api/espn/browser", json=body).status_code == 422
    assert client.get("/api/team").json() == result
    monkeypatch.delenv("ESPN_S2", raising=False)
    assert (
        client.post("/api/espn/refresh", headers={"X-StreamIQ": "refresh"}).status_code
        == 422
    )


def test_matchup_normalization():
    league, agents, pro = payload()
    league["teams"].append(
        dict(
            id=5,
            name="Other",
            transactionCounter=dict(matchupAcquisitionTotals={"9": 2}),
            roster=dict(
                entries=[dict(lineupSlotId=0, playerPoolEntry=pool("Rival", 2))]
            ),
        )
    )
    league["schedule"] = [
        dict(
            matchupPeriodId=9,
            away=dict(teamId=1, totalPointsLive=205, totalPoints=0),
            home=dict(teamId=5, totalPointsLive=262, totalPoints=0),
        )
    ]
    agents["players"][0]["player"]["stats"].append(
        dict(id="022027", appliedAverage=32, stats={"42": 4})
    )
    d = espn.normalize(league, agents, pro, now)
    main.Snapshot.model_validate(d)
    assert d["matchup"]["firstDay"] == 1
    assert d["matchup"]["firstTips"] == [now.isoformat()] + [None] * 6
    earlier = espn.normalize(league, agents, pro, now.replace(hour=21))
    assert earlier["matchup"]["firstDay"] == 0
    assert d["matchup"]["remaining"] == 2
    assert d["matchup"]["score"] == 205 and d["matchup"]["opponentScore"] == 262
    assert d["matchup"]["players"][0]["name"] == "Rival"
    assert d["players"][2]["recent"] == 32
    normal = main.calculate(
        json.dumps(d), main.Request(start=0, budget=0, flexible=[]).model_dump_json()
    )
    assert normal["opponent"][0]["points"] == 23.6
    assert normal["prior"] == normal["daily"]
    main.adjust(
        d["players"], main.Request(start=0, budget=0, flexible=[], weighted=True), d
    )
    assert d["players"][2]["avg"] == 26.1 and d["players"][0]["avg"] == 23.6
    league["schedule"] = []
    assert espn.normalize(league, agents, pro, now)["matchup"] is None


def test_budget_comparison(monkeypatch):
    data = dict(demo.example(), remaining=2, stamp="latest")
    monkeypatch.setattr(main, "store", lambda: data)
    c = TestClient(main.app)
    q = dict(start=1, budget=1, flexible=["Eli Vale"])
    rows = c.post("/api/budgets", json=q).json()
    assert len(rows) == 3 and rows[0]["gain"] == 0
    assert rows[1]["gain"] > 0 and rows[2]["marginal"] >= 0
    assert round(sum(x["marginal"] for x in rows), 1) == rows[-1]["gain"]
    assert c.post("/api/plan", json={**q, "stamp": "stale"}).status_code == 409
