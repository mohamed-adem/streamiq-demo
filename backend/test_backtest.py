"""Run the season replay on a made-up league."""

import json
import sys
from pathlib import Path
from random import Random

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmarks"))
import backtest


def made_up_season():
    """Four seven-day weeks, 12 NBA teams, two fantasy teams and 110 players."""
    rng = Random(3)
    clubs, days = range(1, 13), range(1, 29)
    calendar = {d: rng.sample(clubs, 2 * rng.randint(2, 5)) for d in days}
    players = []
    for i in range(110):
        club, level = clubs[i % 12], rng.uniform(10, 40)
        # Each row is [day, points, minutes, NBA team]. No minutes means did not play.
        games = [
            [d, round(level * rng.uniform(0.4, 1.6), 1), 30, club]
            if rng.random() < 0.85
            else [d, None, None, club]
            for d in days
            if club in calendar[d]
        ]
        slots = [[0], [1], [2], [3], [4], [0, 1], [3, 4]][i % 7]
        players.append(dict(id=i, slots=slots, games=games))
    # Each roster entry is [player, lineup slot]. Slot 13 is IR.
    teams = {
        str(t): [[i, 13 if i % 50 == 13 else 0] for i in range(50 * t - 50, 50 * t - 36)]
        for t in (1, 2)
    }
    return dict(
        settings=dict(limit=3),
        players=players,
        # Each game is [id, date, home, away, counts].
        nba=[
            dict(id=c, games={str(d): [[d, 0, c, c, True]] for d in days if c in calendar[d]})
            for c in clubs
        ],
        matchups=[
            dict(
                period=w + 1,
                winner="HOME",
                sides=[
                    dict(team=t, days={str(7 * w + k): 100 for k in range(1, 8)})
                    for t in (1, 2)
                ],
            )
            for w in range(4)
        ],
        rosters={str(d): teams for d in days},
    )


@pytest.fixture(scope="module")
def season():
    return backtest.Season(made_up_season())


def test_view_uses_only_earlier_games_and_open_players(season):
    assert season.weeks == {3: 15, 4: 22}
    data = season.view(1, 15, 2)
    owned = {int(p["name"]) for p in data["players"] if p["owned"]}
    free = {int(p["name"]) for p in data["players"] if not p["owned"]}
    assert owned == set(range(13))
    assert free and not free & (set(range(14)) | set(range(50, 64)))
    for p in data["players"]:
        past = [v for d, v in season.played[int(p["name"])].items() if d < 15]
        assert p["avg"] == pytest.approx(sum(past) / len(past), abs=0.01)


def test_future_scores_never_change_a_plan(season):
    for period, start in season.weeks.items():
        changed = backtest.Season(made_up_season(), scramble_from=start)
        assert changed.played != season.played
        for team in (1, 2):
            a = backtest.plans(season, team, start, 2)[1]
            b = backtest.plans(changed, team, start, 2)[1]
            for name in a:
                assert a[name]["rosters"] == b[name]["rosters"]


def test_plans_follow_the_league_rules(season):
    week, plans = backtest.plans(season, 1, 15, 2)
    for plan in plans.values():
        before = set(week.core) | set(week.flexible)
        moves = 0
        for roster in plan["rosters"]:
            assert len(roster) == 13 and set(week.core) <= roster
            moves += len(roster - before)
            before = roster
        assert moves == plan["moves"] <= 3
    best = plans["optimizer"]["projected"]
    assert best >= max(p["projected"] for p in plans.values()) - 1e-3


def test_daily_score_uses_projections_to_choose_and_real_points_to_score(season):
    week, _ = backtest.plans(season, 1, 15, 2)
    centers = [n for n, p in week.players.items() if p["pos"] == "C"]
    day = next(d for d in range(15, 29) if any(d in season.played[int(n)] for n in centers))
    ready = [n for n in centers if day in season.played[int(n)]]
    # A center fits C and three UTIL slots, so only the best four averages start.
    chosen = sorted(ready, key=lambda n: -week.players[n]["avg"])[:4]
    expected = sum(season.played[int(n)][day] for n in chosen)
    assert backtest.daily(season, week, set(centers), day) == pytest.approx(expected)


def test_command_replays_every_team_and_saves_a_summary(tmp_path, monkeypatch):
    source, saved = tmp_path / "season.json", tmp_path / "summary.json"
    source.write_text(json.dumps(made_up_season()))
    args = ["backtest.py", str(source), "--workers", "1", "--json", str(saved)]
    monkeypatch.setattr(sys, "argv", args)
    backtest.main()
    report = json.loads(saved.read_text())
    assert (report["teamWeeks"], report["weeks"]) == (4, 2)
    assert report["strategies"]["optimizer"]["optimizerLeadPct"] == 0
