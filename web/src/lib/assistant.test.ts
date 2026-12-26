import { test } from "node:test";
import assert from "node:assert/strict";
import {
  shanghaiDate,
  courseReply,
  buildScheduleCardMeta,
  buildAvailabilityCardMeta,
  buildTasksCardMeta,
  buildGroupsCardMeta,
  buildNotificationsCardMeta,
  buildReportCardMeta,
} from "./assistant.ts";
import { isAssistantCard } from "./assistant-card-types.ts";
import {
  plan,
  dateKeys,
  minutesRequested,
  windowFor,
} from "./assistant-plan.ts";
test("助手快捷查询和只读限制", () => {
  for (const [q, k] of Object.entries({
    明日课表: "courses",
    今日课表: "courses",
    任务截止时间: "tasks",
    发布任务: "write",
    删除课程: "write",
    找共同空闲: "availability",
    下周一有哪些课: "courses",
    你好: "unknown",
  }))
    assert.equal(plan(q, []).kind, k);
});
test("北京时间跨日和跨年", () => {
  const now = new Date("2026-12-31T16:00:00Z");
  assert.equal(shanghaiDate(now, false), "2027-01-01");
  assert.equal(shanghaiDate(now, true), "2027-01-02");
});
test("按实际教学周、星期筛选课程并限制详细信息", () => {
  const course = {
    id: 1,
    semesterId: 1,
    name: "模拟课",
    teacher: "教师甲",
    location: "实验楼",
    weekday: 3,
    startPeriod: 1,
    endPeriod: 2,
    weeks: [1, 3],
    color: "",
    note: "隐藏备注",
  };
  const answer = (week: number, weekday: number, detail = false) =>
    courseReply(
      "测试日期",
      week ? { week, weekday } : null,
      [course],
      [],
      detail,
    );
  assert.match(answer(1, 3), /模拟课/);
  assert.doesNotMatch(answer(1, 3), /教师甲/);
  assert.match(answer(3, 3, true), /教师甲/);
  assert.doesNotMatch(answer(3, 3, true), /隐藏备注/);
  assert.match(answer(2, 3), /没有课程/);
  assert.match(answer(1, 4), /没有课程/);
  assert.match(answer(0, 1), /不在当前学期/);
});
test("跨周、周末、指定日期与无效日期", () => {
  const today = "2026-12-27";
  assert.deepEqual(dateKeys("下周三下午", today), ["2026-12-30"]);
  assert.deepEqual(dateKeys("下周末", today), ["2027-01-02", "2027-01-03"]);
  assert.deepEqual(dateKeys("明日课表", today), ["2026-12-28"]);
  assert.deepEqual(dateKeys("2028年2月29日", today), ["2028-02-29"]);
  assert.deepEqual(dateKeys("2月30日", today), []);
  assert.equal(dateKeys("本周", today).length, 7);
  assert.deepEqual(windowFor("下周三下午"), ["12:00", "18:00"]);
  assert.equal(minutesRequested("连续两个小时"), 120);
  assert.equal(minutesRequested("共同空闲90分钟"), 90);
});
test("追问继承日期、时间段和工具，写操作仍被拒绝", () => {
  const history = [{ q: "下周三上午的课" }];
  assert.deepEqual(dateKeys(plan("几点？", history).q, "2026-12-27"), [
    "2026-12-30",
  ]);
  assert.deepEqual(windowFor(plan("那下午呢？", history).q), [
    "12:00",
    "18:00",
  ]);
  assert.equal(
    plan("那明天呢？", [{ q: "模拟组今天共同空闲" }]).kind,
    "availability",
  );
  assert.equal(plan("帮我删除任务", history).kind, "write");
  assert.equal(plan("还有哪些未读消息", history).kind, "notifications");
  assert.equal(plan("本周工作周报", history).kind, "report");
});

