import datetime as dt
import runpy
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

source = runpy.run_path("collect.py")
g = source["mini_snapshot"].__globals__
out = {}
g["publish"] = lambda *a, **k: out.update(args=a, kw=k)
k = g["ALLOWED"]["mini"][0]
data, stay = source["page_totals"](
    [
        {"page_path": "/" + k + ".html?id=2", "page_visit_pv": 5, "page_staytime_pv": 1},
        {"page_path": k, "page_visit_pv": 3, "page_staytime_pv": 5},
        {"page_path": "unknown", "page_visit_pv": 13},
    ]
)
assert data == {k: 8, "other": 13} and stay == {k: [2.5, 8]}
source["mini_snapshot"](
    {"01": {}, "02": {k: 6}, "03": {k: 5}, "04": {}},
    {},
    {"days": {"01": {"trend": {"visit_pv": 0}}, "02": {"trend": {"visit_pv": 7}}}},
)
assert (
    out["kw"]["analysis"]["reports"]
    == {"01": [0, "trend", None], "02": [7, "trend", 6], "03": [5, "pages", 5]}
    and out["args"][2] == "03"
    and out["kw"]["analysis"]["unverified"] == ["04"]
)
source["mini_snapshot"]({"01": {}}, {}, {"days": {}})
assert out["args"][2] is None and out["kw"]["analysis"]["unverified"] == ["01"]
source["mini_snapshot"]({str(i): {} for i in range(30)}, {}, {"days": {}})
assert out["args"][2] is None and out["args"][3] is True
assert (
    source["decoded"](
        "dailyvisittrend", {"list": [{"ref_date": "20261225", "visit_pv": 0}]}, "20261225"
    )["visit_pv"]
    == 0
)
print("WeChat aggregation, page aliases, missing vs 0, authoritative totals and fallback OK")

g = runpy.run_path("collect.py")["mini"].__globals__
now = dt.datetime(2026, 12, 27, 5, tzinfo=g["ZONE"])
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    g.update(
        STATE=root,
        OUT=root,
        now=lambda: now,
        time=SimpleNamespace(monotonic=time.monotonic, sleep=lambda t: None),
        config=lambda: {"WECHAT_MINI_APP_ID": "sample", "WECHAT_MINI_APP_SECRET": "sample"},
    )
    d1 = "2026-12-26"
    d2 = "2026-12-25"
    wxpv = 0

    def mock(path, obj):
        if "token" in path.split("?")[0]:
            return {"access_token": "test"}
        d = obj["begin_date"]
        if "visitpage?" in path:
            if d == "20261226":
                raise g["AggregateUnavailable"](61503)
            return (
                {"ref_date": d, "list": [{"page_path": "pages/schedule/index", "page_visit_pv": 4}]}
                if d == "20261225"
                else {"ref_date": d, "list": []}
            )
        if "dailyvisittrend?" in path:
            if d == "20261226":
                return (
                    {"list": [{"ref_date": d, "visit_pv": wxpv}]}
                    if wxpv is not None
                    else {"list": []}
                )
            return {"list": [{"ref_date": d, "visit_pv": 6}]} if d == "20261225" else {"list": []}
        if "dailyretaininfo?" in path:
            if d == "20261226":
                raise g["AggregateUnavailable"](61503)
            return {"ref_date": d, "visit_uv_new": []}
        return {"ref_date": d, "list": []}

    g["wx"] = mock
    for wxpv, expected in [(0, 0), (11, 11), (None, 11)]:
        g["mini"]()
        result = g["read"](root / "usage.json")["mini"]
        a = result["analysis"]
        assert result["through"] == d1 and a["reports"][d1] == [expected, "trend", None]
        assert (
            a["reports"][d2] == [6, "trend", 4]
            and d1 in a["pendingPages"]
            and a["waiting"] == ["cohort"]
            and not a["failed"]
        )
        assert len(a["reports"]) == 2 and len(a["checked"]) == 29
    print("Partial report, independent trend, missing vs zero, cached counts and backfill OK")
