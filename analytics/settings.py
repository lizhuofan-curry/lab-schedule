"""Local configuration for the offline collectors. Never package this state in dist/."""

import json
import os
import re
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BASE = Path(os.environ.get("BOARD_WEB_ROOT", ROOT.parent / "web"))
PRIVATE = Path(os.environ.get("BOARD_PRIVATE_DIR", ROOT / "private")).resolve()
STATE = PRIVATE / "state"
OUT = PRIVATE / "snapshots"
APP_HOST = os.environ.get("BOARD_APP_HOST", "schedule.henubci.cn")
BOARD_HOST = os.environ.get("BOARD_HOST", "analytics.henubci.cn")


def model_pricing():
    """Allow only documented rate fields in the owner snapshot."""
    raw = os.environ.get("BOARD_MODEL_PRICES_JSON", "").strip()
    if not raw:
        return {}
    try:
        value = json.loads(raw)
    except (ValueError, RecursionError):
        return {}
    if not isinstance(value, dict):
        return {}
    flat = {"yuan_per_million_total"}
    split = {"input", "output"}
    result = {}
    for model, config in value.items():
        if not re.fullmatch(r"[a-zA-Z0-9_./:-]{1,128}", model) or "://" in model:
            continue
        if not isinstance(config, dict) or set(config) not in (flat, split, split | {"cached"}):
            continue
        if all(type(v) in (int, float) and 0 <= v <= 100_000 for v in config.values()):
            result[model] = config
    return result


def prepare():
    os.umask(0o077)
    for public in (ROOT / "dist", BASE / "public"):
        if public.resolve() in (PRIVATE, *PRIVATE.parents):
            raise ValueError("Keep private data outside the public directory")
    for folder in (STATE, OUT):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)


def config(keys=("UMAMI_WEBSITE_ID", "WECHAT_MINI_APP_ID", "WECHAT_MINI_APP_SECRET")):
    values = {}
    env_file = BASE / ".env"
    if env_file.is_file():
        for line in env_file.read_text().splitlines():
            key, _, value = line.strip().partition("=")
            if key in keys:
                values[key] = value.strip().strip('"').strip("'")
    values.update({key: os.environ[key] for key in keys if key in os.environ})
    return values


def model_limits():
    """Match web/src/lib/assistant-store.ts and export only the four numeric limits."""
    keys = ("ASSISTANT_GLOBAL_DAILY_CALLS", "ASSISTANT_GLOBAL_DAILY_TOKENS")
    env = config(keys)

    def positive(key, default):
        value = env.get(key, "").strip()
        return int(value) if re.fullmatch(r"[1-9][0-9]{0,9}", value) else default

    return {
        "memberCalls": 60,
        "memberTokens": 120000,
        "globalCalls": positive(keys[0], 300),
        "globalTokens": positive(keys[1], 600000),
    }


def site_args():
    site = uuid.UUID(config()["UMAMI_WEBSITE_ID"])
    return ["-v", f"website_id={site}", "-v", f"app_host={APP_HOST}"]


def service(role):
    return f"{os.environ.get('COMPOSE_PROJECT_NAME', 'web')}-{role}-1"
