"""Read-only ESPN FBA integration for a configured points league."""

import json
import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx

from settings import profile

YEAR = profile.season if profile else None
LEAGUE = profile.leagueId if profile else None
TEAM = profile.teamId if profile else None


def season_url():
    return f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/{YEAR}"


FILTER = {
    "players": {
        "filterStatus": {"value": ["FREEAGENT", "WAIVERS"]},
        "sortPercOwned": {"sortAsc": False, "sortPriority": 1},
        "limit": 100,
    }
}
EAST = ZoneInfo("America/New_York")
SLOTS = ["PG", "SG", "SF", "PF", "C"]


class SyncError(ValueError):
    pass


def schedule(pro, monday):
    teams = pro["settings"]["proTeams"]
    codes = {t["id"]: t["abbrev"].replace("WSH", "WAS") for t in teams if t["id"]}
    grid = {t: ["-"] * 7 for t in codes.values()}
    games = set()
    for t in teams:
        for group in t.get("proGamesByScoringPeriod", {}).values():
            for g in group:
                tip = datetime.fromtimestamp(g["date"] / 1000, EAST)
                day = (tip.date() - monday).days
                if (
                    not 0 <= day < 7
                    or g["id"] in games
                    or g.get("validForLocking") is False
                ):
                    continue
                games.add(g["id"])
                a, b = codes[g["awayProTeamId"]], codes[g["homeProTeamId"]]
                if grid[a][day] != "-" or grid[b][day] != "-":
                    raise SyncError(
                        "Conflicting games in ESPN schedule. Use the table import."
                    )
                grid[a][day], grid[b][day] = "@" + b, a
    if not games or len(grid) != 30:
        raise SyncError("No complete NBA schedule for this week.")
    return codes, grid


def player(pool, codes, owned, ir=False):
    p = pool["player"]
    team = codes[p["proTeamId"]]
    pos = ",".join(s for i, s in enumerate(SLOTS) if i in p["eligibleSlots"])
    stat = next((s for s in p.get("stats", []) if s.get("id") == f"00{YEAR}"), {})
    avg = stat.get("appliedAverage")
    if avg is None and stat.get("stats", {}).get("42"):
        avg = stat["appliedTotal"] / stat["stats"]["42"]
    injury = p.get("injuryStatus", "ACTIVE")
    status = (
        "OK"
        if injury in ("ACTIVE", "NORMAL", "HEALTHY")
        else "DTD" if injury in ("DAY_TO_DAY", "QUESTIONABLE", "PROBABLE") else "O"
    )
    if ir:
        status = "IR"
    elif not owned and pool["status"] == "WAIVERS":
        status = "WA"
    recent = next((s for s in p.get("stats", []) if s.get("id") == f"02{YEAR}"), {})
    games = int(recent.get("stats", {}).get("42", 0) or 0)
    season_games = int(stat.get("stats", {}).get("42") or 0)

    def minutes(split, n):
        total = split.get("stats", {}).get("40")
        return round(total / n, 1) if n and total is not None else None

    form = recent.get("appliedAverage")
    if form is None and games and recent.get("appliedTotal") is not None:
        form = recent["appliedTotal"] / games
    return dict(
        espnId=p.get("id"),
        seasonTotal=stat.get("appliedTotal"),
        seasonGames=season_games,
        recentGames=games,
        mpg=minutes(stat, season_games),
        recentMpg=minutes(recent, games),
        recent=form if games >= 3 else None,
        name=p["fullName"],
        team=team,
        pos=pos,
        avg=round(avg or 0, 1),
        owned=owned,
        status=status,
    )


def first_tips(pro, monday):
    tips = [None] * 7
    for team in pro["settings"]["proTeams"]:
        for games in team.get("proGamesByScoringPeriod", {}).values():
            for game in games:
                if game.get("validForLocking") is False:
                    continue
                tip = datetime.fromtimestamp(game["date"] / 1000, EAST)
                day = (tip.date() - monday).days
                if 0 <= day < 7 and (tips[day] is None or tip < tips[day]):
                    tips[day] = tip
    return [t.isoformat() if t else None for t in tips]


def matchup(league, codes, period, now, pro):
    match = next(
        (
            m
            for m in league.get("schedule", [])
            if str(m.get("matchupPeriodId")) == period
            and TEAM in [m.get(k, {}).get("teamId") for k in ("home", "away")]
        ),
        None,
    )
    if not match or not match.get("home") or not match.get("away"):
        return None
    us, them = match["home"], match["away"]
    if us["teamId"] != TEAM:
        us, them = them, us
    other = next((t for t in league["teams"] if t["id"] == them["teamId"]), None)
    if not other or not other.get("roster", {}).get("entries"):
        return None
    used = other["transactionCounter"]["matchupAcquisitionTotals"].get(period, 0)
    today = now.astimezone(EAST).date()
    tips = first_tips(pro, today - timedelta(days=today.weekday()))
    tip = tips[today.weekday()]
    started = tip is not None and datetime.fromisoformat(tip) <= now

    def points(side):
        score = side.get("totalPointsLive")
        return (
            score
            if score is not None
            else sum((side.get("pointsByScoringPeriod") or {}).values())
        )

    return dict(
        name=other.get("name") or "Opponent",
        score=points(us),
        opponentScore=points(them),
        remaining=4 - used,
        period=int(period),
        asOf=now.isoformat(),
        firstTips=tips,
        firstDay=today.weekday() + int(started),
        players=[
            player(e["playerPoolEntry"], codes, True, e["lineupSlotId"] == 13)
            for e in other["roster"]["entries"]
        ],
    )


