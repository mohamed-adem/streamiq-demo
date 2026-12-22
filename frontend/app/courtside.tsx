import Image from "next/image";
import { useEffect, useState, useRef } from "react";
import {
  Sun,
  Moon,
  RefreshCw,
  ChevronRight,
  X,
  CircleHelp,
} from "lucide-react";
import type { Data, Player } from "./page";

const tabs = ["Schedule", "Players", "Optimizer", "Matchup", "Research"];
export function Masthead({
  data,
  sync,
  onSync,
  onTutorial,
  tab,
  go,
}: {
  data?: Data;
  sync: boolean;
  onSync: () => void;
  onTutorial: () => void;
  tab: number;
  go: (i: number) => void;
}) {
  const [light, setLight] = useState(false);
  useEffect(() => {
    setLight(localStorage.getItem("streamiq-theme") === "light");
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("light", light);
  }, [light]);
  return (
    <header>
      <div>
        <b className="brand">
          <svg
            aria-hidden="true"
            width="31"
            height="30"
            viewBox="0 0 34 32"
            fill="currentColor"
          >
            <path d="M2 22L14 4H21L9 22ZM4 29L22 2H31L13 29ZM16 29L30 8H34L20 29Z" />
          </svg>
          StreamIQ
        </b>
        <nav aria-label="Main">
          {tabs.map((name, i) => (
            <button
              key={name}
              aria-current={tab === i ? "page" : undefined}
              onClick={() => go(i)}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="utilities">
          {data && (
            <span title={data.source || "Saved snapshot"}>
              {data.stamp ? (
                <>
                  ESPN ·{" "}
                  {new Date(data.rosterStamp || data.stamp).toLocaleDateString(
                    "en-US",
                    { month: "short", day: "numeric" },
                  )}{" "}
                  <time
                    style={{ whiteSpace: "nowrap" }}
                    dateTime={data.rosterStamp || data.stamp}
                  >
                    {new Date(
                      data.rosterStamp || data.stamp,
                    ).toLocaleTimeString("en-US", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                </>
              ) : (
                "Demo · Fictional data"
              )}
            </span>
          )}
          <button
            className="openGuide"
            aria-label="Tutorial"
            aria-haspopup="dialog"
            onClick={onTutorial}
          >
            <CircleHelp size={16} />
            <b>Tutorial</b>
          </button>
          <button
            aria-expanded={sync}
            onClick={onSync}
            aria-label={data?.personal ? "Sync data" : "Personal setup"}
          >
            <RefreshCw size={14} />
            {data?.personal ? "Sync" : "Setup"}
          </button>
          <button
            title={light ? "Dark mode" : "Light mode"}
            aria-label={light ? "Dark mode" : "Light mode"}
            onClick={() => {
              localStorage.setItem("streamiq-theme", light ? "dark" : "light");
              setLight(!light);
            }}
          >
            {light ? <Moon size={17} /> : <Sun size={17} />}
          </button>
        </div>
      </div>
    </header>
  );
}

export function Portrait({ p }: { p: Player }) {
  const id = p.espnId;
  const [failedId, setFailedId] = useState<number>();

  return Number.isSafeInteger(id) && id > 0 && failedId !== id ? (
    <Image
      key={id}
      className="portrait"
      width={96}
      height={70}
      loading="lazy"
      src={`https://a.espncdn.com/i/headshots/nba/players/full/${id}.png`}
      alt=""
      onError={() => setFailedId(id)}
    />
  ) : (
    <span aria-hidden="true" className="monogram">
      {p.team}
    </span>
  );
}
type Lineups = { day: number; starts: Record<string, string> }[];
export const starts = (rows?: Lineups) =>
  rows?.reduce((n, row) => n + Object.keys(row.starts).length, 0) ?? "–";
export function MatchCard({
  m,
  teamName,
  prior,
  other,
  open,
  from,
}: {
  m: Data["matchup"];
  teamName: string;
  prior?: Lineups;
  other?: Lineups;
  open: () => void;
  from: string;
}) {
  if (!m) return null;
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .filter((word) => word.toLowerCase() !== "the")
      .map((x) => x[0])
      .slice(0, 2)
      .join("");
  return (
    <section className="panel quickMatch">
      <div className="tools">
        <h3>Matchup</h3>
        <button onClick={open}>
          Details <ChevronRight size={14} />
        </button>
      </div>
      <div className="faceoff">
        <div>
          <i aria-hidden="true">{initials(teamName)}</i>
          <b>{m.score}</b>
          {teamName}
        </div>
        <div>
          <i aria-hidden="true">{initials(m.name)}</i>
          <b>{m.opponentScore}</b>
          {m.name}
        </div>
      </div>
      <div className="starts">
        <span>Starts from {from} · no moves</span>
        <b>
          {starts(prior)} &nbsp;/&nbsp; {starts(other)}
        </b>
      </div>
    </section>
  );
}
export function DayMeter({ n }: { n: number }) {
  return (
    <>
      <span aria-hidden="true" className={"meter" + (n > 10 ? " crowded" : "")}>
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} className={i < n ? "lit" : ""} />
        ))}
      </span>
      <small className={n > 10 ? "over" : ""}>
        {n > 10 ? n + " · " + (n - 10) + " over" : n + " / 10"}
      </small>
    </>
  );
}
export function PlayerWeek({
  p,
  days,
  schedule,
  prior,
  close,
  start,
  fmt,
  model,
}: {
  p: Player;
  days: string[];
  schedule: string[];
  prior?: Lineups;
  close: () => void;
  start: number;
  fmt: (i: number) => string;
  model: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="playerWeek"
      ref={ref}
      aria-label={p.name + " schedule"}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <button aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
        <h2>{p.name}</h2>
        <p>
          {p.team} · {p.pos} · {p.status}
        </p>
        <p>
          {model} · {p.avg.toFixed(1)} FP/G
        </p>
        {schedule.map((g, i) => (
          <div className="weekLine" key={i}>
            <span>
              {days[i]} · {fmt(i)}
            </span>
            <b>{g === "-" ? "—" : g}</b>
            <span>
              {g === "-"
                ? "Off"
                : i < start
                  ? "Before plan"
                  : p.status === "IR"
                    ? "IR"
                    : !p.owned
                      ? "Pool"
                      : !prior
                        ? "—"
                        : prior.find((day) => day.day === i)?.starts[p.name] ||
                          "No start"}
            </span>
          </div>
        ))}
        <p>Projected lineup before pickups. @ marks away games.</p>
      </div>
    </dialog>
  );
}
