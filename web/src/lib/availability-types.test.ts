import assert from "node:assert/strict";
import test from "node:test";
import { addRangeTimes, calculateAvailability, resolveDateForWeek, resolveTeachingDate } from "./availability-types.ts";

const semester = { id: 1, name: "测试学期", startDate: "2026-08-31", endDate: "2027-01-03", weekCount: 18 };

test("单双周物化后只占用目标周实际传入的课程", () => {
  const oddWeek = calculateAvailability([1], [1, 2, 3], [{ studentId: 1, startPeriod: 2, endPeriod: 2 }], 1);
  const evenWeek = calculateAvailability([1], [1, 2, 3], [], 1);
  assert.deepEqual(oddWeek.commonFreePeriods, [1, 3]);
  assert.deepEqual(evenWeek.commonFreePeriods, [1, 2, 3]);
});

test("被占用节次会切断连续空闲区间", () => {
  const result = calculateAvailability([1], [1, 2, 3, 4, 5], [{ studentId: 1, startPeriod: 3, endPeriod: 3 }], 2);
  assert.deepEqual(result.ranges, [{ startPeriod: 1, endPeriod: 2 }, { startPeriod: 4, endPeriod: 5 }]);
});

test("多人共同空闲取所有成员占用节次的并集补集", () => {
  const result = calculateAvailability([1, 2], [1, 2, 3, 4], [
    { studentId: 1, startPeriod: 1, endPeriod: 1 },
    { studentId: 2, startPeriod: 3, endPeriod: 3 },
  ], 1);
  assert.deepEqual(result.commonFreePeriods, [2, 4]);
  assert.deepEqual(result.allDayFreeStudentIds, []);
});

test("学期外日期不计算，学期内日期解析教学周和星期", () => {
  assert.equal(resolveTeachingDate("2027-01-04", semester), null);
  assert.deepEqual(resolveTeachingDate("2026-09-27", semester), { week: 4, weekday: 7 });
});

test("空闲分钟数按真实课时累加，不把课间计入可用时长", () => {
  const [range] = addRangeTimes([{ startPeriod: 1, endPeriod: 2 }], [
    { periodNo: 1, startTime: "08:00", endTime: "08:45" },
    { periodNo: 2, startTime: "08:55", endTime: "09:40" },
  ]);
  assert.deepEqual(range, { startPeriod: 1, endPeriod: 2, startTime: "08:00", endTime: "09:40", durationMinutes: 90 });
});

import { readFileSync } from "node:fs";
import { compatibleRanges, meetingRanges, teachingDay } from "./availability-types.ts";

test("组会按净节次筛选，保留跨度并在长课间切断", () => {
  const samples = JSON.parse(readFileSync(new URL("../../../contracts/meeting-v1.json", import.meta.url), "utf8"));
  const time = (n: number) => new Date(n * 60000).toISOString().slice(11, 16);
  for (const s of samples) {
    const rows = meetingRanges([{ startPeriod: 1, endPeriod: 2 }], [
      { periodNo: 1, startTime: "08:00", endTime: "08:45" },
      { periodNo: 2, startTime: time(525 + s.gap), endTime: time(570 + s.gap) },
    ], s.minimum);
    assert.deepEqual(rows.map(r => r.netMinutes), s.net);
    assert.deepEqual(rows.map(r => r.elapsedMinutes), s.elapsed);
    assert.ok(rows.every(r => r.timeBasis === "net" && r.durationMinutes === r.netMinutes));
  }
});

test("旧站按节次补算长课间，新站空结果不回退", () => {
  const ranges = [{ startPeriod: 1, endPeriod: 2 }];
  const periods = [
    { periodNo: 1, startTime: "11:00", endTime: "11:45" },
    { periodNo: 2, startTime: "14:00", endTime: "14:45" },
  ];
  assert.equal(compatibleRanges({ ranges }, periods, 45).length, 2);
  assert.deepEqual(compatibleRanges({ ranges }, periods, 90), []);
  assert.deepEqual(compatibleRanges({ ranges, meetingRanges: [] }, periods, 45), []);
});

test("教学周边界以北京时间为准", () => {
  assert.equal(teachingDay(Date.parse("2030-01-06T15:59:59Z")), "2030-01-06");
  assert.equal(teachingDay(Date.parse("2030-01-06T16:00:00Z")), "2030-01-07");
});

test("开学日在周中时，周一仍属于当前七天内，教学日期能双向还原", () => {
  const term = { ...semester, startDate: "2026-09-01" };
  assert.equal(resolveDateForWeek(1, 1, term), "2026-09-07");
  assert.equal(resolveDateForWeek(16, 1, term), "2026-12-21");
  for (let week = 1; week <= 17; week++) {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const day = resolveDateForWeek(week, weekday, term);
      assert.deepEqual(resolveTeachingDate(day, term), { week, weekday });
    }
  }
});
