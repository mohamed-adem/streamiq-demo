from datetime import date, datetime, timezone, timedelta
from pathlib import Path
from contextlib import contextmanager
from functools import lru_cache, wraps
from threading import BoundedSemaphore
import hashlib, json, sqlite3, os
import httpx
import espn
import demo
from settings import profile
import projections
from typing import Annotated, Literal
from fastapi import FastAPI, HTTPException, Header
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field, model_validator
from engine import solve, compare

app = FastAPI()
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"]
)
root = Path(__file__).parent

# Per API process. Leave room for the plan and budget comparison to run
# together while keeping roster reads independent of solver capacity.
compute_slots = BoundedSemaphore(2)
QUEUE_SECONDS = 2


def bounded_compute(endpoint):
    @wraps(endpoint)
    def run(*args, **kwargs):
        if not compute_slots.acquire(timeout=QUEUE_SECONDS):
            raise HTTPException(
                503,
                "The optimizer is busy. Try again in a moment.",
                headers={"Retry-After": "2"},
            )
        try:
            return endpoint(*args, **kwargs)
        finally:
            compute_slots.release()

    return run


def require_personal():
    if profile is None:
        raise HTTPException(
            403, "Imports are off in demo mode. See Personal setup in the README."
        )


PlayerName = Annotated[str, Field(min_length=1, max_length=80)]


class Player(BaseModel):
    name: PlayerName
    team: str
    pos: str
    avg: float = Field(ge=-100, le=200)
    status: str = Field(pattern="^(OK|IR|WA|O|DTD)$")
    owned: bool
    recent: float | None = Field(default=None, ge=-100, le=200)

    espnId: int | None = None
    seasonTotal: float | None = Field(default=None, allow_inf_nan=False)
    seasonGames: int | None = Field(default=None, ge=0)
    recentGames: int | None = Field(default=None, ge=0)
    mpg: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    recentMpg: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class Result(BaseModel):
    period: int = Field(ge=1)
    home: int = Field(ge=1)
    away: int = Field(ge=1)
    homePoints: float = Field(allow_inf_nan=False)
    awayPoints: float = Field(allow_inf_nan=False)


class Matchup(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    score: float = Field(allow_inf_nan=False)
    opponentScore: float = Field(allow_inf_nan=False)
    remaining: int = Field(ge=0, le=4)
    firstDay: int = Field(ge=0, le=7)
    period: int = Field(ge=1)
    firstTips: list[datetime | None] | None = Field(
        default=None, min_length=7, max_length=7
    )
    asOf: datetime
    players: list[Player] = Field(min_length=1, max_length=16)


class Snapshot(BaseModel):
    teamName: str = Field(default="My team", max_length=100)
    history: list[Result] = Field(default_factory=list, max_length=500)
    following: dict[str, list[str]] | None = None
    matchup: Matchup | None = None
    week: date
    players: list[Player] = Field(min_length=2, max_length=150)
    remaining: int = Field(ge=0, le=4)
    schedule: dict[str, list[str]]

    @model_validator(mode="after")
    def validate_grid(self):
        grid = self.schedule
        if (
            self.week.weekday()
            or grid.keys() != set(demo.TEAMS)
            or any(len(g) != 7 for g in grid.values())
        ):
            raise ValueError("Expected a Monday and all 30 seven-day schedules")
        for t, g in grid.items():
            for i, x in enumerate(g):
                if x != "-" and (
                    x.strip("@") not in grid
                    or grid[x.strip("@")][i] != (t if x.startswith("@") else "@" + t)
                ):
                    raise ValueError("Mismatched game on " + t)
        if self.following is not None:
            self.model_copy(
                update={"schedule": self.following, "following": None}
            ).validate_grid()
        if len(set(p.name for p in self.players)) != len(self.players) or any(
            p.team not in grid
            or not set(p.pos.split(",")) <= set("PG SG SF PF C".split())
            for p in self.players
        ):
            raise ValueError("Check duplicate names, team codes and positions")
        if not 1 <= sum(p.owned and p.status != "IR" for p in self.players) <= 13:
            raise ValueError("Check active roster size")
        if self.matchup:
            roster = self.matchup.players
            if (
                len(set(p.name for p in roster)) != len(roster)
                or not any(p.status != "IR" for p in roster)
                or any(
                    not p.owned
                    or p.team not in grid
                    or not set(p.pos.split(",")) <= set("PG SG SF PF C".split())
                    for p in roster
                )
            ):
                raise ValueError("Invalid opponent roster")
        return self


@contextmanager
def database():
    require_personal()
    url = os.getenv("STREAMIQ_DATABASE_URL")
    if url:
        import psycopg

        db = psycopg.connect(url)
    else:
        db = sqlite3.connect(root / profile.filename)
    try:
        with db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS snapshots (stamp TEXT PRIMARY KEY, payload TEXT)"
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS tracking (id TEXT PRIMARY KEY, stamp TEXT NOT NULL, record TEXT NOT NULL)"
            )
            yield db, ("%s" if url else "?")
    finally:
        db.close()


