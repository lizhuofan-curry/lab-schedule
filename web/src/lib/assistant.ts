import type { ScheduleCourse, SchedulePeriod } from "./schedule-types";
import type {
  AssistantReply,
  AvailabilityCard,
  AvailabilityCardDay,
  CardMember,
  GroupCardItem,
  GroupsCard,
  NotificationCardItem,
  NotificationsCard,
  ReportCard,
  ScheduleCard,
  ScheduleCardDay,
  TaskCardItem,
  TasksCard,
} from "./assistant-card-types";

const WEEKDAY_CHARS = "一二三四五六日";

export function shanghaiDate(now: Date, tomorrow: boolean) {
  return new Date(now.getTime() + (tomorrow ? 32 : 8) * 3600000)
    .toISOString()
    .slice(0, 10);
}

export function courseReply(
  date: string,
  day: { week: number; weekday: number } | null,
  courses: ScheduleCourse[],
  periods: SchedulePeriod[],
  detail: boolean,
) {
  if (!day) return date + " 不在当前学期教学周内，请核对学期日期。";
  const list = courses.filter(
    (c) => c.weekday === day.weekday && c.weeks.includes(day.week),
  );
  const title =
    date + " · 第 " + day.week + " 周 · 周" + WEEKDAY_CHARS[day.weekday - 1];
  if (!list.length) return title + "\n个人课表中当天没有课程记录。";
  return (
    title +
    " · " +
    list.length +
    " 门课\n" +
    list
      .map((c) => {
        const start = periods.find(
          (p) => p.periodNo === c.startPeriod,
        )?.startTime;
        const end = periods.find((p) => p.periodNo === c.endPeriod)?.endTime;
        return [
          "第 " +
            (c.startPeriod === c.endPeriod
              ? c.startPeriod
              : c.startPeriod + "–" + c.endPeriod) +
            " 节",
          c.name,
          c.location,
          detail && start && end && start.slice(0, 5) + "–" + end.slice(0, 5),
          detail && c.teacher,
        ]
          .filter(Boolean)
          .join(" · ");
      })
      .join("\n")
  );
}

export function formatPeriodRange(startPeriod: number, endPeriod: number) {
  return (
    "第 " +
    (startPeriod === endPeriod
      ? String(startPeriod)
      : startPeriod + "–" + endPeriod) +
    " 节"
  );
}

type CardMeta = Pick<
  AssistantReply,
  "lead" | "card" | "followUps" | "sourceNote"
>;

export function buildScheduleCardMeta(
  entries: { date: string; day: { week: number; weekday: number } | null }[],
  courses: ScheduleCourse[],
  periods: SchedulePeriod[],
  detail: boolean,
  window: [string, string],
): CardMeta {
  const [from, to] = window;
  const isFullDay = from === "00:00" && to === "24:00";
  const days: ScheduleCardDay[] = entries.map(({ date, day }) => {
    if (!day) {
      return {
        date,
        inSemester: false,
        emptyReason: "不在当前学期教学周内",
        courses: [],
      };
    }
    const weekdayLabel = "周" + WEEKDAY_CHARS[day.weekday - 1];
    const list = courses
      .filter((c) => c.weekday === day.weekday && c.weeks.includes(day.week))
      .slice()
      .sort((a, b) => a.startPeriod - b.startPeriod);
    return {
      date,
      weekdayLabel,
      week: day.week,
      inSemester: true,
      emptyReason: list.length
        ? undefined
        : isFullDay
          ? "个人课表中当天没有课程记录"
          : "此时段没有课程记录",
      courses: list.map((c) => {
        const start = periods.find(
          (p) => p.periodNo === c.startPeriod,
        )?.startTime;
        const end = periods.find((p) => p.periodNo === c.endPeriod)?.endTime;
        return {
          periodLabel: formatPeriodRange(c.startPeriod, c.endPeriod),
          startPeriod: c.startPeriod,
          endPeriod: c.endPeriod,
          timeRange:
            start && end ? start.slice(0, 5) + "–" + end.slice(0, 5) : undefined,
          name: c.name,
          location: c.location || undefined,
          teacher: detail && c.teacher ? c.teacher : undefined,
        };
      }),
    };
  });

  const totalCourses = days.reduce((sum, d) => sum + d.courses.length, 0);
  const inSemesterCount = days.filter((d) => d.inSemester).length;
  const weeks = [
    ...new Set(
      days.map((d) => d.week).filter((w): w is number => typeof w === "number"),
    ),
  ];

  const first = days[0];
  const last = days[days.length - 1];
  const title =
    days.length === 1 && first
      ? first.weekdayLabel
        ? `${first.date} ${first.weekdayLabel}课表`
        : `${first.date} 课表`
      : first && last
        ? `${first.date} 至 ${last.date} 课表`
        : "个人课表";

  const subtitle = !isFullDay
    ? `${from}–${to} 开始的课程 · 共 ${totalCourses} 门`
    : days.length > 1
      ? `共 ${days.length} 天 · ${totalCourses} 门课`
      : `共 ${totalCourses} 门课`;

  const badge =
    weeks.length === 1
      ? `第 ${weeks[0]} 教学周`
      : weeks.length > 1
        ? `第 ${Math.min(...weeks)}–${Math.max(...weeks)} 周`
        : "非教学周";

  const card: ScheduleCard = {
    kind: "schedule",
    title,
    subtitle,
    badge,
    days,
  };

  const lead =
    inSemesterCount === 0
      ? "已核对所选日期，当前不在学期教学周内。"
      : totalCourses === 0
        ? "已为你查好个人课表，所选时段暂无课程安排。"
        : `已为你查好个人课表，共找到 ${totalCourses} 门课程。`;

  const followUps = detail
    ? ["明天有什么课？", "本周课表安排", "查看我的进行中任务"]
    : ["显示上课时间和授课教师", "明天有什么课？", "查看我的进行中任务"];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：个人已录入课表（只读查询，不会修改课表）",
  };
}

