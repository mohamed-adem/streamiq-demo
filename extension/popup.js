// These functions run in isolated worlds. Only visible table text is returned.
function espn(owned, seasonYear) {
  const table = Array.from(document.querySelectorAll("table")).filter(
    (t) => t.getClientRects().length,
  );
  const a = table.find(
    (t) => /PLAYER/.test(t.innerText) && /ACTION/.test(t.innerText),
  );
  const c = table.find(
    (t) => /AVG/.test(t.innerText) && /TOT/.test(t.innerText),
  );
  const season = Array.from(document.querySelectorAll("select")).some(
    (s) =>
      s.selectedOptions[0]?.innerText.trim().toLowerCase() ===
      seasonYear + " season",
  );
  if (!a || !c || !season || a.rows.length !== c.rows.length)
    return {
      error:
        "Select " +
        seasonYear +
        " season on the " +
        (owned ? "roster" : "players") +
        " tab.",
    };
  const players = [];
  for (let i = 2; i < a.rows.length; i++) {
    let row = a.rows[i].cells,
      slot = row[0].innerText.trim();
    let fields = row[owned ? 1 : 0].innerText
      .trim()
      .split(/\n+/)
      .map((x) => x.trim());
    if (owned && !slot) continue;
    if (fields.length < 3) return { error: "Check the ESPN player table." };
    const pos = fields.pop().replaceAll(" ", ""),
      code = fields.pop(),
      name = fields.shift();
    const team = code === "WSH" ? "WAS" : code;
    const status =
      slot === "IR"
        ? "IR"
        : !owned && row[1].innerText.trim() !== "FA"
          ? "WA"
          : fields.includes("O")
            ? "O"
            : fields.length
              ? "DTD"
              : "OK";
    const avg =
      Number(c.rows[i].cells[c.rows[i].cells.length - 1].innerText) || 0;
    players.push({ name, pos, team, avg, status, owned });
  }
  const limit = document.body.innerText.match(
    /Matchup Acquisition Limit\s*(\d+)\s*\/\s*4/,
  );
  if (owned && !limit)
    return { error: "Cannot confirm the four-pickup league limit." };
  return { players, remaining: owned ? 4 - Number(limit[1]) : 0 };
}
function grid() {
  const names =
    "Hawks Celtics Nets Hornets Bulls Cavaliers Mavericks Nuggets Pistons Warriors Rockets Pacers Clippers Lakers Grizzlies Heat Bucks Timberwolves Pelicans Knicks Thunder Magic 76ers Suns Blazers Kings Spurs Raptors Jazz Wizards".split(
      " ",
    );
  const codes =
    "ATL BOS BKN CHA CHI CLE DAL DEN DET GS HOU IND LAC LAL MEM MIA MIL MIN NO NY OKC ORL PHI PHX POR SAC SA TOR UTAH WAS".split(
      " ",
    );
  const dates = document.body.innerText.match(
    /Monday (\d+ \w+ \d{4})\s*-\s*Sunday (\d+ \w+ \d{4})/i,
  );
  if (
    !dates ||
    Date.parse(dates[2] + " UTC") - Date.parse(dates[1] + " UTC") !==
      6 * 86400000
  )
    return { error: "Select a Monday–Sunday week on Hashtag." };
  const schedule = {};
  for (let r of document.querySelectorAll("tr")) {
    if (!r.getClientRects().length) continue;
    let cells = Array.from(r.cells, (x) => x.innerText.trim());
    let code = codes[names.indexOf(cells[0]?.split(" ").pop())];
    if (code)
      schedule[code] = cells
        .slice(2, 9)
        .map((x) => x.replace(/PHO$/, "PHX").replace(/UTA$/, "UTAH") || "-");
  }
  return {
    week: new Date(dates[1] + " UTC").toISOString().slice(0, 10),
    schedule,
  };
}
async function sync() {
  const profile = await espnReader.readProfile();
  const read = async (url, func, args = []) => {
    const tabs = (await chrome.tabs.query({ url })).filter(
      (t) =>
        func !== espn ||
        (new URL(t.url).searchParams.get("leagueId") ===
          String(profile.leagueId) &&
          (!args[0] ||
            new URL(t.url).searchParams.get("teamId") ===
              String(profile.teamId))),
    );
    if (tabs.length !== 1)
      throw Error("Open exactly one matching tab for " + url);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      func,
      args,
    });
    if (!result || result.error)
      throw Error(result?.error || "Table missing. Refresh the source tab.");
    return result;
  };
  const [team, fa, g] = await Promise.all([
    read("https://fantasy.espn.com/basketball/team?*", espn, [
      true,
      profile.season,
    ]),
    read("https://fantasy.espn.com/basketball/players/add?*", espn, [
      false,
      profile.season,
    ]),
    read("https://hashtagbasketball.com/advanced-nba-schedule-grid*", grid),
  ]);
  if (!fa.players.length || !team.players.length)
    throw Error("Empty player table");
  const response = await fetch("http://127.0.0.1:8460/api/sync", {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...profile,
      ...g,
      players: [...team.players, ...fa.players],
      remaining: team.remaining,
    }),
  });
  if (!response.ok)
    throw Error((await response.json()).detail?.[0]?.msg || "Invalid import");
  document.querySelector("p").textContent =
    "Saved " +
    team.players.length +
    " roster rows and " +
    fa.players.length +
    " listings. Refresh StreamIQ to view.";
  for (const tab of await chrome.tabs.query({ url: "http://127.0.0.1/*" })) {
    if (new URL(tab.url).origin === "http://127.0.0.1:3460")
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () =>
          window.postMessage({ type: "streamiq-ready" }, location.origin),
      });
  }
}

