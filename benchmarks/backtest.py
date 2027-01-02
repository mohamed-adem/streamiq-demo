"""Replay finished fantasy weeks with each pickup strategy and score real games.

    .venv/bin/python benchmarks/backtest.py season.json --json summary.json

Season files hold private league data, so none is included. test_backtest.py shows the
format with a made-up season. The rules were fixed before the first run:

- Plans are made on the first morning of a seven-day matchup, from earlier games only.
- The projection is the season average so far. Free agents need three games.
- A player is out for the week after missing the team's last two games, or on an IR slot.
- The pool is the 100 best healthy free agents. The two lowest healthy averages may drop.
- Every day, each strategy starts its best projected lineup among players who really
  played, then gets their real points.
- The first two weeks only build averages. Two-week matchups are left out.
- Other teams' pickups during the week are ignored. The final NBA schedule is used.
"""

import argparse
import json
import os
import sys

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from multiprocessing import get_context
from pathlib import Path
import numpy as np
import strategies as S
from scipy.optimize import linear_sum_assignment

from engine import solve
POS = ["PG", "SG", "SF", "PF", "C"]
IR = 13


class Season:
    def __init__(self, d, scramble_from=None):
        self.d, self.limit = d, d["settings"]["limit"]
        if self.limit < 1:  # ESPN stores this season's limit as pickups per day
            self.limit = round(self.limit * 7)
        self.sched = {t["id"]: {int(k) for k, v in t["games"].items() if any(g[4] for g in v)}
                      for t in d["nba"] if t["id"]}
        self.info, self.played, self.team = {}, {}, {}
        rng = np.random.default_rng(1)
        for p in d["players"]:
            pos = ",".join(s for i, s in enumerate(POS) if i in p["slots"])
            if not pos:
                continue
            self.info[p["id"]] = pos
            games = sorted(p["games"], key=lambda g: g[0])
            if scramble_from:
                games = [g if g[0] < scramble_from else
                         [g[0], float(rng.uniform(0, 80)), 30 if rng.random() < .5 else None, g[3]] for g in games]
            self.played[p["id"]] = {g[0]: g[1] or 0 for g in games if g[2]}
            self.team[p["id"]] = [(g[0], g[3]) for g in games]
        days = {}
        for m in d["matchups"]:
            for x in m["sides"]:
                days.setdefault(m["period"], set()).update(map(int, x["days"]))
        self.weeks = {k: min(v) for k, v in days.items()
                      if k >= 3 and len(v) == 7 and max(v) - min(v) == 6
                      and any(m["period"] == k and m["winner"] != "UNDECIDED" for m in d["matchups"])}
        self.actual = {(m["period"], x["team"]): sum(x["days"].values()) for m in d["matchups"] for x in m["sides"]}

    def view(self, team, start, missed):
        """Everything known on the first morning, in the solver's format."""
        rosters = self.d["rosters"][str(start)]
        ir = {i for t in rosters.values() for i, s in t if s == IR}
        taken = {i for t in rosters.values() for i, _ in t}
        mine = [i for i, s in rosters[str(team)] if s != IR and i in self.info]

        def player(i, owned):
            past = [v for day, v in self.played[i].items() if day < start]
            clubs = [t for day, t in self.team[i] if day < start and t in self.sched]
            if not clubs:
                return dict(name=str(i), team="none", pos=self.info[i], avg=0, n=0, status="O", owned=owned)
            last = sorted(x for x in self.sched[clubs[-1]] if x < start)[-missed:]
            out = i in ir or not any(x in self.played[i] for x in last)
            return dict(name=str(i), team=str(clubs[-1]), pos=self.info[i],
                        avg=round(sum(past) / len(past), 2) if past else 0, n=len(past),
                        status="O" if out else "OK", owned=owned)

        owned = [player(i, True) for i in mine]
        free = [player(i, False) for i in self.info if i not in taken]
        free = sorted((p for p in free if p["status"] == "OK" and p["n"] >= 3 and p["avg"] > 0),
                      key=lambda p: (-p["avg"], p["name"]))[:100]
        grid = {str(t): ["X" if start + k in g else "-" for k in range(7)] for t, g in self.sched.items()}
        grid["none"] = ["-"] * 7
        return dict(players=owned + free, schedule=grid)


class Week(S.Week):
    def __init__(self, data):
        super().__init__(data)
        ok = sorted((p for p in data["players"] if p["owned"] and p["status"] == "OK" and p["avg"] > 0),
                    key=lambda p: p["avg"])
        self.flexible = [p["name"] for p in ok[:2]]
        self.core = tuple(p["name"] for p in data["players"] if p["owned"] and p["name"] not in self.flexible)

    def plays(self, name, day):
        return self.players[name]["status"] == "OK" and super().plays(name, day)


def rosters_from_spots(week, spots):
    return [set(week.core) | {[n for d, n in s if d <= day][-1] for s in spots} for day in range(7)]


