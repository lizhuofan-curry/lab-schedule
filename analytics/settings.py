"""Local configuration for the offline collectors. Never package this state in dist/."""

import os
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BASE = Path(os.environ.get("BOARD_WEB_ROOT", ROOT.parent / "web"))
PRIVATE = Path(os.environ.get("BOARD_PRIVATE_DIR", ROOT / "private")).resolve()
STATE = PRIVATE / "state"
OUT = PRIVATE / "snapshots"
APP_HOST = os.environ.get("BOARD_APP_HOST", "schedule.henubci.cn")
BOARD_HOST = os.environ.get("BOARD_HOST", "analytics.henubci.cn")


def prepare():
    os.umask(0o077)
    for public in (ROOT / "dist", BASE / "public"):
        if public.resolve() in (PRIVATE, *PRIVATE.parents):
            raise ValueError("Keep private data outside the public directory")
    for folder in (STATE, OUT):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)


def config():
    keys = ("UMAMI_WEBSITE_ID", "WECHAT_MINI_APP_ID", "WECHAT_MINI_APP_SECRET")
    values = {}
    env_file = BASE / ".env"
    if env_file.is_file():
        for line in env_file.read_text().splitlines():
            key, _, value = line.strip().partition("=")
            if key in keys:
                values[key] = value.strip().strip('"').strip("'")
    values.update({key: os.environ[key] for key in keys if key in os.environ})
    return values


def site_args():
    site = uuid.UUID(config()["UMAMI_WEBSITE_ID"])
    return ["-v", f"website_id={site}", "-v", f"app_host={APP_HOST}"]


def service(role):
    return f"{os.environ.get('COMPOSE_PROJECT_NAME', 'web')}-{role}-1"
