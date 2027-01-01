"""Public entry point. Only expose the fictional league and its calculations."""

import os
import sys
from pathlib import Path

os.environ["STREAMIQ_DEMO"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from fastapi import FastAPI
import main

if main.profile is not None:
    raise RuntimeError("Public demo requires the fictional league")

app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
app.get("/api/team")(main.team)
app.get("/api/espn/status")(main.espn_status)
app.get("/api/tracking")(main.performance)
app.post("/api/plan")(main.plan)
app.post("/api/budgets")(main.budgets)
app.post("/api/models")(main.compare_models)
app.post("/api/outlook")(main.outlook)
app.post("/api/windows")(main.windows)
app.post("/api/trade")(main.trade)
