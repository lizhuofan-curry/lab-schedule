import "server-only";
import { and, asc, desc, eq, gte, lt, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  collabTasks,
  taskRounds,
  taskParticipants,
  taskNotifications as notices,
  memberWorkRecords as work,
  courses,
} from "@/db/schema";
import { getGroupDirectory } from "./group-service";
import {
  resolveTeachingDate,
  calculateAvailability,
  meetingRanges,
} from "./availability-types";
import {
  getPersonalSchedule,
  getMemberDirectory,
  getCurrentScheduleConfig,
} from "./schedule-service";
import {
  buildAvailabilityCardMeta,
  buildGroupsCardMeta,
  buildNotificationsCardMeta,
  buildReportCardMeta,
  buildScheduleCardMeta,
  buildTasksCardMeta,
  courseReply,
  formatPeriodRange,
  shanghaiDate,
} from "./assistant";
import type {
  AssistantReply,
  AvailabilityCardDay,
} from "./assistant-card-types";
import { plan, dateKeys, windowFor, minutesRequested } from "./assistant-plan";
import {
  isAssistantWritesEnabled,
  prepareWriteActionDraft,
} from "./assistant-actions";

type Reply = AssistantReply;
function link(
  text: string,
  href: string,
  label: string,
  extra?: Partial<AssistantReply>,
): Reply {
  return { text, href, label, ...extra };
}
const groupsLink = (text: string, extra?: Partial<AssistantReply>) =>
  link(text, "/groups", "项目小组", extra);
const freeLink = (text: string, extra?: Partial<AssistantReply>) =>
  link(text, "/availability", "找共同空闲", extra);

const WEEKDAY_CHARS = "一二三四五六日";

async function groupQuery(
  studentId: number,
  q: string,
  dates: string[],
  free: boolean,
) {
  const mine = (await getGroupDirectory(studentId)).filter((g) =>
    g.members.some((m) => m.studentId === studentId),
  );
  if (!mine.length)
    return groupsLink(
      "你当前没有加入项目小组。",
      free ? undefined : buildGroupsCardMeta([]),
    );
  const named = mine
    .filter((g) => q.includes(g.name))
    .sort((a, b) => b.name.length - a.name.length);
  const selected = named.length ? [named[0]] : mine;
  if (!free)
    return groupsLink(
      selected
        .map(
          (g) =>
            g.name +
            " · " +
            g.members
              .map((m) => m.name + (m.role === "leader" ? "（组长）" : ""))
              .join("、"),
        )
        .join("\n"),
      buildGroupsCardMeta(
        selected.map((g) => ({
          name: g.name,
          memberCount: g.members.length,
          members: g.members.map((m) => ({
            name: m.name,
            isLeader: m.role === "leader",
          })),
        })),
      ),
    );
  if (selected.length !== 1)
    return freeLink(
      "请带上小组名称重新提问。你的小组有 " +
        mine.map((g) => g.name).join("、") +
        "。",
      {
        followUps: mine.slice(0, 3).map((g) => `${g.name}今天共同空闲`),
      },
    );
  const group = selected[0];
  const config = await getCurrentScheduleConfig();
  if (!config) return freeLink("当前尚未配置学期，请联系维护者。");
  const ids = group.members.map((m) => m.studentId);
  const [from, to] = windowFor(q);
  const periods = config.periods.filter(
    (p) => p.startTime.slice(0, 5) >= from && p.endTime.slice(0, 5) <= to,
  );
  const rows = await db
    .select({
      studentId: courses.studentId,
      startPeriod: courses.startPeriod,
      endPeriod: courses.endPeriod,
      weeks: courses.weeks,
      weekday: courses.weekday,
    })
    .from(courses)
    .where(
      and(
        eq(courses.semesterId, config.semester.id),
        inArray(courses.studentId, ids),
      ),
    );
  const minimum = minutesRequested(q);
  const cardDays: AvailabilityCardDay[] = [];
  const result = dates.map((date) => {
    const day = resolveTeachingDate(date, config.semester);
    if (!day) {
      cardDays.push({
        date,
        inSemester: false,
        emptyReason: "不在当前学期内",
        slots: [],
      });
      return date + " 不在当前学期内";
    }
    const occupied = rows.filter(
      (c) =>
        c.weekday === day.weekday && c.weeks.map(Number).includes(day.week),
    );
    const { ranges } = calculateAvailability(
      ids,
      periods.map((p) => p.periodNo),
      occupied,
      1,
    );
    const blocks = meetingRanges(ranges, periods, minimum);
    cardDays.push({
      date,
      weekdayLabel: "周" + WEEKDAY_CHARS[day.weekday - 1],
      inSemester: true,
      emptyReason: blocks.length ? undefined : "没有符合条件的共同空闲",
      slots: blocks.map((b) => ({
        startTime: b.startTime.slice(0, 5),
        endTime: b.endTime.slice(0, 5),
        netMinutes: b.netMinutes,
        periodLabel: formatPeriodRange(b.startPeriod, b.endPeriod),
      })),
    });
    return (
      date +
      "  " +
      (blocks
        .map(
          (b) =>
            b.startTime.slice(0, 5) +
            "–" +
            b.endTime.slice(0, 5) +
            "（净 " +
            b.netMinutes +
            " 分钟）",
        )
        .join("、") || "没有符合条件的共同空闲")
    );
  });
  return freeLink(
    group.name +
      " · " +
      ids.length +
      " 人 · 仅按已录入课表计算\n" +
      result.join("\n"),
    buildAvailabilityCardMeta({
      groupName: group.name,
      members: group.members.map((m) => ({
        name: m.name,
        isLeader: m.role === "leader",
      })),
      days: cardDays,
      window: [from, to],
      minMinutes: minimum,
    }),
  );
}

