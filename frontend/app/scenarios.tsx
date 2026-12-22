import { PickupLimit } from "./plan-controls";
import { useState } from "react";

type Interval = { win: number; wins: number; band: [number, number] };
export type Odds = {
  trials: number;
  scenarios: {
    variation: number;
    extra: number;
    baseline: Interval;
    plan: Interval;
  }[];
};
type Person = {
  mpg?: number | null;
  name: string;
  team: string;
  status: string;
};
export type Cases = Record<
  string,
  { absent: number[]; returns?: number; minuteLimit?: number }
>;
type Grid = Record<string, string[]>;
type Week = {
  points: number;
  starts: number;
  moves: { day: number; picks: string[]; drops: string[] }[];
};
type Outlook = { joint: Week[]; separate: Week[]; delta: number };
const weekdays = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const signed = (n: number) => (n > 0 ? "+" : "") + n.toFixed(1);
const label = (d: number, fmt: (d: number) => string) =>
  weekdays[d % 7] + " " + fmt(d);

export function OddsPanel({ data }: { data: Odds }) {
  const [spread, V] = useState(45),
    [extra, E] = useState(0);
  const simulation = data.scenarios.find(
    (x) => x.variation === spread && x.extra === extra,
  )!;
  const pct = (x: Interval) =>
    x.win >= 100 ? ">99.9%" : x.win === 0 ? "<0.1%" : x.win.toFixed(1) + "%";
  return (
    <section className="panel scenario odds">
      <div className="tools">
        <h3>Simulated win probability</h3>
        <span>{data.trials.toLocaleString()} trials · current week</span>
      </div>
      <div className="simControls">
        <label>
          Scoring variability
          <select value={spread} onChange={(e) => V(+e.target.value)}>
            {[30, 45, 65].map((n) => (
              <option key={n} value={n}>
                {n}%
              </option>
            ))}
          </select>
        </label>
        <label>
          Extra opponent points
          <select value={extra} onChange={(e) => E(+e.target.value)}>
            {[0, 50, 100, 150].map((n) => (
              <option key={n} value={n}>
                +{n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="probRow">
        <small>Strategy</small>
        <small>Win rate</small>
        <small>Middle 80% of margins</small>
      </div>
      {[simulation.baseline, simulation.plan].map((x, i) => (
        <div className="probRow" key={i}>
          <b>{i ? "Your plan" : "No moves"}</b>
          <div>
            <b>{pct(x)}</b>
            <i>
              <u style={{ width: x.win + "%" }} />
            </i>
          </div>
          <span>
            {signed(x.band[0])} to {signed(x.band[1])}
          </span>
        </div>
      ))}
      <p>
        Scenario estimate using the saved score and full days left. Extra
        opponent points stress-test possible pickups or unfinished games. These
        odds have not been calibrated against historical results.
      </p>
      <details>
        <summary>How the simulation works</summary>
        <p>
          Each legal start has an independent normal score centered on its
          projection. The standard deviation is the selected percentage of that
          projection, with a minimum of 8 points. Shared starts use the same
          random outcomes in both plans. Rosters and injuries stay as modeled. A
          tie counts as a non-win. The range spans the 10th to 90th percentiles
          of your final point margin.
        </p>
      </details>
    </section>
  );
}

export function AvailabilityPanel({
  minutes,
  roster,
  opponent,
  schedule,
  following,
  start,
  fmt,
  cases,
  update,
}: {
  minutes: boolean;
  roster: Person[];
  opponent: Person[];
  schedule: Grid;
  following?: Grid | null;
  start: number;
  fmt: (d: number) => string;
  cases: Cases;
  update: (x: Cases) => void;
}) {
  const [name, N] = useState("");
  const all = [...roster, ...opponent];
  const player = all.find((p) => p.name === name) || all[0];
  if (!player) return null;
  const key = player.name;
  const state = cases[key] || { absent: [] };
  const change = (item: Cases[string]) => {
    const next = { ...cases };
    if (item.absent.length || item.returns != null || item.minuteLimit != null)
      next[key] = item;
    else delete next[key];
    update(next);
  };
  const games = [...schedule[player.team], ...(following?.[player.team] || [])]
    .map((g, d) => ({ g, d }))
    .filter((x) => x.d >= start && x.g !== "-");
  const count = Object.keys(cases).length;
  return (
    <details className="scenario injuries">
      <summary>
        Injury scenarios{" "}
        <span>
          {count
            ? count + " active · " + Object.keys(cases).join(", ")
            : "Try missed games or a return date"}
        </span>
      </summary>
      <div className="simControls">
        <label>
          Player
          <select value={key} onChange={(e) => N(e.target.value)}>
            {[roster, opponent].map((group, i) => (
              <optgroup key={i} label={i ? "Opponent" : "My roster"}>
                {group.map((p) => (
                  <option value={p.name} key={p.name}>
                    {p.name} · {p.status}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {player.status === "O" && (
          <label>
            First game back
            <select
              value={state.returns ?? -1}
              onChange={(e) =>
                change({
                  ...state,
                  absent: [],
                  returns: +e.target.value < 0 ? undefined : +e.target.value,
                })
              }
            >
              <option value="-1">Stay out</option>
              {games.map(({ d }) => (
                <option key={d} value={d}>
                  {label(d, fmt)}
                </option>
              ))}
            </select>
          </label>
        )}
        {minutes && !!player.mpg && (
          <label>
            Minutes limit per game
            <select
              value={state.minuteLimit ?? ""}
              onChange={(e) =>
                change({
                  ...state,
                  minuteLimit: e.target.value ? +e.target.value : undefined,
                })
              }
            >
              <option value="">No limit</option>
              {Array.from({ length: 48 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1} min
                </option>
              ))}
            </select>
          </label>
        )}
        {count > 0 && (
          <button className="resetCase" onClick={() => update({})}>
            Reset all
          </button>
        )}
      </div>
      <div className="absenceDays">
        {games.map(({ g, d }) => {
          const unavailable =
            player.status === "O" && d < (state.returns ?? 14);
          const skip = state.absent.includes(d);
          return (
            <button
              key={d}
              disabled={unavailable}
              aria-pressed={skip}
              onClick={() =>
                change({
                  ...state,
                  absent: skip
                    ? state.absent.filter((x) => x !== d)
                    : [...state.absent, d],
                })
              }
            >
              <small>{label(d, fmt)}</small>
              <b>{g}</b>
              <span>{unavailable || skip ? "Out" : "Playing"}</span>
            </button>
          );
        })}
        {!games.length && <p>No scheduled games in this window.</p>}
      </div>
      <p>
        Toggle a game to sit this player. The optimizer fills the slot when
        possible. These assumptions apply to both strategies. Next week only
        affects the two-week comparison. IR players stay off the active roster.
      </p>
      {Object.entries(cases).map(([n, item]) => (
        <button className="caseLine" key={n} onClick={() => N(n)}>
          <b>{n}</b>
          {item.minuteLimit
            ? item.minuteLimit +
              " min limit" +
              (minutes ? " · " : " (Minutes trend only) · ")
            : ""}
          {item.returns != null ? "Back " + fmt(item.returns) + " " : ""}
          {item.absent.length
            ? "Out " + item.absent.map((d) => fmt(d)).join(", ")
            : ""}
        </button>
      ))}
    </details>
  );
}

export function OutlookPanel({
  cap,
  setCap,
  input,
  request,
  fmt,
  enabled,
  unlocked,
}: {
  input: string;
  request: (path: string, q?: unknown) => Promise<Outlook>;
  cap: number;
  setCap: (n: number) => void;
  fmt: (d: number) => string;
  enabled: boolean;
  unlocked: number;
}) {
  const [busy, W] = useState(false),
    [error, H] = useState(""),
    [out, A] = useState<Outlook>(),
    [joint, J] = useState(true);
  async function run() {
    W(true);
    H("");
    try {
      A(await request("outlook", { ...JSON.parse(input), nextBudget: cap }));
    } catch (e) {
      H(e instanceof Error ? e.message : "Could not compare plans.");
    } finally {
      W(false);
    }
  }
  const weeks = out && (joint ? out.joint : out.separate);
  return (
    <section className="panel scenario outlook">
      <div className="twoWeekHeader">
        <div>
          <h3>Two-week planner</h3>
          <small>
            {fmt(7)} – {fmt(13)}
          </small>
        </div>
        {enabled && !!unlocked && (
          <>
            <div className="nextLimit">
              <b>Next week’s pickups</b>
              <PickupLimit
                title="Next week’s pickup limit"
                disabled={busy}
                value={cap}
                choose={(n) => {
                  if (n !== cap) {
                    setCap(n);
                    A(undefined);
                    H("");
                  }
                }}
              />
            </div>
            <button disabled={busy} onClick={run} className="cta">
              {busy ? "Comparing…" : "Compare two weeks"}
            </button>
          </>
        )}
      </div>
      {!enabled ? (
        <p>Sync ESPN for next week’s schedule.</p>
      ) : !unlocked ? (
        <p>Choose a drop above to compare both weeks.</p>
      ) : (
        <>
          {error && <p role="alert">{error}</p>}
          {out && weeks && (
            <>
              <div className="weeksRow">
                <small>Strategy</small>
                <small>This week</small>
                <small>
                  {fmt(7)} – {fmt(13)}
                </small>
                <small>Total</small>
              </div>
              {[out.separate, out.joint].map((w, i) => (
                <button
                  className="weeksRow"
                  key={i}
                  aria-pressed={joint === !!i}
                  onClick={() => J(!!i)}
                >
                  <b>{i ? "Both weeks" : "This week first"}</b>
                  {w.map((r, k) => (
                    <span key={k}>
                      {r.points.toFixed(1)}
                      <small>{r.starts} starts</small>
                    </span>
                  ))}
                  <b>{(w[0].points + w[1].points).toFixed(1)}</b>
                </button>
              ))}
              <div className="weeksRow">
                <b>Difference</b>
                {out.joint.map((r, i) => (
                  <span key={i}>
                    {signed(r.points - out.separate[i].points)}
                  </span>
                ))}
                <b>{signed(out.delta)}</b>
              </div>
              <p>
                Choose a strategy to preview its moves. Your weekly plan stays
                unchanged.
              </p>
              <div className="weekWindows">
                {weeks.map((w, i) => (
                  <div className="window" key={i}>
                    <b>
                      {i ? "Next week" : "This week"} ·{" "}
                      {w.moves.reduce((t, x) => t + x.picks.length, 0)} pickups
                    </b>
                    {w.moves.map((m) => (
                      <div className="move" key={m.day}>
                        <small>{label(m.day, fmt)}</small>
                        <div>
                          <b>+ {m.picks.join(", ")}</b>
                          <div>− {m.drops.join(", ")}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <details className="weekHelp">
                <summary>How these strategies work</summary>
                <p>
                  “This week first” keeps the current plan and then optimizes
                  next week. “Both weeks” maximizes their combined points. Your
                  lineup carries over, pickup limits reset Monday and dropped
                  players can’t return during the simulation.
                </p>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}
