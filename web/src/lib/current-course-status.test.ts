import assert from "node:assert/strict";
import test from "node:test";
import { findCurrentCourse, getDefaultScheduleWeek, getShanghaiClock, statusBoundaries, statusInterval, type MemberCourse } from "./current-course-status.ts";

const semester = { id: 1, name: "测试学期", startDate: "2026-08-31", endDate: "2027-01-03", weekCount: 18 };
const periods = [
  { periodNo: 1, name: "第1节", startTime: "08:00:00", endTime: "08:45:00" },
  { periodNo: 2, name: "第2节", startTime: "08:55:00", endTime: "09:40:00" },
];
const course: MemberCourse = {
  id: 1, studentId: 24, semesterId: 1, name: "计算机网络", teacher: null, location: null,
  weekday: 1, startPeriod: 1, endPeriod: 2, weeks: [5], note: null, color: "#fff",
};

test("北京时间转换不受运行服务器时区影响", () => {
  assert.deepEqual(getShanghaiClock(new Date("2026-09-28T00:30:00.000Z")), {
    date: "2026-09-28", dateLabel: "2026/09/28", timeLabel: "08:30:00",
    secondsOfDay: 8 * 3600 + 30 * 60, weekday: 1, weekdayLabel: "周一",
  });
});

test("只有当前周次、星期和上课时间同时匹配才显示有课", () => {
  assert.equal(findCurrentCourse({ now: new Date("2026-09-28T00:30:00.000Z"), semester, periods, courses: [course], studentId: 24 })?.name, "计算机网络");
  assert.equal(findCurrentCourse({ now: new Date("2026-09-28T02:00:00.000Z"), semester, periods, courses: [course], studentId: 24 }), null);
  assert.equal(findCurrentCourse({ now: new Date("2026-09-29T00:30:00.000Z"), semester, periods, courses: [course], studentId: 24 }), null);
});

test("课表默认定位当前教学周，学期外定位首周或末周", () => {
  assert.equal(getDefaultScheduleWeek(new Date("2026-09-28T08:00:00.000Z"), semester), 5);
  assert.equal(getDefaultScheduleWeek(new Date("2026-08-01T08:00:00.000Z"), semester), 1);
  assert.equal(getDefaultScheduleWeek(new Date("2027-02-01T08:00:00.000Z"), semester), 18);
});

test("状态仅在开始、结束后一秒和上海跨日时切换，后台恢复可跨越多个边界", () => {
  const boundaries = statusBoundaries([...periods].reverse());
  const key = (iso: string) => statusInterval(getShanghaiClock(new Date(iso + "+08:00")), boundaries);
  assert.notEqual(key("2026-09-28T07:59:59"), key("2026-09-28T08:00:00"));
  assert.equal(key("2026-09-28T08:00:00"), key("2026-09-28T08:45:00"));
  assert.notEqual(key("2026-09-28T08:45:00"), key("2026-09-28T08:45:01"));
  assert.notEqual(key("2026-09-28T07:30:00"), key("2026-09-28T10:00:00"));
  assert.notEqual(key("2026-09-28T23:59:59"), key("2026-09-29T00:00:00"));
});

test("连堂课中途休息时仍显示有课，最后一秒后变空闲", () => {
  const at = (time: string) => findCurrentCourse({
    now: new Date("2026-09-28T" + time + "+08:00"), semester, periods, courses: [course], studentId: 24,
  });
  assert.equal(at("08:50:00"), course);
  assert.equal(at("09:40:00"), course);
  assert.equal(at("09:40:01"), null);
});