def store(payload=None):
    if profile is None and payload is None:
        return dict(demo.example(), stamp=None)
    with database() as (db, param):
        if payload:
            db.execute(
                f"INSERT INTO snapshots VALUES ({param},{param})",
                (datetime.now(timezone.utc).isoformat(), payload),
            )
        row = db.execute(
            "SELECT stamp,payload FROM snapshots ORDER BY stamp DESC LIMIT 1"
        ).fetchone()
        return (
            dict(json.loads(row[1]), stamp=row[0])
            if row
            else dict(demo.example(), stamp=None)
        )


@app.get("/api/team")
def team():
    return dashboard(store())


def prepare_forecasts(payload, at):
    # Include only snapshots that existed by this capture. A delayed upload
    # must never use future results to inform its opponent adjustments.
    at = at.astimezone(timezone.utc)
    with database() as (db, p):
        rows = db.execute(
            f"""SELECT id, snapshots.stamp, payload FROM tracking JOIN snapshots
            ON tracking.stamp=snapshots.stamp WHERE id LIKE 'daily:%' AND snapshots.stamp >= {p}
            AND snapshots.stamp < {p}""",
            ((at - timedelta(days=42)).isoformat(), at.isoformat()),
        ).fetchall()
    history = {
        key[6:]: dict(json.loads(text), stamp=stamp) for key, stamp, text in rows
    }
    history[at.astimezone(espn.EAST).date().isoformat()] = dict(
        payload, stamp=at.isoformat()
    )
    payload["opponentAdjustments"] = projections.factors(history)
    for player in payload["players"] + (payload.get("matchup") or {}).get(
        "players", []
    ):
        player["estimates"] = projections.estimate(player)


def dashboard(data):
    from research import backtest

    for player in data["players"] + (data.get("matchup") or {}).get("players", []):
        if "estimates" not in player:
            player["estimates"] = projections.estimate(player)
    period = (data.get("matchup") or {}).get("period")
    rows = [g for g in data.get("history", []) if not period or g["period"] < period]
    return dict(
        {k: v for k, v in data.items() if k != "history"},
        demo=data.get("stamp") is None,
        personal=profile is not None,
        backtest=backtest(rows, espn.TEAM if data.get("stamp") else 1),
    )


class TableImport(Snapshot):
    season: int
    leagueId: int
    teamId: int


def verify_target(data):
    require_personal()
    if (data.season, data.leagueId, data.teamId) != (
        profile.season,
        profile.leagueId,
        profile.teamId,
    ):
        raise HTTPException(
            422, "Wrong profile. Reload the extension and restart the API."
        )


@app.post("/api/sync")
def sync(data: TableImport):
    verify_target(data)
    return dashboard(
        store(data.model_dump_json(exclude={"leagueId", "teamId", "season"}))
    )


class Move(BaseModel):
    day: int
    drop: PlayerName
    pick: PlayerName


class Availability(BaseModel):
    minuteLimit: int | None = Field(default=None, ge=1, le=48)
    absent: list[int] = Field(default_factory=list, max_length=14)
    returns: int | None = Field(default=None, ge=0, le=14)

    @model_validator(mode="after")
    def check_days(self):
        if not all(0 <= d < 14 for d in self.absent):
            raise ValueError("Invalid absence day")
        return self


class ProjectionChoice(BaseModel):
    # Accept the original boolean for old clients and stored scenarios.
    weighted: bool = False
    model: Literal["season", "recent", "minutes"] | None = None

    @property
    def method(self):
        return self.model or ("recent" if self.weighted else "season")


class Request(ProjectionChoice):
    # Keep cached query keys bounded by the size of a supported snapshot.
    availability: dict[PlayerName, Availability] = Field(
        default_factory=dict, max_length=166
    )
    start: int = Field(ge=0, le=6)
    budget: int = Field(ge=0, le=4)
    flexible: list[PlayerName] = Field(max_length=13)
    forced: Move | None = None
    exclude: list[PlayerName] = Field(default_factory=list, max_length=150)
    stamp: str | None = Field(default=None, max_length=80)


def adjust(players, q, data):
    projections.apply(players, q.method, data, q.availability)


