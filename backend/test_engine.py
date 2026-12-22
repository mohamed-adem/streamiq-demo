from demo import example
from engine import solve, compare

sample = example()


def test_baseline():
    b = solve(sample, 0, 0, [])
    assert [len(x["games"]) for x in b] == [8, 4, 13, 7, 9, 6, 7]
    assert all(len(x["starts"]) <= 10 for x in b)
    assert all(not x["picks"] for x in b)


def test_flow():
    b = solve(sample, 1, 0, [])
    p = solve(sample, 1, 4, ["Eli Vale", "Noah Cross"])
    result = compare(sample, b, p)
    assert result["net"] > 0 and result["moves"] <= 4
    assert round(result["gain"] - result["loss"], 1) == result["net"]
    assert not set(n for d in p for n in d["picks"]) & {
        x["name"] for x in sample["players"] if x["status"] != "OK"
    }
    print(result["net"], [(d["day"], d["drops"], d["picks"]) for d in p])


def test_positions():
    data = dict(
        sample,
        players=[dict(sample["players"][0], name=str(i), pos="C") for i in range(7)],
    )
    assert len(solve(data, 0, 0, [])[0]["starts"]) == 4


def test_windows():
    data = dict(
        schedule={
            "A": ["A"] + ["-"] * 5 + ["A"],
            "B": ["-", "B", "B"] + ["-"] * 4,
            "C": ["-"] * 4 + ["C"] * 3,
        },
        players=[
            dict(sample["players"][0], team=t, name=t, owned=t == "A", avg=10)
            for t in "ABC"
        ],
    )
    b = solve(data, 0, 0, [])
    p = solve(data, 0, 2, ["A"])
    assert p[0]["starts"] and p[1]["picks"] == ["B"] and p[4]["picks"] == ["C"]
    x = compare(data, b, p)
    assert (x["added"], x["lost"], x["gain"], x["loss"]) == (5, 1, 50, 10)


def volume_case(one, two, extra=None):
    """A single roster spot can be held or streamed for the first two days."""
    players = [
        dict(name="Hold", team="A", avg=one, pos="C", status="OK", owned=True),
        dict(name="Stream", team="B", avg=two, pos="C", status="OK", owned=False),
    ]
    data = dict(
        players=players + (extra or []),
        schedule={"A": ["-", "X"], "B": ["X", "X"], "C": ["X", "-"]},
    )
    baseline = solve(data, 0, 0, [])
    return compare(data, baseline, solve(data, 0, 1, ["Hold"]))


def test_volume_matters_only_through_playable_points_then_starts():
    more = volume_case(35, 20)
    assert (more["total"], more["net"], more["extra"], more["missed"]) == (40, 5, 2, 1)
    # Equal points: two starts beat one despite the extra pickup.
    tied = volume_case(40, 20)
    assert tied["net"] == 0 and tied["plan"][0]["picks"] == ["Stream"]
    # No start bonus can buy a lower point total.
    lower = volume_case(40.1, 20)
    assert lower["moves"] == 0 and lower["total"] == 40.1
    # A zero projection cannot manufacture a tie-breaking start.
    assert volume_case(0, 0)["extra"] == 0


def test_volume_cannot_count_benched_or_displaced_points():
    # Four centers fill C and the three utility slots on day one.
    centers = [
        dict(name=str(i), team="C", avg=30, pos="C", status="OK", owned=True)
        for i in range(4)
    ]
    assert volume_case(35, 20, centers)["moves"] == 0
    centers[0]["avg"] = 3
    result = volume_case(35, 20, centers)
    assert (result["gain"], result["loss"], result["net"]) == (40, 38, 2)
    assert result["added"] - result["lost"] == 1
    assert result["extra"] - result["missed"] == 0


def test_equal_points_and_starts_preserve_pickups():
    options = [dict(name="Same", team="A", avg=40, pos="C", status="OK", owned=False)]
    assert volume_case(40, 10, options)["moves"] == 0


def test_two_week_tie_credits_starts_on_both_sides_of_sunday():
    data = dict(
        players=[
            dict(name="Hold", team="A", avg=40, pos="C", status="OK", owned=True),
            dict(name="Stream", team="B", avg=20, pos="C", status="OK", owned=False),
        ],
        schedule={"A": ["-"] * 7 + ["X"], "B": ["-"] * 6 + ["X", "X"]},
    )
    plan = solve(data, 6, 1, ["Hold"], next_budget=1)
    assert plan[0]["picks"] == ["Stream"]
    assert all("Stream" in d["starts"] for d in plan)
