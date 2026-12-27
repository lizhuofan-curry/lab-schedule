"""A failed refresh preserves the private file and marks just the sync state."""

import contextlib
import io
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import insights
import settings


with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {}, clear=True):
    folder = Path(tmp)
    settings.BASE = folder
    dest = folder / "insights.json"
    private = folder / "ai.json"
    assert settings.model_limits() == dict(memberCalls=60, memberTokens=120000, globalCalls=300, globalTokens=600000)
    (folder / ".env").write_text("ASSISTANT_GLOBAL_DAILY_CALLS=10\nASSISTANT_GLOBAL_DAILY_TOKENS=0\nOTHER=SENTINEL\n")
    os.environ["ASSISTANT_GLOBAL_DAILY_TOKENS"] = "  2000  "
    assert settings.model_limits()["globalCalls"] == 10
    assert settings.model_limits()["globalTokens"] == 2000
    for value in ["0", "1.5", "012", "-10", "10000000000", "２０"]:
        os.environ["ASSISTANT_GLOBAL_DAILY_CALLS"] = value
        assert settings.model_limits()["globalCalls"] == 300

    def query(key):
        if key != "ai":
            return {}
        if mode == "failure":
            raise RuntimeError("SENTINEL")
        return {"calls": [], "members": [[1, "OWNER_ONLY"]], "quota": [], "date": "2026-12-27"}

    insights.query = query
    insights.systems = lambda prev: {}
    for mode in ["failure", "ok", "failure", "ok"]:
        old = private.read_bytes() if private.exists() else None
        log = io.StringIO()
        with contextlib.redirect_stdout(log):
            try:
                insights.collect(dest)
            except SystemExit as exc:
                assert exc.code == 1 and mode == "failure"
            else:
                assert mode == "ok"
        sync = json.loads(dest.read_text())["aiSync"]
        assert set(sync) == {"at", "failed"} and sync["failed"] == (mode == "failure")
        for secret in ["OWNER_ONLY", "SENTINEL"]:
            assert secret not in dest.read_text() + log.getvalue()
        if mode == "failure":
            assert (private.read_bytes() if private.exists() else None) == old
        else:
            assert "OWNER_ONLY" in private.read_text() and "SENTINEL" not in private.read_text()
            assert json.loads(private.read_text())["limits"] == settings.model_limits()
            assert private.stat().st_mode & 0o077 == 0
    previous = private.read_bytes()
    files = set(folder.iterdir())
    for replacement_error in (False, True):
        try:
            if replacement_error:
                with patch.object(insights.os, "replace", side_effect=OSError("write failed")):
                    insights.write_snapshot(private, {"calls": []})
            else:
                insights.write_snapshot(private, {"invalid": float("nan")})
        except (ValueError, OSError) as exc:
            assert isinstance(exc, OSError if replacement_error else ValueError)
        else:
            raise AssertionError("failed snapshot must not be published")
        assert private.read_bytes() == previous and set(folder.iterdir()) == files
print("Quota configuration, private snapshot retention, failed sync and recovery OK")
