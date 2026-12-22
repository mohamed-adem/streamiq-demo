const profile = { leagueId: 123456789, teamId: 1, season: 2027 };
const test = require("node:test");
const assert = require("node:assert/strict");
const { clock, tick, compactSchedule } = require("../extension/daily.js");

function store() {
  const data = { enabled: true };
  return {
    data,
    get: async () => structuredClone(data),
    set: async (values) => Object.assign(data, structuredClone(values)),
  };
}
test("9 am ET follows daylight saving time", () => {
  assert.equal(clock(new Date("2026-12-21T14:00:00Z")).hour, 9);
  assert.equal(clock(new Date("2026-07-21T13:00:00Z")).hour, 9);
  assert.equal(clock(new Date("2027-01-01T04:50:00Z")).key, "2026-12-31");
});
test("Offline queue keeps the original capture and retries only delivery", async () => {
  const s = store();
  let captures = 0,
    uploads = 0;
  const now = new Date("2026-12-21T14:00:00Z");
  const run = () =>
    tick(
      s,
      now,
      async () => {
        captures++;
        return { captured: now.toISOString() };
      },
      async (row) => {
        uploads++;
        if (uploads === 1) throw Error("offline");
        assert.equal(row.captured, "2026-12-21T14:00:00.000Z");
      },
    );
  await run();
  assert.equal(s.data.pending.length, 1);
  now.setUTCMinutes(45);
  await run();
  await run();
  assert.equal(s.data.pending.length, 0);
  assert.equal(captures, 1);
  assert.equal(uploads, 2);
});
test("Paused and early alarms skip reads, sign-in failures can retry", async () => {
  const s = store();
  let n = 0;
  const run = (hour) =>
    tick(
      s,
      new Date("2026-12-21T" + hour + ":00:00Z"),
      async () => {
        n++;
        throw Error("401");
      },
      async () => {},
    );
  await run(13);
  s.data.enabled = false;
  await run(14);
  assert.equal(n, 0);
  s.data.enabled = true;
  await run(15);
  await run(16);
  assert.equal(n, 2);
  assert.equal(s.data.lastDay, undefined);
});
test("Compact schedule keeps only necessary upcoming games and fields", () => {
  const g = {
    date: Date.parse("2026-12-23"),
    id: 4,
    homeProTeamId: 1,
    awayProTeamId: 2,
  };
  const input = {
    settings: {
      proTeams: [
        {
          id: 1,
          abbrev: "ATL",
          proGamesByScoringPeriod: {
            foo: [
              { ...g, extra: 1 },
              { ...g, validForLocking: false },
              { ...g, date: 0 },
            ],
          },
        },
      ],
    },
  };
  assert.deepEqual(
    compactSchedule(input, "2026-12-22").settings.proTeams[0]
      .proGamesByScoringPeriod.week,
    [g],
  );
});

test("Extension worker reads ESPN, minimizes player data and hands a dated capture to the API", async () => {
  const vm = require("node:vm"),
    fs = require("node:fs"),
    path = require("node:path");
  const load = (name) =>
    fs.readFileSync(path.join(__dirname, "../extension", name), "utf8");
  const storage = store();
  let installed, alarm, delivered;
  const context = vm.createContext({
    importScripts: (name) => vm.runInContext(load(name), context),
    chrome: {
      storage: { local: storage },
      alarms: {
        create: async (name, opts) => {
          alarm = { name, opts };
        },
        onAlarm: { addListener: () => {} },
      },
      runtime: {
        getURL: (name) => name,
        onInstalled: {
          addListener: (f) => {
            installed = f;
          },
        },
        onStartup: { addListener: () => {} },
        onMessage: { addListener: () => {} },
      },
    },
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : ["2026-12-21T14:20:00Z"]));
      }
    },
    fetch: async (url, options) => {
      if (url === "personal.json") return Response.json(profile);
      if (url.startsWith("http://127.0.0.1:8460/")) {
        assert.equal(options.credentials, "omit");
        delivered = JSON.parse(options.body);
        return Response.json({ saved: true });
      }
      assert.equal(options.method, undefined);
      if (url.includes("proTeamSchedules"))
        return Response.json({ settings: { proTeams: [] } });
      if (url.includes("kona"))
        return Response.json({
          players: [
            {
              player: {
                id: 10,
                fullName: "Sample",
                stats: [{ id: "002027", appliedTotal: 42, stats: { 42: 2 } }],
              },
            },
          ],
        });
      return Response.json({
        id: 123456789,
        seasonId: 2027,
        status: { currentMatchupPeriod: 7 },
        settings: {
          rosterSettings: {},
          acquisitionSettings: {},
          scheduleSettings: {},
        },
        teams: [
          {
            id: 1,
            owner: "private",
            transactionCounter: {},
            roster: { entries: [] },
          },
        ],
      });
    },
  });
  vm.runInContext(load("daily.js"), context);
  await installed();
  assert.equal(alarm.opts.periodInMinutes, 15);
  assert.equal(delivered.captured, "2026-12-21T14:20:00.000Z");
  assert.equal(delivered.agents.players[0].player.id, 10);
  assert.equal(delivered.agents.players[0].player.stats[0].appliedTotal, 42);
  assert.ok(!JSON.stringify(delivered).includes("private"));
  assert.equal(storage.data.pending.length, 0);
});
