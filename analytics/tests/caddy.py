"""Run the example sign-in routes against disposable snapshots on loopback."""

import base64
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "caddy:2-alpine"


def docker(*args, data=None, env=None):
    return subprocess.check_output(
        ["docker", *args], input=data, text=True, env=env, timeout=30
    ).strip()


def verify(port, password, csp):
    def check(path, expected, supplied=None):
        headers = {}
        if supplied is not None:
            token = base64.b64encode(("owner:" + supplied).encode()).decode()
            headers["Authorization"] = "Basic " + token
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request("GET", path, headers=headers)
            response = conn.getresponse()
            body = response.read()
            assert response.status == expected, (path, expected, response.status)
            if path == "/unrelated":
                assert response.getheader("WWW-Authenticate", "").startswith("Basic")
                return
            if expected in (200, 401):
                assert "no-store" in response.getheader("Cache-Control", "")
                assert not response.getheader("WWW-Authenticate")
            if expected == 200:
                assert csp in response.getheader("Content-Security-Policy", "")
                if supplied:
                    assert json.loads(body) == {"fixture": True}
                else:
                    assert body == (ROOT / "dist/index.html").read_bytes()
            else:
                assert b"fixture" not in body
        finally:
            conn.close()

    for i in range(30):
        try:
            check("/board/", 200)
            break
        except (ConnectionError, http.client.RemoteDisconnected):
            if i == 29:
                raise
            time.sleep(0.2)
    for name in ("ai.json", "usage.json", "insights.json"):
        check("/board/" + name, 401)
        check("/board/" + name, 401, "wrong")
        check("/board/" + name, 200, password)
        check("/board/session/" + name, 404)
    check("/board/other.json", 404, password)
    check("/unrelated", 401)
    print("Caddy passed: anonymous/invalid 401 without challenge, owner 200, unrelated Basic Auth preserved")


def main():
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        config = root / "Caddyfile"
        config.write_text(
            ":8080 {\n" + (ROOT / "Caddyfile.board").read_text()
            + "handle /unrelated {\n basic_auth {\n owner {$BOARD_OWNER_HASH}\n }\n respond 204\n }\n}\n"
        )
        snapshots = root / "snapshots"
        snapshots.mkdir()
        for name in ("usage", "insights", "ai", "other"):
            (snapshots / (name + ".json")).write_text('{"fixture":true}\n')
        password = secrets.token_hex(24)
        hashed = docker("run", "--pull=never", "--rm", "-i", "--network", "none",
                        IMAGE, "caddy", "hash-password", data=password + "\n")
        csp = (ROOT / "dist/portal.csp").read_text()
        container = docker(
            "run", "--pull=never", "--rm", "-d", "-p", "127.0.0.1::8080",
            "-v", f"{config}:/etc/caddy/Caddyfile:ro",
            "-v", f"{ROOT / 'dist'}:/srv/board:ro",
            "-v", f"{snapshots}:/srv/snapshots:ro",
            "-e", "BOARD_OWNER_HASH", "-e", "BOARD_CSP", IMAGE,
            env={**os.environ, "BOARD_OWNER_HASH": hashed, "BOARD_CSP": csp},
        )
        try:
            port = int(docker("port", container, "8080/tcp").split(":")[-1])
            verify(port, password, csp)
        finally:
            docker("stop", "-t", "2", container)


if __name__ == "__main__":
    main()