export async function queryAssistant(
  studentId: number,
  question: string,
  detail: boolean,
  history: { q: string; text: string }[],
  ephemeral = false,
  readOnly = false,
  taskForm?: import("./assistant-model").TaskForm,
  actor?: import("./server-auth").CurrentMember,
): Promise<Reply> {
  const { kind, q } = plan(question, history);
  const now = new Date(),
    today = shanghaiDate(now, false);
  const dates = dateKeys(q, today);
  if (kind === "clarify") {
    return { text: "没有生成操作草稿，也没有更改记录。需要查询时，请告诉我想查看的任务、工作记录或通知。" };
  }
  if (kind === "notifications" && /这条|那条|这一条|那一条|某条/.test(q)) {
    return { text: "暂时无法判断你指的是哪条通知。请在消息中心核对这条通知的已读状态。", href: "/notifications", label: "查看消息中心" };
  }
  if (kind === "delivery") {
    const { deliveryReply } = await import("./assistant-delivery");
    if (!actor || actor.studentId !== studentId) return { text: "请重新登录后核对任务。" };
    return deliveryReply(actor, q, !readOnly && isAssistantWritesEnabled(), ephemeral);
  }
  if (kind === "write") {
    if (readOnly) {
      return { text: "当前对话只支持查询，未创建草稿或修改记录。需要操作时，请前往对应页面。" };
    }
    if (!isAssistantWritesEnabled(process.env)) {
      return { text: "助手目前只支持查询，未修改任何记录。" };
    }
    return prepareWriteActionDraft(studentId, q, today, ephemeral, taskForm);
  }
  if (kind === "tasks" && /(?:能不能|可以|能否|怎么|如何|能帮|可以帮).*(?:布置|发布|分配|创建|新建|指派).*(?:任务|作业|待办)/.test(q)) {
    return !readOnly && isAssistantWritesEnabled()
      ? { text: "可以。告诉我任务名称和执行人，例如「给小林布置任务『整理组会材料』，明天截止」。也可以点下方按钮继续对话，核对草稿后再发布。", followUps: ["填写任务信息"] }
      : { text: "当前入口只支持查询。请在任务页布置任务。", href: "/tasks", label: "查看任务" };
  }
  if (!dates.length) return { text: "日期无效，请检查月份和日期。" };
  if (q === "已注册的实验室成员有哪些？") {
    const members = (await getMemberDirectory()).filter(m => m.registered)
      .map(m => ({name: m.name, isLeader: false}));
    return link(members.map(m => m.name).join("、"), "/members", "查看成员课表", {
      lead: "这里列出了已注册且账号有效的实验室成员。",
      card: {
        kind: "groups", title: "实验室成员", badge: members.length + " 人",
        groups: [{ name: "已注册成员", memberCount: members.length, members }],
      },
      followUps: ["我的小组有哪些成员？", "今天小组有什么共同空闲时间？"],
    });
  }
  if (kind === "connect") {
    const { connectionCard } = await import("./ai-connect-help");
    const { remoteEndpoint, trialSite } = await import("./ai-connect");
    const endpoint = remoteEndpoint(process.env.MCP_CONNECT_ENABLED, process.env.BETTER_AUTH_URL);
    return {
      text: "每个人都需要单独授权。首次建议只开查询权限，请勿把密码、令牌或 API Key 发到聊天中。",
      card: connectionCard(q, !!endpoint, trialSite(endpoint, process.env.MCP_CONNECT_TRIAL)),
    };
  }
  if (kind === "graph")
    return process.env.V3_GRAPH_ENABLED === "1"
      ? link("请在关系图谱中查看协作记录和来源。", "/graph", "关系图谱")
      : { text: "当前站点未开启关系图谱。" };
  if (kind === "notifications") {
    const rows = await db
      .select({ title: notices.title })
      .from(notices)
      .where(and(eq(notices.recipientId, studentId), isNull(notices.readAt)))
      .orderBy(desc(notices.createdAt))
      .limit(6);
    const hasMore = rows.length > 5;
    const visible = rows.slice(0, 5);
    return link(
      rows.length
        ? "未读通知" +
            (hasMore ? "（最近 5 条）" : "") +
            "\n" +
            visible.map((r) => "• " + r.title).join("\n")
        : "暂无未读通知。",
      "/notifications",
      "消息中心",
      buildNotificationsCardMeta(
        visible.map((r) => ({ title: r.title })),
        hasMore,
      ),
    );
  }
  if (kind === "report") {
    const isLastWeek = q.includes("上周");
    const week = dateKeys(isLastWeek ? "上周" : "本周", today);
    const start = new Date(week[0] + "T00:00:00+08:00");
    const rows = await db
      .select({ title: work.title, status: work.status })
      .from(work)
      .where(
        and(
          eq(work.studentId, studentId),
          gte(work.updatedAt, start),
          lt(work.updatedAt, new Date(+start + 7 * 86400000)),
        ),
      )
      .orderBy(desc(work.updatedAt))
      .limit(21);
    const truncated = rows.length > 20;
    const visible = rows.slice(0, 20);
    const periodLabel = week[0] + " 至 " + week[6];
    return {
      text:
        "工作周报 · " +
        periodLabel +
        "\n" +
        (rows.length
          ? "按更新时间列出" +
            (truncated ? "最近 20 条" : "") +
            "个人记录，状态为当前值。\n" +
            visible
              .map(
                (r) =>
                  ({ active: "进行中", paused: "暂停", completed: "已完成" })[
                    r.status
                  ] +
                  " · " +
                  r.title,
              )
              .join("\n")
          : "这一周没有更新过的个人工作记录。"),
      ...buildReportCardMeta({
        periodLabel,
        isLastWeek,
        rows: visible,
        truncated,
      }),
    };
  }
  if (kind === "groups" || kind === "availability")
    return groupQuery(studentId, q, dates, kind === "availability");
  if (kind === "courses") {
    const schedule = await getPersonalSchedule(studentId);
    if (!schedule) return { text: "当前还没有可用学期，请联系维护者。" };
    const { periods, semester } = schedule;
    const [from, to] = windowFor(q);
    const filtered = schedule.courses.filter((c) => {
      const time = periods
        .find((p) => p.periodNo === c.startPeriod)
        ?.startTime.slice(0, 5);
      return time
        ? time >= from && time < to
        : from === "00:00" && to === "24:00";
    });
    const showDetail = detail || /老师|教师|时间|几点|详细|具体/.test(q);
    const entries = dates.map((date) => ({
      date,
      day: resolveTeachingDate(date, semester),
    }));
    const text = entries
      .map(({ date, day }) =>
        courseReply(date, day, filtered, periods, showDetail),
      )
      .join("\n\n");
    return link(
      from === "00:00" && to === "24:00"
        ? text
        : from +
            "–" +
            to +
            " 开始的课程\n" +
            text.replaceAll("当天没有课程记录", "此时段没有课程记录"),
      "/my-schedule",
      "我的课表",
      buildScheduleCardMeta(entries, filtered, periods, showDetail, [from, to]),
    );
  }
  if (kind === "tasks") {
    if (/完成情况|完成了|已完成|进度汇总/.test(q)) {
      const week = dateKeys(q.includes("上周") ? "上周" : "本周", today);
      const start = new Date(week[0] + "T00:00:00+08:00");
      const completed = await db
        .select({ title: taskRounds.title, number: taskRounds.number })
        .from(taskRounds)
        .innerJoin(
          taskParticipants,
          eq(taskParticipants.roundId, taskRounds.id),
        )
        .where(
          and(
            eq(taskParticipants.studentId, studentId),
            eq(taskParticipants.active, true),
            eq(taskRounds.outcome, "completed"),
            gte(taskRounds.endedAt, start),
            lt(taskRounds.endedAt, new Date(+start + 7 * 86400000)),
          ),
        )
        .orderBy(desc(taskRounds.endedAt))
        .limit(21);
      const truncated = completed.length > 20;
      const visible = completed.slice(0, 20);
      const periodLabel = week[0] + " 至 " + week[6];
      return link(
        periodLabel +
          " · 我参与执行的已完成轮次\n" +
          (completed.length
            ? (truncated ? "仅显示最近 20 项\n" : "") +
              visible
                .map((r) => "• " + r.title + "（第 " + r.number + " 轮）")
                .join("\n")
            : "没有已完成轮次。"),
        "/tasks",
        "任务协作",
        buildTasksCardMeta({
          mode: "completed",
          periodLabel,
          truncated,
          items: visible.map((r) => ({
            title: r.title,
            status: "已完成",
            roleOrProgress: `第 ${r.number} 轮`,
          })),
        }),
      );
    }
    const week = /(?:下下|这|本|上|下)周/.test(q) && /提交|截止|到期/.test(q) ? dates : null;
    const period = week && week[0] + " 至 " + week.at(-1);
    const soon = !week && /即将|快到期|临近/.test(q);
    const rows = await db
      .select({ title: taskRounds.title, deadline: taskRounds.deadline })
      .from(collabTasks)
      .innerJoin(
        taskRounds,
        and(
          eq(collabTasks.id, taskRounds.taskId),
          eq(taskRounds.number, collabTasks.currentRound),
        ),
      )
      .innerJoin(
        taskParticipants,
        and(
          eq(taskParticipants.roundId, taskRounds.id),
          eq(taskParticipants.studentId, studentId),
          eq(taskParticipants.active, true),
        ),
      )
      .where(
        and(
          eq(collabTasks.status, "active"),
          week ? and(
            gte(taskRounds.deadline, new Date(week[0] + "T00:00:00+08:00")),
            lt(taskRounds.deadline, new Date(Date.parse(week.at(-1) + "T00:00:00+08:00") + 86400000)),
          ) : soon
            ? and(
                gte(taskRounds.deadline, now),
                lt(taskRounds.deadline, new Date(+now + 7 * 86400000)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(taskRounds.deadline), asc(collabTasks.id))
      .limit(11);
    const truncated = rows.length > 10;
    const visible = rows.slice(0, 10);
    const soonCutoff = +now + 7 * 86400000;
    return {
      text: rows.length
        ? (period ? period + " 截止的进行中任务" : soon ? "未来 7 天截止的执行中任务" : "你参与执行的进行中任务") +
          (truncated ? "（只列前 10 项）" : "") +
          "\n" +
          visible
            .map(
              (r) =>
                "• " +
                r.title +
                (detail || soon || period || /截止|时间|详细/.test(q)
                  ? " · " +
                    (r.deadline
                      ? r.deadline.toLocaleString("zh-CN", {
                          timeZone: "Asia/Shanghai",
                        }) + " 截止"
                      : "未设截止时间")
                  : ""),
            )
            .join("\n")
        : period ? period + " 没有你参与执行且在此期间截止的进行中任务。" : soon
          ? "你没有未来 7 天截止的执行中任务。"
          : "当前没有你参与执行的进行中任务。",
      href: "/tasks",
      label: "任务协作",
      ...buildTasksCardMeta({
        mode: soon ? "soon" : "active",
        periodLabel: period ? period + " 截止" : undefined,
        truncated,
        items: visible.map((r) => {
          const deadlineMs = r.deadline ? r.deadline.getTime() : null;
          const overdue = deadlineMs !== null && deadlineMs < +now;
          const isUrgent =
            soon || overdue || (deadlineMs !== null && deadlineMs <= soonCutoff);
          return {
            title: r.title,
            status: overdue ? "已逾期" : isUrgent ? "临期" : "进行中",
            deadline: r.deadline
              ? r.deadline.toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                })
              : undefined,
            urgent: isUrgent || undefined,
            roleOrProgress: "参与执行",
          };
        }),
      }),
    };
  }
  return {
    text: "可以问「下周三下午有什么课？」或「我的任务有哪些？」。通用问答请在设置中开启。",
  };
}
