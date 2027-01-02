"""The hosted entry point exposes only the fictional league."""

import json
import subprocess
import sys
from pathlib import Path

SCRIPT = """
import json, sys
sys.path.insert(0, sys.argv[1])
import index
from fastapi.testclient import TestClient
client = TestClient(index.app, base_url="https://demo.example.com")
routes = sorted(f"{m} {r.path}" for r in index.app.routes for m in r.methods)
plans = {}
for budget in (0, 4):
    query = dict(start=1, budget=budget, flexible=["Eli Vale", "Noah Cross"])
    plan = client.post("/api/plan", json=query).json()
    plans[budget] = [plan["total"], sum(len(d["starts"]) for d in plan["daily"])]
team = client.get("/api/team").json()
print(json.dumps(dict(routes=routes, plans=plans, team=team)))
"""


def test_hosted_api_is_fictional_and_read_only():
    # A fresh process, because the entry point forces demo mode before importing.
    folder = Path(__file__).resolve().parents[1] / "api"
    run = subprocess.run(
        [sys.executable, "-c", SCRIPT, str(folder)],
        capture_output=True,
        text=True,
        check=True,
    )
    result = json.loads(run.stdout)
    assert result["team"]["personal"] is False
    # The hosted page opens with this copy. After changing the fictional league, save
    # the response of /api/team from api/index.py over the file.
    sample = folder.parent / "frontend" / "app" / "sample-team.json"
    assert json.loads(sample.read_text()) == result["team"]
    assert result["plans"] == {"0": [1329, 43], "4": [1476.5, 49]}
    assert result["routes"] == [
        "GET /api/espn/status",
        "GET /api/team",
        "GET /api/tracking",
        "POST /api/budgets",
        "POST /api/models",
        "POST /api/outlook",
        "POST /api/plan",
        "POST /api/trade",
        "POST /api/windows",
    ]
