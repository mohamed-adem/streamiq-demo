"""A repeatable example league. No live rosters, player IDs or network calls."""

from random import Random

TEAMS = "ATL BOS BKN CHA CHI CLE DAL DEN DET GS HOU IND LAC LAL MEM MIA MIL MIN NO NY OKC ORL PHI PHX POR SAC SA TOR UTAH WAS".split()
POSITIONS = ["PG", "SG", "SF", "PF", "C", "PG,SG", "SF,PF", "PF,C"]


def schedule(seed):
    # Pair active teams exactly once per day. A busy Wednesday stresses the bench.
    rng = Random(seed)
    grid = {team: ["-"] * 7 for team in TEAMS}
    for day, count in enumerate([18, 10, 26, 12, 20, 12, 16]):
        playing = rng.sample(TEAMS, count)
        for home, away in zip(playing[::2], playing[1::2]):
            grid[home][day], grid[away][day] = away, "@" + home
    return grid


def example():
    rng = Random(12)
    grid = schedule(71)
    teams = sorted(TEAMS, key=lambda t: (grid[t][2] == "-", t))

    def player(name, team, pos, avg, owned=True, status="OK"):
        minutes = round(min(36, 10 + avg * 0.6), 1)
        return dict(
            name=name,
            team=team,
            pos=pos,
            avg=avg,
            owned=owned,
            status=status,
            recent=round(avg * rng.uniform(0.75, 1.3), 1),
            recentGames=6,
            mpg=minutes,
            recentMpg=round(minutes + rng.uniform(-4, 4), 1),
        )

    names = [
        "Eli Vale",
        "Noah Cross",
        "Evan Ridge",
        "Jude Ellis",
        "Otis Bell",
        "Alex Wilder",
        "Nico Stone",
        "Malik Fields",
        "Toby Ames",
        "Cory Hart",
        "Rory Blake",
        "Theo Lane",
        "Drew Morris",
    ]
    roster = [
        player(name, teams[i], POSITIONS[i % 8], avg)
        for i, (name, avg) in enumerate(
            zip(names, [16, 18, 42, 36, 39, 34, 31, 28, 32, 30, 29, 27, 26])
        )
    ]
    roster.append(player("Jules Page", "MIL", "PF", 35, status="IR"))
    first = ["Cole", "Kian", "Max", "Robin", "Anton", "Cameron", "Dev", "Owen"]
    last = ["Reed", "Holt", "Banks", "Finch", "Moss", "Watts", "Rowe", "Quinn"]
    pool = [
        player(
            f"{first[i // 8]} {last[i % 8]}",
            TEAMS[(i * 7) % 30],
            POSITIONS[i % 8],
            round(rng.uniform(13, 26), 1),
            False,
            {8: "WA", 14: "O", 18: "DTD"}.get(i, "OK"),
        )
        for i in range(48)
    ]
    rivals = [
        player(
            f"{first[6 + i // 8]} {last[i % 8]}",
            TEAMS[(i * 11) % 30],
            POSITIONS[i % 8],
            rng.randint(22, 41),
        )
        for i in range(13)
    ]
    return dict(
        week="2026-12-14",
        schedule=grid,
        following=schedule(72),
        teamName="North Shore",
        remaining=4,
        players=roster + pool,
        matchup=dict(
            name="East Bay",
            score=161,
            opponentScore=178,
            period=9,
            asOf="2026-12-15T09:00:00-05:00",
            firstDay=1,
            remaining=3,
            players=rivals,
        ),
        history=[
            dict(
                period=i,
                home=1,
                away=2,
                homePoints=rng.randint(900, 1200),
                awayPoints=rng.randint(900, 1200),
            )
            for i in range(1, 9)
        ],
    )
