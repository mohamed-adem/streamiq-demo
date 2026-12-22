if (typeof importScripts !== "undefined") importScripts("espn.js");

const alarm = "streamiq-daily";
const clock = (date) => {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const { year, month, day, hour } = Object.fromEntries(
    parts.map((p) => [p.type, p.value]),
  );
  return { key: [year, month, day].join("-"), hour: Number(hour) };
};

// Save the schedule as seen at capture time, including tip changes.
function compactSchedule(pro, day) {
  const stamp = Date.parse(day);
  const start = stamp - ((new Date(stamp).getUTCDay() + 6) % 7) * 86400000;
  const proTeams = pro.settings.proTeams
    .filter((t) => t.id)
    .map((t) => ({
      id: t.id,
      abbrev: t.abbrev,
      proGamesByScoringPeriod: {
        week: Object.values(t.proGamesByScoringPeriod || {})
          .flat()
          .filter(
            (g) =>
              g.validForLocking !== false &&
              g.date >= start &&
              g.date < start + 15 * 86400000,
          )
          .map(({ id, date, homeProTeamId, awayProTeamId }) => ({
            id,
            date,
            homeProTeamId,
            awayProTeamId,
          })),
      },
    }));
  return { settings: { proTeams } };
}

async function collect() {
  const profile = await readProfile();
  const captured = new Date();
  const [payload, r] = await Promise.all([
    readLeague(profile),
    fetch(
      `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${profile.season}?view=proTeamSchedules_wl`,
      { credentials: "omit", cache: "no-store", redirect: "error" },
    ),
  ]);
  if (!r.ok) throw Error("NBA schedule unavailable.");
  return {
    ...payload,
    captured: captured.toISOString(),
    pro: compactSchedule(await r.json(), clock(captured).key),
  };
}

async function deliver(row) {
  const r = await fetch("http://127.0.0.1:8460/api/daily", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-StreamIQ": "daily" },
    body: JSON.stringify(row),
  });
  if (!r.ok) throw Error("Local import failed (" + r.status + ").");
  const data = await r.json();
  if (!data.saved) throw Error("StreamIQ did not confirm this capture.");
}

async function tick(storage, now, capture, upload) {
  const {
    enabled,
    lastDay,
    pending = [],
  } = await storage.get(["enabled", "lastDay", "pending"]);
  if (!enabled) return;
  const { key, hour } = clock(now);
  let failure = "";
  if (hour >= 9 && lastDay !== key) {
    try {
      const row = await capture();
      const date = clock(new Date(row.captured)).key;
      pending.push(row);
      await storage.set({
        pending,
        lastDay: date,
        message: "Captured " + date + ".",
      });
    } catch (e) {
      failure =
        "Capture failed. Check ESPN sign-in. Retrying every 15 minutes.";
    }
  }
  // A malformed day must not prevent the next day's import.
  const waiting = [];
  for (const row of pending) {
    try {
      await upload(row);
    } catch (e) {
      waiting.push(row);
      failure ||= "Open StreamIQ to retry delivery.";
    }
  }
  if (pending.length || failure)
    await storage.set({
      pending: waiting,
      message:
        failure ||
        "Saved " +
          clock(new Date(pending.at(-1).captured)).key +
          " in StreamIQ.",
    });
}

if (typeof chrome !== "undefined" && chrome.alarms) {
  let running;
  function run() {
    if (!running)
      running = tick(
        chrome.storage.local,
        new Date(),
        collect,
        deliver,
      ).finally(() => {
        running = null;
      });
    return running;
  }
  async function schedule() {
    const { enabled } = await chrome.storage.local.get("enabled");
    if (!enabled) {
      await chrome.alarms.clear(alarm);
      return;
    }
    await chrome.alarms.create(alarm, { periodInMinutes: 15 });
    await run();
  }
  chrome.runtime.onInstalled.addListener(schedule);
  chrome.runtime.onStartup.addListener(schedule);
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === alarm) run();
  });
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m.type !== "daily" || sender.id !== chrome.runtime.id) return;
    chrome.storage.local
      .set({ enabled: !!m.enabled })
      .then(schedule)
      .then(
        () => reply(true),
        () => reply(false),
      );
    return true;
  });
}
if (typeof module !== "undefined")
  module.exports = { clock, tick, compactSchedule };
