import { useState } from "react";
import type { Data, Player } from "./page";
import type { Cases } from "./scenarios";

export const methods = {
  season: "Season average",
  recent: "Recent blend",
  minutes: "Minutes trend",
};
export type Method = keyof typeof methods;
export type Estimates = Record<Method, number> & {
  expectedMinutes: number | null;
  rate: number | null;
  reason: string | null;
};
const tenth = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number | null) => (n == null ? "—" : n.toFixed(1));

export function projected(p: Player, model: Method, cases: Cases) {
  const e = p.estimates;
  if (!e || model === "season") return p;
  const limit =
    p.owned && p.status !== "IR" ? cases[p.name]?.minuteLimit : null;
  const avg =
    model === "minutes" &&
    limit &&
    e.expectedMinutes &&
    limit < e.expectedMinutes
      ? tenth((e.minutes * limit) / e.expectedMinutes)
      : e[model];
  return { ...p, avg };
}

export function dayValue(p: Player, game: string, data: Data, model: Method) {
  const factor =
    model === "minutes"
      ? data.opponentAdjustments?.[game.replace("@", "")]?.change
      : 0;
  return factor ? tenth(p.avg * (1 + factor)) : p.avg;
}

export function ProjectionDetails({
  data,
  cases,
  start,
  model,
  fmtDate,
}: {
  data: Data;
  cases: Cases;
  start: number;
  model: Method;
  fmtDate: (i: number) => string;
}) {
  const [name, choose] = useState("");
  const groups = [
    data.players.filter((p) => p.owned),
    data.players.filter((p) => !p.owned),
    data.matchup?.players || [],
  ];
  const all = groups.flat();
  const p =
    all.find((x) => x.name === name) ||
    groups[0].find((x) => x.status === "OK") ||
    all[0];
  if (!p?.estimates) return null;
  const e = p.estimates;
  const adjusted = projected(p, "minutes", cases);
  const diff = tenth(adjusted.avg - p.avg);
  const c = cases[p.name];
  const limit = c?.minuteLimit;
  const games = data.schedule[p.team].flatMap((g, d) =>
    g === "-" || d < start ? [] : [{ g, d }],
  );
  const modeled = Object.keys(data.opponentAdjustments || {}).length;
  return (
    <details className="scenario injuries modelDetails">
      <summary>
        Projection breakdown{" "}
        <span>
          {p.name} · {methods[model]} · {fmt(projected(p, model, cases).avg)}{" "}
          FP/G
        </span>
      </summary>
      <div className="simControls">
        <label>
          Compare player
          <select value={p.name} onChange={(ev) => choose(ev.target.value)}>
            {groups.map((group, i) => (
              <optgroup
                key={i}
                label={["My roster", "Player pool", data.matchup?.name][i]}
              >
                {group.map((x) => (
                  <option key={x.name}>{x.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {Object.entries(methods).map(([key, title]) => (
          <div className={model === key ? "on" : ""} key={key}>
            <small>{title}</small>
            <b>{fmt(key === "minutes" ? adjusted.avg : e[key as Method])}</b>
          </div>
        ))}
      </div>
      <p>
        {p.team} · {p.pos} · {p.status === "OK" ? "Active" : p.status} ·{" "}
        {p.recentGames ?? 0} games over the last 15 days. Estimates are per
        start.
      </p>
      <div className="modelInputs">
        <div>
          <small>Minutes per game</small>
          <b>
            {fmt(p.mpg)} → {fmt(p.recentMpg)}
          </b>
          <small>Season → last 15 days</small>
        </div>
        <div>
          <small>Expected minutes</small>
          <b>
            {fmt(
              limit && e.expectedMinutes
                ? Math.min(limit, e.expectedMinutes)
                : e.expectedMinutes,
            )}
          </b>
          <small>{limit ? "Limit set to " + limit : "Minutes trend"}</small>
        </div>
        <div>
          <small>Points per minute</small>
          <b>{e.rate?.toFixed(3) ?? "—"}</b>
          <small>Estimated rate</small>
        </div>
        <div>
          <small>Change from season</small>
          <b>
            {diff > 0 ? "+" : ""}
            {fmt(diff)}
          </b>
          <small>Fantasy points per game</small>
        </div>
      </div>
      <p>
        {e.reason
          ? e.reason + ". The minutes estimate uses season scoring."
          : "Recent games influence playing time more than scoring rate. The estimate stays within 25% of season scoring before minutes limits and opponent adjustments."}{" "}
        {limit && "The minutes limit applies only to Minutes trend."}
      </p>
      <div className="modelGames">
        {games.map(({ g, d }) => {
          const factor = data.opponentAdjustments?.[g.replace("@", "")];
          const out =
            p.status === "IR" ||
            (p.status === "O" && d < (c?.returns ?? 14)) ||
            c?.absent.includes(d);
          return (
            <div key={d}>
              <small>
                {fmtDate(d)} · {g}
              </small>
              <b>
                {out
                  ? "Out"
                  : fmt(dayValue(adjusted, g, data, "minutes")) + " pts"}
              </b>
              <small>
                {factor
                  ? (factor.change > 0 ? "+" : "") +
                    (factor.change * 100).toFixed(1) +
                    "% · " +
                    factor.samples +
                    " samples"
                  : "Neutral"}
              </small>
            </div>
          );
        })}
      </div>
      <p>
        Minutes trend by game, before lineup limits.{" "}
        {modeled
          ? modeled + " of 30 opponents have enough history."
          : "All opponents are neutral until there are at least 12 tracked player performances across three game days against a team."}
      </p>
    </details>
  );
}

type PlanScore = {
  model: Method;
  gain: number;
  loss: number;
  net: number;
  extra: number;
  missed: number;
  moves: { day: number; picks: string[]; drops: string[] }[];
};
export function ModelComparison({
  api,
  input,
  model,
  choose,
  fmt,
}: {
  api: (path: string, q: unknown) => Promise<PlanScore[]>;
  input: string;
  model: Method;
  choose: (method: Method) => void;
  fmt: (day: number) => string;
}) {
  const [result, set] = useState<{ key: string; rows: PlanScore[] }>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const query = JSON.parse(input);
  delete query.model;
  const key = JSON.stringify(query);
  async function run() {
    wait(true);
    fail("");
    try {
      set({ key, rows: await api("models", query) });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Comparison unavailable.");
    } finally {
      wait(false);
    }
  }
  const rows = result?.key === key ? result.rows : null;
  return (
    <section className="panel comparison">
      <div className="tools">
        <h3>Compare projections</h3>
        {rows ? (
          <span>Choose a model to update the plan</span>
        ) : (
          <button disabled={busy} onClick={run}>
            {busy ? "Comparing…" : "Compare all three"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {rows && (
        <>
          {rows.map((row) => (
            <button
              key={row.model}
              className="modelRow"
              aria-pressed={model === row.model}
              onClick={() => choose(row.model)}
            >
              <div>
                <b>{methods[row.model]}</b>
                <small>
                  {row.moves.length
                    ? row.moves
                        .map((m) => fmt(m.day) + " · " + m.picks.join(", "))
                        .join(" / ")
                    : "Hold roster"}
                </small>
              </div>
              <div>
                <small>Starts</small>+{row.extra} / −{row.missed}
              </div>
              <div>
                <small>Points</small>+{row.gain} / −{row.loss}
              </div>
              <div>
                <small>Net pts</small>
                <b>
                  {row.net > 0 ? "+" : ""}
                  {row.net.toFixed(1)}
                </b>
              </div>
            </button>
          ))}
          <p>
            Each model compares its plan with holding your roster. Only Minutes
            trend uses minutes limits and opponent adjustments.
          </p>
        </>
      )}
    </section>
  );
}
