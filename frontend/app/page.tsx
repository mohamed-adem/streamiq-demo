"use client";
import {
  automaticDrops,
  DropGames,
  Recommendation,
  RecommendButton,
} from "./recommendation";
import { DailyLineups, DropPicker, WeeklyLimit } from "./plan-controls";
import { Tutorial } from "./tutorial";
import {
  OddsPanel,
  AvailabilityPanel,
  OutlookPanel,
  type Odds,
  type Cases,
} from "./scenarios";
import {
  ProjectionDetails,
  ModelComparison,
  methods,
  projected,
  dayValue,
  type Method,
  type Estimates,
} from "./projections";
import { SavePlan } from "./performance";
import { Research, type TestResults } from "./research";
import {
  Fragment,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
} from "react";
import {
  SlidersHorizontal,
  Lock,
  LockOpen,
  ArrowRight,
  ArrowUpRight,
  X,
} from "lucide-react";
import {
  Masthead,
  Portrait,
  DayMeter,
  MatchCard,
  PlayerWeek,
  starts,
} from "./courtside";
export type Player = {
  espnId?: number;
  estimates?: Estimates;
  mpg?: number | null;
  recentMpg?: number | null;
  seasonGames?: number | null;
  recentGames?: number | null;
  name: string;
  team: string;
  pos: string;
  avg: number;
  status: string;
  owned: boolean;
  recent?: number | null;
};
export type Data = {
  demo: boolean;
  personal: boolean;
  teamName: string;
  opponentAdjustments?: Record<
    string,
    { change: number; samples: number; days: number }
  >;
  backtest?: TestResults;
  following?: Record<string, string[]> | null;
  week: string;
  players: Player[];
  schedule: Record<string, string[]>;
  remaining: number;
  stamp: string | null;
  source?: string;
  rosterStamp?: string;
  matchup?: {
    name: string;
    score: number;
    opponentScore: number;
    remaining: number;
    period: number;
    firstDay: number;
    firstTips?: (string | null)[];
    asOf: string;
    players: Player[];
  } | null;
};
type Day = {
  day: number;
  games: string[];
  starts: Record<string, string>;
  picks: string[];
  drops: string[];
};
type Daily = {
  day: number;
  games: number;
  starts: Record<string, string>;
  points: number;
};
export type Budget = {
  cap: number;
  used: number;
  gain: number;
  total: number;
  marginal: number;
  starts: number;
};
export type Plan = {
  odds?: Odds;
  daily: Daily[];
  prior: Daily[];
  opponent?: Daily[];
  plan: Day[];
  baseline: Day[];
  base: number;
  total: number;
  gain: number;
  loss: number;
  net: number;
  added: number;
  lost: number;
  extra: number;
  missed: number;
  moves: number;
};
const days = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const toggle = (a: string[], n: string) =>
  a.includes(n) ? a.filter((x) => x !== n) : [...a, n];
const signed = (v: number) => (v > 0 ? "+" + v : String(v));
async function api(path: string, q?: unknown, signal?: AbortSignal) {
  const init: RequestInit = q
    ? {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-StreamIQ": "refresh",
        },
        body: JSON.stringify(q),
      }
    : { cache: "no-store" };
  const r = await fetch("/api/" + path, { ...init, signal });
  if (!r.ok) {
    const e = await r.json().catch(() => null);
    throw Error(
      typeof e?.detail === "string"
        ? e.detail
        : e?.detail?.[0]?.msg || `StreamIQ request failed (${r.status}).`,
    );
  }
  return r.json();
}
// The hosted demo ships with its fictional league, so the page never waits for a
// sleeping server. Other builds leave it out and load the roster from the API.
const sample: Data | undefined =
  process.env.NEXT_PUBLIC_STREAMIQ_HOSTED === "1"
    ? require("./sample-team.json")
    : undefined;
