const { espn, grid } = require("../extension/popup.js"),
  assert = require("node:assert/strict");

const row = (...strings) => ({
  cells: strings.map((innerText) => ({ innerText })),
  getClientRects: () => [1],
});
const table = (innerText, ...rows) => ({
  innerText,
  rows: [{}, {}, ...rows],
  getClientRects: () => [1],
});
let tables = [
  table(
    "PLAYER ACTION",
    row("PG", "Eli Vale\nTOR\nPG"),
    row("", ""),
    row("IR", "Jules Page\nO\nMIL\nPF, SF"),
  ),
  table("TOT AVG", row("1", "21.6"), row("", ""), row("2", "23.4")),
];
global.document = {
  body: {
    innerText:
      "Matchup Acquisition Limit\n1 / 4\nMonday 14 December 2026 - Sunday 20 December 2026",
  },
  querySelectorAll: (s) =>
    s === "table"
      ? tables
      : s === "select"
        ? [{ selectedOptions: [{ innerText: "2027 season" }] }]
        : [row("Atlanta Hawks", "4", "@PHO", "", "", "@DEN", "", "ORL", "OKC")],
};
assert.deepEqual(espn(true, 2027), {
  remaining: 3,
  players: [
    {
      name: "Eli Vale",
      pos: "PG",
      team: "TOR",
      avg: 21.6,
      status: "OK",
      owned: true,
    },
    {
      name: "Jules Page",
      pos: "PF,SF",
      team: "MIL",
      avg: 23.4,
      status: "IR",
      owned: true,
    },
  ],
});
assert.deepEqual(grid().schedule.ATL, [
  "@PHX",
  "-",
  "-",
  "@DEN",
  "-",
  "ORL",
  "OKC",
]);
assert.equal(grid().week, "2026-12-14");
tables = [
  table("PLAYER ACTION", row("Cole Reed\nMIL\nSG, PG", "WA (Wed)")),
  table("TOT AVG", row("598", "23.9")),
];
assert.deepEqual(espn(false, 2027).players, [
  {
    name: "Cole Reed",
    pos: "SG,PG",
    team: "MIL",
    avg: 23.9,
    status: "WA",
    owned: false,
  },
]);
