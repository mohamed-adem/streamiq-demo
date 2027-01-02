"""Compare the optimizer with simpler pickup strategies in made-up leagues.

Run from the repository root:
    .venv/bin/python benchmarks/strategies.py --leagues 500

Every strategy starts from the same roster, may drop the same two players, has the
same four pickups and gets the best possible daily lineup for the roster it builds.
Only the choice and timing of pickups differ. The leagues are fictional, so this
measures planning quality, not how well projections predict real games.
"""

import argparse
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from multiprocessing import get_context
from pathlib import Path
from random import Random

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ["STREAMIQ_DEMO"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

import numpy as np
from scipy.optimize import linear_sum_assignment

from demo import POSITIONS, TEAMS
from engine import SLOTS, eligible, solve

DAYS, BUDGET, POOL = 7, 4, 60
LINEUP = [s for s in SLOTS for _ in range(3 if s == "UTIL" else 1)]
NAMES = {
    "hold": "No pickups",
    "average": "Best available average",
    "volume": "Most projected points left",
    "greedy": "Best single swap, repeated",
    "optimizer": "StreamIQ optimizer",
}


def week_schedule(rng):
    """Busy and quiet days, with every team playing two to five games like an NBA week."""
    while True:
        counts = [2 * rng.randint(3, 14) for _ in range(DAYS)]
        if not 100 <= sum(counts) <= 110:
            continue
        grid = {t: ["-"] * DAYS for t in TEAMS}
        games = dict.fromkeys(TEAMS, 0)
        for day, count in enumerate(counts):
            # Teams with fewer games so far are likelier to play next.
            order = sorted(TEAMS, key=lambda t: games[t] + rng.uniform(0, 2))
            playing = rng.sample(order[:count], count)
            for home, away in zip(playing[::2], playing[1::2]):
                grid[home][day], grid[away][day] = away, "@" + home
            for team in playing:
                games[team] += 1
        if 2 <= min(games.values()) and max(games.values()) <= 5:
            return grid


def league(seed):
    """A 13-player roster, 60 free agents and one week of games."""
    rng = Random(seed)
    grid = week_schedule(rng)

    def player(name, low, high, owned):
        return dict(
            name=name,
            team=rng.choice(TEAMS),
            pos=rng.choice(POSITIONS),
            avg=round(rng.uniform(low, high), 1),
            status="OK",
            owned=owned,
        )

    players = [player(f"Roster {i}", 16, 42, True) for i in range(13)]
    players += [player(f"Free {i}", 10, 26, False) for i in range(POOL)]
    return dict(players=players, schedule=grid)


class Week:
    """Values pickup plans, where each droppable roster spot is a list of (day, player)."""

    def __init__(self, data):
        self.data = data
        self.players = {p["name"]: p for p in data["players"]}
        owned = sorted((p for p in data["players"] if p["owned"]), key=lambda p: p["avg"])
        self.flexible = [p["name"] for p in owned[:2]]
        self.core = tuple(p["name"] for p in owned[2:])
        self.free = [p["name"] for p in data["players"] if not p["owned"]]
        self.lineup = lru_cache(None)(self._lineup)

    def plays(self, name, day):
        return self.data["schedule"][self.players[name]["team"]][day] != "-"

    def left(self, name, day):
        games = sum(self.plays(name, d) for d in range(day, DAYS))
        return games * self.players[name]["avg"]

    def _lineup(self, streamers, day):
        names = [n for n in self.core + streamers if self.plays(n, day)]
        if not names:
            return 0.0, ()
        scores = np.array(
            [
                [self.players[n]["avg"] * eligible(self.players[n]["pos"], s) for s in LINEUP]
                for n in names
            ]
        )
        rows, cols = linear_sum_assignment(scores, maximize=True)
        used = [(names[r], scores[r, c]) for r, c in zip(rows, cols) if scores[r, c] > 0]
        return float(sum(v for _, v in used)), tuple(n for n, _ in used)

    def starters(self, spots):
        for day in range(DAYS):
            now = tuple(
                sorted([n for d, n in spot if d <= day][-1] for spot in spots)
            )
            yield self.lineup(now, day)

    def value(self, spots):
        return sum(points for points, _ in self.starters(spots))

    def hold(self):
        return [[(0, n)] for n in self.flexible]

    def average(self):
        """Swap in the highest season averages on day one, ignoring the schedule."""
        spots = self.hold()
        best = sorted(self.free, key=lambda n: -self.players[n]["avg"])
        for spot in spots:
            if self.players[best[0]]["avg"] > self.players[spot[-1][1]]["avg"]:
                spot.append((0, best.pop(0)))
        return spots

    def volume(self):
        """Each day, stream whoever has the most projected points left this week."""
        spots, unused, moves = self.hold(), list(self.free), 0
        for day in range(DAYS):
            for spot in sorted(spots, key=lambda s: self.left(s[-1][1], day)):
                best = max(unused, key=lambda n: self.left(n, day))
                if moves < BUDGET and self.left(best, day) > self.left(spot[-1][1], day):
                    spot.append((day, best))
                    unused.remove(best)
                    moves += 1
        return spots

    def greedy(self):
        """Repeatedly make the one swap that adds the most points to real lineups."""
        spots, total = self.hold(), self.value(self.hold())
        for _ in range(BUDGET):
            taken = {n for spot in spots for _, n in spot}
            best = None
            for i, spot in enumerate(spots):
                # Keep each spot in date order. A player stays for at least one day.
                first = spot[-1][0] + (len(spot) > 1)
                for day in range(first, DAYS):
                    for name in self.free:
                        if name in taken or not self.left(name, day):
                            continue
                        option = list(spots)
                        option[i] = spot + [(day, name)]
                        value = self.value(option)
                        if value > total + 1e-6:
                            best, total = option, value
            if best is None:
                break
            spots = best
        return spots


def run(job):
    seed, error = job
    truth = league(seed)
    real = {p["name"]: p["avg"] for p in truth["players"]}
    rng = Random(f"error:{seed}")
    shown = dict(
        truth,
        players=[
            dict(p, avg=max(0.1, round(p["avg"] * (1 + rng.gauss(0, error)), 1)))
            for p in truth["players"]
        ],
    )
    week = Week(shown)
    starts = {
        name: [n for _, day in week.starters(getattr(week, name)()) for n in day]
        for name in ("hold", "average", "volume", "greedy")
    }
    plan = solve(shown, 0, BUDGET, week.flexible)
    starts["optimizer"] = [n for day in plan for n in day["starts"]]
    return {name: sum(real[n] for n in names) for name, names in starts.items()}


def summarize(rows, rng):
    best = np.array([r["optimizer"] for r in rows])
    hold = np.array([r["hold"] for r in rows])
    picks = rng.integers(0, len(rows), (4000, len(rows)))
    out = {}
    for name in NAMES:
        score = np.array([r[name] for r in rows])
        lead = best - score
        out[name] = dict(
            points=round(float(score.mean()), 1),
            gainOverHoldingPct=round(float(100 * (score.mean() / hold.mean() - 1)), 1),
            optimizerLead=round(float(lead.mean()), 1),
            optimizerLead95=np.round(
                np.quantile(lead[picks].mean(axis=1), [0.025, 0.975]), 1
            ).tolist(),
            optimizerWins=int((lead > 0.05).sum()),
            ties=int((abs(lead) <= 0.05).sum()),
            optimizerLosses=int((lead < -0.05).sum()),
        )
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--leagues", type=int, default=500)
    parser.add_argument("--json", type=Path, help="also write the results here")
    args = parser.parse_args()
    report = dict(leagues=args.leagues, pickups=BUDGET, freeAgents=POOL, results={})
    count = max(1, (os.cpu_count() or 2) // 2)
    with ProcessPoolExecutor(count, get_context("spawn")) as workers:
        for error in (0, 0.2):
            jobs = [(seed, error) for seed in range(args.leagues)]
            rows = list(workers.map(run, jobs, chunksize=5))
            result = summarize(rows, np.random.default_rng(0))
            report["results"][f"{error:.0%} projection error"] = result
            print(f"\n{args.leagues} leagues, {error:.0%} projection error")
            for name, r in result.items():
                print(
                    f"{NAMES[name]:28}{r['points']:9}{r['gainOverHoldingPct']:+7}%"
                    f"  lead {r['optimizerLead']:5} {r['optimizerLead95']}"
                    f"  W/T/L {r['optimizerWins']}/{r['ties']}/{r['optimizerLosses']}"
                )
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
