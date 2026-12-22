"""Tests must never read a developer's local profile or update a real database."""

import os

os.environ["STREAMIQ_DEMO"] = "1"

import pytest
import espn
import main
from settings import Profile


@pytest.fixture(autouse=True)
def sandbox(tmp_path, monkeypatch):
    for key in [
        "DATABASE_URL",
        "STREAMIQ_DATABASE_URL",
        "ESPN_S2",
        "SWID",
        "ESPN_SWID",
    ]:
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(main, "root", tmp_path)
    profile = Profile(leagueId=123456789, teamId=1, season=2027)
    monkeypatch.setattr(main, "profile", profile)
    monkeypatch.setattr(espn, "YEAR", profile.season)
    monkeypatch.setattr(espn, "LEAGUE", profile.leagueId)
    monkeypatch.setattr(espn, "TEAM", profile.teamId)