export function buildAvailabilityCardMeta(params: {
  groupName: string;
  members: CardMember[];
  days: AvailabilityCardDay[];
  window: [string, string];
  minMinutes: number;
}): CardMeta {
  const { groupName, members, days, window, minMinutes } = params;
  const [from, to] = window;
  const isFullDay = from === "00:00" && to === "24:00";
  const windowLabel = isFullDay ? "全天时段" : `${from}–${to}`;
  const totalSlots = days.reduce((sum, d) => sum + d.slots.length, 0);

  let copyNotice: string | undefined;
  if (totalSlots > 0) {
    const slotLines = days.flatMap((d) =>
      d.slots.map(
        (s) =>
          `- ${d.date}${d.weekdayLabel ? "（" + d.weekdayLabel + "）" : ""} ${s.startTime}–${s.endTime}（净 ${s.netMinutes} 分钟）`,
      ),
    );
    copyNotice = [
      `【组会时间建议 · ${groupName}】`,
      `参与成员（${members.length} 人）：${members.map((m) => m.name).join("、")}`,
      "推荐共同空闲时段：",
      ...slotLines,
      "（仅按已录入课表计算，请大家确认是否有其他安排）",
    ].join("\n");
  }

  const card: AvailabilityCard = {
    kind: "availability",
    title: `${groupName} 共同空闲`,
    subtitle: `${windowLabel}${minMinutes > 0 ? ` · 至少 ${minMinutes} 分钟` : ""}`,
    groupName,
    badge: `${members.length} 人`,
    memberCount: members.length,
    members,
    windowLabel,
    minMinutes: minMinutes > 0 ? minMinutes : undefined,
    days,
    copyNotice,
  };

  const lead =
    totalSlots > 0
      ? `已按 ${members.length} 位成员的已录入课表计算完成，找到 ${totalSlots} 个推荐共同空闲时段。`
      : `已核对 ${members.length} 位成员的已录入课表，所选范围内暂无符合条件的共同空闲。`;

  const followUps = [
    `${groupName}明天共同空闲`,
    `${groupName}下午连续2小时空闲`,
    `查看${groupName}成员`,
  ];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：小组成员已录入课表（仅按课表计算，只读查询）",
  };
}

export function buildTasksCardMeta(params: {
  mode: "active" | "soon" | "completed";
  items: TaskCardItem[];
  periodLabel?: string;
  truncated?: boolean;
}): CardMeta {
  const { mode, items, periodLabel, truncated } = params;
  const title =
    mode === "soon"
      ? "未来 7 天截止任务"
      : mode === "completed"
        ? "已完成任务轮次"
        : "进行中任务";

  const subtitle =
    periodLabel ??
    (truncated
      ? mode === "completed"
        ? "仅显示最近 20 项"
        : "仅显示前 10 项"
      : undefined);

  const badge = truncated ? `${items.length}+ 项` : `${items.length} 项`;

  const card: TasksCard = {
    kind: "tasks",
    title,
    subtitle,
    badge,
    mode,
    truncated: truncated || undefined,
    items,
  };

  const lead =
    mode === "soon"
      ? items.length
        ? `未来 7 天内有 ${items.length}${truncated ? "+" : ""} 项执行中任务即将截止，请留意时间安排。`
        : "未来 7 天内暂无即将截止的执行中任务。"
      : mode === "completed"
        ? items.length
          ? `${periodLabel ?? "所选周期"}内你参与执行的已完成轮次共 ${items.length}${truncated ? "+" : ""} 项。`
          : `${periodLabel ?? "所选周期"}内暂无你参与执行的已完成轮次。`
        : periodLabel ? periodLabel + "的进行中任务共 " + items.length + (truncated ? "+" : "") + " 项。" : items.length
          ? `你当前参与执行的进行中任务共 ${items.length}${truncated ? "+" : ""} 项。`
          : "当前没有你参与执行的进行中任务。";

  const followUps =
    mode === "soon"
      ? ["查看全部进行中任务", "本周任务完成情况", "生成本周工作周报"]
      : mode === "completed"
        ? ["查看我的进行中任务", "哪些任务即将截止？", "生成本周工作周报"]
        : ["哪些任务即将截止？", "本周任务完成情况", "查看未读通知"];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：任务协作与执行轮次记录（只读查询，不会变更状态）",
  };
}

