const profile = { leagueId: 123456789, teamId: 1, season: 2027 };
const { apiSync } = require("../extension/popup.js");
const test = require("node:test"),
  assert = require("node:assert/strict");
test("Only league-specific data leaves the extension for loopback", async () => {
  const entry = {
    status: "FREEAGENT",
    player: {
      fullName: "Test",
      proTeamId: 2,
      eligibleSlots: [4],
      stats: [{ id: "002027", appliedAverage: 12 }],
    },
  };
  const league = {
    members: ["private"],
    id: 123456789,
    seasonId: 2027,
    teams: [
      {
        id: 1,
        owner: "private",
        transactionCounter: { matchupAcquisitionTotals: {} },
        roster: { entries: [{ lineupSlotId: 4, playerPoolEntry: entry }] },
      },
      { id: 2, owner: "private" },
    ],
    settings: {
      acquisitionSettings: {},
      rosterSettings: {},
      scheduleSettings: {},
    },
    status: { currentMatchupPeriod: 9 },
  };
  global.document = { querySelector: () => ({}) };
  global.chrome = {
    runtime: { getURL: (name) => name },
    tabs: { query: async () => [] },
  };
  const requests = [];
  global.fetch = async (url, opt) => {
    if (url === "personal.json") return Response.json(profile);
    requests.push(url);
    if (url.startsWith("https://lm-api-reads.fantasy.espn.com/")) {
      assert.equal(opt.credentials, "include");
      assert.equal(opt.method, undefined);
      if (url.includes("kona")) {
        assert.equal(
          JSON.parse(opt.headers["X-Fantasy-Filter"]).players.limit,
          100,
        );
        return Response.json({ players: [entry] });
      }
      return Response.json(league);
    }
    assert.equal(url, "http://127.0.0.1:8460/api/espn/browser");
    assert.equal(opt.credentials, "omit");
    assert.equal(opt.redirect, "error");
    assert.ok(!opt.body.includes("private"));
    return Response.json({ players: [], remaining: 4 });
  };
  await apiSync();
  assert.equal(requests.length, 3);
});
test("Keeps current rosters, stat splits and only final scores from past matchups", () => {
  const { minimize } = require("../extension/popup.js");
  const team = (id) => ({
    id,
    owner: "hidden",
    name: "Squad" + id,
    transactionCounter: { matchupAcquisitionTotals: {} },
    roster: {
      entries: [
        {
          lineupSlotId: 0,
          playerPoolEntry: {
            player: {
              stats: [
                {
                  id: "022027",
                  appliedAverage: 24,
                  stats: { 40: 99, 42: 4, 33: "hidden" },
                },
                { id: "102027" },
              ],
            },
          },
        },
      ],
    },
  });
  const side = (teamId) => ({
    teamId,
    totalPointsLive: 25,
    rosterForCurrentScoringPeriod: "hidden",
  });
  const out = minimize(
    {
      id: 123456789,
      seasonId: 2027,
      teams: [team(1), team(2), team(3)],
      status: { currentMatchupPeriod: 9 },
      settings: {
        rosterSettings: {},
        acquisitionSettings: {},
        scheduleSettings: {},
      },
      schedule: [
        { matchupPeriodId: 8, home: side(1), away: side(2) },
        {
          matchupPeriodId: 7,
          winner: "UNDECIDED",
          home: side(2),
          away: side(3),
        },
        { matchupPeriodId: 10, home: side(2), away: side(3) },
        { matchupPeriodId: 9, home: side(3), away: side(1) },
      ],
    },
    { players: [] },
    profile,
  );
  assert.deepEqual(
    out.league.teams.map((t) => t.id),
    [1, 3],
  );
  assert.equal(out.league.schedule.length, 2);
  assert.deepEqual(out.league.schedule[0], {
    matchupPeriodId: 8,
    home: { teamId: 1, totalPoints: 25 },
    away: { teamId: 2, totalPoints: 25 },
  });
  assert.equal(
    out.league.teams[1].roster.entries[0].playerPoolEntry.player.stats[0].stats[
      "40"
    ],
    99,
  );
  assert.equal(
    out.league.teams[1].roster.entries[0].playerPoolEntry.player.stats[0].id,
    "022027",
  );
  assert.ok(!JSON.stringify(out).includes("hidden"));
});

test("Uses the selected season and team instead of the first team", () => {
  const { minimize } = require("../extension/espn.js");
  const target = { leagueId: 123456, season: 2028, teamId: 6 };
  const league = {
    id: target.leagueId,
    seasonId: 2028,
    teams: [
      { id: 1 },
      {
        id: 6,
        name: "West Park",
        transactionCounter: {},
        roster: { entries: [] },
      },
    ],
    status: { currentMatchupPeriod: 1 },
    settings: {
      acquisitionSettings: {},
      rosterSettings: {},
      scheduleSettings: {},
    },
  };
  const agents = {
    players: [{ player: { stats: [{ id: "002027" }, { id: "002028" }] } }],
  };
  const data = minimize(league, agents, target);
  assert.equal(data.teamId, 6);
  assert.deepEqual(
    data.league.teams.map((t) => t.id),
    [6],
  );
  assert.deepEqual(
    data.agents.players[0].player.stats.map((s) => s.id),
    ["002028"],
  );
  assert.throws(() => minimize(league, agents, { ...target, leagueId: 2 }));
});
