"""Frozen streaming forecasts and retrospective scoring from ESPN totals."""

from datetime import date, datetime, timedelta
from statistics import mean

from espn import EAST
from projections import LABELS


def day_key(week, day):
    return (date.fromisoformat(week) + timedelta(days=day)).isoformat()


def first_day(data, now):
    local = now.astimezone(EAST)
    day = (local.date() - date.fromisoformat(data["week"])).days
    if not 0 <= day < 7:
        return 7
    match = data.get("matchup") or {}
    tips = match.get("firstTips") or data.get("firstTips")
    started = (
        (bool(tips[day]) and datetime.fromisoformat(tips[day]) <= now)
        if tips
        else local.hour >= 19
    )
    return max(day + int(started), match.get("firstDay", 0))


def benchmark(data):
    eligible = [
        p
        for p in data["players"]
        if p["owned"] and p["status"] == "OK" and p["avg"] > 0
    ]
    return (
        min(eligible, key=lambda p: (p["avg"], p["name"]))["name"] if eligible else None
    )


def freeze(data, q, result):
    """Never reconstruct the predicted starts from a later roster."""
    names = {p["name"]: p for p in data["players"]}
    changes = []
    for b, a in zip(result["baseline"], result["plan"]):
        for direction, players in (
            ("in", a["starts"].keys() - b["starts"].keys()),
            ("out", b["starts"].keys() - a["starts"].keys()),
        ):
            for name in sorted(players):
                p = names[name]
                changes.append(
                    dict(
                        day=day_key(data["week"], a["day"]),
                        name=name,
                        team=p["team"],
                        espnId=p.get("espnId"),
                        direction=direction,
                    )
                )
    return dict(
        query=q.model_dump(mode="json"),
        changes=changes,
        moves=[
            dict(
                day=day_key(data["week"], d["day"]), picks=d["picks"], drops=d["drops"]
            )
            for d in result["plan"]
            if d["picks"]
        ],
        projection={
            k: result[k]
            for k in (
                "gain",
                "loss",
                "net",
                "extra",
                "missed",
                "added",
                "lost",
                "base",
                "total",
            )
        },
        baseline=result["prior"],
        lineups=result["daily"],
    )


def totals(snapshot):
    """Only compare morning-to-morning totals. Avoid live partial games."""
    captured = datetime.fromisoformat(snapshot["stamp"]).astimezone(EAST)
    if captured.hour < 6 or first_day(snapshot, captured) != captured.weekday():
        return {}
    players = snapshot["players"] + (snapshot.get("matchup") or {}).get("players", [])
    scores = {
        p["espnId"]: (p["seasonGames"], p["seasonTotal"])
        for p in players
        if p.get("espnId")
        and p.get("seasonGames") is not None
        and p.get("seasonTotal") is not None
    }
    # Imports made before 1.3 lack IDs. Resolve those names only against
    # an unambiguous same-team listing, then follow the ID across both days.
    aliases = {}
    for p in players:
        key = (p["name"], p["team"])
        aliases[key] = p.get("espnId") if key not in aliases else None
    scores.update(aliases)
    return scores


def grade(plan, observed):
    gain = loss = 0
    matched = 0
    for c in plan["changes"]:
        pregame = observed.get(c["day"], {})
        player_id = c["espnId"] or pregame.get((c["name"], c.get("team")))
        if not player_id:
            continue
        before = pregame.get(player_id)
        after = observed.get(day_key(c["day"], 1), {}).get(player_id)
        if before is None or after is None:
            continue
        games = after[0] - before[0]
        change = round(after[1] - before[1], 2)
        if games != 1 and not (games == 0 and change == 0):
            continue
        matched += 1
        if c["direction"] == "in":
            gain += change
        else:
            loss += change
    complete = matched == len(plan["changes"]) and matched > 0
    return dict(
        matched=matched,
        needed=len(plan["changes"]),
        actual=(
            dict(gain=round(gain, 2), loss=round(loss, 2), net=round(gain - loss, 2))
            if complete
            else None
        ),
    )


def report(rows):
    observed = {}
    for record, snapshot in rows:
        if record["kind"] == "daily":
            observed[record["date"]] = totals(snapshot)
    entries = []
    groups = {name: [] for name in [*LABELS.values(), "Saved"]}
    for record, snapshot in rows:
        plans = []
        for plan in record["plans"]:
            label = LABELS[
                plan["query"].get("model")
                or ("recent" if plan["query"].get("weighted") else "season")
            ]
            status = grade(plan, observed)
            if status["actual"]:
                groups[label if record["kind"] == "daily" else "Saved"].append(
                    (plan["projection"]["net"], status["actual"]["net"])
                )
            plans.append(
                dict(
                    model=label,
                    **status,
                    **{k: plan[k] for k in ("query", "projection", "moves", "changes")},
                )
            )
        entries.append(
            dict(
                **{**record, "plans": plans},
                week=snapshot["week"],
                remaining=snapshot["remaining"],
                roster=sum(p["owned"] for p in snapshot["players"]),
                pool=sum(not p["owned"] for p in snapshot["players"]),
                opponent=(snapshot.get("matchup") or {}).get("name"),
            )
        )
    stats = []
    for model, values in groups.items():
        if values:
            stats.append(
                dict(
                    model=model,
                    count=len(values),
                    positive=sum(actual > 0 for _, actual in values),
                    error=round(mean(abs(pred - actual) for pred, actual in values), 1),
                    average=round(mean(actual for _, actual in values), 1),
                )
            )
    return dict(entries=entries, stats=stats, accuracy=accuracy(rows, observed))


def accuracy(rows, observed):
    """Same player, same start, same observed game across all three forecasts."""
    import projections

    errors = {label: [] for label in LABELS.values()}
    for record, s in rows:
        if record["kind"] != "daily":
            continue
        day = record["date"]
        pre = observed.get(day)
        post = observed.get(day_key(day, 1))
        if not pre or not post:
            continue
        idx = date.fromisoformat(day).weekday()
        seen = set()
        for player in s["players"] + (s.get("matchup") or {}).get("players", []):
            pid = player.get("espnId")
            scores = player.get("estimates")
            rival = s["schedule"][player["team"]][idx].lstrip("@")
            if (
                not scores
                or rival == "-"
                or pid in seen
                or pid not in pre
                or pid not in post
            ):
                continue
            seen.add(pid)
            if post[pid][0] - pre[pid][0] != 1:
                continue
            result = post[pid][1] - pre[pid][1]
            for key, label in LABELS.items():
                value = scores[key]
                if key == "minutes":
                    change = (
                        s.get("opponentAdjustments", {}).get(rival, {}).get("change", 0)
                    )
                    value = projections.tenth(value * (1 + change))
                errors[label].append(value - result)
    return [
        dict(
            model=label,
            count=len(values),
            error=round(mean(map(abs, values)), 2),
            bias=round(mean(values), 2),
        )
        for label, values in errors.items()
        if values
    ]
