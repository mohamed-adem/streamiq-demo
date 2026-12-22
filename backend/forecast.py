"""Paired scenario simulations. No historical calibration is implied."""

from hashlib import blake2b

import numpy as np
from projections import points

TRIALS = 20000


def simulate(plan, players, lead):
    ratings = {p["name"]: p for p in players}

    def events(seq):
        return {(d["day"], name) for d in seq for name in d["starts"]}

    before, after, other = map(
        lambda key: events(plan[key]), ("prior", "daily", "opponent")
    )

    # A player-game gets the same draws in every strategy, including when
    # other starts change between calls or a player is marked unavailable.
    def stream(day, name):
        seed = blake2b(f"{day}:{name}".encode(), digest_size=16).digest()
        return np.random.default_rng(int.from_bytes(seed, "little")).standard_normal(
            TRIALS
        )

    streams = {event: stream(*event) for event in before | after | other}
    results = []
    for cv in (0.30, 0.45, 0.65):

        def draw(starts):
            out = np.zeros(TRIALS)
            for event in sorted(starts):
                avg = points(ratings[event[1]], event[0])
                out += avg + streams[event] * max(8, abs(avg) * cv)
            return out

        shared = lead - draw(other)
        no_moves = shared + draw(before)
        planned = shared + draw(after)

        def stats(scores):
            return dict(
                wins=int(np.count_nonzero(scores > 0)),
                win=round(float(100 * np.mean(scores > 0)), 1),
                band=np.round(np.quantile(scores, [0.1, 0.9]), 1).tolist(),
            )

        for extra in [0, 50, 100, 150]:
            results.append(
                dict(
                    variation=round(cv * 100),
                    extra=extra,
                    baseline=stats(no_moves - extra),
                    plan=stats(planned - extra),
                )
            )
    return dict(trials=TRIALS, scenarios=results)
