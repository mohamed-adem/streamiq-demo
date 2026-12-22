import { useEffect, useState } from "react";

type Api = (path: string, q?: unknown) => Promise<any>;
type Score = { net: number; gain: number; loss: number };
type Tracked = {
  model: string;
  query: {
    flexible: string[];
    budget: number;
    exclude: string[];
    availability: Record<string, unknown>;
    forced: unknown;
  };
  projection: Score & {
    extra: number;
    missed: number;
    added: number;
    lost: number;
  };
  matched: number;
  needed: number;
  actual: Score | null;
  moves: { day: string; picks: string[]; drops: string[] }[];
  changes: { day: string; name: string; direction: string }[];
};
type Entry = {
  kind: string;
  date: string;
  created: string;
  stamp: string;
  week: string;
  roster: number;
  pool: number;
  remaining: number;
  opponent?: string;
  reason?: string;
  plans: Tracked[];
};
type Report = {
  accuracy: { model: string; count: number; bias: number; error: number }[];
  entries: Entry[];
  stats: {
    model: string;
    count: number;
    positive: number;
    average: number;
    error: number;
  }[];
};
const number = (n: number) => (n > 0 ? "+" : "") + n.toFixed(1);
const date = (day: string) =>
  new Date(day + "T12:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const stamp = (value: string) =>
  new Date(value).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  }) + " ET";
function Net({ score }: { score: Score }) {
  return (
    <b className={score.net > 0 ? "positive" : score.net < 0 ? "negative" : ""}>
      {number(score.net)}
    </b>
  );
}

export function SavePlan({ api, input }: { api: Api; input: string }) {
  const [saving, setSaving] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("tracking", JSON.parse(input));
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the plan.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="savePlan">
      <button disabled={saving || done} onClick={save}>
        {done ? "Plan saved" : saving ? "Saving…" : "Track this plan"}
      </button>
      <small role={error ? "alert" : "status"}>
        {error ||
          (done
            ? "View it in Research → Performance."
            : "Compare these starts with future ESPN results. Simulation only.")}
      </small>
    </div>
  );
}