def daily(players, lineups):
    values = {p["name"]: p for p in players}
    return [
        dict(
            day=d["day"],
            games=len(d["games"]),
            starts=d["starts"],
            points=round(
                sum(projections.points(values[n], d["day"]) for n in d["starts"]), 1
            ),
        )
        for d in lineups
    ]


@lru_cache(48)
def calculate(raw, query):
    data = json.loads(raw)
    q = Request.model_validate_json(query)
    if q.stamp and q.stamp != data.get("stamp"):
        raise HTTPException(409, "A newer import is ready. Refresh this page.")
    adjust(data["players"], q, data)
    data["players"] = [
        p for p in data["players"] if p["owned"] or p["name"] not in q.exclude
    ]
    if q.budget > data["remaining"]:
        raise HTTPException(422, "Budget exceeds remaining pickups")
    force = q.forced
    if force:
        if (
            q.budget != 1
            or q.flexible != [force.drop]
            or not q.start <= force.day <= 6
            or not any(
                p["owned"] and p["name"] == force.drop and p["status"] != "IR"
                for p in data["players"]
            )
            or not any(
                not p["owned"]
                and p["name"] == force.pick
                and p["status"] == "OK"
                and p["avg"] > 0
                for p in data["players"]
            )
        ):
            raise HTTPException(422, "Select an eligible swap")
    try:
        b = solve(data, q.start, 0, [])
        if force:
            plan = b[: force.day - q.start] + solve(
                data, force.day, 1, q.flexible, force.model_dump()
            )
        else:
            plan = (
                solve(data, q.start, q.budget, q.flexible)
                if q.budget and q.flexible
                else b
            )
        result = dict(
            compare(data, b, plan),
            baseline=b,
            daily=daily(data["players"], plan),
            prior=daily(data["players"], b),
        )
        if data.get("matchup"):
            roster = data["matchup"]["players"]
            adjust(roster, q, data)
            opponent = solve(dict(data, players=roster), q.start, 0, [])
            result["opponent"] = daily(roster, opponent)
        return result
    except ValueError as e:
        raise HTTPException(422, str(e))


@lru_cache(48)
def plan_with_odds(raw, query):
    # Include the entire snapshot (including score) in the key. Other
    # comparisons reuse calculate() without paying for the simulation.
    result = calculate(raw, query)
    data = json.loads(raw)
    q = Request.model_validate_json(query)
    match = data.get("matchup")
    if match and match["firstDay"] == q.start and result.get("opponent"):
        from forecast import simulate

        players = [dict(p) for p in data["players"] + match["players"]]
        adjust(players, q, data)
        return dict(
            result,
            odds=simulate(result, players, match["score"] - match["opponentScore"]),
        )
    return result


@app.post("/api/plan")
@bounded_compute
def plan(q: Request):
    return plan_with_odds(json.dumps(store()), q.model_dump_json())


@app.get("/api/espn/status")
def espn_status():
    return {
        "configured": bool(profile)
        and bool(os.getenv("ESPN_S2") and (os.getenv("ESPN_SWID") or os.getenv("SWID")))
    }


def import_api(browser=None):
    require_personal()
    if browser is not None:
        verify_target(browser)
    try:
        with httpx.Client(
            timeout=14, follow_redirects=False, trust_env=False
        ) as client:
            if browser is None:
                data = espn.fetch(client)
            else:
                data = espn.normalize(
                    browser.league, browser.agents, espn.public_schedule(client)
                )
        payload = Snapshot.model_validate(data).model_dump(mode="json")
    except espn.SyncError as e:
        raise HTTPException(422, str(e))
    except httpx.HTTPError:
        raise HTTPException(502, "Cannot reach ESPN. Check your connection and retry.")
    except (KeyError, TypeError, ValueError, IndexError, OverflowError, AttributeError):
        raise HTTPException(
            422, "Unexpected ESPN data. Your previous snapshot is unchanged."
        )
    prepare_forecasts(payload, datetime.now(timezone.utc))
    return store(json.dumps(dict(payload, source="ESPN API")))


class BrowserData(BaseModel):
    season: int
    leagueId: int
    teamId: int
    league: dict
    agents: dict


@app.post("/api/espn/browser")
def browser_sync(data: BrowserData):
    return dashboard(import_api(data))


@app.post("/api/espn/refresh")
def server_sync(x_streamiq: str = Header()):
    if x_streamiq != "refresh":
        raise HTTPException(400, "Missing sync request")
    return dashboard(import_api())


