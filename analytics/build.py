"""Build a standalone login page and the CSP digest of its exact inline script."""

import argparse
import base64
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "board"
DIST = ROOT / "dist"
SCRIPTS = ("core", "insights", "traffic", "ai", "audience", "dashboard", "session")


def build(device_sessions=False):
    template = (SRC / "index.html").read_text(encoding="utf-8")
    css = (SRC / "style.css").read_text(encoding="utf-8")
    js = "\n" + "".join((SRC / f"{name}.js").read_text(encoding="utf-8") for name in SCRIPTS) + "\n"
    if "</script" in js.lower() or "</style" in css.lower():
        raise ValueError("Inline assets must not close their enclosing elements")
    page = template.replace("{{STYLE}}", css).replace("{{SCRIPT}}", js)
    if not device_sessions:
        page = page.replace('<label class="trust">', '<label class="trust" hidden>')
    digest = base64.b64encode(hashlib.sha256(js.encode("utf-8")).digest()).decode("ascii")
    DIST.mkdir(exist_ok=True)
    (DIST / "index.html").write_bytes(page.encode("utf-8"))
    (DIST / "portal.csp").write_text("sha256-" + digest, encoding="ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--device-sessions",
        action="store_true",
        help="Show the trusted-device option only with an authenticated session gateway",
    )
    build(parser.parse_args().device_sessions)