function HistoryEntry({ entry }: { entry: Entry }) {
  const auto = entry.kind === "daily";
  return (
    <section className="panel historyEntry">
      <div className="tools">
        <h3>
          {stamp(entry.created)} <em>{auto ? "Daily" : "Saved"}</em>
        </h3>
        <span>
          {entry.roster} rostered · {entry.pool} listings · {entry.remaining}{" "}
          pickups left{entry.opponent ? " · vs " + entry.opponent : ""}
        </span>
      </div>
      {!auto && <p>Based on the {stamp(entry.stamp)} import.</p>}
      {entry.reason && <p>{entry.reason}</p>}
      {entry.plans.map((plan) => (
        <details key={plan.model} className="prediction">
          <summary>
            <div>
              <b>{plan.model}</b>
              <small>
                {plan.moves.length
                  ? plan.moves[0].picks.join(", ") +
                    " · " +
                    date(plan.moves[0].day)
                  : "Hold roster"}
              </small>
            </div>
            <div>
              <small>Projected</small>
              <Net score={plan.projection} />
            </div>
            <div>
              <small>
                {plan.actual ? "Estimated result" : "Scored starts"}
              </small>
              {plan.actual ? (
                <Net score={plan.actual} />
              ) : plan.needed ? (
                plan.matched + " / " + plan.needed
              ) : (
                "—"
              )}
            </div>
          </summary>
          <div className="predictionBody">
            <p>
              {auto ? "Benchmark drop" : "Eligible drops"} ·{" "}
              {plan.query.flexible.join(", ")} ·{" "}
              {plan.query.forced
                ? "Fixed swap"
                : "Up to " + plan.query.budget + " pickups"}{" "}
              · {plan.query.exclude.length} excluded ·{" "}
              {Object.keys(plan.query.availability).length} injury overrides
            </p>
            {plan.moves.map((m) => (
              <div key={m.day} className="tradeDay">
                <b>{date(m.day)}</b>
                <div>
                  <div className="positive">+ {m.picks.join(", ")}</div>
                  <div className="negative">− {m.drops.join(", ")}</div>
                </div>
              </div>
            ))}
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Comparison</th>
                    <th>Games + / −</th>
                    <th>Starts + / −</th>
                    <th>Gained</th>
                    <th>Lost</th>
                    <th>Net pts</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>Projection</th>
                    <td>
                      +{plan.projection.added} / −{plan.projection.lost}
                    </td>
                    <td>
                      +{plan.projection.extra} / −{plan.projection.missed}
                    </td>
                    <td>{plan.projection.gain}</td>
                    <td>{plan.projection.loss}</td>
                    <td>
                      <Net score={plan.projection} />
                    </td>
                  </tr>
                  {plan.actual && (
                    <tr>
                      <th>ESPN estimate</th>
                      <td>—</td>
                      <td>—</td>
                      <td>{plan.actual.gain}</td>
                      <td>{plan.actual.loss}</td>
                      <td>
                        <Net score={plan.actual} />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {plan.changes.length > 0 && (
              <p>
                Changed starts ·{" "}
                {plan.changes
                  .map(
                    (c) =>
                      date(c.day) +
                      (c.direction === "in" ? " + " : " − ") +
                      c.name,
                  )
                  .join(" · ")}
              </p>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}

export function Performance({ api }: { api: Api }) {
  const [report, set] = useState<Report>(),
    [error, fail] = useState(""),
    [filter, choose] = useState("All");
  useEffect(() => {
    let active = true;
    const refresh = () =>
      api("tracking")
        .then((r) => {
          if (active) {
            set(r);
            fail("");
          }
        })
        .catch((e) => {
          if (active) fail(e.message);
        });
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);
  if (error) return <p role="alert">{error}</p>;
  if (!report) return <p>Loading snapshot history…</p>;
  const daily = report.entries.filter((e) => e.kind === "daily");
  const entries = report.entries.filter(
    (e) => filter === "All" || e.kind === filter,
  );
  return (
    <div className="performance">
      <section className="panel">
        <div className="tools">
          <h3>Streaming performance</h3>
          <span>
            {daily.length} daily snapshots ·{" "}
            {report.entries.length - daily.length} saved plans
          </span>
        </div>
        {report.stats.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Scored plans</th>
                  <th>Positive</th>
                  <th>Mean net pts</th>
                  <th>Mean absolute error</th>
                </tr>
              </thead>
              <tbody>
                {report.stats.map((s) => (
                  <tr key={s.model}>
                    <th>{s.model}</th>
                    <td>{s.count}</td>
                    <td>
                      {s.positive} / {s.count}
                    </td>
                    <td>{number(s.average)}</td>
                    <td>{s.error.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            Waiting for results. A plan is scored once every changed start has a
            before and after ESPN total.
          </p>
        )}
        <p>
          Daily forecasts test replacing the healthy player with the lowest
          season average. Your roster protections stay in place. Use “Track this
          plan” in Optimizer to save a different comparison.
        </p>
        <details className="method">
          <summary>How snapshots and scoring work</summary>
          <p>
            Enable Daily snapshots in the Chrome extension. It checks every 15
            minutes and captures once per day from 9 am Eastern while Chrome is
            running. Leave ESPN signed in. Open StreamIQ to receive any queued
            days.
          </p>
          <p>
            Results estimate the point difference versus holding your roster
            using changes in ESPN season totals between consecutive pregame
            snapshots. Stat corrections can affect results. Missing players and
            missed days can leave a plan unscored. Plans may overlap and do not
            represent actual roster moves.
          </p>
        </details>
      </section>
      <section className="panel historyEntry">
        <div className="tools">
          <h3>Player forecast accuracy</h3>
          <span>Same games for all models</span>
        </div>
        {report.accuracy?.length ? (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Player games</th>
                    <th>Mean absolute error</th>
                    <th>Average over / under</th>
                  </tr>
                </thead>
                <tbody>
                  {report.accuracy.map((x) => (
                    <tr key={x.model}>
                      <th>{x.model}</th>
                      <td>{x.count}</td>
                      <td>{x.error.toFixed(2)} pts</td>
                      <td>
                        {x.bias > 0 ? "+" : ""}
                        {x.bias.toFixed(2)} pts
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Lower absolute error is better. A positive average means the model
              projected too many points. Only recorded appearances with all
              three pregame estimates count.
            </p>
          </>
        ) : (
          <p>
            Waiting for consecutive pregame snapshots with all three estimates.
            Missed games and past imports without forecasts are excluded.
          </p>
        )}
      </section>
      <div className="tools">
        <h3>Forecast history</h3>
        <select
          aria-label="History filter"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option>All</option>
          <option value="daily">Daily</option>
          <option value="saved">Saved</option>
        </select>
        <span>Eastern time · newest first</span>
      </div>
      {entries.length ? (
        entries.map((e) => <HistoryEntry key={e.kind + e.created} entry={e} />)
      ) : (
        <p>
          {filter === "saved"
            ? "Track a pickup plan from Optimizer to see it here."
            : "No snapshots here yet. Enable Daily snapshots in the StreamIQ Chrome extension."}
        </p>
      )}
    </div>
  );
}