@app.post("/api/models")
@bounded_compute
def compare_models(q: Request):
    data = store()
    raw = json.dumps(data)
    output = []
    for model in projections.LABELS:
        req = q.model_copy(update={"model": model, "weighted": False})
        result = calculate(raw, req.model_dump_json())
        output.append(
            dict(
                model=model,
                net=result["net"],
                gain=result["gain"],
                loss=result["loss"],
                extra=result["extra"],
                missed=result["missed"],
                moves=[
                    dict(day=d["day"], picks=d["picks"], drops=d["drops"])
                    for d in result["plan"]
                    if d["picks"]
                ],
            )
        )
    return output


@app.post("/api/budgets")
@bounded_compute
def budgets(q: Request):
    data = store()
    if q.forced:
        raise HTTPException(422, "Compare budgets in best sequence mode.")
    rows = []
    last = 0
    raw = json.dumps(data)
    for n in range(data["remaining"] + 1):
        req = q.model_copy(update={"budget": n})
        best = calculate(raw, req.model_dump_json())
        rows.append(
            dict(
                cap=n,
                used=best["moves"],
                gain=best["net"],
                marginal=round(best["net"] - last, 1),
                starts=best["extra"] - best["missed"],
                total=best["total"],
            )
        )
        last = best["net"]
    return rows


class Outlook(Request):
    nextBudget: int = Field(ge=0, le=4)


