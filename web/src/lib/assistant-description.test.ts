import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCard } from "../app/assistant/describe-card.ts";
import type { AvailabilityCard, ScheduleCard } from "./assistant-card-types.ts";

test("课表解读区分非教学周与无排课", () => {
  const day = { date: "2026-03-02", inSemester: false, courses: [] };
  const card: ScheduleCard = { kind: "schedule", title: "课表", days: [day] };
  assert.match(describeCard(card)![0], /不在当前学期/);
  day.inSemester = true;
  assert.match(describeCard(card)![0], /没有课/);
});

test("课表解读跳过空白日期，缺时间、地点时只显示已知信息", () => {
  const card: ScheduleCard = {
    kind: "schedule",
    title: "本周课表",
    days: [
      { date: "2026-03-02", inSemester: true, courses: [] },
      {
        date: "2026-03-03", inSemester: true,
        courses: [{ name: "示例课程", periodLabel: "第 3 节", startPeriod: 3, endPeriod: 3 }],
      },
    ],
  };
  assert.match(describeCard(card)![0], /1 天.*2026-03-03.*第 3 节.*示例课程.*未注明教室/);
});

test("共同空闲按净分钟选择最长时段，保留原卡片顺序", () => {
  const slots = [
    { startTime: "08:00", endTime: "10:00", netMinutes: 70 },
    { startTime: "14:00", endTime: "15:30", netMinutes: 90 },
  ];
  const card: AvailabilityCard = {
    kind: "availability", title: "共同空闲", groupName: "示例组",
    badge: "2 段", members: [], memberCount: 0,
    days: [{ date: "2026-03-02", inSemester: true, slots }],
  };
  assert.match(describeCard(card)![0], /14:00.*15:30.*90 分钟/);
  assert.equal(slots[0].startTime, "08:00");
});

test("工作周报解读仅统计卡片中实际展示的状态", () => {
  const text = describeCard({
    kind: "report", title: "周报", periodLabel: "本周", badge: "2 条",
    truncated: true, markdown: "",
    items: [
      { title: "示例一", status: "active", statusLabel: "进行中" },
      { title: "示例二", status: "paused", statusLabel: "暂停" },
    ],
  });
  assert.match(text![0], /已完成 0 项.*进行中 1 项.*暂停 1 项/);
});