declare global {
  interface Window {
    earlyTap?: ((e: MouseEvent) => void) & { button?: HTMLElement | null };
  }
}
export default function Home() {
  useLayoutEffect(() => {
    const early = window.earlyTap;
    if (!early) return;
    document.removeEventListener("click", early, true);
    delete window.earlyTap;
    early.button?.click();
  }, []);
  const [tab, T] = useState(0);
  const [drops, setDrops] = useState<{ week: string; names: string[] }>();
  const [tutorial, setTutorial] = useState(false);
  const [data, set] = useState<Data | undefined>(sample),
    [error, err] = useState(""),
    [sync, S] = useState(false),
    [configured, config] = useState(false),
    [pending, wait] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const active = useRef<AbortController | null>(null);
  const loadTeam = useCallback(
    async (
      source: "poll" | "retry" | "extension" | "check" | "server",
      previousStamp?: string | null,
    ) => {
      // Polling never interrupts a manual sync. A new import supersedes older reads.
      if (source === "poll" && active.current) return;
      active.current?.abort();
      const request = new AbortController();
      active.current = request;
      const server = source === "server";
      const timeout = setTimeout(() => request.abort(), server ? 90000 : 45000);
      wait(source !== "poll");
      if (source !== "poll") err("");
      try {
        const next: Data = server
          ? await api("espn/refresh", {}, request.signal)
          : await api("team", undefined, request.signal);
        if (active.current !== request) return;
        if (!next?.schedule || !Array.isArray(next.players)) {
          throw Error("The server returned an incomplete roster.");
        }
        set((old) =>
          old?.stamp === next.stamp && old?.personal === next.personal
            ? old
            : next,
        );
        setLoadFailed(false);
        if (source === "check" && next.stamp === previousStamp)
          err(
            "No newer import yet. Click Sync with ESPN API in the Chrome extension first.",
          );
        else if (source !== "poll" && source !== "retry") S(false);
      } catch (e) {
        if (active.current !== request) return;
        if (server) {
          err(
            request.signal.aborted
              ? "ESPN refresh timed out. Try again."
              : e instanceof Error
                ? e.message
                : "Sync failed",
          );
        } else setLoadFailed(true);
      } finally {
        clearTimeout(timeout);
        if (active.current === request) {
          active.current = null;
          wait(false);
        }
      }
    },
    [],
  );
  useEffect(() => {
    const update = () => {
      if (!document.hidden) void loadTeam("poll");
    };
    function receive(e: MessageEvent) {
      if (
        e.origin === location.origin &&
        e.source === window &&
        e.data?.type === "streamiq-ready"
      )
        void loadTeam("extension");
    }
    void loadTeam("poll");
    const timer = setInterval(update, 30000);
    window.addEventListener("focus", update);
    window.addEventListener("message", receive);
    return () => {
      active.current?.abort();
      active.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("message", receive);
    };
  }, [loadTeam]);
  useEffect(() => {
    if (!data?.personal || !sync) return;
    const request = new AbortController();
    api("espn/status", undefined, request.signal)
      .then((x) => {
        if (!request.signal.aborted) config(x.configured);
      })
      .catch(() => {
        if (!request.signal.aborted) config(false);
      });
    return () => request.abort();
  }, [sync, data?.personal]);
  const failure = loadFailed && (
    <div className="teamLoadError" role="alert">
      <span>
        {data
          ? "Couldn’t refresh the schedule. You’re viewing the last loaded roster."
          : "Couldn’t load the schedule. Check your connection and try again."}
      </span>
      <button disabled={pending} onClick={() => loadTeam("retry")}>
        {pending ? "Retrying…" : "Try again"}
      </button>
    </div>
  );
  return (
    <>
      <Masthead
        data={data}
        tab={tab}
        sync={sync}
        onSync={() => S(!sync)}
        onTutorial={() => setTutorial(true)}
        go={(i) => {
          T(i);
          S(false);
        }}
      />
      {tutorial && <Tutorial close={() => setTutorial(false)} />}
      {sync && (
        <aside>
          <button aria-label="Close sync settings" onClick={() => S(false)}>
            <X size={16} />
          </button>
          {!data?.personal ? (
            <>
              <h3>Try your own league</h3>
              <p>
                This demo uses a fictional team, a fixed schedule and simulated
                scores. You can try every pickup without signing in.
              </p>
              <p>
                For a compatible ESPN points league, follow{" "}
                <b>Personal setup</b> in the README. Create{" "}
                <code>extension/personal.json</code>, restart the app and load
                the Chrome extension. No password goes in that file.
              </p>
              <button
                className="cta"
                onClick={() => {
                  S(false);
                  T(2);
                }}
              >
                Try the demo optimizer
              </button>
            </>
          ) : (
            <>
              <h3>ESPN Fantasy Basketball</h3>
              <p>
                {data.demo ? "Waiting for your first import" : data.teamName} ·
                Read-only
              </p>
              <div className="connection">
                <div>
                  <b>Signed-in Chrome</b>
                  <p>
                    Open the StreamIQ extension and choose “Sync with ESPN API”.
                    The extension uses your ESPN sign-in and sends only
                    basketball data to this computer.
                  </p>
                  <button
                    className="cta"
                    disabled={pending}
                    onClick={() => loadTeam("check", data.stamp)}
                  >
                    Check for new import
                  </button>
                </div>
                <div>
                  <b>
                    Local server ·{" "}
                    {configured ? "Configured" : "Not configured"}
                  </b>
                  <p>
                    {configured
                      ? "Refresh the roster, league limits, available players and NBA schedule."
                      : "Optional. A server started with ESPN_S2 and ESPN_SWID can fetch your league directly. Never share these values in chat."}
                  </p>
                  {configured && (
                    <button
                      className="cta"
                      disabled={pending}
                      onClick={() => loadTeam("server")}
                    >
                      {pending ? "Refreshing…" : "Refresh from ESPN"}
                    </button>
                  )}
                </div>
              </div>
              {error && <p role="alert">{error}</p>}
              <details>
                <summary>Chrome setup and fallback import</summary>
                <p>
                  In Chrome → Extensions → Manage Extensions, enable Developer
                  mode and load the unpacked StreamIQ extension folder. Sign in
                  to ESPN and run the extension. If API access fails, open these
                  three tabs.
                </p>
                <p>
                  Open your ESPN team, your league’s available players and the
                  schedule below.
                </p>
                <a
                  href="https://hashtagbasketball.com/advanced-nba-schedule-grid"
                  target="_blank"
                >
                  Hashtag grid ↗
                </a>
                <p>
                  Select season stats in both ESPN tabs and a seven-day week on
                  Hashtag. Click “Import three open tabs instead”. This fallback
                  reads displayed rows only. Refresh this page after syncing in
                  another browser.
                </p>
              </details>
            </>
          )}
        </aside>
      )}
      {data && failure}
      {data ? (
        <Planner
          key={data.stamp || "seed"}
          data={data}
          tab={tab}
          T={T}
          custom={drops?.week === data.week ? drops.names : null}
          setCustom={(names) =>
            setDrops(names === null ? undefined : { week: data.week, names })
          }
        />
      ) : (
        <main>{failure || <p role="status">Loading schedule…</p>}</main>
      )}
    </>
  );
}
function firstOpenDay(data: Data, now: number) {
  if (!data.stamp) return 1;
  const timezone = "America/New_York";
  const et = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const day = (Date.parse(et) - Date.parse(data.week)) / 86400000;
  const tips = data.matchup?.firstTips;
  const started = tips
    ? Boolean(tips[day] && Date.parse(tips[day]) <= now)
    : Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: timezone,
          hourCycle: "h23",
          hour: "2-digit",
        }).format(now),
      ) >= 19;
  return Math.max(data.matchup?.firstDay ?? 0, day + Number(started));
}

