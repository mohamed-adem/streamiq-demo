import { ArrowRight } from "lucide-react";
import { Portrait, starts as countStarts } from "./courtside";
import type { Player, Plan } from "./page";
import "./recommendation.css";

const days = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const signed = (n: number) => (n > 0 ? "+" : "") + n;

export function automaticDrops(roster: Player[]) {
  return roster
    .filter((p) => p.owned && p.status === "OK" && p.avg > 0)
    .sort((a, b) => a.avg - b.avg || a.name.localeCompare(b.name))
    .slice(0, 2)
    .map((p) => p.name);
}

export function DropGames({
  plan,
  player,
  schedule,
  day,
}: {
  plan: Plan;
  player: Player;
  schedule: Record<string, string[]>;
  day: number;
}) {
  // Drops take effect before the games on the move date.
  const games = plan.plan
    .filter((d) => d.day >= day && schedule[player.team][d.day] !== "-")
    .map((d) => days[d.day]);
  const starts = plan.baseline.filter(
    (d) => d.day >= day && d.starts[player.name],
  ).length;
  return (
    <>
      <span className="lostGames">
        {games.length === 0
          ? "No games lost"
          : games.length === 1
            ? "1 game lost"
            : games.length + " games lost"}
      </span>
      {games.length > 0 && " · " + games.join(", ")}
      {player.owned &&
        starts !== games.length &&
        " · " + starts + (starts === 1 ? " start" : " starts")}
      {!player.owned && " · Prior pickup"}
    </>
  );
}

export function Recommendation({
  plan,
  players,
  schedule,
  fmt,
  reason,
  available,
  automatic,
  options,
  manual,
}: {
  plan: Plan;
  players: Player[];
  schedule: Record<string, string[]>;
  fmt: (day: number) => string;
  reason: string;
  available: number;
  automatic: boolean;
  options: string[];
  manual: boolean;
}) {
  const moves = plan.plan.filter((d) => d.picks.length);
  const pickups = plan.moves;
  const heading = manual
    ? "Swap preview"
    : !pickups
      ? "Hold your roster"
      : plan.net === 0
        ? "Same points, more starts"
        : "Recommended pickups";
  const why = reason || "No eligible swap improves this projection.";
  return (
    <section
      className="panel recommendation"
      aria-label="Weekly recommendation"
      aria-live="polite"
    >
      <div className="recHead">
        <div>
          <small>
            SIMULATION · {fmt(plan.plan[0].day)} – {fmt(6)}
          </small>
          <h2>{heading}</h2>
          <div>
            {pickups} of {available} pickups ·{" "}
            {pickups > 0 && `${plan.base} → `}
            {plan.total} projected points
          </div>
          {!pickups && <div>{why}</div>}
          {!manual && automatic && options.length > 0 && (
            <div className="recScope">
              <strong>Auto</strong> · Only {options.join(" and ")} eligible to
              drop from your roster (lowest healthy season averages).
            </div>
          )}
        </div>
        <div className={"recNet" + (plan.net < 0 ? " negative" : "")}>
          <b>{signed(plan.net)} net pts</b>
          <span>
            {pickups > 0 && `${countStarts(plan.prior)} → `}
            {countStarts(plan.daily)} starts
            {pickups > 0 && ` (${signed(plan.extra - plan.missed)})`}
          </span>
        </div>
      </div>
      {moves.map((d, index) => (
        <div className="recDate" key={d.day}>
          <div className="recWhen">
            <strong>
              {days[d.day]} {fmt(d.day)}
            </strong>
            <small>{index ? "Follow-up" : "First move"}</small>
          </div>
          <div className="recList">
            {d.picks.map((name) => {
              const player = players.find((p) => p.name === name);
              const starts = plan.plan
                .filter((x) => x.starts[name])
                .map((x) => days[x.day]);
              return (
                <div className="recPerson" key={name}>
                  {player && <Portrait p={player} />}
                  <div>
                    <b>Add {name}</b>
                    <small>
                      {player?.team} · {player?.pos} ·{" "}
                      {starts.length
                        ? "Starts " + starts.join(", ")
                        : "No starts"}
                    </small>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="recList recOut">
            {d.drops.map((name) => {
              const player = players.find((p) => p.name === name);
              if (!player) return <div key={name}>Drop {name}</div>;
              return (
                <div className="recPerson" key={name}>
                  <Portrait p={player} />
                  <div>
                    <b>Drop {name}</b>
                    <small>
                      <DropGames
                        plan={plan}
                        player={player}
                        schedule={schedule}
                        day={d.day}
                      />
                    </small>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {!!pickups && (
        <div className="recTotals">
          {[
            ["Games", plan.added, plan.lost],
            ["Starts", plan.extra, plan.missed],
            ["Points", plan.gain, plan.loss],
          ].map(([label, plus, minus]) => (
            <div key={label}>
              <small>{label}</small>
              <b>+{plus}</b> <span>−{minus}</span>
            </div>
          ))}
        </div>
      )}
      <div className="recNote">
        {!manual && !automatic && options.length > 0 && (
          <div>Eligible drops · {options.join(", ")}</div>
        )}
        {moves.some((d) =>
          d.drops.some((n) => !players.find((p) => p.name === n)?.owned),
        ) && (
          <div>
            Weekly losses only count games from your original roster. Games left
            on prior pickups are shown separately above.
          </div>
        )}
        {pickups > 0 && (
          <div>
            Check availability and game locks in ESPN before making any move.
          </div>
        )}
      </div>
    </section>
  );
}

export function RecommendButton({ run }: { run: () => void }) {
  return (
    <button className="cta recommendButton" onClick={run}>
      Recommend pickups <ArrowRight size={16} />
    </button>
  );
}
