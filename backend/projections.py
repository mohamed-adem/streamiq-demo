"""Player estimates made from data available when a roster was captured."""

from collections import defaultdict
from datetime import date
from math import floor

LABELS = {"season": "Season", "recent": "Recent blend", "minutes": "Minutes trend"}


def tenth(value):
    return floor(value * 10 + 0.5) / 10


def estimate(player):
    season = player["avg"]
    recent = player.get("recent")
    games = player.get("recentGames") or 0
    blend = round(0.7 * season + 0.3 * recent, 1) if recent is not None else season
    mpg, last = player.get("mpg"), player.get("recentMpg")
    base = dict(
        season=season, recent=blend, minutes=season, expectedMinutes=mpg, rate=None
    )
    if recent is None or games < 3:
        return dict(base, reason="Fewer than three recent games or no recent score")
    if not mpg or not last or min(mpg, last) < 5 or max(mpg, last) > 60 or season <= 0:
        return dict(base, reason="Insufficient minutes or season scoring")
    # Changes in playing time get more weight than short scoring streaks.
    n = min(games, 10)
    minutes = round(mpg + (last - mpg) * n / (n + 4), 1)
    baseline = season / mpg
    rate = baseline + (recent / last - baseline) * n / (n + 16)
    rate = round(min(1.2 * baseline, max(0.8 * baseline, rate)), 4)
    value = tenth(min(1.25 * season, max(0.75 * season, minutes * rate)))
    return dict(base, minutes=value, expectedMinutes=minutes, rate=rate, reason=None)


def factors(snapshots):
    """Compare tracked player-games with their pregame trend, pooled by opponent."""
    from tracking import day_key, totals

    samples = defaultdict(list)
    observed = {day: totals(s) for day, s in snapshots.items()}
    for day, s in snapshots.items():
        before = observed[day]
        after = observed.get(day_key(day, 1))
        if not before or not after:
            continue
        d = date.fromisoformat(day).weekday()
        seen = set()
        for p in s["players"] + (s.get("matchup") or {}).get("players", []):
            pid = p.get("espnId")
            rival = s["schedule"][p["team"]][d].lstrip("@")
            if rival == "-" or pid in seen or pid not in before or pid not in after:
                continue
            seen.add(pid)
            gp, points = before[pid]
            gp2, points2 = after[pid]
            expected = p.get("estimates") or estimate(p)
            if gp2 - gp == 1 and expected["minutes"] >= 5:
                samples[rival].append((day, expected["minutes"], points2 - points))
    adjustments = {}
    for team, rows in samples.items():
        count = len(rows)
        days = len({day for day, _, _ in rows})
        if days < 3 or count < 12:
            continue
        residual = sum(actual - expected for _, expected, actual in rows)
        delta = (
            residual / sum(expected for _, expected, _ in rows) * count / (count + 100)
        )
        adjustments[team] = dict(
            change=round(min(0.05, max(-0.05, delta)), 4), samples=count, days=days
        )
    return adjustments


def apply(players, model, data, availability):
    for player in players:
        case = (
            availability.get(player["name"])
            if player["owned"] and player["status"] != "IR"
            else None
        )
        if case:
            player.update(case.model_dump(exclude_none=True))
        scores = player.get("estimates") or estimate(player)
        value = scores[model]
        if model == "minutes":
            minutes = scores["expectedMinutes"]
            if case and case.minuteLimit and minutes and case.minuteLimit < minutes:
                value = tenth(value * case.minuteLimit / minutes)
            team = player["team"]
            games = data["schedule"][team] + (data.get("following") or {}).get(team, [])
            effects = data.get("opponentAdjustments", {})
            player["byDay"] = [
                tenth(value * (1 + effects.get(g.lstrip("@"), {}).get("change", 0)))
                for g in games
            ]
        player["avg"] = value


def points(player, day):
    return player["byDay"][day] if "byDay" in player else player["avg"]
