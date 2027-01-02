"""The benchmark's rules must match the solver's, or its comparison means nothing."""

import sys
from pathlib import Path

import pytest
from engine import solve

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmarks"))
import strategies


@pytest.mark.parametrize("seed", range(5))
def test_benchmark_and_solver_agree_on_the_rules(seed):
    data = strategies.league(seed)
    week = strategies.Week(data)
    hold = solve(data, 0, 0, [])
    held = sum(week.players[n]["avg"] for d in hold for n in d["starts"])
    assert week.value(week.hold()) == pytest.approx(held)
    for games in data["schedule"].values():
        assert 2 <= sum(g != "-" for g in games) <= 5
    for name in ("average", "volume", "greedy"):
        spots = getattr(week, name)()
        moves = [move for spot in spots for move in spot[1:]]
        assert len(moves) <= strategies.BUDGET
        assert len({n for _, n in moves}) == len(moves)
    scores = strategies.run((seed, 0))
    assert scores["optimizer"] >= max(scores.values()) - 1e-6
    assert scores["hold"] == pytest.approx(held)
