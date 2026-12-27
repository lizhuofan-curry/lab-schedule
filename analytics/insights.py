"""Read-only, bounded aggregate queries. AI metrics are isolated in an owner-only file."""

import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from contextlib import suppress
from pathlib import Path

from settings import APP_HOST, BASE, BOARD_HOST, OUT, model_limits, model_pricing, prepare, service, site_args

HERE = Path(__file__).resolve().parent
ZONE = dt.timezone(dt.timedelta(hours=8))


def docker(*args, text=None):
    result = subprocess.run(
        ["docker"] + list(args),
        input=text,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        universal_newlines=True,
        timeout=10,
        check=True,
    )
    return result.stdout.strip()


def query(kind):
    traffic = kind in ("traffic", "audience")
    db = "umami" if traffic else "schedule"
    args = [
        "exec",
        "-i",
        service("umami-db" if traffic else "db"),
        "psql",
        "-XqAt",
        "-U",
        db,
        "-d",
        db,
        "-v",
        "ON_ERROR_STOP=1",
    ]
    if traffic:
        args.extend(site_args())
    row = docker(*args, text=(HERE / "sql" / (kind + ".sql")).read_text())
    return json.loads(row)


def cpu():
    nums = [int(v) for v in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    return sum(nums), nums[3] + nums[4]


def usage():
    t, i = cpu()
    mem = {
        row.split(":")[0]: int(row.split()[1])
        for row in Path("/proc/meminfo").read_text().splitlines()
        if row.startswith(("MemTotal:", "MemAvailable:"))
    }
    disk = shutil.disk_usage("/")
    health = {}
    names = {
        service(role): "web-" + role + "-1" for role in ("app", "db", "umami", "umami-db", "caddy")
    }
    for line in docker("ps", "--format", "{{.Names}}|{{.Status}}").splitlines():
        name, _, status = line.partition("|")
        if name in names:
            health[names[name]] = (
                "healthy"
                if "(healthy)" in status
                else "running"
                if status.startswith("Up ") and "(" not in status
                else "check"
            )
    time.sleep(0.5)
    end, idle = cpu()
    return dict(
        cpu=round(100 * (1 - (idle - i) / max(end - t, 1)), 1),
        memory=round(100 * (1 - mem["MemAvailable"] / mem["MemTotal"]), 1),
        disk=round(100 * disk.used / disk.total, 1),
        free=round(disk.free / 2**30, 1),
        health=health,
    )


def backups(root, prefix, extensions, prev):
    matches = sorted(
        p
        for p in root.glob(prefix + "-*")
        if re.fullmatch(prefix + r"-\d{8}T\d{6}Z\.(dump|files\.tar|sha256|dump\.sha256)", p.name)
    )
    if not matches:
        return {"state": "missing"}
    stem = matches[-1].name.split(".")[0]
    stamp = (
        dt.datetime.strptime(stem.split("-")[-1], "%Y%m%dT%H%M%SZ")
        .replace(tzinfo=dt.timezone.utc)
        .astimezone(ZONE)
    )
    files = [root / (stem + "." + ext) for ext in extensions]
    manifest = root / (stem + (".dump" if prefix == "umami" else "") + ".sha256")
    info = dict(at=stamp.isoformat(), state="incomplete")
    if any(p.is_symlink() or not p.is_file() or p.stat().st_size == 0 for p in files + [manifest]):
        return info
    info["size"] = sum(p.stat().st_size for p in files)
    info["changed"] = max(p.stat().st_mtime_ns for p in files + [manifest])
    if (
        prev.get("at") == info["at"]
        and prev.get("changed") == info["changed"]
        and prev.get("state") == "verified"
    ):
        return prev
    if info["size"] > 512 * 1024 * 1024 or manifest.stat().st_size > 4096:
        return dict(info, state="unchecked")
    entries = {
        line.split()[1].lstrip("*"): line.split()[0]
        for line in manifest.read_text().splitlines()
        if len(line.split()) == 2
    }
    for path in files:
        h = hashlib.sha256()
        with path.open("rb") as f:
            for block in iter(lambda: f.read(262144), b""):
                h.update(block)
        if h.hexdigest() != entries.get(path.name):
            return dict(info, state="mismatch")
    return dict(info, state="verified")


def probe():
    import http.client

    start = time.monotonic()
    conn = http.client.HTTPSConnection(APP_HOST, timeout=3)
    try:
        conn.request("GET", "/api/health", headers={"User-Agent": "HenuBCI-Health/1"})
        res = conn.getresponse()
        res.read(4096)
        return res.status == 200, round(1000 * (time.monotonic() - start))
    except (OSError, http.client.HTTPException):
        return False, None
    finally:
        conn.close()


def expiry(host):
    import socket
    import ssl

    with socket.create_connection((host, 443), timeout=3) as s:
        with ssl.create_default_context().wrap_socket(s, server_hostname=host) as tls:
            return int(ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"]))


def calendar(root, prefix, extensions):
    result = {}
    for p in sorted(root.glob(prefix + "-*")):
        if not re.fullmatch(
            prefix + r"-\d{8}T\d{6}Z\.(dump|files\.tar|sha256|dump\.sha256)", p.name
        ):
            continue
        stem = p.name.split(".")[0]
        day = (
            dt.datetime.strptime(stem.split("-")[-1], "%Y%m%dT%H%M%SZ")
            .replace(tzinfo=dt.timezone.utc)
            .astimezone(ZONE)
            .date()
            .isoformat()
        )
        files = [
            root / (stem + "." + ext)
            for ext in extensions + ["dump.sha256" if prefix == "umami" else "sha256"]
        ]
        result[day] = result.get(day, False) or all(
            not f.is_symlink() and f.is_file() and f.stat().st_size > 0 for f in files
        )
    return result


def monitor(obj, prev):
    now = dt.datetime.now(ZONE)
    cutoff = (now.date() - dt.timedelta(days=89)).isoformat()
    hour = now.strftime("%Y-%m-%dT%H")
    history = [
        r for r in prev.get("history", []) if cutoff <= r[0][:10] <= hour[:10] and r[0] <= hour
    ]
    last = history.pop() if history and history[-1][0] == hour else None
    ok, ms = probe()
    obj.update(up=ok, latency=ms)
    # Last resource sample and weighted probe totals in each Beijing hour.
    history.append(
        [
            hour,
            obj["cpu"],
            obj["memory"],
            obj["disk"],
            shutil.disk_usage("/").free,
            int(ok) + (last[5] if last else 0),
            1 + (last[6] if last else 0),
            (ms if ok else 0) + (last[7] if last else 0),
        ]
    )
    obj["history"] = history[-2160:]
    obj["since"] = prev.get("since") or now.isoformat(timespec="seconds")
    obj["calendar"] = {
        day: dict(pair) for day, pair in prev.get("calendar", {}).items() if day >= cutoff
    }
    for k, path, ext in [
        ("schedule", BASE / "backups", ["dump", "files.tar"]),
        ("umami", BASE / "backups/analytics", ["dump"]),
    ]:
        try:
            for d, complete in calendar(path, k, ext).items():
                if cutoff <= d <= hour[:10]:
                    obj["calendar"].setdefault(d, {})[k] = complete
        except (OSError, ValueError):
            pass
    obj["certs"] = prev.get("certs", {})
    obj["storage"] = [r for r in prev.get("storage", []) if cutoff <= r[0][:10] <= hour[:10]]
    if prev.get("checked") == hour:
        obj["checked"] = hour
        return
    obj["checked"] = hour
    for host in [APP_HOST, BOARD_HOST]:
        try:
            obj["certs"][host] = expiry(host)
        except (OSError, ValueError, KeyError):
            obj["certs"][host] = None
    try:
        db = int(
            docker(
                "exec",
                service("db"),
                "psql",
                "-XqAt",
                "-U",
                "schedule",
                "-d",
                "schedule",
                "-c",
                "SELECT pg_database_size(current_database())",
            )
        )
    except (subprocess.SubprocessError, OSError, ValueError):
        db = None
    files = None
    folder = os.environ.get("BOARD_UPLOADS_DIR")
    if folder and Path(folder).is_absolute():
        try:
            size = subprocess.run(
                ["du", "-sb", "--one-file-system", "--", folder],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=4,
                check=True,
            )
            files = int(size.stdout.split()[0])
        except (subprocess.SubprocessError, OSError, ValueError, IndexError):
            pass
    obj["storage"] = [r for r in obj["storage"] if r[0][:10] != hour[:10]] + [[hour, db, files]]


def systems(prev):
    obj = usage()
    obj["backup"] = {}
    for k, folder, ext in [
        ("schedule", BASE / "backups", ["dump", "files.tar"]),
        ("umami", BASE / "backups/analytics", ["dump"]),
    ]:
        try:
            obj["backup"][k] = backups(folder, k, ext, prev.get("backup", {}).get(k, {}))
        except (OSError, ValueError):
            obj["backup"][k] = {"state": "check"}
    monitor(obj, prev)
    return obj


def write_snapshot(dest, data):
    tmp = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=dest.parent, delete=False)
    try:
        with tmp:
            json.dump(data, tmp, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, dest)
    except BaseException:
        # The collector also runs on Python 3.6, before Path.unlink(missing_ok=...).
        with suppress(FileNotFoundError):
            os.unlink(tmp.name)
        raise


def collect(dest):
    os.umask(0o077)
    snap = json.loads(dest.read_text()) if dest.exists() else {}
    failed = []
    for key in ["traffic", "activity", "system", "audience", "workflow"]:
        prev = snap.get(key, {})
        try:
            obj = systems(prev) if key == "system" else query(key)
            obj["at"] = dt.datetime.now(ZONE).isoformat(timespec="seconds")
            snap[key] = obj
        except Exception as exc:
            print(key, type(exc).__name__, flush=True)
            prev["stale"] = True
            snap[key] = prev
            failed.append(key)
    # One private file. Owner login and unlocked device sessions both check access.
    # Never persist identities to the aggregate files or print them to logs.
    try:
        ai = query("ai")
        if not all(isinstance(ai.get(key), list) for key in ("members", "calls", "quota")):
            raise ValueError("invalid AI snapshot")
        ai["pricing"] = model_pricing()
        ai["limits"] = model_limits()
        ai["at"] = dt.datetime.now(ZONE).isoformat(timespec="seconds")
        write_snapshot(dest.with_name("ai.json"), ai)
    except Exception as exc:
        print("ai unavailable", type(exc).__name__, flush=True)
        failed.append("ai")
    # An unsuccessful refresh must not erase the last good owner snapshot.
    snap["aiSync"] = {
        "failed": "ai" in failed,
        "at": dt.datetime.now(ZONE).isoformat(timespec="seconds"),
    }
    write_snapshot(dest, snap)
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    prepare()
    collect(OUT / "insights.json")