@lru_cache(4)
def season(path):
    return Season(json.loads(Path(path).read_text()))


def plans(sn, team, start, missed):
    data = sn.view(team, start, missed)
    S.BUDGET = sn.limit
    week = Week(data)
    out = {}
    for name in ("hold", "average", "volume", "greedy"):
        spots = getattr(week, name)()
        out[name] = dict(rosters=rosters_from_spots(week, spots),
                         starts=[set(n) for _, n in week.starters(spots)],
                         projected=week.value(spots), moves=sum(len(s) - 1 for s in spots))
    seq = solve(data, 0, sn.limit, week.flexible)
    now, rosters = {p["name"] for p in data["players"] if p["owned"]}, []
    for d in seq:
        now = now - set(d["drops"]) | set(d["picks"])
        rosters.append(now)
    out["optimizer"] = dict(rosters=rosters, starts=[set(d["starts"]) for d in seq],
                            projected=sum(week.players[n]["avg"] for d in seq for n in d["starts"]),
                            moves=sum(len(d["picks"]) for d in seq))
    return week, out


def daily(sn, week, roster, day):
    names = [n for n in sorted(roster) if day in sn.played[int(n)]]
    if not names:
        return 0
    worth = np.array([[max(week.players[n]["avg"], .1) * S.eligible(week.players[n]["pos"], s) for s in S.LINEUP]
                      for n in names])
    r, c = linear_sum_assignment(worth, maximize=True)
    return sum(sn.played[int(names[i])][day] for i, j in zip(r, c) if worth[i, j] > 0)


def run(job):
    path, period, team, missed = job
    sn = season(path)
    start = sn.weeks[period]
    week, out = plans(sn, team, start, missed)
    res = dict(period=period, team=team, actual=sn.actual[period, team])
    for name, p in out.items():
        res[name] = dict(
            real=sum(daily(sn, week, p["rosters"][k], start + k) for k in range(7)),
            fixed=sum(sn.played[int(n)].get(start + k, 0) for k in range(7) for n in p["starts"][k]),
            projected=p["projected"], moves=p["moves"])
    top = max(v["projected"] for k, v in res.items() if isinstance(v, dict))
    assert res["optimizer"]["projected"] >= top - 1e-3, (job, top)
    return res


def interval(rows, name, n=4000):
    """Resample weeks and teams together, since teams share players and weeks."""
    weeks, teams = sorted({r["period"] for r in rows}), sorted({r["team"] for r in rows})
    lead = np.full((len(weeks), len(teams)), np.nan)
    for r in rows:
        cell = weeks.index(r["period"]), teams.index(r["team"])
        lead[cell] = r["optimizer"]["real"] - r[name]["real"]
    rng = np.random.default_rng(0)
    w, t = len(weeks), len(teams)
    means = [
        np.nanmean(lead[np.ix_(rng.integers(0, w, w), rng.integers(0, t, t))])
        for _ in range(n)
    ]
    return np.round(np.quantile(means, [0.025, 0.975]), 1).tolist()


def summarize(rows):
    weeks = sorted({r["period"] for r in rows})
    out = dict(teamWeeks=len(rows), weeks=len(weeks), strategies={})
    best = np.mean([r["optimizer"]["real"] for r in rows])
    for name in S.NAMES:
        real = np.mean([r[name]["real"] for r in rows])
        lead = {
            w: np.mean(
                [r["optimizer"]["real"] - r[name]["real"] for r in rows if r["period"] == w]
            )
            for w in weeks
        }
        out["strategies"][name] = dict(
            realPoints=round(float(real), 1),
            projectedPoints=round(float(np.mean([r[name]["projected"] for r in rows])), 1),
            pickups=round(float(np.mean([r[name]["moves"] for r in rows])), 1),
            optimizerLeadPct=round(float(100 * (best / real - 1)), 1),
            optimizerLead95=interval(rows, name),
            optimizerWeeksAhead=int(sum(x > 0 for x in lead.values())),
        )
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("season", type=Path)
    parser.add_argument("--missed", type=int, default=2, help="missed games that mean out")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--json", type=Path, help="also write the summary here")
    args = parser.parse_args()
    sn = season(str(args.season))
    jobs = [
        (str(args.season), period, team, args.missed)
        for period, team in sorted(sn.actual)
        if period in sn.weeks
    ]
    # Forked workers can freeze on Linux once the solver has started threads.
    with ProcessPoolExecutor(args.workers, get_context("spawn")) as workers:
        report = summarize(list(workers.map(run, jobs, chunksize=3)))
    print(f"{report['teamWeeks']} team-weeks, {report['weeks']} weeks, limit {sn.limit}")
    for name, r in report["strategies"].items():
        print(
            f"{S.NAMES[name]:28}{r['realPoints']:9}  lead {r['optimizerLeadPct']:+}%"
            f" {r['optimizerLead95']}  weeks {r['optimizerWeeksAhead']}/{report['weeks']}"
        )
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
