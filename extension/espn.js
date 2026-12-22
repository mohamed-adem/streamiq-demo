// One ignored JSON file configures both the local API and this extension.
async function readProfile() {
  try {
    const response = await fetch(chrome.runtime.getURL("personal.json"));
    const { leagueId, teamId, season } = await response.json();
    if (
      [leagueId, teamId, season].every(
        (v) => Number.isSafeInteger(v) && v > 0,
      ) &&
      season >= 2000 &&
      season <= 2100
    )
      return { leagueId, teamId, season };
  } catch {
    // No personal profile is expected for a fresh demo checkout.
  }
  throw Error(
    "Set up extension/personal.json as described in the README and reload the extension.",
  );
}

// Only send the fields used by the local optimizer. Browser session cookies
// stay on ESPN requests, and member, owner and unrelated team data stay in Chrome.
function minimize(league, pool, { teamId, leagueId, season }) {
  const team = league.teams.find((t) => t.id === teamId);
  if (!team || league.id !== leagueId || league.seasonId !== season)
    throw Error("Check your ESPN account and league.");
  const entry = ({ status, player: p }) => ({
    status,
    player: {
      id: p.id,
      fullName: p.fullName,
      proTeamId: p.proTeamId,
      eligibleSlots: p.eligibleSlots,
      injuryStatus: p.injuryStatus,
      stats: (p.stats || [])
        .filter((s) => ["00" + season, "02" + season].includes(s.id))
        .map((s) => ({
          id: s.id,
          appliedAverage: s.appliedAverage,
          appliedTotal: s.appliedTotal,
          stats: { 40: s.stats?.["40"], 42: s.stats?.["42"] },
        })),
    },
  });
  const current = league.status.currentMatchupPeriod;
  const match = league.schedule?.find(
    (m) =>
      m.matchupPeriodId === current &&
      m.home &&
      m.away &&
      [m.home.teamId, m.away.teamId].includes(teamId),
  );
  const side = ({ teamId, totalPointsLive, pointsByScoringPeriod }) => ({
    teamId,
    totalPointsLive,
    pointsByScoringPeriod,
  });
  const finalSide = ({
    teamId,
    totalPoints,
    totalPointsLive,
    pointsByScoringPeriod,
  }) => ({
    teamId,
    totalPoints:
      totalPoints ??
      totalPointsLive ??
      (pointsByScoringPeriod && Object.keys(pointsByScoringPeriod).length
        ? Object.values(pointsByScoringPeriod).reduce((a, b) => a + b, 0)
        : undefined),
  });
  const past = (league.schedule || [])
    .filter(
      (m) =>
        m.matchupPeriodId < current &&
        m.home &&
        m.away &&
        m.winner !== "UNDECIDED",
    )
    .map((m) => ({
      matchupPeriodId: m.matchupPeriodId,
      home: finalSide(m.home),
      away: finalSide(m.away),
    }));
  const ids = match ? [match.home.teamId, match.away.teamId] : [teamId];
  const { rosterSettings, acquisitionSettings, scheduleSettings } =
    league.settings;
  return {
    teamId,
    leagueId,
    season,
    league: {
      id: league.id,
      seasonId: league.seasonId,
      status: { currentMatchupPeriod: league.status.currentMatchupPeriod },
      settings: {
        rosterSettings: { lineupSlotCounts: rosterSettings.lineupSlotCounts },
        acquisitionSettings: {
          matchupAcquisitionLimit: acquisitionSettings.matchupAcquisitionLimit,
          matchupLimitPerScoringPeriod:
            acquisitionSettings.matchupLimitPerScoringPeriod,
        },
        scheduleSettings: {
          matchupPeriodLength: scheduleSettings.matchupPeriodLength,
        },
      },
      schedule: [
        ...past,
        ...(match
          ? [
              {
                matchupPeriodId: current,
                home: side(match.home),
                away: side(match.away),
              },
            ]
          : []),
      ],
      teams: league.teams
        .filter((t) => ids.includes(t.id))
        .map((t) => ({
          id: t.id,
          name: t.name,
          transactionCounter: {
            matchupAcquisitionTotals:
              t.transactionCounter.matchupAcquisitionTotals,
          },
          roster: {
            entries: t.roster.entries.map((e) => ({
              lineupSlotId: e.lineupSlotId,
              playerPoolEntry: entry(e.playerPoolEntry),
            })),
          },
        })),
    },
    agents: { players: pool.players.map(entry) },
  };
}
async function readLeague(profile) {
  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${profile.season}/segments/0/leagues/${profile.leagueId}?`;
  async function read(query, headers = {}) {
    const r = await fetch(url + query, {
      headers,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
    });
    if ([401, 403].includes(r.status))
      throw Error(
        "Open your team in Chrome and sign into ESPN, then retry. If blocked, use the three-tab import.",
      );
    if (!r.ok)
      throw Error("ESPN returned " + r.status + ". Try the three-tab import.");
    return r.json();
  }
  const league = await read(
    "view=mRoster&view=mTeam&view=mSettings&view=mMatchupScore",
  );
  const players = {
    filterStatus: { value: ["FREEAGENT", "WAIVERS"] },
    sortPercOwned: { sortAsc: false, sortPriority: 1 },
    limit: 100,
  };
  const pool = await read("view=kona_player_info", {
    "X-Fantasy-Filter": JSON.stringify({ players }),
  });
  return minimize(league, pool, profile);
}

if (typeof module !== "undefined")
  module.exports = { minimize, readLeague, readProfile };