const espnReader =
  typeof module === "undefined"
    ? { readLeague, minimize, readProfile }
    : require("./espn.js");

async function apiSync() {
  const payload = await espnReader.readLeague(await espnReader.readProfile());
  const r = await fetch("http://127.0.0.1:8460/api/espn/browser", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await r.json();
  if (!r.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : "Couldn’t validate ESPN data.",
    );
  document.querySelector("p").textContent =
    "Synced " +
    data.players.filter((p) => p.owned).length +
    " roster players and " +
    data.players.filter((p) => !p.owned).length +
    " listings. " +
    data.remaining +
    " pickups left. Refresh StreamIQ if it’s open outside Chrome.";
  for (const tab of await chrome.tabs.query({ url: "http://127.0.0.1/*" })) {
    if (new URL(tab.url).origin === "http://127.0.0.1:3460")
      await chrome.scripting
        .executeScript({
          target: { tabId: tab.id },
          func: () =>
            window.postMessage({ type: "streamiq-ready" }, location.origin),
        })
        .catch(() => {});
  }
}
if (typeof chrome !== "undefined") {
  for (const [id, action] of [
    ["api", apiSync],
    ["tables", sync],
  ]) {
    document.getElementById(id).onclick = async () => {
      const controls = document.querySelectorAll("button");
      controls.forEach((b) => (b.disabled = true));
      document.querySelector("p").textContent =
        "Syncing… Keep this popup open.";
      try {
        await action();
      } catch (e) {
        document.querySelector("p").textContent =
          e.message === "Failed to fetch"
            ? "Check the StreamIQ server and your ESPN sign-in."
            : e.message;
      } finally {
        controls.forEach((b) => (b.disabled = false));
      }
    };
  }
}
if (typeof module !== "undefined")
  module.exports = { espn, grid, minimize: espnReader.minimize, apiSync };

if (
  typeof document !== "undefined" &&
  typeof chrome !== "undefined" &&
  chrome.storage
) {
  const daily = document.getElementById("daily");
  async function status() {
    const {
      enabled,
      message,
      pending = [],
    } = await chrome.storage.local.get(["enabled", "message", "pending"]);
    daily.checked = !!enabled;
    document.getElementById("dailyStatus").textContent =
      (enabled
        ? message || "Waiting for the next capture."
        : "Off. Enable to capture now or after 9 am ET when Chrome is running.") +
      (pending.length
        ? " " + pending.length + " saved in Chrome until StreamIQ is running."
        : "");
  }
  daily.onchange = async () => {
    daily.disabled = true;
    try {
      await chrome.runtime.sendMessage({
        type: "daily",
        enabled: daily.checked,
      });
    } finally {
      daily.disabled = false;
      await status();
    }
  };
  chrome.storage.onChanged.addListener(status);
  status();
}
