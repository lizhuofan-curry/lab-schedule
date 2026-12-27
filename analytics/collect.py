"""Publish whitelisted aggregate counters. Never serve credentials or raw responses."""

import csv
import datetime as dt
import fcntl
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from collections import Counter
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from settings import OUT, ROOT, STATE, config, prepare, service, site_args

ALLOWED = json.loads((ROOT / "allowed.json").read_text())
ZONE = dt.timezone(dt.timedelta(hours=8))


def now():
    return dt.datetime.now(ZONE)


def atomic(path, obj):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        json.dump(obj, tmp, separators=(",", ":"))
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def read(path):
    return json.loads(path.read_text()) if path.exists() else {}


def publish(p, rows, through, partial=False, details=None, analysis=None):
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = read(OUT / "usage.json")
        data[p] = {
            "at": now().isoformat(timespec="seconds"),
            "through": through,
            "partial": partial,
            "rows": rows,
        }
        if p in ("web", "mini") and analysis is not None:
            data[p]["analysis"] = analysis
        if p == "mcp":
            data[p]["details"] = details or []
        atomic(OUT / "usage.json", data)
    print(
        p,
        through,
        len(rows),
        "groups",
        sum(r[2] for r in rows),
        "total",
        "partial" if partial else "ok",
    )


def web():
    args = [
        "docker",
        "exec",
        "-i",
        service("umami-db"),
        "psql",
        "-Xq",
        "-U",
        "umami",
        "-d",
        "umami",
        "-v",
        "ON_ERROR_STOP=1",
    ]
    data = subprocess.run(
        args + site_args(),
        input=(ROOT / "sql" / "umami.sql").read_text(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        universal_newlines=True,
        timeout=12,
        check=True,
    )
    records = []
    observed = set()
    for day, p, path, count in csv.reader(io.StringIO(data.stdout.split("\n", 1)[1])):
        day = dt.datetime.strptime(day, "%Y-%m-%d").date().isoformat()
        observed.add(day)
        if p == "web" and path == "@day" and count == "0":
            continue
        if p != "web" or path not in ALLOWED[p]:
            raise ValueError
        records.append([dt.datetime.strptime(day, "%Y-%m-%d").date().isoformat(), path, int(count)])
    if not observed:
        raise ValueError
    publish("web", records, max(observed), analysis={"checked": sorted(observed)})


class AggregateUnavailable(ValueError):
    def __init__(self, code):
        self.code = code if type(code) is int else None
        super().__init__("Aggregate unavailable")


def wx(path, obj):
    req = Request(
        "https://api.weixin.qq.com/" + path,
        json.dumps(obj).encode(),
        {"Content-Type": "application/json"},
    )
    with urlopen(req, timeout=9) as resp:
        data = json.load(resp)
    if data.get("errcode"):
        raise AggregateUnavailable(data["errcode"])
    return data


# No identifiers. Empty lists mean no published samples, not zero users.
def numeric(x):
    return type(x) in (int, float) and 0 <= x < 10**12


def fields(data, keys):
    return {k: data[k] for k in keys if numeric(data.get(k))}


def decoded(kind, data, stamp):
    if kind in ("dailyvisittrend", "dailysummarytrend"):
        if not isinstance(data.get("list"), list):
            raise ValueError
        row = next((v for v in data["list"] if str(v.get("ref_date")) == stamp), None)
        if not row and data["list"]:
            raise ValueError
        return fields(
            row or {},
            ["visit_total", "visit_uv", "visit_uv_new", "session_cnt", "visit_pv", "stay_time_uv"],
        )
    if str(data.get("ref_date")) != stamp:
        raise ValueError
    if kind == "dailyretaininfo":
        pairs = {
            str(v["key"]): v["value"]
            for v in data["visit_uv_new"]
            if str(v["key"]) in ("0", "1", "7", "30") and numeric(v["value"])
        }
        return pairs if "0" in pairs else {}
    if kind == "visitdistribution":
        source = next((v for v in data["list"] if v["index"] == "access_source_session_cnt"), {})
        counts = Counter()
        for v in source.get("item_list") or []:
            if numeric(v.get("value")) and v["value"] > 0:
                k = str(v["key"])
                cat = {
                    "1": "历史列表",
                    "2": "搜索",
                    "25": "搜索",
                    "3": "会话",
                    "4": "扫码",
                    "16": "扫码",
                    "17": "扫码",
                    "5": "公众号",
                    "18": "公众号",
                    "27": "公众号",
                    "14": "分享",
                    "22": "其他小程序",
                }.get(k, "其他")
                counts[cat] += v["value"]
        return dict(counts)
    raise ValueError


def extend_mini(token, today, cache, started):
    path = STATE / "trends.json"
    past = read(path)
    failures = []
    waiting = []

    def get(kind, d):
        stamp = d.replace("-", "")
        return decoded(
            kind,
            wx(
                "datacube/getweanalysisappid" + kind + "?" + urlencode({"access_token": token}),
                dict(begin_date=stamp, end_date=stamp),
            ),
            stamp,
        )

    for lag in [1, 2, 8, 31] + [i for i in range(3, 61) if i not in (8, 31)]:
        d = (today - dt.timedelta(days=lag)).isoformat()
        rec = past.setdefault(d, {})
        for name, kind in [
            ("trend", "dailyvisittrend"),
            ("summary", "dailysummarytrend"),
            ("source", "visitdistribution"),
            ("cohort", "dailyretaininfo"),
        ]:
            if time.monotonic() - started > 62:
                break
            if name in failures:
                continue
            if (
                name == "source"
                and not cache.get(d)
                and not rec.get("trend", {}).get("session_cnt")
            ):
                continue
            if (
                lag > 2
                and name in rec
                and not (name == "cohort" and lag in (3, 8, 9, 31, 32))
                and not (lag <= 7 and name == "trend" and not rec[name])
            ):
                continue
            if name != "cohort" and lag > 30:
                continue
            if (
                lag > 2
                and not cache.get(d)
                and (
                    (name != "trend" and rec.get("trend") == {})
                    or (
                        lag > 30
                        and not rec.get("cohort")
                        and not any(r.get("trend") for r in past.values())
                    )
                )
            ):
                continue
            try:
                val = get(kind, d)
                if val or name not in rec:
                    rec[name] = val
                time.sleep(0.16)
            except AggregateUnavailable as e:
                if e.code == 61503 and lag == 1:
                    waiting.append(name)
                else:
                    failures.append(name)
                time.sleep(0.16)
            except Exception as e:
                print("mini extra", name, d, type(e).__name__)
                failures.append(name)
        if time.monotonic() - started > 62:
            break
    past = {d: r for d, r in past.items() if d >= (today - dt.timedelta(days=93)).isoformat() and r}
    atomic(path, past)
    return dict(days=past, failed=failures, waiting=waiting)


def page_totals(items):
    counts = Counter()
    weighted = {}
    for row in items:
        path = re.split("[?#]", row["page_path"], 1)[0].strip("/")
        if path.endswith(".html"):
            path = path[:-5]
        key = path if path in ALLOWED["mini"] else "other"
        n = row["page_visit_pv"]
        if type(n) is not int or n < 0:
            raise ValueError
        counts[key] += n
        seconds = row.get("page_staytime_pv")
        if key != "other" and n > 0 and numeric(seconds):
            total, weight = weighted.get(key, (0, 0))
            weighted[key] = (total + seconds * n, weight + n)
    return dict(counts), {k: [total / weight, weight] for k, (total, weight) in weighted.items()}


def mini_snapshot(cache, stay, analysis, failed=False, window=None):
    records = [[day, key, n] for day, items in cache.items() for key, n in items.items()]
    reports = {}
    # Trend and page reports can be released at different times.
    for d in sorted(window or cache):
        items = cache.get(d, {})
        trend = analysis.get("days", {}).get(d, {}).get("trend", {}).get("visit_pv")
        pages = sum(items.values()) if items else None
        if type(trend) is int and trend >= 0:
            reports[d] = [trend, "trend", pages]
        elif pages is not None:
            reports[d] = [pages, "pages", pages]
    if not cache and not reports:
        raise ValueError
    pending = [d for d, r in reports.items() if r[2] is None and (r[0] > 0 or d not in cache)]
    unverified = sorted(d for d in cache if d not in reports)
    analysis.update(stay=stay, checked=sorted(cache), reports=reports,
                    pendingPages=pending, unverified=unverified)
    publish(
        "mini",
        records,
        max(reports, default=None),
        len(cache) < 30 or failed or bool(pending or unverified or analysis.get("failed")),
        analysis=analysis,
    )


def mini():
    started = time.monotonic()
    stay = read(STATE / "stay.json")
    today = now().date()
    days = [(today - dt.timedelta(days=i)).isoformat() for i in range(1, 31)]
    cache = read(STATE / "mini.json")
    todo = [
        d for d in days if d not in cache or d in days[:2] or (d in days[:7] and not cache.get(d))
    ]
    env = config()
    token = wx(
        "cgi-bin/stable_token",
        dict(
            grant_type="client_credential",
            appid=env["WECHAT_MINI_APP_ID"],
            secret=env["WECHAT_MINI_APP_SECRET"],
            force_refresh=False,
        ),
    )["access_token"]
    failure = False
    for d in todo:
        stamp = d.replace("-", "")
        try:
            result = wx(
                "datacube/getweanalysisappidvisitpage?" + urlencode({"access_token": token}),
                dict(begin_date=stamp, end_date=stamp),
            )
            if str(result.get("ref_date")) != stamp or not isinstance(result.get("list"), list):
                raise ValueError
            counts, times = page_totals(result["list"])
            if not counts and cache.get(d):
                failure = True
                continue
            stay[d] = times
            cache[d] = counts
            time.sleep(0.25)
        except AggregateUnavailable as exc:
            if exc.code == 61503 and d == days[0]:
                # The latest page report can lag the independently published trend.
                time.sleep(0.25)
                continue
            failure = True
            break
        except Exception as exc:
            print("mini", d, type(exc).__name__)
            failure = True
            break
    cache = {d: cache[d] for d in days if d in cache}
    if cache or not failure:
        atomic(STATE / "mini.json", cache)
        stay = {d: v for d, v in stay.items() if d in cache}
        atomic(STATE / "stay.json", stay)
        try:
            analysis = extend_mini(token, today, cache, started)
        except Exception:
            analysis = {"days": read(STATE / "trends.json"), "failed": ["sync"]}
        mini_snapshot(cache, stay, analysis, failure, days)
    if failure:
        raise ValueError


def mcp():
    body = sys.stdin.buffer.read(4000001)
    if len(body) > 4000000:
        raise ValueError
    payload = json.loads(body)
    records = payload["rows"] if isinstance(payload, dict) else payload
    details = payload.get("details", []) if isinstance(payload, dict) else []
    if not isinstance(records, list) or not records or len(records) > 80000:
        raise ValueError
    today = now().date()
    seen = set()
    for day, tool, n, ok, ms in records:
        if (
            not 0 <= (today - dt.datetime.strptime(day, "%Y-%m-%d").date()).days <= 30
            or tool not in ALLOWED["mcp"]
        ):
            raise ValueError
        if not all(type(i) is int for i in (n, ok, ms)) or not (
            0 < n < 10000000 and ok in (0, 1) and 0 <= ms <= 999999
        ):
            raise ValueError
        k = (day, tool, ok, ms)
        if k in seen:
            raise ValueError
        seen.add(k)
    remaining = {(d, t, ok, ms): n for d, t, n, ok, ms in records}
    if not isinstance(details, list):
        raise ValueError
    for d, h, t, v, c, ms, n in details:
        if not all(type(x) is int for x in (h, ms, n)) or not (0 <= h < 24 and n > 0):
            raise ValueError
        if not re.fullmatch(r"[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}", v):
            raise ValueError
        if c not in (
            "ok",
            "diagnostic",
            "timeout",
            "disconnected",
            "expired",
            "denied",
            "network",
            "file",
            "invalid",
            "other",
        ):
            raise ValueError
        k = (d, t, int(c in ("ok", "diagnostic")), ms)
        remaining[k] -= n
        if remaining[k] < 0:
            raise ValueError
    publish("mcp", records, today.isoformat(), details=details)


if __name__ == "__main__":
    prepare()
    try:
        {"web": web, "mini": mini, "mcp": mcp}[sys.argv[1]]()
    except Exception as exc:
        print("collection failed", type(exc).__name__)
        sys.exit(1)
