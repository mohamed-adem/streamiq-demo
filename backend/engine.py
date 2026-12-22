"""Binary roster flows and eligible lineup assignments, solved jointly."""

from time import monotonic

from projections import points
from scipy.optimize import milp, Bounds, LinearConstraint
from scipy.sparse import coo_matrix

SLOTS = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"]


def eligible(pos, slot):
    return slot == "UTIL" or any(p == slot or p.endswith(slot) for p in pos.split(","))


def solve(data, start, budget, flexible, forced=None, next_budget=0):
    players = [
        p
        for p in data["players"]
        if p["status"] != "IR"
        and (
            p["owned"]
            or ((budget or next_budget) and p["status"] == "OK" and p["avg"] > 0)
        )
    ]
    end = len(next(iter(data["schedule"].values())))
    days = range(start, end)
    scores, ties, lo, hi, entries = [], [], [], [], []
    # A single extra start beats all pickup costs. One fewer pickup beats
    # every possible timing difference, even over a two-week horizon.
    cap = budget + next_budget
    move_cost = 1 + cap * (len(days) - 1)
    start_value = 1 + cap * (move_cost + len(days) - 1)

    def var(score=0, tie=0):
        scores.append(score)
        ties.append(tie)
        return len(scores) - 1

    def row(terms, low, high):
        entries.extend((len(lo), v, w) for v, w in terms)
        lo.append(low)
        hi.append(high)

    hold, add, assign = {}, {}, {}
    for i, p in enumerate(players):
        owned = int(p["owned"])
        for d in days:
            h = hold[i, d] = var()
            delta = [(h, 1)] if d == start else [(h, 1), (hold[i, d - 1], -1)]
            prev = owned if d == start else 0
            if owned:
                row(delta, prev - 1 if p["name"] in flexible else prev, prev)
            else:
                a = add[i, d] = var(tie=move_cost + end - 1 - d)
                row(delta + [(a, -1)], prev - 1, prev)
                row([(a, 1), (h, -1)], -1, 0)
            if (
                d in p.get("absent", [])
                or (p["status"] == "O" and d < p.get("returns", end))
                or data["schedule"][p["team"]][d] == "-"
            ):
                continue
            score = points(p, d)
            if score <= 0:
                continue
            options = []
            for s, slot in enumerate(SLOTS):
                if eligible(p["pos"], slot):
                    x = assign[i, d, s] = var(-score, -start_value)
                    options.append((x, 1))
            row(options + [(h, -1)], -1, 0)
        if not owned:
            row([(add[i, d], 1) for d in days], 0, 1)
    size = sum(p["owned"] for p in players)
    for d in days:
        row([(hold[i, d], 1) for i in range(len(players))], size, size)
        for s in range(len(SLOTS)):
            row(
                [(x, 1) for (i, j, k), x in assign.items() if (j, k) == (d, s)],
                0,
                3 if SLOTS[s] == "UTIL" else 1,
            )
    for week, cap in enumerate((budget, next_budget)):
        row([(a, 1) for (_, d), a in add.items() if d // 7 == week], 0, cap)
    if forced:
        for name, value in [(forced["drop"], 0), (forced["pick"], 1)]:
            i = next(i for i, p in enumerate(players) if p["name"] == name)
            row([(hold[i, forced["day"]], 1)], value, value)
    r, c, v = zip(*entries)
    A = coo_matrix((v, (r, c)), shape=(len(lo), len(scores))).tocsc()
    constraints = [LinearConstraint(A, lo, hi)]
    deadline = monotonic() + 12

    def minimize(costs):
        result = milp(
            costs,
            integrality=1,
            bounds=Bounds(0, 1),
            constraints=constraints,
            options={"mip_rel_gap": 0, "time_limit": max(0, deadline - monotonic())},
        )
        if not result.success:
            raise ValueError(
                "No certified solution. Reduce the pool or change the transaction."
            )
        return result

    # Fix the best attainable point total before considering extra starts.
    # No bonus for volume can outweigh even a small improvement in points.
    result = minimize(scores)
    if add:
        constraints.append(LinearConstraint(scores, -float("inf"), result.fun))
        result = minimize(ties)
    active = lambda x: result.x[x] > 0.5
    lineups = []
    prev = {p["name"] for p in players if p["owned"]}
    for d in days:
        roster = {p["name"] for i, p in enumerate(players) if active(hold[i, d])}
        games = sorted(
            p["name"]
            for p in players
            if p["name"] in roster and data["schedule"][p["team"]][d] != "-"
        )
        starts = {
            players[i]["name"]: SLOTS[s]
            for (i, j, s), x in assign.items()
            if d == j and active(x)
        }
        lineups.append(
            dict(
                day=d,
                games=games,
                starts=starts,
                picks=sorted(roster - prev),
                drops=sorted(prev - roster),
            )
        )
        prev = roster
    return lineups


def compare(data, baseline, plan):
    players = {p["name"]: p for p in data["players"]}

    def events(seq, key):
        return {(x["day"], n) for x in seq for n in x[key]}

    def pts(items):
        return round(sum(points(players[n], day) for day, n in items), 1)

    b, a = events(baseline, "starts"), events(plan, "starts")
    g, h = events(baseline, "games"), events(plan, "games")
    return dict(
        plan=plan,
        base=pts(b),
        total=pts(a),
        gain=pts(a - b),
        loss=pts(b - a),
        added=len(h - g),
        lost=len(g - h),
        extra=len(a - b),
        missed=len(b - a),
        net=round(pts(a) - pts(b), 1),
        moves=sum(len(x["picks"]) for x in plan),
    )
