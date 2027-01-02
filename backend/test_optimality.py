"""Compare the solver with every legal plan in small, crowded leagues.

The enumeration shares no code with the solver except the slot names.
"""

import os
from functools import lru_cache
from random import Random

import pytest
from engine import SLOTS, solve

CASES = int(os.getenv("STREAMIQ_OPTIMALITY_CASES", "60"))
FITS = {
    "PG": {"PG", "G", "UTIL"},
    "SG": {"SG", "G", "UTIL"},
    "SF": {"SF", "F", "UTIL"},
    "PF": {"PF", "F", "UTIL"},
    "C": {"C", "UTIL"},
}


def league(seed):
    """Few positions and small whole-number scores make full benches and ties common."""
    rng = Random(seed)
    # Days 5 to 8 cross a Sunday, so weekly pickup limits reset on day 7.
    start, days = rng.choice([(0, 4), (5, 9)])
    positions = rng.choice([["C"], ["C", "PF,C"], ["PG", "SF", "C", "PG,SG"]])
    schedule = {
        t: ["X" if rng.random() < 0.6 else "-" for _ in range(days)] for t in "ABCDEF"
    }

    def player(name, owned):
        return dict(
            name=name,
            team=rng.choice("ABCDEF"),
            pos=rng.choice(positions),
            avg=rng.randint(1, 6),
            status="OK",
            owned=owned,
        )

    players = [player(f"Owned {i}", True) for i in range(rng.randint(2, 7))]
    players += [player(f"Free {i}", False) for i in range(rng.randint(2, 4))]
    flexible = [p["name"] for p in players[: rng.randint(1, 2)]]
    budgets = (rng.randint(0, 2), rng.randint(0, 2) if days > 7 else 0)
    return dict(players=players, schedule=schedule), start, flexible, budgets


def best_plan(data, start, flexible, budgets):
    """Return (points, starts, -pickups, -days held by pickups) for the best plan."""
    players = {p["name"]: p for p in data["players"]}
    free = [n for n, p in players.items() if not p["owned"]]
    core = [n for n, p in players.items() if p["owned"] and n not in flexible]
    end = len(data["schedule"]["A"])

    @lru_cache(None)
    def day_value(roster, day):
        playing = [n for n in roster if data["schedule"][players[n]["team"]][day] != "-"]

        @lru_cache(None)
        def fill(i, open_slots):
            if i == len(playing):
                return 0, 0
            best = fill(i + 1, open_slots)
            p = players[playing[i]]
            fits = set().union(*(FITS[x] for x in p["pos"].split(",")))
            for s, count in enumerate(open_slots):
                if count and SLOTS[s] in fits:
                    rest = open_slots[:s] + (count - 1,) + open_slots[s + 1 :]
                    points, starts = fill(i + 1, rest)
                    best = max(best, (points + p["avg"], starts + 1))
            return best

        return fill(0, tuple(3 if s == "UTIL" else 1 for s in SLOTS))

    def search(day, spots, used, left):
        if day == end:
            return 0, 0, 0, 0
        best = None
        week = day // 7

        # Decide each flexible spot in turn: keep its player or add an unused one.
        def choose(i, now, used, left, adds):
            nonlocal best
            if i == len(now):
                points, starts = day_value(frozenset(core + list(now)), day)
                rest = search(day + 1, now, used, left)
                total = (
                    points + rest[0],
                    starts + rest[1],
                    rest[2] - adds,
                    rest[3] - adds * (end - 1 - day),
                )
                best = total if best is None else max(best, total)
                return
            choose(i + 1, now, used, left, adds)
            if left[week]:
                fewer = tuple(x - (w == week) for w, x in enumerate(left))
                for n in free:
                    if n not in used:
                        swapped = now[:i] + (n,) + now[i + 1 :]
                        choose(i + 1, swapped, used | {n}, fewer, adds + 1)

        choose(0, spots, used, left, 0)
        return best

    return search(start, tuple(flexible), frozenset(), tuple(budgets))


def check_legal(data, start, flexible, budgets, plan):
    players = {p["name"]: p for p in data["players"]}
    roster = {n for n, p in players.items() if p["owned"]}
    seen, used = set(roster), [0, 0]
    for day in plan:
        picks, drops = set(day["picks"]), set(day["drops"])
        assert len(picks) == len(drops) and drops <= roster and not picks & seen
        assert all(not players[n]["owned"] or n in flexible for n in drops)
        roster = roster - drops | picks
        seen |= picks
        used[day["day"] // 7] += len(picks)
        slots = list(day["starts"].values())
        assert set(day["starts"]) <= roster
        for name, slot in day["starts"].items():
            p = players[name]
            assert data["schedule"][p["team"]][day["day"]] != "-"
            assert any(slot in FITS[x] for x in p["pos"].split(","))
        assert all(slots.count(s) <= (3 if s == "UTIL" else 1) for s in SLOTS)
    assert used[0] <= budgets[0] and used[1] <= budgets[1]


@pytest.mark.parametrize("seed", range(CASES))
def test_solver_matches_every_legal_plan(seed):
    data, start, flexible, budgets = league(seed)
    plan = solve(data, start, budgets[0], flexible, next_budget=budgets[1])
    check_legal(data, start, flexible, budgets, plan)
    players = {p["name"]: p for p in data["players"]}
    end = start + len(plan)
    found = (
        sum(players[n]["avg"] for d in plan for n in d["starts"]),
        sum(len(d["starts"]) for d in plan),
        -sum(len(d["picks"]) for d in plan),
        -sum(len(d["picks"]) * (end - 1 - d["day"]) for d in plan),
    )
    assert found == best_plan(data, start, flexible, budgets)