test("结构化卡片：课表卡片支持教学周、时段、详情控制与隐私隔离", () => {
  const courses = [
    {
      id: 1,
      semesterId: 1,
      name: "信号与系统",
      teacher: "王老师",
      location: "综合楼 302",
      weekday: 3,
      startPeriod: 1,
      endPeriod: 2,
      weeks: [1, 3],
      color: "",
      note: "内部隐私备注",
    },
  ];
  const periods = [
    { periodNo: 1, name: "第1节", startTime: "08:00:00", endTime: "08:45:00" },
    { periodNo: 2, name: "第2节", startTime: "08:55:00", endTime: "09:40:00" },
  ];

  const brief = buildScheduleCardMeta(
    [{ date: "2026-12-30", day: { week: 3, weekday: 3 } }],
    courses,
    periods,
    false,
    ["00:00", "24:00"],
  );
  assert.equal(isAssistantCard(brief.card), true);
  assert.equal(brief.card?.kind, "schedule");
  if (brief.card?.kind === "schedule") {
    assert.equal(brief.card.badge, "第 3 教学周");
    assert.equal(brief.card.days.length, 1);
    assert.equal(brief.card.days[0].courses[0].periodLabel, "第 1–2 节");
    assert.equal(brief.card.days[0].courses[0].timeRange, "08:00–09:40");
    assert.equal(brief.card.days[0].courses[0].teacher, undefined);
    assert.equal(JSON.stringify(brief.card).includes("内部隐私备注"), false);
  }
  assert.ok(brief.lead);
  assert.ok(brief.sourceNote);
  assert.ok((brief.followUps?.length ?? 0) <= 3);

  const detailed = buildScheduleCardMeta(
    [{ date: "2026-12-30", day: { week: 3, weekday: 3 } }],
    courses,
    periods,
    true,
    ["00:00", "12:00"],
  );
  if (detailed.card?.kind === "schedule") {
    assert.equal(detailed.card.days[0].courses[0].teacher, "王老师");
    assert.match(detailed.card.subtitle ?? "", /00:00–12:00/);
  }

  const outOfTerm = buildScheduleCardMeta(
    [{ date: "2027-02-01", day: null }],
    courses,
    periods,
    false,
    ["00:00", "24:00"],
  );
  if (outOfTerm.card?.kind === "schedule") {
    assert.equal(outOfTerm.card.badge, "非教学周");
    assert.equal(outOfTerm.card.days[0].inSemester, false);
    assert.match(outOfTerm.card.days[0].emptyReason ?? "", /不在当前学期/);
  }
});

test("结构化卡片：共同空闲卡片含成员、推荐时段与可复制组会通知", () => {
  const meta = buildAvailabilityCardMeta({
    groupName: "脑机算法组",
    members: [
      { name: "张三", isLeader: true },
      { name: "李四", isLeader: false },
    ],
    days: [
      {
        date: "2026-12-30",
        weekdayLabel: "周三",
        inSemester: true,
        slots: [
          {
            startTime: "14:00",
            endTime: "15:40",
            netMinutes: 90,
            periodLabel: "第 5–6 节",
          },
        ],
      },
    ],
    window: ["12:00", "18:00"],
    minMinutes: 60,
  });
  assert.equal(isAssistantCard(meta.card), true);
  assert.equal(meta.card?.kind, "availability");
  if (meta.card?.kind === "availability") {
    assert.equal(meta.card.groupName, "脑机算法组");
    assert.equal(meta.card.badge, "2 人");
    assert.equal(meta.card.members.length, 2);
    assert.equal(meta.card.days[0].slots[0].netMinutes, 90);
    assert.match(meta.card.copyNotice ?? "", /脑机算法组/);
    assert.match(meta.card.copyNotice ?? "", /14:00–15:40/);
  }
  assert.ok((meta.followUps?.length ?? 0) <= 3);

  const empty = buildAvailabilityCardMeta({
    groupName: "脑机算法组",
    members: [{ name: "张三", isLeader: true }],
    days: [
      {
        date: "2026-12-30",
        weekdayLabel: "周三",
        inSemester: true,
        emptyReason: "没有符合条件的共同空闲",
        slots: [],
      },
    ],
    window: ["00:00", "24:00"],
    minMinutes: 0,
  });
  if (empty.card?.kind === "availability") {
    assert.equal(empty.card.copyNotice, undefined);
  }
});