def completed(league, current):
    def score(side):
        for key in ("totalPoints", "totalPointsLive"):
            if side.get(key) is not None:
                return side[key]
        if side.get("pointsByScoringPeriod"):
            return sum(side["pointsByScoringPeriod"].values())

    for game in league.get("schedule", []):
        period = game.get("matchupPeriodId")
        home, away = game.get("home"), game.get("away")
        if (
            not period
            or period >= int(current)
            or not home
            or not away
            or game.get("winner") == "UNDECIDED"
        ):
            continue
        x, y = score(home), score(away)
        if (
            x is not None
            and y is not None
            and home.get("teamId")
            and away.get("teamId")
        ):
            yield dict(
                period=period,
                home=home["teamId"],
                away=away["teamId"],
                homePoints=x,
                awayPoints=y,
            )


def normalize(league, agents, pro, now=None):
    now = now or datetime.now(EAST)
    today = now.astimezone(EAST).date()
    monday = today - timedelta(days=today.weekday())
    if league["id"] != LEAGUE or league["seasonId"] != YEAR:
        raise SyncError("Wrong league or season.")
    settings = league["settings"]
    counts = {
        int(k): v
        for k, v in settings["rosterSettings"]["lineupSlotCounts"].items()
        if v and int(k) not in (12, 13)
    }
    if counts != {**dict.fromkeys(range(7), 1), 11: 3}:
        raise SyncError("ESPN starting slots differ from this planner.")
    team = next((t for t in league["teams"] if t["id"] == TEAM), None)
    if not team:
        raise SyncError("Could not find your configured team in this league.")
    period = str(league["status"]["currentMatchupPeriod"])
    rules = settings["acquisitionSettings"]
    cap = rules["matchupAcquisitionLimit"] * (
        7 if rules.get("matchupLimitPerScoringPeriod") else 1
    )
    if abs(cap - 4) > 1e-6 or settings["scheduleSettings"]["matchupPeriodLength"] != 1:
        raise SyncError("This planner requires four pickups and a one-week matchup.")
    used = team["transactionCounter"]["matchupAcquisitionTotals"].get(period, 0)
    if not 0 <= used <= 4:
        raise SyncError("Unexpected matchup acquisition count.")
    codes, grid = schedule(pro, monday)
    roster = [
        player(e["playerPoolEntry"], codes, True, e["lineupSlotId"] == 13)
        for e in team["roster"]["entries"]
    ]
    if not any(p["avg"] for p in roster):
        raise SyncError("Missing ESPN season averages.")
    listed = agents["players"]
    if any(x["status"] not in ("FREEAGENT", "WAIVERS") for x in listed):
        raise SyncError("ESPN ignored the free-agent filter. Try the table import.")
    pool = [
        player(x, codes, False) for x in listed if x["player"]["proTeamId"] in codes
    ]
    if not any(p["avg"] and p["status"] == "OK" for p in pool):
        raise SyncError("No eligible free agents with season averages.")
    try:
        following = schedule(pro, monday + timedelta(days=7))[1]
    except SyncError:
        following = None
    return dict(
        teamName=team.get("name") or "My team",
        history=list(completed(league, period)),
        following=following,
        matchup=matchup(league, codes, period, now, pro),
        week=monday.isoformat(),
        players=roster + pool,
        remaining=4 - used,
        schedule=grid,
    )


def read(client, url, **kwargs):
    r = client.get(url, **kwargs)
    if r.status_code in (401, 403):
        raise SyncError(
            "ESPN requires sign-in. Use the Chrome extension or renew local credentials."
        )
    if r.status_code != 200:
        raise SyncError(
            f"ESPN returned HTTP {r.status_code}. Your saved data is unchanged."
        )
    return r.json()


def public_schedule(client):
    return read(client, season_url(), params={"view": "proTeamSchedules_wl"})


def fetch(client):
    s2 = os.getenv("ESPN_S2")
    swid = os.getenv("ESPN_SWID") or os.getenv("SWID")
    if not s2 or not swid:
        raise SyncError(
            "No server credentials configured. Use ESPN sync in the Chrome extension."
        )
    url = f"{season_url()}/segments/0/leagues/{LEAGUE}"
    headers = {"Cookie": f"espn_s2={s2}; SWID={swid}"}
    league = read(
        client,
        url,
        params={"view": ["mRoster", "mTeam", "mSettings", "mMatchupScore"]},
        headers=headers,
    )
    agents = read(
        client,
        url,
        params={"view": "kona_player_info"},
        headers={
            **headers,
            "X-Fantasy-Filter": json.dumps(FILTER, separators=(",", ":")),
        },
    )
    return normalize(league, agents, public_schedule(client))