@lru_cache(12)
def lookahead(raw, query):
    q = Outlook.model_validate_json(query)
    data = json.loads(raw)
    if not data.get("following"):
        raise HTTPException(
            422, "Next week's schedule is unavailable. Refresh from ESPN."
        )
    if q.forced:
        raise HTTPException(422, "Use Best sequence to compare two weeks.")
    current = calculate(raw, Request.model_validate(q.model_dump()).model_dump_json())
    data["players"] = [
        p for p in data["players"] if p["owned"] or p["name"] not in q.exclude
    ]
    adjust(data["players"], q, data)
    grid = {team: g + data["following"][team] for team, g in data["schedule"].items()}
    combined = dict(data, schedule=grid)
    try:
        # A fair one-week-first comparison carries Sunday's roster forward,
        # including the original protections, without reacquiring prior drops.
        dropped = {n for day in current["plan"] for n in day["drops"]}
        acquired = {n for day in current["plan"] for n in day["picks"]}
        carry = [
            dict(p, owned=p["owned"] or p["name"] in acquired)
            for p in data["players"]
            if p["name"] not in dropped
        ]
        second = solve(
            dict(combined, players=carry),
            7,
            0,
            [*q.flexible, *acquired],
            next_budget=q.nextBudget,
        )
        joint = solve(combined, q.start, q.budget, q.flexible, next_budget=q.nextBudget)
        reference = current["plan"] + second

        def period(lineups, w):
            seq = [d for d in lineups if d["day"] // 7 == w]
            return dict(
                points=round(sum(d["points"] for d in daily(data["players"], seq)), 1),
                starts=sum(len(d["starts"]) for d in seq),
                moves=[
                    dict(day=d["day"], picks=d["picks"], drops=d["drops"])
                    for d in seq
                    if d["picks"]
                ],
            )

        return dict(
            separate=[period(reference, w) for w in range(2)],
            joint=[period(joint, w) for w in range(2)],
            delta=compare(data, reference, joint)["net"],
        )
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/api/outlook")
@bounded_compute
def outlook(q: Outlook):
    return lookahead(json.dumps(store()), q.model_dump_json())


class Scenario(ProjectionChoice):
    availability: dict[PlayerName, Availability] = Field(
        default_factory=dict, max_length=166
    )
    stamp: str | None = Field(default=None, max_length=80)
    start: int = Field(ge=0, le=6)


class Trade(Scenario):
    day: int = Field(ge=0, le=13)
    send: list[PlayerName] = Field(min_length=1, max_length=3)
    receive: list[PlayerName] = Field(min_length=1, max_length=3)


class Windows(Scenario):
    drop: PlayerName
    picks: list[PlayerName] = Field(min_length=1, max_length=150)


def scenario(q):
    data = store()
    if q.stamp != data.get("stamp"):
        raise HTTPException(409, "A newer import is ready. Refresh this page.")
    adjust(data["players"], q, data)
    if data.get("matchup"):
        adjust(data["matchup"]["players"], q, data)
    return data


@app.post("/api/windows")
@bounded_compute
def windows(q: Windows):
    from research import windows as pickup_windows

    try:
        return pickup_windows(scenario(q), q)
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/api/trade")
@bounded_compute
def trade(q: Trade):
    from research import trade as simulate_trade

    try:
        return simulate_trade(scenario(q), q)
    except ValueError as e:
        raise HTTPException(422, str(e))


class DailyImport(BrowserData):
    pro: dict
    captured: datetime


def record_for(data, kind, at, plans, reason=None):
    return dict(
        kind=kind,
        date=at.astimezone(espn.EAST).date().isoformat(),
        stamp=data["stamp"],
        created=at.isoformat(),
        plans=plans,
        reason=reason,
    )


def save_record(key, record, snapshot=None):
    with database() as (db, p):
        # Reserve the date first to make concurrent retries idempotent.
        inserted = db.execute(
            f"INSERT INTO tracking VALUES ({p},{p},{p}) ON CONFLICT(id) DO NOTHING",
            (key, record["stamp"], json.dumps(record)),
        ).rowcount
        if inserted and snapshot is not None:
            db.execute(
                f"INSERT INTO snapshots VALUES ({p},{p})",
                (record["stamp"], json.dumps(snapshot)),
            )
        return bool(inserted)


@app.post("/api/daily")
@bounded_compute
def capture(body: DailyImport, x_streamiq: str = Header()):
    import tracking

    verify_target(body)
    at = body.captured
    if (
        x_streamiq != "daily"
        or at.tzinfo is None
        or at > datetime.now(timezone.utc) + timedelta(minutes=2)
    ):
        raise HTTPException(422, "Invalid daily capture timestamp or source.")
    stamp = at.astimezone(timezone.utc).isoformat()
    key = "daily:" + at.astimezone(espn.EAST).date().isoformat()
    with database() as (db, p):
        if db.execute(f"SELECT 1 FROM tracking WHERE id={p}", (key,)).fetchone():
            return dict(saved=True, duplicate=True)
    try:
        raw = espn.normalize(body.league, body.agents, body.pro, at)
        payload = Snapshot.model_validate(raw).model_dump(mode="json")
    except (KeyError, TypeError, ValueError, IndexError, OverflowError, AttributeError):
        raise HTTPException(
            422, "Invalid ESPN daily snapshot. Previous data preserved."
        )
    if not payload.get("matchup"):
        payload["firstTips"] = espn.first_tips(
            body.pro, date.fromisoformat(payload["week"])
        )
    prepare_forecasts(payload, at)
    payload["source"] = "ESPN API · Daily"
    data = dict(payload, stamp=stamp)
    start = tracking.first_day(data, at)
    drop = tracking.benchmark(data)
    plans = []
    reason = None
    if start >= 7:
        reason = "No full days left this week."
    elif not data["remaining"]:
        reason = "No pickups left."
    elif not drop:
        reason = "No healthy player for the benchmark."
    else:
        for model in projections.LABELS:
            q = Request(
                stamp=stamp,
                start=start,
                flexible=[drop],
                budget=data["remaining"],
                model=model,
            )
            try:
                plans.append(
                    tracking.freeze(
                        data, q, calculate(json.dumps(data), q.model_dump_json())
                    )
                )
            except HTTPException as e:
                if e.status_code != 422:
                    raise
                reason = "A solver run failed. The ESPN snapshot is preserved."
    added = save_record(key, record_for(data, "daily", at, plans, reason), payload)
    return dict(saved=True, duplicate=not added)


@app.post("/api/tracking")
@bounded_compute
def track_plan(q: Request):
    import tracking

    require_personal()
    data = store()
    now = datetime.now(timezone.utc)
    if not data.get("stamp") or q.stamp != data["stamp"]:
        raise HTTPException(409, "Sync your current team before saving this plan.")
    if q.start < tracking.first_day(data, now):
        raise HTTPException(422, "Choose a start date before its first game tips off.")
    result = calculate(json.dumps(data), q.model_dump_json())
    if not result["moves"]:
        raise HTTPException(422, "Choose a plan with at least one pickup.")
    frozen = tracking.freeze(data, q, result)
    key = (
        "saved:"
        + hashlib.sha256(
            json.dumps(q.model_dump(mode="json"), sort_keys=True).encode()
        ).hexdigest()
    )
    inserted = save_record(key, record_for(data, "saved", now, [frozen]))
    return dict(saved=True, duplicate=not inserted)


@app.get("/api/tracking")
def performance():
    import tracking

    if profile is None:
        return tracking.report([])
    with database() as (db, p):
        rows = db.execute(
            "SELECT record, payload, snapshots.stamp FROM tracking JOIN snapshots ON tracking.stamp=snapshots.stamp ORDER BY snapshots.stamp DESC, tracking.id DESC"
        ).fetchall()
    return tracking.report(
        [(json.loads(r), dict(json.loads(s), stamp=stamp)) for r, s, stamp in rows]
    )