test("结构化卡片：任务、小组、通知与周报卡片及运行时类型守卫", () => {
  const tasksMeta = buildTasksCardMeta({
    mode: "soon",
    truncated: true,
    items: [
      {
        title: "完成实验数据清洗",
        status: "临期",
        deadline: "2026/12/31 18:00:00",
        urgent: true,
        roleOrProgress: "参与执行",
      },
    ],
  });
  assert.equal(isAssistantCard(tasksMeta.card), true);
  if (tasksMeta.card?.kind === "tasks") {
    assert.equal(tasksMeta.card.badge, "1+ 项");
    assert.equal(tasksMeta.card.items[0].urgent, true);
  }

  const groupsMeta = buildGroupsCardMeta([
    {
      name: "信号采集组",
      memberCount: 2,
      members: [
        { name: "甲", isLeader: true },
        { name: "乙", isLeader: false },
      ],
    },
  ]);
  assert.equal(isAssistantCard(groupsMeta.card), true);
  if (groupsMeta.card?.kind === "groups") {
    assert.equal(groupsMeta.card.badge, "2 人");
    assert.equal(groupsMeta.card.groups[0].members[0].isLeader, true);
  }
  assert.match(groupsMeta.followUps?.[0] ?? "", /信号采集组/);

  const noticesMeta = buildNotificationsCardMeta(
    [{ title: "任务评审已通过" }],
    true,
  );
  assert.equal(isAssistantCard(noticesMeta.card), true);
  if (noticesMeta.card?.kind === "notifications") {
    assert.equal(noticesMeta.card.badge, "5+ 条未读");
    assert.equal(noticesMeta.card.hasMore, true);
  }

  const reportMeta = buildReportCardMeta({
    periodLabel: "2026-12-21 至 2026-12-27",
    isLastWeek: false,
    rows: [
      { title: "整理脑电预处理脚本", status: "completed" },
      { title: "联调在线推理接口", status: "active" },
    ],
    truncated: false,
  });
  assert.equal(isAssistantCard(reportMeta.card), true);
  if (reportMeta.card?.kind === "report") {
    assert.equal(reportMeta.card.badge, "2 条记录");
    assert.match(reportMeta.card.markdown, /## 本周工作周报/);
    assert.match(reportMeta.card.markdown, /- \[已完成\] 整理脑电预处理脚本/);
    assert.match(reportMeta.card.markdown, /- \[进行中\] 联调在线推理接口/);
  }

  assert.equal(isAssistantCard(null), false);
  assert.equal(isAssistantCard({ kind: "unknown", title: "x" }), false);
  assert.equal(isAssistantCard({ kind: "schedule", title: "缺 days" }), false);
});

test("写意图本地 0-token 拦截覆盖新建/创建/发起/发布，且不误拦只读追问", () => {
  for (const writeQ of [
    "帮我新建一个明天截止的任务",
    "创建一个新小组",
    "帮我发起一个组会公告",
    "发布任务",
  ]) {
    assert.equal(plan(writeQ, []).kind, "write", `应拦截写意图: ${writeQ}`);
  }
  assert.equal(plan("谁发布的任务", []).kind, "tasks");
  assert.equal(plan("任务发布人是谁", []).kind, "tasks");
  assert.equal(plan("谁发起的任务", []).kind, "tasks");
  assert.equal(plan("任务创建人是谁", []).kind, "tasks");
  assert.equal(plan("谁新建的小组", []).kind, "groups");
});
