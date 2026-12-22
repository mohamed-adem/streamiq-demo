"""Read-only comparisons using the same lineup constraints as the planner."""

from collections import defaultdict
from itertools import groupby
from statistics import mean

from engine import solve, compare


def backtest(history, team):
    """Freeze all forecasts for each period before learning any of its scores."""
    past = defaultdict(list)
    rows = []
    models = {"season": lambda x: x, "lastThree": lambda x: x[-3:]}
    for period, group in groupby(
        sorted(history, key=lambda g: g["period"]), key=lambda g: g["period"]
    ):
        games = list(group)
        for game in games:
            a, b = game["home"], game["away"]
            x, y = game["homePoints"], game["awayPoints"]
            if b == team:
                a, b, x, y = b, a, y, x
            if min(len(past[a]), len(past[b])) < 3:
                continue
            row = dict(period=period, ours=a == team, points=x, against=y)
            for key, window in models.items():
                u, v = mean(window(past[a])), mean(window(past[b]))
                row[key] = dict(
                    points=round(u, 1),
                    against=round(v, 1),
                    error=(abs(x - u) + abs(y - v)) / 2,
                    hit=None if x == y or u == v else (x > y) == (u > v),
                )
            rows.append(row)
        for game in games:
            past[game["home"]].append(game["homePoints"])
            past[game["away"]].append(game["awayPoints"])
    summary = {}
    for key in models:
        picks = [r[key]["hit"] for r in rows if r[key]["hit"] is not None]
        summary[key] = dict(
            correct=sum(picks),
            picks=len(picks),
            mae=round(mean(r[key]["error"] for r in rows), 1) if rows else None,
        )
    return dict(games=len(rows), summary=summary, weeks=[r for r in rows if r["ours"]])


def trade(data, q):
    match = data.get("matchup")
    if not match:
        raise ValueError("Sync your opponent's roster with ESPN first.")
    yours = [p for p in data["players"] if p["owned"] and p["status"] != "IR"]
    theirs = [p for p in match["players"] if p["status"] != "IR"]
    mine, other = ({p["name"] for p in roster} for roster in (yours, theirs))
    send, receive = set(q.send), set(q.receive)
    if (
        mine & other
        or len(send) != len(q.send)
        or len(receive) != len(q.receive)
        or len(send) != len(receive)
        or not send <= mine
        or not receive <= other
    ):
        raise ValueError(
            "Choose equal packages of distinct, non-IR players from each team."
        )
    grid = data["schedule"]
    if data.get("following"):
        grid = {t: g + data["following"][t] for t, g in grid.items()}
    end = len(next(iter(grid.values())))
    if not q.start <= q.day < end:
        raise ValueError("Choose a trade date inside the projection window.")
    both = yours + theirs

    def impact(roster, outgoing, incoming):
        new = [p for p in roster if p["name"] not in outgoing] + [
            p for p in both if p["name"] in incoming
        ]
        before = solve(dict(schedule=grid, players=roster), q.start, 0, [])
        after = before[: q.day - q.start] + solve(
            dict(schedule=grid, players=new), q.day, 0, []
        )

        def report(b, a):
            delta = compare(dict(players=both), b, a)
            del delta["plan"], delta["moves"]
            return delta

        weeks = [
            report(
                [d for d in before if d["day"] // 7 == w],
                [d for d in after if d["day"] // 7 == w],
            )
            for w in range(end // 7)
        ]
        changes = []
        for b, a in zip(before, after):
            gain = a["starts"].keys() - b["starts"].keys()
            loss = b["starts"].keys() - a["starts"].keys()
            if gain or loss:
                changes.append(
                    dict(
                        day=a["day"],
                        added=sorted(gain),
                        lost=sorted(loss),
                        net=report([b], [a])["net"],
                    )
                )
        return dict(total=report(before, after), weeks=weeks, changes=changes)

    return dict(
        yours=impact(yours, send, receive), theirs=impact(theirs, receive, send)
    )


def windows(data, q):
    """A fixed roster has independent lineup decisions on each day."""
    if not data["remaining"]:
        raise ValueError("No pickups left in this matchup.")
    roster = [p for p in data["players"] if p["owned"] and p["status"] != "IR"]
    if q.drop not in {p["name"] for p in roster}:
        raise ValueError("Choose a non-IR drop.")
    baseline = solve(data, q.start, 0, [])
    keep = [p for p in roster if p["name"] != q.drop]
    out = {}
    for p in data["players"]:
        if (
            p["name"] not in q.picks
            or p["owned"]
            or p["status"] != "OK"
            or p["avg"] <= 0
        ):
            continue
        after = solve(dict(data, players=keep + [dict(p, owned=True)]), q.start, 0, [])
        choices = []
        for i, d in enumerate(after):
            if p["name"] not in d["starts"]:
                continue
            result = compare(data, baseline[i:], after[i:])
            del result["plan"], result["moves"]
            choices.append(dict(day=d["day"], **result))
        if choices:
            out[p["name"]] = max(
                choices, key=lambda x: (x["net"], x["extra"] - x["missed"], x["day"])
            )
    return out