export function buildGroupsCardMeta(groups: GroupCardItem[]): CardMeta {
  const single = groups.length === 1 ? groups[0] : null;
  const card: GroupsCard = {
    kind: "groups",
    title: single ? single.name : "我的项目小组",
    subtitle: single
      ? `共 ${single.memberCount} 位成员`
      : `共加入 ${groups.length} 个项目小组`,
    badge: single ? `${single.memberCount} 人` : `${groups.length} 个小组`,
    groups,
  };

  const lead =
    groups.length === 0
      ? "你当前尚未加入任何项目小组。"
      : single
        ? `已为你查到 ${single.name} 的成员列表，共 ${single.memberCount} 人。`
        : `你当前共加入 ${groups.length} 个项目小组，成员分工如下。`;

  const followUps = groups.length
    ? [
        `${groups[0].name}今天共同空闲`,
        `${groups[0].name}明天共同空闲`,
        "查看我的进行中任务",
      ]
    : ["查看今日课表", "查看我的进行中任务", "查看未读通知"];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：实验室项目小组名录（仅展示你所在的小组，只读查询）",
  };
}

export function buildNotificationsCardMeta(
  items: NotificationCardItem[],
  hasMore: boolean,
): CardMeta {
  const unreadCount = items.length;
  const card: NotificationsCard = {
    kind: "notifications",
    title: "未读通知",
    subtitle: hasMore
      ? "仅展示最近 5 条未读"
      : unreadCount > 0
        ? "按接收时间倒序展示"
        : "消息中心已清空",
    badge:
      unreadCount === 0
        ? "暂无未读"
        : hasMore
          ? "5+ 条未读"
          : `${unreadCount} 条未读`,
    unreadCount,
    hasMore: hasMore || undefined,
    items,
  };

  const lead =
    unreadCount === 0
      ? "你当前没有未读通知。"
      : `你有 ${hasMore ? "超过 5" : unreadCount} 条未读通知，以下为最新消息。`;

  const followUps = ["查看我的进行中任务", "哪些任务即将截止？", "查看今日课表"];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：个人消息中心（只读查看，不会自动标记已读）",
  };
}

const REPORT_STATUS_LABELS = {
  active: "进行中",
  paused: "暂停",
  completed: "已完成",
} as const;

export function buildReportCardMeta(params: {
  periodLabel: string;
  isLastWeek: boolean;
  rows: { title: string; status: "active" | "paused" | "completed" }[];
  truncated: boolean;
}): CardMeta {
  const { periodLabel, isLastWeek, rows, truncated } = params;
  const items = rows.map((r) => ({
    status: r.status,
    statusLabel: REPORT_STATUS_LABELS[r.status],
    title: r.title,
  }));
  const title = isLastWeek ? "上周工作周报" : "本周工作周报";
  const markdown = [
    `## ${title}（${periodLabel}）`,
    "",
    ...(items.length
      ? items.map((i) => `- [${i.statusLabel}] ${i.title}`)
      : ["- 本周期内暂无更新的个人工作记录"]),
  ].join("\n");

  const card: ReportCard = {
    kind: "report",
    title,
    subtitle: truncated
      ? "按更新时间列出最近 20 条个人记录，状态为当前值"
      : "按更新时间列出个人记录，状态为当前值",
    periodLabel,
    badge: truncated ? "20+ 条记录" : `${items.length} 条记录`,
    truncated: truncated || undefined,
    items,
    markdown,
  };

  const lead = items.length
    ? `已为你整理 ${periodLabel} 的个人工作周报，共 ${items.length}${truncated ? "+" : ""} 条记录，支持一键复制 Markdown。`
    : `在 ${periodLabel} 期间暂无更新过的个人工作记录。`;

  const followUps = isLastWeek
    ? ["生成本周工作周报", "查看我的进行中任务", "本周任务完成情况"]
    : ["生成上周工作周报", "本周任务完成情况", "查看我的进行中任务"];

  return {
    lead,
    card,
    followUps,
    sourceNote: "数据来源：个人工作记录（只读汇总，按更新时间筛选）",
  };
}
