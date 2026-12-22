import { useEffect, useState } from "react";
import type { Data, Player } from "./page";
import type { Method } from "./projections";
import type { Cases } from "./scenarios";
import { Performance } from "./performance";
import { ArrowUpRight } from "lucide-react";

type Summary = { correct: number; picks: number; mae: number | null };
type Score = { points: number; against: number };
type Forecast = Score & { hit: boolean | null };
export type TestResults = {
  games: number;
  summary: { season: Summary; lastThree: Summary };
  weeks: (Score & { period: number; season: Forecast; lastThree: Forecast })[];
};
type Props = {
  data: Data;
  start: number;
  model: Method;
  availability: Cases;
  exclude: string[];
  flex: string[];
  setFlex: (names: string[]) => void;
  fmt: (day: number) => string;
  api: (path: string, q?: unknown) => Promise<any>;
  preview: (drop: string, pick: string, day: number) => void;
};
type Delta = {
  base: number;
  total: number;
  gain: number;
  loss: number;
  added: number;
  lost: number;
  extra: number;
  missed: number;
  net: number;
};
type Impact = {
  total: Delta;
  weeks: Delta[];
  changes: { day: number; added: string[]; lost: string[]; net: number }[];
};
const days = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const signed = (x: number) => (x > 0 ? "+" : "") + x.toFixed(1);
const sign = (x: number) => (x > 0 ? "positive" : x < 0 ? "negative" : "");
const diff = (a: number, b: number) => Math.round((a - b) * 10) / 10;
const scenario = ({ data, start, availability, model }: Props) => ({
  stamp: data.stamp,
  start,
  availability,
  model,
});

function useComparison<T>(
  api: Props["api"],
  path: string,
  body: object | null,
) {
  const key = body ? JSON.stringify(body) : "";
  const [response, set] = useState<{
    key: string;
    result?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    const timer = setTimeout(
      () =>
        api(path, JSON.parse(key))
          .then((result) => active && set({ key, result }))
          .catch((e) => active && set({ key, error: e.message })),
      160,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, path, key]);
  return response?.key === key
    ? response
    : { result: undefined, error: undefined };
}

