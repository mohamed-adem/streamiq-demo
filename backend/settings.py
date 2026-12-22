"""The optional local profile is shared with the unpacked extension."""

import os
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    season: int = Field(ge=2000, le=2100)
    leagueId: int = Field(gt=0, le=9007199254740991)
    teamId: int = Field(gt=0, le=9007199254740991)

    @property
    def filename(self):
        return f"history-{self.season}-{self.leagueId}-{self.teamId}.db"


def load(path):
    if not path.is_file() or os.getenv("STREAMIQ_DEMO") == "1":
        return None
    try:
        return Profile.model_validate_json(path.read_bytes())
    except ValueError:
        raise SystemExit(
            "Invalid extension/personal.json. Check personal.example.json."
        ) from None


profile = load(Path(__file__).resolve().parents[1] / "extension" / "personal.json")
