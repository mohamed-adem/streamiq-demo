import { ChevronDown, Lock, LockOpen } from "lucide-react";
import { Portrait, starts } from "./courtside";
import type { Budget, Plan, Player } from "./page";

const signed = (n: number) => (n > 0 ? "+" : "") + n;
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function PickupLimit({
  title,
  limit = 4,
  value,
  choose,
  disabled = false,
}: {
  title: string;
  limit?: number;
  value: number;
  choose: (cap: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="caps" role="group" aria-label={title}>
      {Array.from({ length: limit + 1 }, (_, i) => (
        <button
          key={i}
          disabled={disabled}
          aria-pressed={value === i}
          aria-label={title + " " + i}
          onClick={() => choose(i)}
        >
          {i}
        </button>
      ))}
    </div>
  );
}

export function WeeklyLimit({
  limit,
  value,
  choose,
  rows,
  failure,
  hasDrops,
}: {
  limit: number;
  value: number;
  choose: (cap: number) => void;
  rows?: Budget[];
  failure?: string;
  hasDrops: boolean;
}) {
  return (
    <section className="weeklyLimit">
      <div className="settingTitle">
        <h3>Max pickups</h3>
        <small>
          {limit - value} reserved · {limit} available
        </small>
      </div>
      <PickupLimit
        title="Max pickups"
        limit={limit}
        value={value}
        choose={choose}
      />
      {!limit ? (
        <p>No pickups left this week.</p>
      ) : !hasDrops ? (
        <p>Choose an eligible drop to compare pickup limits.</p>
      ) : failure ? (
        <p role="alert">{failure}</p>
      ) : !rows ? (
        <p role="status">Comparing pickup limits…</p>
      ) : (
        <>
          <div className="limitRow">
            <small>Limit</small>
            <small>Starts ±</small>
            <small>Projected</small>
            <small>Net pts</small>
            <small>Extra pts</small>
          </div>
          {rows.map((row) => (
            <button
              key={row.cap}
              className="limitRow"
              aria-label={
                "Use up to " +
                row.cap +
                " pickups, " +
                signed(row.gain) +
                " net points"
              }
              aria-pressed={row.cap === value}
              onClick={() => choose(row.cap)}
            >
              <b>{row.cap}</b>
              <span>{signed(row.starts)}</span>
              <span>{row.total.toFixed(1)}</span>
              <b>{signed(row.gain)}</b>
              <span>{row.cap ? signed(row.marginal) : "–"}</span>
            </button>
          ))}
          <small className="limitNote">
            Extra pts compares each limit with one fewer pickup.
          </small>
        </>
      )}
    </section>
  );
}

export function DropPicker({
  players,
  options,
  automatic,
  choose,
  reset,
}: {
  players: Player[];
  options: string[];
  automatic: boolean;
  choose: (names: string[]) => void;
  reset: () => void;
}) {
  return (
    <section className="dropPicker">
      <div className="settingTitle">
        <h3>
          Eligible drops <em>{options.length}</em>
        </h3>
        <div className="dropActions">
          <button aria-pressed={automatic} onClick={reset}>
            Auto
          </button>
          <button
            aria-pressed={!options.length && !automatic}
            onClick={() => choose([])}
          >
            Protect all
          </button>
        </div>
      </div>
      <div className="dropHint">
        <span>
          <LockOpen size={13} /> Eligible
        </span>
        <span>
          <Lock size={13} /> Protected
        </span>
        <small>Season FP/G</small>
      </div>
      <div className="rosterChoices">
        {[...players]
          .sort((a, b) => a.avg - b.avg || a.name.localeCompare(b.name))
          .map((p) => {
            const eligible = options.includes(p.name);
            return (
              <button
                key={p.name}
                aria-label={"Allow dropping " + p.name}
                aria-pressed={eligible}
                onClick={() =>
                  choose(
                    eligible
                      ? options.filter((name) => name !== p.name)
                      : [...options, p.name],
                  )
                }
              >
                <Portrait p={p} />
                <span>
                  {p.name}
                  {p.status !== "OK" && (
                    <small>{p.status === "O" ? "OUT" : p.status}</small>
                  )}
                </span>
                <span>{p.avg.toFixed(1)}</span>
                {eligible ? <LockOpen size={15} /> : <Lock size={14} />}
              </button>
            );
          })}
      </div>
    </section>
  );
}

export function DailyLineups({
  plan,
  fmt,
}: {
  plan: Plan;
  fmt: (day: number) => string;
}) {
  return (
    <section className="panel dailyReview">
      <div className="settingTitle">
        <h3>Daily lineups</h3>
        <small>
          {starts(plan.daily)} starts · {plan.total} projected pts
        </small>
      </div>
      <div className="dayColumns dayLabels">
        <span>Day</span>
        <span>Roster moves</span>
        <span>Starts</span>
        <span>Pts</span>
        <span>Net pts</span>
      </div>
      {plan.plan.map((d, i) => {
        const base = plan.baseline[i],
          score = plan.daily[i].points;
        const net = Math.round((score - plan.prior[i].points) * 10) / 10;
        const slots = Object.entries(d.starts).sort((a, b) =>
          a[1].localeCompare(b[1]),
        );
        const lost = Object.keys(base.starts).filter((n) => !d.starts[n]);
        const bench = d.games.filter((n) => !d.starts[n]);
        return (
          <details key={d.day} className="dayRow">
            <summary className="dayColumns">
              <span className="dayName">
                {days[d.day]} <small>{fmt(d.day)}</small>
              </span>
              <span className="dayMoves">
                {d.picks.length ? (
                  <>
                    <b>+ {d.picks.join(", ")}</b>
                    <span>− {d.drops.join(", ")}</span>
                  </>
                ) : (
                  <small>{d.games.length ? "Hold" : "No games"}</small>
                )}
              </span>
              <span className="dayCount">
                {slots.length}
                <small>/10</small>
              </span>
              <span>{score.toFixed(1)}</span>
              <b
                className={
                  net < 0 ? "dayMinus" : net > 0 ? "dayPlus" : "dayFlat"
                }
              >
                {signed(net)}
              </b>
              <ChevronDown size={16} />
            </summary>
            <div className="dayDetail">
              <p className="dayProjection">
                {score.toFixed(1)} projected pts ·{" "}
                {plan.prior[i].points.toFixed(1)} if you hold
              </p>
              {slots.length ? (
                <div className="dayStarters">
                  {slots.map(([name, slot]) => (
                    <div key={name}>
                      <small>{slot}</small>
                      <span className={!base.starts[name] ? "dayPlus" : ""}>
                        {!base.starts[name] ? "+ " : ""}
                        {name}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No projected starters.</p>
              )}
              {!!lost.length && (
                <p className="dayMinus">Lost starts · {lost.join(", ")}</p>
              )}
              {!!bench.length && (
                <p>Scheduled but sitting · {bench.join(", ")}</p>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}
