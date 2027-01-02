# StreamIQ

**[Live demo](https://streamiq-demo.vercel.app/) · Fantasy basketball · Read-only ESPN integration**

StreamIQ answers a weekly lineup question. If I drop a player today, who should I pick up, when should I move again, and how many points will I actually gain?

The default demo uses a **fictional league** with a fixed schedule, 48 player listings, an opponent and eight weeks of sample results. Try it in the [live demo](https://streamiq-demo.vercel.app/) or run it on your own computer. No account, extension, API key or paid service is needed.

[Run it locally](#run-the-demo) · [Personal setup](#personal-setup) · [How it works](#how-it-works) · [Tests](#tests)

## Try a decision

North Shore has four pickups left. Thirteen players are scheduled on Wednesday, but only ten can start. Adding another Wednesday game might earn zero points.

In the [live demo](https://streamiq-demo.vercel.app/), open **Optimizer** and keep the default Tuesday start, season averages and automatic drop choices. Under **Adjust plan**, change the pickup limit to see the trade-off.

| Pickups allowed | Projected points | Gain over holding | Extra starts |
| ---: | ---: | ---: | ---: |
| 0 | 1,329.0 | — | — |
| 1 | 1,384.6 | +55.6 | +2 |
| 2 | 1,433.4 | +104.4 | +4 |
| 3 | 1,456.4 | +127.4 | +5 |
| 4 | 1,476.5 | +147.5 | +6 |

These are projections from the [fictional fixture](backend/demo.py). The four-pickup plan adds 215.5 points and gives up 68.0. Expand **Daily lineups** to see who starts and which games land on the bench. Try protecting Eli Vale and run the comparison again.

## Run the demo

Install Node.js 22 with npm and [uv](https://docs.astral.sh/uv/getting-started/installation/). Download or clone the repository and open a terminal in its root. On macOS or Linux, run the launcher with Bash.

```bash
bash Start.command
```

Open [StreamIQ on port 3460](http://127.0.0.1:3460). The first launch installs dependencies and builds the frontend. Leave the terminal open. Press Ctrl+C to stop both services. After editing frontend source, rebuild with `npm --prefix frontend run build` while the app is stopped.

<details>
<summary>Run the API and frontend separately for development</summary>

Run these commands from the repository root in the first terminal.

```bash
uv venv --python 3.12
uv pip install -r backend/requirements.txt
.venv/bin/python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8460
```

On Windows use `.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8460` for the last line.

In a second terminal run the following from the repository root.

```bash
npm --prefix frontend ci
npm --prefix frontend run dev -- -p 3460
```

</details>

## Hosted demo

The [live demo](https://streamiq-demo.vercel.app/) runs on Vercel as a static page and one Python function. [`api/index.py`](api/index.py) forces demo mode and exposes only the fictional league and its calculations. ESPN imports, tracking writes and the database are left out. [`.vercelignore`](.vercelignore) uploads only the files the demo needs.

[`vercel.json`](vercel.json) holds the build settings. To build the static page locally, run `STREAMIQ_PUBLIC=1 npm --prefix frontend run build`.

## Personal setup

Personal mode is experimental and intended for **one manager on one computer**. The API has no sign-in or user isolation for a shared deployment. Keep both services on loopback. The app only simulates transactions. Make any actual moves in ESPN.

**Supported format** — ESPN fantasy basketball head-to-head points leagues with Monday–Sunday matchups, four pickups per matchup, up to 13 non-IR roster spots and ten starters (PG, SG, SF, PF, C, G, F and three UTIL). Category scoring, custom slots and longer playoff matchups are outside this demo's scope.

1. Open your team page in ESPN Fantasy Basketball. Copy the numeric `leagueId` and `teamId` from its address. Use the season's ending year, such as `2027` for 2026–27.
2. Stop the app. Copy [extension/personal.example.json](extension/personal.example.json) to **`extension/personal.json`**. Replace all three example numbers with your own. Keep them as numbers.

   ```json
   {
     "season": 2027,
     "leagueId": 123456789,
     "teamId": 3
   }
   ```

3. Start the app again. Open `chrome://extensions` in Chrome, enable **Developer mode**, choose **Load unpacked**, and select this repository's `extension` directory. If already loaded, click **Reload** on the extension.
4. Sign in to ESPN in that Chrome profile. Open **StreamIQ Demo · Personal import** and click **Sync with ESPN API**. Keep the popup open until it reports your player counts.
5. Open [the dashboard](http://127.0.0.1:3460). Choose **Sync → Check for new import** if needed. The demo banner stays visible until the first successful import. Check your team, week and remaining pickups before using any recommendation.

The JSON file contains only the three identifiers. Never put cookies, passwords or access tokens in it. Chrome uses your existing ESPN session on ESPN requests. The extension sends a reduced basketball snapshot to the local API at `127.0.0.1:8460`. The API fetches the NBA schedule, and the frontend can load public player headshots by ESPN player ID. SQLite history stays in a separate ignored `backend/history-*.db` file per season, league and team. Keep the profile, databases and any personal exports private.

**Daily snapshots** are optional. While Chrome runs, the extension checks every 15 minutes and tries to capture once a day from 9 a.m. Eastern. It queues undelivered data locally. Missing days can leave forecasts ungraded. Check **Research → Performance** for recorded forecasts. The fictional demo has no persistent tracking history.

**Return to the demo** by disabling daily snapshots, disabling the extension, moving `extension/personal.json` outside the repository and restarting. Your saved database stays intact. For a temporary demo session you can also run `STREAMIQ_DEMO=1 bash Start.command` with the existing server stopped.

### If sync fails

- Confirm the season, team and league, restart the API and reload the extension after changing the file.
- ESPN's unofficial endpoints can change or require a fresh login. The API import requests up to 100 free agents and waiver listings by ownership. Waivers are excluded from recommendations.
- For a compatible league, the fallback importer can read three open tabs. Open your ESPN team and available players with season stats selected, plus the matching Monday–Sunday [Hashtag Basketball schedule](https://hashtagbasketball.com/advanced-nba-schedule-grid/). Choose **Import three open tabs instead**. It reads visible listings only and omits opponent, player IDs and historical splits.

## How it works

| Component | Responsibility |
| --- | --- |
| [Next.js and TypeScript](frontend/app) | Weekly roster grid, one-click recommendations, pickup limits and daily lineups |
| [FastAPI](backend/main.py) | Validates imports, compares scenarios and serves projections |
| [SciPy and HiGHS](backend/engine.py) | Solve a mixed-integer linear program for daily ownership, pickups and starting slots |
| [NumPy](backend/forecast.py) | Compare strategies with 20,000 paired simulations across scoring assumptions |
| [Chrome extension](extension) | Reads league data using the signed-in browser and queues daily snapshots |

The solver first finds the best legal lineup without transactions. It then maximizes projected points from eligible starts, breaking ties by more starts, fewer pickups and later move dates. Auto considers the two healthy roster players with the lowest positive season averages. You can change those choices or test a specific swap.

A drop shows games still on that player's schedule. Weekly losses compare with holding the original roster, so games left on a player acquired earlier in the plan appear separately. Two-week comparisons carry the roster forward and reset the pickup budget on Monday.

Projections assume free agents stay available and dropped players cannot return within the planning window. Simulated win probabilities depend on scoring assumptions. Check injuries, waiver status and game locks in ESPN before making a move.

## Does the optimizer help?

Yes. I replayed the full 2025–26 season of a real 12-team league. Over 204 team-weeks, the optimizer's plans scored **9.0% more actual points** than adding the best available players. Plans used only earlier games and were scored on what players really did.

| Optimizer's lead over | 2025–26 season, real games | 2026–27 through week 10, real games | Simulation, 500 made-up leagues |
| --- | ---: | ---: | ---: |
| No pickups | +7.6% | +5.6% | +12.1% |
| Best available average | **+9.0%** | +5.5% | +8.7% |
| Most projected points left | +3.5% | +3.0% | +4.7% |
| Best single swap, repeated | +2.3% | +0.4% | +1.7% |

The 2025–26 season is the main result because it is complete. The current season has 96 team-weeks and a lower pickup limit. In it, the optimizer and repeated best swaps were effectively tied.

### Season replay

[`benchmarks/backtest.py`](benchmarks/backtest.py) gives every strategy the same roster, droppable players and pickup limit. Its rules were set before the first run. Tests confirm that changing future scores never changes a plan.

| 2025–26 strategy | Real points per week | Optimizer's lead, 95% range | Weeks optimizer led |
| --- | ---: | ---: | ---: |
| No pickups | 1,176.6 | 64 to 115 points | 16 of 17 |
| Best available average | 1,161.0 | 81 to 128 points | 17 of 17 |
| Most projected points left | 1,222.6 | 18 to 66 points | 15 of 17 |
| Best single swap, repeated | 1,236.6 | 1 to 54 points | 13 of 17 |
| **StreamIQ optimizer** | **1,265.5** | | |

This is one league. The replay ignores other teams' pickups during the week, and uses the final NBA schedule and current player positions. Old injury reports were not available, so a player counts as out after missing two straight team games. Two-week matchups are left out.

The league data is private and not included. [`benchmarks/backtest-results.json`](benchmarks/backtest-results.json) has the summaries for both seasons, and [`test_backtest.py`](backend/test_backtest.py) shows the input format with a made-up season.

### Simulation

[`benchmarks/strategies.py`](benchmarks/strategies.py) compares it with simpler strategies in 500 made-up leagues. Every strategy gets the same roster, two droppable players, four pickups and the best possible daily lineups. Only the choice and timing of pickups differ.

| Strategy | Average points | Gain over no pickups | With 20% projection error |
| --- | ---: | ---: | ---: |
| No pickups | 1,271.6 | — | — |
| Best available average | 1,311.4 | +3.1% | +1.4% |
| Most projected points left | 1,360.8 | +7.0% | +5.0% |
| Best single swap, repeated | 1,401.2 | +10.2% | +8.3% |
| **StreamIQ optimizer** | **1,425.3** | **+12.1%** | **+9.7%** |

With exact projections it never lost and beat repeated best swaps in 481 of 500 leagues, by 24 points on average. In the last column, every strategy plans with wrong averages and is scored on the true ones. The optimizer still came out ahead on average but lost to repeated best swaps in 67 leagues.

These leagues and scores are fictional. The comparison measures planning, not how well projections predict real games. Full results are in [`benchmarks/results.json`](benchmarks/results.json). Reproduce them in under a minute on a recent laptop.

```bash
.venv/bin/python benchmarks/strategies.py --leagues 500
```

## Tests

After setup, run these from the repository root. The tests use synthetic inputs, mocked ESPN responses and temporary storage.

```bash
.venv/bin/python -m pytest backend -q
node --test backend/*.cjs
npm --prefix frontend run build
```

[GitHub Actions](.github/workflows/ci.yml) runs the same checks on pushes and pull requests. [`test_optimality.py`](backend/test_optimality.py) checks 60 small leagues against every legal plan, including ties and weekly pickup limits. Set `STREAMIQ_OPTIMALITY_CASES=5000` for a longer run. The rest of the suite covers positional constraints, lost starts, pickup timing, profile isolation, browser imports, offline delivery and forecast tracking.

StreamIQ is an independent project with no affiliation with ESPN or the NBA. The bundled Barlow Condensed font includes its [license](frontend/public/barlow-license.txt).