function Planner({
  custom,
  setCustom,
  data,
  tab,
  T,
}: {
  data: Data;
  tab: number;
  T: (n: number) => void;
  custom: string[] | null;
  setCustom: (names: string[] | null) => void;
}) {
  const [configOpen, configure] = useState(false);
  const [player, showPlayer] = useState<Player>();
  const [availability, setAvailability] = useState<Cases>({});
  const [model, setModel] = useState<Method>("season");
  const projection = (p: Player) => projected(p, model, availability);
  const roster = data.players.map(projection).filter((p) => p.owned),
    active = roster.filter((p) => p.status !== "IR");
  const pool = data.players
    .map(projection)
    .filter((p) => !p.owned)
    .sort((a, b) => b.avg - a.avg);
  const [filter, F] = useState(-1),
    [pos, setPos] = useState("All"),
    [search, Q] = useState(""),
    [ir, I] = useState(false),
    [inline, layout] = useState(false);
  useEffect(() => {
    F(-1);
    showPlayer(undefined);
  }, [tab]);
  const [ran, setRan] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [retry, setRetry] = useState(0);
  const auto = custom === null;
  const flex = auto
    ? automaticDrops(data.players)
    : custom.filter((name) => active.some((p) => p.name === name));
  const [exclude, E] = useState<string[]>([]);
  useEffect(() => {
    if (tab === 2) setRan(true);
  }, [tab]);
  const agents = pool.filter(
    (p) => p.status === "OK" && p.avg > 0 && !exclude.includes(p.name),
  );
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const firstOpen = firstOpenDay(data, clock);
  const [followingCap, setFollowingCap] = useState(4);
  const [budget, B] = useState(data.remaining),
    [override, D] = useState<number>(),
    start = override ?? Math.min(6, firstOpen),
    [manual, M] = useState(false);
  const [drop, R] = useState(""),
    [pick, P] = useState(""),
    [day, Y] = useState(start);
  const [result, A] = useState<{ input: string; plan: Plan }>(),
    [error, H] = useState(""),
    [busy, W] = useState(false);
  const date = (i: number) =>
    new Date(data.week + "T12:00:00Z").getTime() + 86400000 * i;
  const fmt = (i: number) =>
    new Date(date(i)).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const game = (p: Player, i: number) => data.schedule[p.team][i];
  const count = days.map(
    (_, i) => active.filter((p) => game(p, i) !== "-").length,
  );
  const matches = (p: Player) =>
    (pos === "All" || p.pos.split(",").includes(pos)) &&
    (p.name + " " + p.team + " " + p.pos)
      .toLowerCase()
      .includes(search.toLowerCase());
  const filters = (
    <div className="filters">
      <input
        aria-label="Search players"
        placeholder="Search players"
        value={search}
        onChange={(e) => Q(e.target.value)}
      />
      <select
        aria-label="Position"
        value={pos}
        onChange={(e) => setPos(e.target.value)}
      >
        {["All", "PG", "SG", "SF", "PF", "C"].map((x) => (
          <option key={x} value={x}>
            {x === "All" ? "All positions" : x}
          </option>
        ))}
      </select>
    </div>
  );
  const list = (tab === 1 ? pool : ir ? roster : active).filter(
    (p) => (filter < 0 || game(p, filter) !== "-") && (!tab || matches(p)),
  );
  const candidates = agents.filter(
    (p) => matches(p) && (filter < 0 || game(p, filter) !== "-"),
  );
  const go = (i: number) => {
    T(i);
    window.scrollTo(0, 0);
  };
  // Matchup compares the same plan even before the first visit to Optimizer.
  const recommending = tab === 2 || tab === 3 || ran || !auto || manual;
  const expired = firstOpen > 6;
  function chooseDrops(names: string[]) {
    if (!names.length) M(false);
    setCustom(names);
  }
  function recommend() {
    if (start < firstOpen && !expired) D(undefined);
    M(false);
    setRan(true);
    setAdvanced(false);
    configure(false);
    if (error) setRetry((n) => n + 1);
    go(2);
  }
  const selected = flex.includes(drop) ? drop : flex[0],
    target = agents.find((p) => p.name === pick)?.name || agents[0]?.name;
  const input = JSON.stringify({
    stamp: data.stamp,
    availability,
    model,
    start,
    budget: manual ? 1 : budget,
    flexible: manual ? [selected] : recommending ? flex : [],
    exclude,
    forced: manual
      ? { day: Math.max(day, start), drop: selected, pick: target }
      : null,
  });
  const plan = result?.input === input ? result.plan : undefined;
  useEffect(() => {
    A(undefined);
    H("");
    W(false);
    if (manual && (!selected || !target || !data.remaining)) return;
    let valid = true;
    W(true);
    const id = setTimeout(
      () =>
        api("plan", JSON.parse(input))
          .then((x) => valid && A({ input, plan: x }))
          .catch((e) => valid && H(e.message))
          .finally(() => valid && W(false)),
      160,
    );
    return () => {
      valid = false;
      clearTimeout(id);
    };
  }, [input, retry]);
  const budgetKey = JSON.stringify({
    stamp: data.stamp,
    availability,
    start,
    model,
    flexible: flex,
    exclude,
    budget: 0,
  });
  const [curve, setCurve] = useState<{
    key: string;
    rows: Budget[];
    failure?: string;
  }>();
  useEffect(() => {
    if (tab !== 2 || !advanced || manual || !flex.length || !data.remaining)
      return;
    let valid = true;
    const id = setTimeout(
      () =>
        api("budgets", JSON.parse(budgetKey))
          .then((rows) => valid && setCurve({ key: budgetKey, rows }))
          .catch(
            (e) =>
              valid &&
              setCurve({ key: budgetKey, rows: [], failure: e.message }),
          ),
      350,
    );
    return () => {
      clearTimeout(id);
      valid = false;
    };
  }, [budgetKey, tab, advanced, manual, data.remaining]);
  const dayOptions = days.map((d, i) => (
    <option key={i} value={i}>
      {d} {fmt(i)}
    </option>
  ));
  const switchSwap = (name: string) => {
    R(name);
    M(true);
    Y(Math.max(filter, start));
  };
  const actionDay = Math.max(day, start);
  const replacement = agents.find((p) => p.name === target);
  const inspect = manual && selected && replacement && data.remaining > 0;
  const swapControls = (
    <div className="swapControls">
      <label>
        Drop
        <select
          value={selected || ""}
          aria-label="Preview drop"
          onChange={(e) => R(e.target.value)}
        >
          {flex.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        Add
        <select
          value={target || ""}
          aria-label="Preview pickup"
          onChange={(e) => P(e.target.value)}
        >
          {agents.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
      </label>
      <label>
        Pickup date
        <select
          aria-label="Preview date"
          value={actionDay}
          onChange={(e) => Y(+e.target.value)}
        >
          {dayOptions.slice(start)}
        </select>
      </label>
      <button onClick={() => M(false)}>End preview</button>
    </div>
  );
  const liveLedger = (
    <div className="swapTotals" aria-live="polite">
      {plan ? (
        <>
          <b className={plan.net < 0 ? "loss" : "gain"}>
            {signed(plan.net)} net pts
          </b>
          <span>
            Games{" "}
            <b>
              +{plan.added} / −{plan.lost}
            </b>
          </span>
          <span>
            Starts{" "}
            <b>
              +{plan.extra} / −{plan.missed}
            </b>
          </span>
          <span>
            Points{" "}
            <b>
              +{plan.gain} / −{plan.loss}
            </b>
          </span>
        </>
      ) : (
        error || "Calculating…"
      )}
    </div>
  );
  const holdReason = !data.remaining
    ? "No pickups left this week."
    : !budget
      ? "Your pickup cap is zero. Change it under Adjust plan."
      : !flex.length
        ? auto
          ? "No healthy players with a season average qualify for Auto. Choose eligible drops under Adjust plan."
          : "Everyone is protected. Choose eligible drops under Adjust plan to compare moves."
        : !agents.length
          ? "No eligible free agents are available. Review exclusions in Players."
          : "";
  const pickMode = (
    <div className="viewMode">
      <b>Swap preview</b>
      {["Inline", "Inspector"].map((mode, i) => (
        <button
          key={mode}
          aria-pressed={inline === (i === 0)}
          onClick={() => {
            layout(i === 0);
            if (selected && target && data.remaining) M(true);
          }}
        >
          {mode}
        </button>
      ))}
      <span>
        {!data.remaining
          ? "No pickups left"
          : !flex.length
            ? "Unlock a drop to compare"
            : !target
              ? "No eligible pickups"
              : inspect
                ? "Simulation only"
                : "Use the arrow beside an unlocked player"}
      </span>
    </div>
  );
  return (
    <main>
      {data.demo && (
        <div className="demoNotice">
          <b>Demo</b>
          <span>
            Fictional rosters and scores ·{" "}
            {data.personal
              ? "Sync your team to replace the example."
              : "Try a pickup plan without an ESPN account."}
          </span>
        </div>
      )}
      <div className="top">
        <div className="teamTitle">
          <h1>{data.teamName}</h1>
          <small>
            {data.matchup && <>Week {data.matchup.period} &nbsp; / &nbsp;</>}
            {fmt(0)} – {fmt(6)}
          </small>
        </div>
        <div className="badges">
          <div>
            <b>{count.slice(start).reduce((a, b) => a + b, 0)}</b>
            <small>
              {tab === 2 ? "Roster games" : <>Games from {days[start]}</>}
            </small>
          </div>
          <div>
            <b>{starts(plan?.prior)}</b>
            <small>
              {tab === 2 ? "Starts before" : <>Starts from {days[start]}</>}
            </small>
          </div>
          <div>
            <b>{data.remaining}</b>
            <small>Pickups left</small>
          </div>
        </div>
      </div>
      <div className="controls">
        <button
          className="planToggle"
          aria-expanded={configOpen}
          aria-controls="plans"
          onClick={() => configure(!configOpen)}
        >
          <SlidersHorizontal size={15} /> {days[start]} – Sun · {methods[model]}
          {Object.keys(availability).length > 0 ? " · Adjusted" : ""}
        </button>
        {!tab && !expired && (
          <div className="mobileRecommend">
            <RecommendButton run={recommend} />
          </div>
        )}
        {!tab && !!flex.length && (manual || !auto) && pickMode}
      </div>
      <div id="plans" hidden={!configOpen}>
        <p>
          {data.source || (data.demo ? "Demo" : "Saved snapshot")} ·{" "}
          {data.stamp
            ? new Date(data.rosterStamp || data.stamp).toLocaleString()
            : "Practice week"}{" "}
          · Changes here only affect simulations.
        </p>
        <div className="planBar">
          <label>
            Plan from{" "}
            <select
              aria-label="First projection day"
              value={start}
              onChange={(e) => D(+e.target.value)}
            >
              {dayOptions}
            </select>
          </label>
          <label>
            Projection{" "}
            <select
              value={model}
              onChange={(e) => setModel(e.target.value as Method)}
            >
              {Object.entries(methods).map(([key, title]) => (
                <option
                  key={key}
                  value={key}
                  disabled={
                    key !== "season" &&
                    !data.players.some((p) =>
                      key === "recent"
                        ? p.recent != null
                        : p.estimates?.rate != null,
                    )
                  }
                >
                  {title}
                </option>
              ))}
            </select>
          </label>
          <small>
            {model === "minutes"
              ? "Expected minutes × fantasy points per minute. Open the breakdown for game estimates."
              : model === "recent"
                ? "70% season + 30% last 15 days. Season only below three recent games."
                : !pool.some((p) => p.recent != null)
                  ? "Sync the updated extension for recent form."
                  : "Verify ESPN game locks before moves."}
          </small>
        </div>
        {data.players.some((p) => p.recent != null) && (
          <ProjectionDetails
            data={data}
            start={start}
            model={model}
            cases={availability}
            fmtDate={fmt}
          />
        )}
        <AvailabilityPanel
          minutes={model === "minutes"}
          roster={active}
          opponent={
            data.matchup?.players.filter((p) => p.status !== "IR") || []
          }
          schedule={data.schedule}
          following={data.following}
          start={start}
          fmt={fmt}
          cases={availability}
          update={setAvailability}
        />
      </div>
      {start < firstOpen ? (
        <p className="scheduleWarning" role="status">
          {firstOpen > 6
            ? "This schedule has ended. Sync with ESPN for the new week."
            : "This simulation includes past or started games. Select a later date before planning a pickup."}
        </p>
      ) : data.matchup && data.matchup.firstDay < firstOpen ? (
        <p className="scheduleWarning" role="status">
          Games have started since this import. Sync with ESPN for updated
          rosters and scores.
        </p>
      ) : null}
      {player && (
        <PlayerWeek
          p={player}
          model={methods[model]}
          start={start}
          schedule={data.schedule[player.team]}
          days={days}
          fmt={fmt}
          prior={plan?.prior}
          close={() => showPlayer(undefined)}
        />
      )}
      {tab === 4 ? (
        <Research
          data={data}
          start={start}
          model={model}
          availability={availability}
          exclude={exclude}
          flex={flex}
          setFlex={chooseDrops}
          fmt={fmt}
          api={api}
          preview={(drop, pick, day) => {
            R(drop);
            P(pick);
            Y(day);
            M(true);
            go(2);
          }}
        />
      ) : tab === 3 ? (
        <MatchupView
          model={model}
          data={
            data.matchup
              ? {
                  ...data,
                  matchup: {
                    ...data.matchup,
                    players: data.matchup.players.map(projection),
                  },
                }
              : data
          }
          plan={plan}
          start={start}
          go={go}
          issue={
            error ||
            (!busy && manual
              ? "Choose a valid swap in Optimizer."
              : "Calculating lineups…")
          }
        />
      ) : tab < 2 ? (
        <>
          <div
            className={
              tab ? "" : "board" + (inline && inspect ? " expanded" : "")
            }
          >
            <div className="left">
              {!tab &&
                inline &&
                inspect &&
                !list.some((p) => p.name === selected) && (
                  <button className="cta" onClick={() => F(-1)}>
                    Show {selected} to compare this swap
                  </button>
                )}
              <div className="panel">
                <div className="tools">
                  <h3>
                    {tab ? "Player pool" : "Weekly schedule"}{" "}
                    <em>{list.length}</em>
                  </h3>
                  {filter >= 0 && (
                    <button onClick={() => F(-1)}>{days[filter]} ×</button>
                  )}
                  {tab ? (
                    filters
                  ) : (
                    <label>
                      <input
                        type="checkbox"
                        checked={ir}
                        onChange={() => I(!ir)}
                      />{" "}
                      Show IR
                    </label>
                  )}
                  <span className="keyText">
                    @ Away {tab ? "" : " / 10 slots"}
                  </span>
                </div>
                <div className="scroll weekGrid">
                  <table>
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>{model === "season" ? "FP/G" : "Proj."}</th>
                        {days.map((d, i) => (
                          <th key={i}>
                            <button
                              aria-pressed={filter === i}
                              className={filter === i ? "selected" : ""}
                              onClick={() => F(filter === i ? -1 : i)}
                            >
                              <b>
                                {d} {new Date(date(i)).getUTCDate()}
                              </b>
                              {!tab && <DayMeter n={count[i]} />}
                            </button>
                          </th>
                        ))}
                        <th>GP</th>
                        <th>{tab ? "Pool" : "Lock"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((p) => (
                        <Fragment key={p.name}>
                          <tr
                            className={
                              !tab && inspect && p.name === selected
                                ? "dropping"
                                : ""
                            }
                          >
                            <th>
                              <div className="playerCell">
                                <Portrait p={p} />
                                <div>
                                  <button
                                    className="personLink"
                                    onClick={() => showPlayer(p)}
                                  >
                                    {p.name}
                                    {p.status !== "OK" && (
                                      <strong>
                                        {p.status === "O" ? "OUT" : p.status}
                                      </strong>
                                    )}
                                  </button>
                                  <small>
                                    {p.team} · {p.pos.replaceAll(",", " / ")}
                                  </small>
                                </div>
                                {!tab &&
                                  recommending &&
                                  flex.includes(p.name) &&
                                  target &&
                                  data.remaining > 0 && (
                                    <button
                                      className="dropLink"
                                      title={"Preview dropping " + p.name}
                                      aria-label={"Preview dropping " + p.name}
                                      onClick={() => switchSwap(p.name)}
                                    >
                                      <ArrowUpRight size={15} />
                                    </button>
                                  )}
                              </div>
                            </th>
                            <td>{p.avg.toFixed(1)}</td>
                            {days.map((d, i) => {
                              let g = game(p, i);
                              return (
                                <td
                                  className={filter === i ? "focus" : ""}
                                  key={d}
                                >
                                  <div
                                    className={
                                      g === "-"
                                        ? "idle"
                                        : g.startsWith("@")
                                          ? "away"
                                          : "home"
                                    }
                                  >
                                    {g === "-" ? "—" : g}
                                  </div>
                                </td>
                              );
                            })}
                            <td>
                              <b>
                                {
                                  data.schedule[p.team].filter((x) => x !== "-")
                                    .length
                                }
                              </b>
                            </td>
                            <td>
                              {tab ? (
                                p.status === "OK" && p.avg > 0 ? (
                                  <input
                                    aria-label={"Include " + p.name}
                                    type="checkbox"
                                    checked={!exclude.includes(p.name)}
                                    onChange={() => E(toggle(exclude, p.name))}
                                  />
                                ) : (
                                  "—"
                                )
                              ) : (
                                p.status !== "IR" && (
                                  <button
                                    aria-pressed={!flex.includes(p.name)}
                                    title={
                                      flex.includes(p.name)
                                        ? auto
                                          ? "Automatic candidate · click to protect"
                                          : "Allowing drops · click to protect"
                                        : "Protected · click to allow drops"
                                    }
                                    aria-label={
                                      "Toggle protection for " + p.name
                                    }
                                    onClick={() =>
                                      chooseDrops(toggle(flex, p.name))
                                    }
                                  >
                                    {auto && flex.includes(p.name) ? (
                                      <span className="autoFlag">Auto</span>
                                    ) : flex.includes(p.name) ? (
                                      <LockOpen
                                        color="var(--accent)"
                                        size={16}
                                      />
                                    ) : (
                                      <Lock size={15} />
                                    )}
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                          {!tab && inline && inspect && p.name === selected && (
                            <>
                              <tr className="adding">
                                <th>
                                  + {replacement.name}
                                  <small>
                                    {replacement.team} · {replacement.pos}
                                  </small>
                                </th>
                                <td>{replacement.avg.toFixed(1)}</td>
                                {days.map((d, i) => (
                                  <td key={d}>
                                    {i < actionDay ? (
                                      ""
                                    ) : (
                                      <div
                                        className={
                                          game(replacement, i) === "-"
                                            ? "idle"
                                            : game(replacement, i).startsWith(
                                                  "@",
                                                )
                                              ? "away"
                                              : "home"
                                        }
                                      >
                                        {game(replacement, i) === "-"
                                          ? "—"
                                          : game(replacement, i)}
                                      </div>
                                    )}
                                  </td>
                                ))}
                                <td>
                                  {
                                    data.schedule[replacement.team]
                                      .slice(actionDay)
                                      .filter((x) => x !== "-").length
                                  }
                                </td>
                                <td>+</td>
                              </tr>
                              <tr>
                                <td colSpan={11} className="inside">
                                  <div>
                                    {swapControls}
                                    {liveLedger}
                                  </div>
                                </td>
                              </tr>
                            </>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!list.length && (
                  <div className="emptyGrid">
                    {filter >= 0
                      ? "No matching games on " + days[filter] + "."
                      : "No matching players."}
                    <button
                      onClick={() => {
                        F(-1);
                        Q("");
                        setPos("All");
                      }}
                    >
                      Reset filters
                    </button>
                  </div>
                )}
              </div>
              {tab === 1 && (
                <section className="capacity panel">
                  <div className="tools">
                    <h3>Daily capacity</h3>
                    <span>
                      {count.reduce((a, b) => a + b)} games · 10 slots per day
                    </span>
                  </div>
                  <div className="bars">
                    {days.map((d, i) => (
                      <button
                        key={d}
                        aria-pressed={filter === i}
                        className={filter === i ? "selected" : ""}
                        onClick={() => F(filter === i ? -1 : i)}
                      >
                        <b>{d}</b>
                        <div className="track">
                          <div style={{ height: Math.min(10, count[i]) * 4 }} />
                          {count[i] > 10 && (
                            <i style={{ height: (count[i] - 10) * 4 }} />
                          )}
                        </div>
                        <b>{count[i]}/10</b>
                        <small>
                          {count[i] > 10 ? (
                            <strong>{count[i] - 10} over</strong>
                          ) : count[i] === 10 ? (
                            "Full"
                          ) : (
                            10 - count[i] + " open"
                          )}
                        </small>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <p>
                {tab
                  ? "Checked players are eligible for the optimizer. Waivers, injury flags and missing averages are excluded."
                  : "Tap a name for projected starts or a day to filter. Day totals count scheduled players outside IR, including injuries. GP covers the full week."}
              </p>
            </div>
            {!tab && (
              <div className="rail">
                {!inspect && (
                  <MatchCard
                    m={data.matchup}
                    teamName={data.teamName}
                    prior={plan?.prior}
                    other={plan?.opponent}
                    open={() => go(3)}
                    from={days[start]}
                  />
                )}
                {!(inline && inspect) && (
                  <section id="streamingPlan" className="panel forecast">
                    <div className="tools">
                      <h3>{manual ? "Swap preview" : "Streaming plan"}</h3>
                      <span>{days[start]} – Sun</span>
                    </div>
                    {inspect && (
                      <>
                        {swapControls}
                        {liveLedger}
                      </>
                    )}
                    {expired ? (
                      <p>Sync the new week to get recommendations.</p>
                    ) : !recommending ? (
                      <p>
                        {!data.remaining
                          ? "No pickups left this week."
                          : flex.length
                            ? "Auto only considers dropping " +
                              flex.join(" and ") +
                              ". Change eligible drops in Optimizer."
                            : "No eligible automatic drops. Pick your own in Optimizer."}
                      </p>
                    ) : plan ? (
                      <>
                        {!inspect && !!plan.moves && (
                          <>
                            <div className="score">
                              <b>{signed(plan.net)} pts</b>{" "}
                              <small>
                                {plan.moves} / {data.remaining} pickups
                              </small>
                            </div>
                            <div className="metrics">
                              <div>
                                Points gained<b>+{plan.gain}</b>
                              </div>
                              <div>
                                Points lost<b>−{plan.loss}</b>
                              </div>
                              <div>
                                Net starts
                                <b>{signed(plan.extra - plan.missed)}</b>
                              </div>
                            </div>
                          </>
                        )}
                        {plan.plan.flatMap((x) =>
                          x.picks.map((name, i) => {
                            const p = pool.find((r) => r.name === name);
                            const dropped = data.players.find(
                              (r) => r.name === x.drops[i],
                            );
                            return (
                              <div key={x.day + name} className="move">
                                {p && <Portrait p={p} />}
                                <div>
                                  <b>{name}</b>
                                  <div>
                                    {days[x.day]}{" "}
                                    {new Date(date(x.day)).getUTCDate()} · Drop{" "}
                                    {x.drops[i]}
                                  </div>
                                  {dropped && (
                                    <div>
                                      <DropGames
                                        plan={plan}
                                        player={dropped}
                                        schedule={data.schedule}
                                        day={x.day}
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          }),
                        )}
                        {!!plan.moves && !inspect && (
                          <div className="balance">
                            Games +{plan.added} / −{plan.lost} · Starts +
                            {plan.extra} / −{plan.missed}
                          </div>
                        )}
                        {!plan.moves && (
                          <>
                            <b>
                              {plan.total} projected points ·{" "}
                              {starts(plan.daily)} starts
                            </b>
                            <p>
                              {holdReason ||
                                "Hold your roster. No eligible pickup improves this projection."}
                            </p>
                          </>
                        )}
                      </>
                    ) : (
                      <p>
                        {error ||
                          (busy
                            ? "Calculating…"
                            : "Choose an eligible drop and pickup.")}
                      </p>
                    )}
                    {!expired &&
                      (manual ? (
                        <button className="cta" onClick={() => go(2)}>
                          Review swap <ArrowUpRight size={16} />
                        </button>
                      ) : (
                        <RecommendButton run={recommend} />
                      ))}
                  </section>
                )}
                <section className="panel shortlist">
                  <div className="tools">
                    <h3>Player pool</h3>
                    <button onClick={() => go(1)}>
                      View all <ArrowRight size={14} />
                    </button>
                  </div>
                  {filters}
                  <div className="candidate">
                    <small>Available · {days[start]}–Sun</small>
                    <small>GP</small>
                    <small>Proj.</small>
                  </div>
                  {candidates.slice(0, 6).map((p) => {
                    let gp = data.schedule[p.team]
                      .slice(start)
                      .filter((x) => x !== "-").length;
                    return (
                      <button
                        key={p.name}
                        className="candidate"
                        onClick={() => {
                          P(p.name);
                          Y(Math.max(start, filter));
                          M(true);
                          if (!selected || !data.remaining) go(2);
                          else {
                            F(-1);
                            setTimeout(
                              () =>
                                document
                                  .querySelector(
                                    inline ? ".dropping" : ".forecast",
                                  )
                                  ?.scrollIntoView({ block: "center" }),
                              0,
                            );
                          }
                        }}
                      >
                        <div className="playerCell">
                          <Portrait p={p} />
                          <div>
                            {p.name}
                            <small>
                              {p.team} · {p.pos}
                            </small>
                          </div>
                        </div>
                        <span>{gp}</span>
                        <b>
                          {data.schedule[p.team]
                            .slice(start)
                            .reduce(
                              (sum, g) =>
                                sum +
                                (g === "-" ? 0 : dayValue(p, g, data, model)),
                              0,
                            )
                            .toFixed(1)}
                        </b>
                      </button>
                    );
                  })}
                  {!candidates.length && <p>No eligible players match.</p>}
                  <p>Before lineup limits. Select a player to test a swap.</p>
                </section>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="recOptions">
            <button
              aria-controls="advancedPlan"
              aria-expanded={advanced || manual}
              onClick={() => {
                if (manual) {
                  M(false);
                  setAdvanced(false);
                } else setAdvanced(!advanced);
              }}
            >
              <SlidersHorizontal size={15} />
              {manual ? "Best sequence" : "Adjust plan"}
            </button>
            {!manual && (
              <button
                disabled={!data.remaining || expired}
                onClick={() => {
                  M(true);
                  setAdvanced(true);
                }}
              >
                Test a swap
              </button>
            )}
            {plan && !expired && plan.moves > 0 && data.stamp && (
              <SavePlan key={"save-" + input} input={input} api={api} />
            )}
          </div>
          <div id="advancedPlan" hidden={!advanced && !manual}>
            <section
              className={
                "panel planSettings" + (manual ? " manualSettings" : "")
              }
            >
              {manual ? (
                <div className="swapFields">
                  <h3>Test a swap</h3>{" "}
                  <label>
                    Move date
                    <select
                      value={Math.max(day, start)}
                      onChange={(e) => Y(+e.target.value)}
                    >
                      {dayOptions.slice(start)}
                    </select>
                  </label>
                  <label>
                    Drop
                    <select
                      value={selected || ""}
                      onChange={(e) => R(e.target.value)}
                    >
                      {flex.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Add
                    <select
                      value={target || ""}
                      onChange={(e) => P(e.target.value)}
                    >
                      {agents.map((p) => (
                        <option key={p.name}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <WeeklyLimit
                  limit={data.remaining}
                  value={budget}
                  choose={B}
                  hasDrops={!!flex.length}
                  rows={curve?.key === budgetKey ? curve.rows : undefined}
                  failure={curve?.key === budgetKey ? curve.failure : undefined}
                />
              )}
              <DropPicker
                players={data.players.filter(
                  (p) => p.owned && p.status !== "IR",
                )}
                options={flex}
                automatic={auto}
                reset={() => setCustom(null)}
                choose={chooseDrops}
              />
            </section>
          </div>
          {expired && !manual ? (
            <section className="panel recHead">
              <h2>Week complete</h2>
              <p>Choose Sync for the next schedule.</p>
            </section>
          ) : plan ? (
            <Recommendation
              plan={plan}
              players={[...roster, ...pool]}
              schedule={data.schedule}
              fmt={fmt}
              reason={holdReason}
              available={data.remaining}
              automatic={auto}
              options={flex}
              manual={manual}
            />
          ) : (
            <div className="panel recHead" role="status">
              {error ||
                (manual && !inspect
                  ? "Choose a player to drop and an available pickup."
                  : "Comparing eligible lineups through Sunday…")}
              {error && (
                <button onClick={() => setRetry((n) => n + 1)}>
                  Try again
                </button>
              )}
            </div>
          )}
          {(advanced || manual) &&
            (!manual || !!inspect) &&
            data.players.some((p) => p.estimates?.rate != null) && (
              <ModelComparison
                api={api}
                input={input}
                model={model}
                choose={setModel}
                fmt={fmt}
              />
            )}
          {advanced && !manual && !expired && (
            <OutlookPanel
              key={input}
              cap={followingCap}
              setCap={setFollowingCap}
              input={input}
              request={api}
              fmt={fmt}
              enabled={!!data.following}
              unlocked={flex.length}
            />
          )}
          {plan && (!expired || manual) && (
            <DailyLineups plan={plan} fmt={fmt} />
          )}
        </>
      )}
      <footer>
        {data.demo
          ? "Demo · Fictional league"
          : "ESPN Fantasy · Player photos from ESPN · Hashtag Basketball"}
        　/　
        {pool.length} player listings　/　Read-only
      </footer>
    </main>
  );
}

function MatchupView({
  model,
  data,
  plan,
  start,
  go,
  issue,
}: {
  data: Data;
  plan?: Plan;
  start: number;
  go: (i: number) => void;
  issue: string;
  model: Method;
}) {
  const m = data.matchup;
  if (!m)
    return (
      <section className="panel compareInfo">
        <h3>Opponent data needed</h3>
        <p>
          Use Sync with ESPN API in the updated StreamIQ extension. The table
          import only includes your team.
        </p>
      </section>
    );
  if (!plan?.opponent) return <p>{issue}</p>;
  const other = plan.opponent;
  const total = (rows: Daily[]) => rows.reduce((a, x) => a + x.points, 0);
  const starts = (rows: Daily[]) =>
    rows.reduce((a, x) => a + Object.keys(x.starts).length, 0);
  const margin = (points: number) =>
    signed(
      Math.round((points - total(other) + (m.score - m.opponentScore)) * 10) /
        10,
    );
  const aligned = m.firstDay === start;
  return (
    <div className="vs">
      <section className="panel scoreboard">
        <div className="tools">
          <small>
            MATCHUP {m.period} · {data.demo ? "DEMO SCORE" : "ESPN SCORE"}
          </small>
          <span>{new Date(m.asOf).toLocaleString()}</span>
        </div>
        <div className="duel">
          <div>
            {data.teamName}
            <small>{data.remaining} pickups left</small>
          </div>
          <b>
            {m.score} <em>–</em> {m.opponentScore}
          </b>
          <div>
            {m.name}
            <small>{m.remaining} pickups left</small>
          </div>
        </div>
        <div className="vsRow">
          <small>{days[start]} – Sun</small>
          <small>Games</small>
          <small>Starts</small>
          <small>Projected pts</small>
        </div>
        {(
          [
            ["No moves", plan.prior],
            ["Your plan", plan.daily],
            [m.name, other],
          ] as [string, Daily[]][]
        ).map(([n, rows], i) => (
          <div className={"vsRow " + (i === 1 ? "mine" : "")} key={i}>
            <b>{n}</b>
            <span>{rows.reduce((a, r) => a + r.games, 0)}</span>
            <span>{starts(rows)}</span>
            <b>{total(rows).toFixed(1)}</b>
          </div>
        ))}
        <div className="decision">
          <div>
            {aligned ? (
              <>
                <small>Estimated margin · no moves → your plan</small>
                <h2>
                  {margin(plan.base)} → {margin(plan.total)}
                </h2>
              </>
            ) : (
              <b>Selected dates only · score excluded</b>
            )}
          </div>
          <button className="cta" onClick={() => go(2)}>
            Plan pickups <ArrowRight size={15} />
          </button>
        </div>
        <p>
          {aligned
            ? "Uses the recorded score plus full days left. Unfinished games on a day already underway are excluded."
            : "Choose the first full day after the recorded score to see a combined margin."}{" "}
          Assumes no opponent pickups. Injury overrides apply to both
          comparisons. IR stays excluded.
        </p>
      </section>
      <section className="panel headToHead">
        <div className="tools">
          <h3>Daily matchups</h3>
          <span>Starts · projected points</span>
        </div>
        <div className="duelKey">
          <b>{data.teamName}</b>
          <b>{m.name}</b>
        </div>
        {plan.daily.map((x, i) => {
          let y = other[i],
            scale = Math.max(1, x.points, y.points);
          return (
            <details key={x.day}>
              <summary>
                <span>
                  {Object.keys(x.starts).length} · <b>{x.points.toFixed(1)}</b>
                </span>
                <i>
                  <u style={{ width: (100 * x.points) / scale + "%" }} />
                </i>
                <b>{days[x.day]}</b>
                <i>
                  <u style={{ width: (100 * y.points) / scale + "%" }} />
                </i>
                <span>
                  <b>{y.points.toFixed(1)}</b> · {Object.keys(y.starts).length}
                </span>
              </summary>
              <div className="lineupPair">
                {[x, y].map((r, j) => (
                  <div key={j}>
                    {Object.entries(r.starts).map(([name, slot]) => (
                      <div key={name}>
                        <small>{slot}</small> {name}
                      </div>
                    ))}
                    {!Object.keys(r.starts).length && "No starts"}
                  </div>
                ))}
              </div>
            </details>
          );
        })}
        <p>Open a day to compare legal starting lineups.</p>
      </section>
      {plan.odds && <OddsPanel data={plan.odds} />}
      <section className="panel opponent">
        <div className="tools">
          <h3>{m.name} · roster</h3>
          <span>{methods[model]} · per start</span>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Player</th>
                <th>{model === "season" ? "FP/G" : "Proj."}</th>
                {days.map((n) => (
                  <th key={n}>{n}</th>
                ))}
                <th>GP</th>
                <th>Starts</th>
              </tr>
            </thead>
            <tbody>
              {m.players.map((p) => (
                <tr key={p.name}>
                  <th>
                    <div className="playerCell">
                      <Portrait p={p} />
                      <div>
                        {p.name}{" "}
                        {p.status !== "OK" && <strong>{p.status}</strong>}
                        <small>
                          {p.team} · {p.pos}
                        </small>
                      </div>
                    </div>
                  </th>
                  <td>{p.avg.toFixed(1)}</td>
                  {data.schedule[p.team].map((g, i) => (
                    <td key={i}>
                      <div
                        className={
                          g === "-" || i < start
                            ? "idle"
                            : other[i - start]?.starts[p.name]
                              ? "home"
                              : "away"
                        }
                      >
                        {g === "-" ? "—" : g}
                      </div>
                    </td>
                  ))}
                  <td>
                    {
                      data.schedule[p.team]
                        .slice(start)
                        .filter((g) => g !== "-").length
                    }
                  </td>
                  <td>{other.filter((x) => x.starts[p.name]).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          From {days[start]} · Green indicates a projected start. Blue indicates
          a game outside the projected lineup.
        </p>
      </section>
    </div>
  );
}