export function Research(props: Props) {
  const [view, set] = useState("Breakouts");
  return (
    <div className="research">
      <div className="researchTabs">
        {["Breakouts", "Trades", "Backtest", "Performance"].map((name) => (
          <button
            key={name}
            aria-pressed={view === name}
            onClick={() => set(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === "Breakouts" ? (
        <Breakouts {...props} />
      ) : view === "Trades" ? (
        <Trades {...props} />
      ) : view === "Performance" ? (
        <Performance api={props.api} />
      ) : (
        <Backtest results={props.data.backtest} />
      )}
    </div>
  );
}

function Breakouts(props: Props) {
  const { data, exclude, start, flex, setFlex, api, preview, fmt } = props;
  const [minutes, setMinutes] = useState(false);
  const [drop, setDrop] = useState(data.remaining ? flex[0] || "" : "");
  const [sort, setSort] = useState("form");
  const pool = data.players.filter(
    (p) =>
      !p.owned && p.status === "OK" && p.avg > 0 && !exclude.includes(p.name),
  );
  const tracked = pool.filter((p) => p.recent != null && p.recentGames >= 3);
  const rows = tracked
    .map((p) => ({
      p,
      change: diff(p.recent, p.avg),
      minutes:
        p.recentMpg != null && p.mpg != null ? diff(p.recentMpg, p.mpg) : null,
      games: data.schedule[p.team].flatMap((g, i) =>
        i >= start && g !== "-" ? [i] : [],
      ),
    }))
    .filter((r) => r.change > 0 && r.games.length);
  const query =
    drop && data.remaining && rows.length
      ? { ...scenario(props), drop, picks: rows.map((r) => r.p.name) }
      : null;
  const { result, error } = useComparison<
    Record<string, Delta & { day: number }>
  >(api, "windows", query);
  const visible = rows
    .filter((r) => !minutes || r.minutes > 0)
    .sort((a, b) => {
      const rank = (r: typeof a) =>
        sort === "net" && result
          ? (result[r.p.name]?.net ?? -Infinity)
          : sort === "recent"
            ? r.p.recent
            : r.change;
      return (
        rank(b) - rank(a) || b.change - a.change || b.p.recent - a.p.recent
      );
    });
  const active = data.players.filter((p) => p.owned && p.status !== "IR");
  return (
    <section className="panel">
      <div className="tools">
        <h3>Rising free agents</h3>
        <span>
          {fmt(start)} – {fmt(6)} · {tracked.length} of {pool.length} eligible
          players with recent stats
        </span>
      </div>
      <div className="researchControls">
        <label>
          Compare one drop
          <select
            value={drop}
            disabled={!data.remaining}
            onChange={(e) => {
              const name = e.target.value;
              setDrop(name);
              setSort(name ? "net" : "form");
            }}
          >
            <option value="">
              {data.remaining ? "Select a player" : "No pickups left"}
            </option>
            {active.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Rank by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="form">Scoring increase</option>
            <option value="recent">Last 15 days</option>
            <option value="net" disabled={!drop}>
              Net points
            </option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={minutes}
            onChange={(e) => setMinutes(e.target.checked)}
          />{" "}
          Minutes up
        </label>
      </div>
      <p aria-live="polite">
        {error ||
          (query && !result
            ? "Checking each pickup date…"
            : drop
              ? "One pickup through Sunday. " +
                (flex.includes(drop)
                  ? "Select a date to review the swap in Optimizer."
                  : "Select a date to unlock " +
                    drop +
                    " and preview that swap in Optimizer.") +
                " A dash means no projected start."
              : "Choose a drop to find the best pickup day. Comparing players here keeps your existing protections.")}
      </p>
      {visible.length ? (
        <div className="scroll">
          <table className="risers">
            <thead>
              <tr>
                <th>Player</th>
                {drop && (
                  <>
                    <th>Best pickup</th>
                    <th>Net pts</th>
                    <th>Games + / −</th>
                    <th>Starts + / −</th>
                    <th>Pts + / −</th>
                  </>
                )}
                <th>Δ FP/G</th>
                <th>Season</th>
                <th>Last 15d</th>
                <th>Recent GP</th>
                <th>Δ min/G</th>
                <th>Games left</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ p, change, minutes, games }) => {
                const move = result?.[p.name];
                return (
                  <tr key={p.name}>
                    <th scope="row">
                      {p.name}
                      <small>
                        {p.team} · {p.pos}
                      </small>
                    </th>
                    {drop && (
                      <>
                        <td>
                          {move ? (
                            <button
                              onClick={() => {
                                if (!flex.includes(drop))
                                  setFlex([...flex, drop]);
                                preview(drop, p.name, move.day);
                              }}
                              aria-label={
                                "Preview " + p.name + " on " + fmt(move.day)
                              }
                            >
                              {days[move.day]} {fmt(move.day)}{" "}
                              <ArrowUpRight size={14} />
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {move ? (
                            <b className={sign(move.net)}>{signed(move.net)}</b>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {move ? "+" + move.added + " / −" + move.lost : "—"}
                        </td>
                        <td>
                          {move ? "+" + move.extra + " / −" + move.missed : "—"}
                        </td>
                        <td>
                          {move
                            ? "+" +
                              move.gain.toFixed(1) +
                              " / −" +
                              move.loss.toFixed(1)
                            : "—"}
                        </td>
                      </>
                    )}
                    <td className="positive">
                      <b>{signed(change)}</b>
                    </td>
                    <td>{p.avg.toFixed(1)}</td>
                    <td>{p.recent.toFixed(1)}</td>
                    <td>{p.recentGames}</td>
                    <td className={sign(minutes)}>
                      {minutes == null ? "—" : signed(minutes)}
                    </td>
                    <td>{games.map((i) => days[i]).join(" · ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p>
          {tracked.length
            ? "No rising players match these filters and dates."
            : "Sync with ESPN API to load 15-day player stats."}
        </p>
      )}
      <p>
        Changes compare fantasy points and minutes per game over the last 15
        days with season averages. Minimum three recent games. Net points use
        the selected projection.
      </p>
    </section>
  );
}

function Package({
  title,
  roster,
  selected,
  update,
}: {
  title: string;
  roster: Player[];
  selected: string[];
  update: (s: string[]) => void;
}) {
  return (
    <div>
      <h3>
        {title} <small>{selected.length} / 3</small>
      </h3>
      {selected.map((name) => (
        <button
          className="removePlayer"
          key={name}
          onClick={() => update(selected.filter((n) => n !== name))}
          aria-label={"Remove " + name}
        >
          {name} <span>×</span>
        </button>
      ))}
      {selected.length < 3 && (
        <select
          aria-label={title}
          value=""
          onChange={(e) => update([...selected, e.target.value])}
        >
          <option value="" disabled>
            Choose player
          </option>
          {roster
            .filter(
              (p) => p.owned && p.status !== "IR" && !selected.includes(p.name),
            )
            .map((p) => (
              <option key={p.name} value={p.name}>
                {p.name} · {p.pos} · {p.avg.toFixed(1)}
                {p.status === "OK" ? "" : " · " + p.status}
              </option>
            ))}
        </select>
      )}
    </div>
  );
}

function TradeReport({
  impact,
  title,
  fmt,
  start,
}: {
  impact: Impact;
  title: string;
  fmt: Props["fmt"];
  start: number;
}) {
  return (
    <section className="panel">
      <div className="tools">
        <h3>{title}</h3>
        <span>
          <b className={sign(impact.total.net)}>
            {signed(impact.total.net)} pts
          </b>
        </span>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Period</th>
              <th>Before</th>
              <th>After</th>
              <th>Net pts</th>
              <th>Games + / −</th>
              <th>Starts + / −</th>
              <th>Points + / −</th>
            </tr>
          </thead>
          <tbody>
            {[
              ...impact.weeks,
              ...(impact.weeks.length > 1 ? [impact.total] : []),
            ].map((r, i) => (
              <tr key={i}>
                <th scope="row">
                  {i === 2
                    ? "Combined"
                    : fmt(i ? 7 : start) + " – " + fmt(i * 7 + 6)}
                </th>
                <td>{r.base.toFixed(1)}</td>
                <td>{r.total.toFixed(1)}</td>
                <td className={sign(r.net)}>
                  <b>{signed(r.net)}</b>
                </td>
                <td>
                  +{r.added} / −{r.lost}
                </td>
                <td>
                  +{r.extra} / −{r.missed}
                </td>
                <td>
                  +{r.gain.toFixed(1)} / −{r.loss.toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {impact.changes.length ? (
        <details>
          <summary>Changed starts · {impact.changes.length} days</summary>
          {impact.changes.map((c) => (
            <div className="tradeDay" key={c.day}>
              <b>{fmt(c.day)}</b>
              <div>
                {c.added.length > 0 && (
                  <div className="positive">+ {c.added.join(", ")}</div>
                )}
                {c.lost.length > 0 && (
                  <div className="negative">− {c.lost.join(", ")}</div>
                )}
              </div>
              <b className={sign(c.net)}>{signed(c.net)}</b>
            </div>
          ))}
        </details>
      ) : (
        <p>No starts change in this window.</p>
      )}
    </section>
  );
}

function Trades(props: Props) {
  const { data, start, api, fmt } = props;
  const [send, setSend] = useState<string[]>([]),
    [receive, setReceive] = useState<string[]>([]),
    [date, setDate] = useState(start);
  const day = Math.max(date, start);
  const end = data.following ? 13 : 6;
  const ready = send.length > 0 && send.length === receive.length;
  const { result, error } = useComparison<{ yours: Impact; theirs: Impact }>(
    api,
    "trade",
    ready ? { ...scenario(props), send, receive, day } : null,
  );
  if (!data.matchup)
    return (
      <section className="panel">
        <p>Sync with ESPN API to load your current opponent’s roster.</p>
      </section>
    );
  const margin = result
    ? diff(result.yours.weeks[0].net, result.theirs.weeks[0].net)
    : null;
  return (
    <div className="trade">
      <section className="panel">
        <div className="tools">
          <h3>Trade simulator</h3>
          <span>
            {fmt(start)} – {fmt(end)} · No pickups or ESPN transactions
          </span>
        </div>
        <div className="packages">
          <Package
            title="You send"
            roster={data.players}
            selected={send}
            update={setSend}
          />
          <Package
            title={"You get from " + data.matchup.name}
            roster={data.matchup.players}
            selected={receive}
            update={setReceive}
          />
          <label>
            Effective before games on
            <select value={day} onChange={(e) => setDate(+e.target.value)}>
              {Array.from({ length: end - start + 1 }, (_, i) => i + start).map(
                (i) => (
                  <option key={i} value={i}>
                    {days[i % 7]} {fmt(i)}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
        <p>
          Choose equal packages of up to three non-IR players per side. The
          lists show season FP/G. Both lineups use your projection and injury
          settings.
        </p>
        <div className="tradeMargin" aria-live="polite">
          {!ready
            ? send.length || receive.length
              ? "Match the player count on both sides."
              : "Select a player from each roster to compare lineups."
            : error ||
              (!result ? (
                "Recalculating both lineups…"
              ) : (
                <>
                  This week’s projected margin changes by{" "}
                  <b className={sign(margin)}>{signed(margin)} pts</b>
                </>
              ))}
        </div>
      </section>
      {result && (
        <>
          <TradeReport
            impact={result.yours}
            title={data.teamName}
            fmt={fmt}
            start={start}
          />
          <TradeReport
            impact={result.theirs}
            title={data.matchup.name}
            fmt={fmt}
            start={start}
          />
        </>
      )}
    </div>
  );
}

function Backtest({ results }: { results?: TestResults }) {
  if (!results?.games)
    return (
      <section className="panel">
        <p>
          Sync with ESPN API to compare forecasts once both teams have at least
          four completed matchups.
        </p>
      </section>
    );
  const models = ["season", "lastThree"] as const;
  const score = (s: Score) => s.points + " – " + s.against;
  return (
    <section className="panel">
      <div className="tools">
        <h3>League forecast accuracy</h3>
        <span>
          {results.games} matchups tested · first three results per team used
          for training
        </span>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Team scoring model</th>
              <th>Winners picked</th>
              <th>Accuracy</th>
              <th>Mean absolute error per team</th>
            </tr>
          </thead>
          <tbody>
            {models.map((key) => {
              const s = results.summary[key];
              return (
                <tr key={key}>
                  <th>
                    {key === "season"
                      ? "Season to date"
                      : "Last three matchups"}
                  </th>
                  <td>
                    {s.correct} / {s.picks}
                  </td>
                  <td>
                    <b>
                      {s.picks
                        ? ((100 * s.correct) / s.picks).toFixed(1) + "%"
                        : "—"}
                    </b>
                  </td>
                  <td>{s.mae.toFixed(1)} pts</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        Each forecast uses only earlier matchups. Tied predictions and tied
        scores count toward point error and are excluded from winner accuracy.
      </p>
      {results.weeks.length > 0 && (
        <>
          <div className="tools">
            <h3>Your team’s results</h3>
            <span>Your score appears first</span>
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Matchup</th>
                  <th>Final score</th>
                  <th>Season forecast</th>
                  <th>Last three forecast</th>
                </tr>
              </thead>
              <tbody>
                {results.weeks.map((w) => (
                  <tr key={w.period}>
                    <th>Week {w.period}</th>
                    <td>
                      <b>{score(w)}</b>
                    </td>
                    {models.map((key) => (
                      <td key={key}>
                        {score(w[key])}{" "}
                        <small
                          className={
                            w[key].hit == null
                              ? ""
                              : w[key].hit
                                ? "positive"
                                : "negative"
                          }
                        >
                          {w[key].hit == null
                            ? "Tie"
                            : w[key].hit
                              ? "Hit"
                              : "Miss"}
                        </small>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p>
        These forecasts use weekly scores alone. Testing past pickup decisions
        or win probabilities would also require rosters and available players as
        they stood each week.
      </p>
    </section>
  );
}
