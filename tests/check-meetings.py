"""Offline check using both repositories. Pass the matching MCP checkout as argv[1]."""
from datetime import datetime
import json
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from henubci_mcp.schedule import planning

SCRIPT = """
import {meetingRanges, addRangeTimes, compatibleRanges} from './web/src/lib/availability-types.ts'
import free from './miniprogram/utils/free-week.js'
import fs from 'node:fs'
const samples=JSON.parse(fs.readFileSync('./contracts/meeting-v1.json','utf-8'))
const stamp=m=>new Date(m*60000).toISOString().slice(11,16)
const iso='2030-01-07'
const out=samples.map(s=>{
  const periods=[{periodNo:1,startTime:'08:00',endTime:'08:45'},
                 {periodNo:2,startTime:stamp(525+s.gap),endTime:stamp(570+s.gap)}]
  const input=[{startPeriod:1,endPeriod:2}]
  const ranges=addRangeTimes(input,periods)
  const slots=meetingRanges(input,periods,s.minimum)
  const result={semester:{id:3},days:[{date:iso,ranges,meetingRanges:slots}]}
  const selected=free.readDay(result,{id:3},1,0,iso)
  const legacy={semester:result.semester,periods,days:[{date:iso,ranges}]}
  const old=free.matches(free.readDay(legacy,{id:3},1,0,iso),s.minimum)
  const web=compatibleRanges({ranges},periods,s.minimum)
  const mini=['07:59:59','08:00:00','08:00:01'].map(time=>{
    const now=iso+'T'+time+'+08:00'
    const picks=free.recommend([{iso,index:0,ranges:selected}],periods,s.minimum,Date.parse(now))
    return {now,picks}
  })
  return {s,periods,ranges,slots,mini,old,web}
})
console.log(JSON.stringify(out))
"""


class Fixture:
    me = 1

    def __init__(self, data):
        self.data = data

    def _read(self, endpoint, query):
        assert endpoint == "availability/query"
        return {"semester": {"id": 3, "startDate": "2030-01-07", "endDate": "2030-01-13", "weekCount": 1},
                "periods": self.data["periods"], "members": [{"id": 1}, {"id": 2}],
                "days": [{"date": "2030-01-07", "ranges": self.data["ranges"]}]}


def durations(rows):
    return [(r["startTime"], r["endTime"], r["netMinutes"], r["elapsedMinutes"]) for r in rows]


for data in json.loads(subprocess.check_output(
    ["node", "--experimental-strip-types", "--input-type=module", "-e", SCRIPT], cwd=ROOT
)):
    sample = data["s"]
    result = planning.free_ranges(data, data, sample["minimum"])
    assert durations(result) == durations(data["slots"]) == durations(data["web"]) == durations(data["old"])
    assert [r["netMinutes"] for r in result] == sample["net"]
    assert [r["elapsedMinutes"] for r in result] == sample["elapsed"]
    for case in data["mini"]:
        with patch.object(planning, "now", return_value=datetime.fromisoformat(case["now"])):
            slots = planning.meetings(Fixture(data), [2], None, 1, sample["minimum"], "08:00", "21:00", 3, "net")
        choices = [(r["start"], r["end"], r["netMinutes"], r["elapsedMinutes"]) for r in slots["slots"]]
        assert choices == durations(case["picks"]), (sample, case, choices)
    print("OK", sample, "3 start times")
