import { z } from "zod";
import type {
  ActionDraftCard,
  ActionDraftEditable,
  ActionDraftField,
  ActionDraftKind,
  ActionDraftResult,
  ActionDraftStatus,
  AssistantReply,
} from "./assistant-card-types";
import { advanceTask, taskItems } from "./assistant-task-chat.ts";
import { changeRequest, instructionOf } from "./assistant-plan.ts";
import {
  DraftClarification,
  isCalendarDate,
  fromTaskForm,
  parseCreateTaskDraft,
  type CreateTaskPayload,
} from "./assistant-task-draft.ts";

export { parseCreateTaskDraft, type CreateTaskPayload };

export const DRAFT_TTL_MS = 15 * 60 * 1000;
export const MAX_NOTIFICATIONS_BATCH = 50;

export type WriteIntentKind = ActionDraftKind | "unsupported";

export function isAssistantWritesEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ASSISTANT_WRITES_ENABLED === "1";
}

export function parseDraftId(raw: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) return null;
  return num;
}

export function classifyWriteIntent(q: string): WriteIntentKind {
  if (changeRequest(q) !== "write") return "unsupported";
  const text = instructionOf(q);
  if (
    /^(?:请|帮我|麻烦|一下|把|将|我的|所有|未读|一键|全部|全都|都|通知|消息|标记|设|为|标|\s)*已读[！!。]*$/.test(q.trim()) ||
    /(?:我|本人)?(?:所有|全部|全都)?未读(?:的)?(?:通知|消息).*(?:标记|标为|设为|设成).?已读/.test(q) ||
    /未读.*(?:标记|标为|设为|设成).?已读/.test(q)
  ) {
    return "mark_notifications_read";
  }
  if (
    /^(?:请|帮我|麻烦|帮忙|替我|给我|为我|往|\s)*(?:(?:记录|登记|记|新增|添加|创建|新建|写入)(?:一条|一下|一个)?(?:我的)?(?:个人)?(?:工作|进展|进度)|记到(?:我的)?(?:个人)?(?:进度|工作记录)|(?:个人工作|个人进度|工作记录|工作进展|工作日志|我的工作日志).*(?:新增|添加|新建|创建|记录|补))/.test(
      text,
    )
  ) {
    return "create_work";
  }
  if (
    /(?:(?:布置|下发|分派|发布|新建|创建|发起|新增|添加|安排|派发|派给|派|发|指派|分配|建).*(?:任务|作业|待办)|(?:任务|作业|待办).*(?:派给|分给|指派给)|(?:派给|分给|指派给))/.test(
      text,
    )
  ) {
    return "create_task";
  }
  return "unsupported";
}

export const actionConfirmBodySchema = z
  .strictObject({
    scope: z.string().max(48).optional(),
    edits: z
      .strictObject({
        fileIds: z.array(z.string().uuid()).max(5).refine(ids => new Set(ids).size === ids.length).optional(),
        title: z.string().trim().min(1, "标题不能为空。").max(120, "标题最多 120 字。").optional(),
        description: z
          .string()
          .trim()
          .min(1, "说明不能为空。")
          .max(20000, "说明最多 20000 字。")
          .optional(),
        deadlineDate: z
          .union([
            z
              .string()
              .trim()
              .refine(isCalendarDate, "请使用有效的 YYYY-MM-DD 日期。"),
            z.null(),
          ])
          .optional(),
        status: z.enum(["active", "completed", "paused"]).optional(),
      })
      .optional(),
  });

export type ActionEdits = NonNullable<
  z.infer<typeof actionConfirmBodySchema>["edits"]
>;

const WORK_STATUS_LABELS = {
  active: "进行中",
  completed: "已完成",
  paused: "暂停",
} as const;

const DRAFT_BADGE_LABELS: Record<ActionDraftStatus, string> = {
  pending: "待本人确认",
  confirmed: "已执行",
  cancelled: "已取消",
  expired: "已过期",
};

function extractQuotedOrColonTitle(q: string): string | null {
  const quoted = q.match(/[「『“"《]([^」』”"》]{1,120})[」』”"》]/);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const colon = q.match(/[：:]\s*([^\n]{1,120})$/);
  if (colon?.[1]?.trim()) return colon[1].trim();
  return null;
}

function deadlineDateToIso(dateStr: string | null, time?: string | null): string | null {
  if (!dateStr) return null;
  if (!isCalendarDate(dateStr)) return null;
  return dateStr + "T" + (time ? time + ":00" : "23:59:59") + "+08:00";
}

export type CreateWorkPayload = {
  title: string;
  description: string;
  status: "active" | "completed" | "paused";
};

export function parseCreateWorkDraft(q: string): CreateWorkPayload {
  const status: "active" | "completed" | "paused" =
    /已完成|完成了|做完了|已搞定/.test(q)
      ? "completed"
      : /暂停|搁置|暂缓/.test(q)
        ? "paused"
        : "active";

  let title = extractQuotedOrColonTitle(q);
  if (!title) {
    const cleaned = q
      .replace(
        /(?:帮我|请帮我|麻烦|请)?(?:记录|登记|新增|添加|创建|新建|写入)(?:一条|一下|一个)?(?:个人)?(?:工作记录|工作进展|工作进度|工作|进展|进度)?/g,
        " ",
      )
      .replace(/(?:状态为?|标记为?)?(?:已完成|进行中|暂停)/g, " ")
      .replace(/[：:，。！？、,!.?]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    title = cleaned.slice(0, 120) || "个人工作进展";
  }

  const description = q.trim().slice(0, 2000) || title;
  return { title, description, status };
}

export type MarkNotificationsPayload = {
  notificationIds: number[];
  count: number;
  previewTitles: string[];
};

export function buildActionDraftFields(
  kind: ActionDraftKind,
  payload: Record<string, unknown>,
): ActionDraftField[] {
  if (kind === "create_task") {
    const p = payload as CreateTaskPayload;
    if (p.chat) {
      const items = taskItems(p);
      return items.flatMap((item, i) => {
        const roster = item.targetSnapshot ?? [];
        const count = roster.length;
        const names = roster.map(m => m.name + (roster.some(o => o.id !== m.id && o.name === m.name) ? "#" + m.id : ""));
        const selected = items.length > 1 && p.selected === i;
        const start = item.startsAt?.slice(0,16).replace("T"," ") || "立即开始";
        const end = !item.chat?.deadlineSet ? "截止待定" : item.deadlineDate
          ? item.deadlineDate + " " + (item.deadlineTime || "23:59") + " 截止" : "不设截止时间";
        return [
          {label: "任务 " + (i+1) + (selected ? " · 当前" : ""), value: item.title || "待补充任务名称"},
          {label: "执行人", value: count ? count + " 人 · " + names.join("、") +
            (item.groupSnapshot?.length ? "（含" + item.groupSnapshot.map(g => g.name).join("、") + "）" : "") : item.chat?.memberCheck ? "待核对姓名" : "待选择"},
          {label:"时间 · 北京时间", value:start + " → " + end},
          {label:"交付", value:item.delivery === "shared" ? "共同提交" : "分别提交"},
          ...(item.attachments?.length ? [{label:"附件",value:item.attachments.map((f,n) => (n+1) + ". " + f.name).join("\n")}] : []),
          ...(item.title || item.chat?.requirements ? [{label:"README", value:item.description}] : []),
        ];
      });
    }
    const roster = p.targetSnapshot ?? [];
    const counts = new Map<string, number>();
    for (const { name } of roster) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [
      { label: "任务名称", value: p.title || "未命名任务" },
      {
        label: "执行对象",
        value:
          Array.isArray(p.targetNames) && p.targetNames.length > 0
            ? p.targetNames.join("、")
            : "未核实",
      },
      ...(roster.length ? [{
        label: "当前执行成员",
        value: roster.length + " 人 · " + roster.map(m =>
          m.name + (counts.get(m.name) === 1 ? "" : "#" + m.id)
        ).join("、"),
      }] : []),
      {
        label: "开始时间",
        value: p.startsAt ? p.startsAt.slice(0, 16).replace("T", " ") + "（北京时间）" : "确认后立即开始",
      },
      ...(p.attachments?.length ? [{ label: "任务附件", value: p.attachments.map((f,i) => (i+1) + ". " + f.name).join("\n") }] : []),
      {
        label: "截止时间",
        value: p.deadlineDate ? `${p.deadlineDate} ${p.deadlineTime ?? "23:59"}（北京时间）` : "不限截止时间",
      },
      {
        label: "交付方式",
        value: p.delivery === "shared" ? "共同交付" : "逐人独立提交",
      },
      { label: "任务要求", value: p.description || "无" },
    ];
  }
  if (kind === "create_work") {
    const p = payload as CreateWorkPayload;
    return [
      { label: "工作标题", value: p.title || "个人工作进展" },
      {
        label: "当前状态",
        value: WORK_STATUS_LABELS[p.status] ?? "进行中",
      },
      { label: "进展说明", value: p.description || "无" },
    ];
  }
  if (kind !== "mark_notifications_read") {
    const p = payload as import("./assistant-delivery").DeliveryPayload;
    return p.fields;
  }
  const p = payload as MarkNotificationsPayload;
  const preview =
    Array.isArray(p.previewTitles) && p.previewTitles.length > 0
      ? p.previewTitles.map((t) => `• ${t}`).join("；")
      : "无";
  return [
    { label: "本次范围", value: `生成草稿时最新的 ${p.count ?? 0} 条未读通知（上限 ${MAX_NOTIFICATIONS_BATCH} 条，不含之后收到的通知）` },
    { label: "最新消息摘要", value: preview },
  ];
}

export function buildActionDraftEditable(
  kind: ActionDraftKind,
  payload: Record<string, unknown>,
): ActionDraftEditable | undefined {
  if (kind === "submit_result" || kind === "return_result") {
    return { description: String(payload.summary ?? "") };
  }
  if (kind === "create_task") {
    const p = payload as CreateTaskPayload;
    return {
      title: p.title,
      description: p.description,
      deadlineDate: p.deadlineDate ?? "",
    };
  }
  if (kind === "create_work") {
    const p = payload as CreateWorkPayload;
    return {
      title: p.title,
      description: p.description,
      status: p.status,
    };
  }
  return undefined;
}

export function buildActionDraftCard(params: {
  id: number;
  kind: ActionDraftKind;
  status: ActionDraftStatus;
  payload: Record<string, unknown>;
  expiresAt: Date | string;
  resultMeta?: Record<string, unknown> | null;
}): ActionDraftCard {
  const titleMap: Record<ActionDraftKind, string> = {
    submit_result: "提交成果", approve_result: "验收通过", return_result: "退回修改",
    create_task: "任务发布确认",
    create_work: "个人工作记录确认",
    mark_notifications_read: "未读消息批量已读确认",
  };
  const subtitleMap: Record<ActionDraftKind, string> = {
    submit_result: "核对本次汇报后确认提交，添加附件请前往任务详情",
    approve_result: "仅发布者本人可确认通过这版成果",
    return_result: "填写具体修改意见后再确认退回",
    create_task: "核对目标、截止日期与要求后点击确认发布",
    create_work: "核对工作标题、状态与说明后点击确认保存",
    mark_notifications_read: "确认后将把以下未读通知批量标记为已读",
  };
  const expiresAtIso =
    params.expiresAt instanceof Date
      ? params.expiresAt.toISOString()
      : params.expiresAt;

  const result =
    params.status === "confirmed" && params.resultMeta
      ? (params.resultMeta as ActionDraftResult)
      : undefined;

  const payload = params.payload as CreateTaskPayload;
  const chat = params.kind === "create_task" && payload.chat;
  const items = chat ? taskItems(payload) : [];
  const incomplete = items.some(t => t.chat?.incomplete);
  const needsName = !!items[payload.selected ?? 0]?.chat?.memberCheck;
  const pendingTitle = needsName ? "核对执行人" : incomplete ? "补充任务信息" :
    chat ? "待发布任务 · " + items.length + " 项" : titleMap[params.kind];
  return {
    kind: "action_draft",
    ...(chat ? { taskChat: { previous: chat.previous, incomplete, count: items.length, selected: (payload.selected ?? 0) + 1 } } : {}),
    draftId: params.id,
    actionKind: params.kind,
    status: params.status,
    title: params.status === "pending" ? pendingTitle :
      ({ submit_result: "提交成果", approve_result: "验收通过", return_result: "退回修改", create_task: "任务发布", create_work: "个人工作记录", mark_notifications_read: "批量标记已读" })[params.kind] + "回执",
    subtitle: params.status === "pending" ? chat ? "在会话中修改，确认前不会通知成员" : subtitleMap[params.kind] :
      params.status === "confirmed" ? "以下为确认时的内容" : "草稿已失效，未执行操作",
    badge: params.status === "pending" && chat ? incomplete ? "待补充" : "等待本人确认" : DRAFT_BADGE_LABELS[params.status],
    expiresAt: expiresAtIso,
    fields: buildActionDraftFields(params.kind, params.payload),
    editable:
      !chat && params.status === "pending"
        ? buildActionDraftEditable(params.kind, params.payload)
        : undefined,
    result,
  };
}

async function loadActionDeps() {
  const [{ db }, schema, orm, taskSvc, workSvc, taskSchema, workSchema, locks] =
    await Promise.all([
      import("@/db"),
      import("@/db/schema"),
      import("drizzle-orm"),
      import("./task-service"),
      import("./work-service"),
      import("./task-schema"),
      import("./work-schema"),
      import("./task-lock"),
    ]);
  return {
    db,
    ...schema,
    and: orm.and,
    desc: orm.desc,
    eq: orm.eq,
    gt: orm.gt,
    sql: orm.sql,
    inArray: orm.inArray,
    isNull: orm.isNull,
    createTask: taskSvc.createTask,
    taskOptions: taskSvc.taskOptions,
    lockTaskGraph: locks.lockTaskGraph,
    TaskError: taskSvc.TaskError,
    createWork: workSvc.createWork,
    taskCreateSchema: taskSchema.taskCreateSchema,
    workCreateSchema: workSchema.workCreateSchema,
  };
}

export async function prepareWriteActionDraft(
  studentId: number,
  q: string,
  today: string,
  ephemeral = false,
  taskForm?: import("./assistant-model").TaskForm,
): Promise<AssistantReply> {
  const intent = classifyWriteIntent(q);
  if (intent === "unsupported") {
    return {
      text: "当前支持布置任务、提交成果、验收、记录个人工作和标记已读。提交或验收时请指明任务编号，例如「查看任务 #12 的成果」。",
    };
  }

  const {
    db,
    assistantActionDrafts,
    taskOptions,
    taskNotifications,
    and,
    desc,
    eq,
    isNull,
  } = await loadActionDeps();

  const now = new Date();
  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS);

  if (intent === "create_task") {
    const { groups, members } = await taskOptions();
    const self = members.find(m => m.id === studentId);
    if (!self) return { text: "账号不可用，请重新登录后核对成员身份。" };
    let payload: CreateTaskPayload;
    try {
      const directory = { today, groups, members, self };
      payload = taskForm ? fromTaskForm(taskForm, directory) : parseCreateTaskDraft(q, directory, true);
      if (payload.deadlineDate && Date.parse(deadlineDateToIso(payload.deadlineDate, payload.deadlineTime)!) <= Date.now())
        throw new DraftClarification("截止时间已过，请选择将来的时间。");
    } catch (error) {
      if (error instanceof DraftClarification)
        return { text: error.message, followUps: error.followUps ?? ["填写任务信息"] };
      throw error;
    }
    const summary = {
      ephemeral,
      title: payload.title,
      targets: payload.targetNames,
      deadlineDate: payload.deadlineDate,
    };
    const [draft] = await db
      .insert(assistantActionDrafts)
      .values({
        studentId,
        kind: "create_task",
        status: "pending",
        payload,
        summary,
        expiresAt,
        createdAt: now,
      })
      .returning();

    const card = buildActionDraftCard({
      id: draft.id,
      kind: "create_task",
      status: "pending",
      payload,
      expiresAt,
    });
    return {
      text: `已生成任务发布草稿「${payload.title}」（执行对象：${payload.targetNames.join("、")}），请在下方卡片核对并确认后发布。`,
      lead: "已保存草稿，尚未发布任务。请核对执行成员、截止日期和交付方式。",
      card,
      sourceNote: "需本人确认后才会执行写入，草稿 15 分钟内有效。",
    };
  }

  if (intent === "create_work") {
    const payload = parseCreateWorkDraft(q);
    const summary = { ephemeral, title: payload.title, status: payload.status };
    const [draft] = await db
      .insert(assistantActionDrafts)
      .values({
        studentId,
        kind: "create_work",
        status: "pending",
        payload,
        summary,
        expiresAt,
        createdAt: now,
      })
      .returning();

    const card = buildActionDraftCard({
      id: draft.id,
      kind: "create_work",
      status: "pending",
      payload,
      expiresAt,
    });
    return {
      text: `已生成个人工作记录草稿「${payload.title}」（状态：${WORK_STATUS_LABELS[payload.status]}），请在下方卡片核对并确认保存。`,
      lead: "已保存草稿，尚未添加到个人工作记录。请核对后确认保存。",
      card,
      sourceNote: "需本人确认后才会执行写入，草稿 15 分钟内有效。",
    };
  }

  // mark_notifications_read
  const unread = await db
    .select({ id: taskNotifications.id, title: taskNotifications.title })
    .from(taskNotifications)
    .where(
      and(
        eq(taskNotifications.recipientId, studentId),
        isNull(taskNotifications.readAt),
      ),
    )
    .orderBy(desc(taskNotifications.createdAt), desc(taskNotifications.id))
    .limit(MAX_NOTIFICATIONS_BATCH);

  if (unread.length === 0) {
    return {
      text: "你当前没有未读通知，无需执行批量已读操作。",
      href: "/notifications",
      label: "消息中心",
    };
  }

  const payload: MarkNotificationsPayload = {
    notificationIds: unread.map((u) => u.id),
    count: unread.length,
    previewTitles: unread.slice(0, 3).map((u) => u.title),
  };
  const summary = { ephemeral, count: payload.count, previewTitles: payload.previewTitles };
  const [draft] = await db
    .insert(assistantActionDrafts)
    .values({
      studentId,
      kind: "mark_notifications_read",
      status: "pending",
      payload,
      summary,
      expiresAt,
      createdAt: now,
    })
    .returning();

  const card = buildActionDraftCard({
    id: draft.id,
    kind: "mark_notifications_read",
    status: "pending",
    payload,
    expiresAt,
  });
  return {
    text: `检测到 ${unread.length} 条未读通知，请在下方卡片确认后批量标记为已读。`,
    lead: `已为你汇总 ${unread.length} 条未读通知，确认后将批量标记为已读。`,
    card,
    sourceNote: "需本人确认后才会执行写入，草稿 15 分钟内有效。",
  };
}

export type ConfirmActionOutcome =
  | {
      ok: true;
      status: "confirmed";
      card: ActionDraftCard;
      result: ActionDraftResult;
    }
  | { ok: false; httpStatus: number; error: string };

type DraftRow = typeof import("@/db/schema").assistantActionDrafts.$inferSelect;
type ActionDeps = Awaited<ReturnType<typeof loadActionDeps>>;
type TaskTx = import("./task-lock").TaskTx;
type NamedTarget = { id: number; name: string };
const targetsChanged = "执行对象已变化或无法核实，原草稿已取消。请重新选择成员或小组并核对。";

function effectiveStatus(
  draft: Pick<DraftRow, "status" | "expiresAt">,
  now: Date,
): ActionDraftStatus {
  return draft.status === "pending" && draft.expiresAt <= now
    ? "expired"
    : draft.status;
}

export function actionCardFromRow(
  draft: Pick<DraftRow, "id" | "kind" | "status" | "payload" | "expiresAt" | "resultMeta">,
  now = new Date(),
): ActionDraftCard {
  const card = buildActionDraftCard({ ...draft, status: effectiveStatus(draft, now) });
  if (card.taskChat && draft.resultMeta?.reason === "replaced") {
    card.taskChat.replaced = true;
    card.badge = "已替换";
    card.subtitle = "请核对下方更新后的草稿";
  }
  if (card.status === "cancelled" && draft.resultMeta?.reason === "targets_changed") {
    card.subtitle = targetsChanged;
  }
  return card;
}

export function sameDraftTargets(
  snapshot: NamedTarget[] | undefined,
  current: NamedTarget[],
) {
  if (!Array.isArray(snapshot) || snapshot.length !== current.length) return false;
  const byId = new Map(snapshot.map(({ id, name }) => [id, name]));
  return byId.size === current.length &&
    current.every(({ id, name }) => byId.get(id) === name);
}

// The caller holds the same graph lock as createTask and group membership edits.
// Lock the underlying student rows too, including people who could register
// between our snapshot check and createTask's own target resolution.
async function currentTargetsMatch(
  tx: TaskTx,
  payload: CreateTaskPayload,
  { groups, groupMembers, students, inArray }: ActionDeps,
) {
  if (!payload.targetSnapshot?.length || !payload.groupSnapshot) return false;
  const { groupIds, directIds } = payload;
  const selectedGroups = groupIds.length
    ? await tx.select({ id: groups.id, name: groups.name }).from(groups)
        .where(inArray(groups.id, groupIds))
    : [];
  if (!sameDraftTargets(payload.groupSnapshot, selectedGroups)) return false;
  const memberships = groupIds.length
    ? await tx.select({ id: groupMembers.studentId, groupId: groupMembers.groupId }).from(groupMembers)
        .where(inArray(groupMembers.groupId, groupIds))
    : [];
  const ids = [...new Set([...directIds, ...memberships.map((m) => m.id)])];
  if (!ids.length) return false;
  const people = await tx.select({
    id: students.id,
    name: students.name,
    enabled: students.enabled,
    userId: students.userId,
  }).from(students).where(inArray(students.id, ids)).orderBy(students.id).for("share");
  const eligible = people.filter(person => person.enabled && person.userId !== null);
  if (!sameDraftTargets(payload.targetSnapshot, eligible)) return false;
  const eligibleIds = new Set(eligible.map(person => person.id));
  // A move between two selected groups can leave the combined roster unchanged.
  return groupIds.every(groupId => {
    const previous = payload.groupMemberIds?.[groupId];
    const current = memberships.filter(m => m.groupId === groupId && eligibleIds.has(m.id))
      .map(m => m.id).sort((a, b) => a - b);
    return previous?.length === current.length && current.every((id, i) => previous[i] === id);
  });
}

async function lockOwnedDraft(
  tx: TaskTx,
  studentId: number,
  draftId: number,
  { assistantActionDrafts, and, eq }: ActionDeps,
) {
  const [draft] = await tx.select().from(assistantActionDrafts).where(
    and(eq(assistantActionDrafts.id, draftId), eq(assistantActionDrafts.studentId, studentId)),
  ).for("update");
  return draft;
}

async function expireDraft(
  tx: TaskTx,
  draft: DraftRow,
  { assistantActionDrafts, eq }: ActionDeps,
) {
  if (draft.status === "pending") {
    await tx.update(assistantActionDrafts).set({ status: "expired" })
      .where(eq(assistantActionDrafts.id, draft.id));
  }
  return {
    ok: false as const,
    httpStatus: 410,
    error: "该确认草稿已超过 15 分钟有效期，请重新提问生成。",
  };
}

export async function confirmActionDraft(
  actor: {
    userId: string;
    studentId: number;
    studentNo: string;
    name: string;
  },
  draftId: number,
  edits?: ActionEdits,
  scope?: string,
): Promise<ConfirmActionOutcome> {
  const deps = await loadActionDeps();
  const {
    db,
    assistantActionDrafts,
    taskNotifications,
    students,
    lockTaskGraph,
    and,
    eq,
    inArray,
    isNull,
    createTask,
    TaskError,
    createWork,
    taskCreateSchema,
    workCreateSchema,
  } = deps;

  try {
    return await db.transaction(async (tx) => {
      const draft = await lockOwnedDraft(tx, actor.studentId, draftId, deps);

      if (!draft) {
        return {
          ok: false as const,
          httpStatus: 404,
          error: "未找到该待确认草稿。",
        };
      }

      if (draft.payload.chat && (!scope || scope !== draft.summary.scope ||
          taskItems(draft.payload as CreateTaskPayload).some(t => t.chat?.incomplete) || Object.keys(edits ?? {}).length)) {
        return { ok: false as const, httpStatus: 409, error: "请在原对话中补全任务，核对最新草稿后再确认。" };
      }
      if (draft.payload.chat && scope?.startsWith("c:")) {
        const c = deps.assistantConversations;
        const [owner] = await tx.select({ id: c.id }).from(c)
          .where(and(eq(c.studentId, actor.studentId), eq(c.id, Number(scope.slice(2))))).for("share");
        if (!owner) return { ok: false as const, httpStatus: 409, error: "原对话已删除。" };
      }
      if (effectiveStatus(draft, new Date()) === "expired") {
        return expireDraft(tx, draft, deps);
      }
      if (draft.status !== "pending") {
        return {
          ok: false as const,
          httpStatus: 409,
          error:
            draft.status === "confirmed"
              ? "该操作已确认执行，请勿重复提交。"
              : "该草稿已取消或失效，请重新发起。",
        };
      }

      const delivery = draft.kind === "submit_result" || draft.kind === "return_result" || draft.kind === "approve_result";
      if ((draft.kind !== "submit_result" && edits?.fileIds !== undefined) ||
          (delivery && edits?.title !== undefined) ||
          (draft.kind === "approve_result" && edits?.description !== undefined) ||
          (draft.kind !== "create_work" && edits?.status !== undefined) ||
          (draft.kind !== "create_task" && edits?.deadlineDate !== undefined) ||
          (draft.kind === "mark_notifications_read" && edits && Object.keys(edits).length > 0)) {
        return {
          ok: false as const,
          httpStatus: 400,
          error: "修改内容与草稿类型不符，请重新核对。",
        };
      }

      if (draft.kind === "create_task" || delivery) await lockTaskGraph(tx);
      const [owner] = await tx.select({ id: students.id }).from(students)
        .where(and(
          eq(students.id, actor.studentId),
          eq(students.enabled, true),
          eq(students.userId, actor.userId),
        )).for("share");
      if (!owner) {
        return { ok: false as const, httpStatus: 401, error: "账号不可用，请重新登录。" };
      }
      const batch = draft.kind === "create_task" ? taskItems(draft.payload as CreateTaskPayload) : [];
      let targetsValid = true;
      for (const item of batch) {
        if (!await currentTargetsMatch(tx, item, deps)) { targetsValid = false; break; }
      }
      // The draft, graph and account locks can all block past the deadline.
      const now = new Date();
      if (effectiveStatus(draft, now) === "expired") return expireDraft(tx, draft, deps);
      if (!targetsValid) {
        await tx.update(assistantActionDrafts)
          .set({ status: "cancelled", resultMeta: { reason: "targets_changed" } })
          .where(eq(assistantActionDrafts.id, draft.id));
        return { ok: false as const, httpStatus: 409, error: targetsChanged };
      }

      let updatedPayload: Record<string, unknown> = { ...draft.payload };
      let result: ActionDraftResult;

      if (delivery) {
        const { executeDelivery } = await import("./assistant-delivery");
        const applied = await executeDelivery(tx, actor, draft.kind, draft.payload, edits, draft.expiresAt);
        updatedPayload = applied.payload;
        result = applied.result;
      } else if (draft.kind === "create_task") {
        // Validate every item before the first write. A bind failure throws,
        // rolling back the whole transaction including earlier notifications.
        const inputs = [];
        for (const p of batch) {
          const deadline = deadlineDateToIso(edits?.deadlineDate !== undefined ? edits.deadlineDate : p.deadlineDate, p.deadlineTime);
          if (deadline && Date.parse(deadline) <= now.getTime())
            return { ok: false as const, httpStatus: 400, error: "请将截止日期改为今天或以后的有效日期。" };
          if (p.startsAt && Date.parse(p.startsAt) <= now.getTime())
            return { ok: false as const, httpStatus: 409, error: "开始时间已过，请调整时间或说「立即开始」。" };
          const validated = taskCreateSchema.safeParse({
            title: edits?.title ?? p.title, description: edits?.description ?? p.description,
            deadline, startsAt: p.startsAt ?? null, capacity: null, fileIds: p.attachments?.map(f => f.id) ?? [],
            kind: "assigned", delivery: p.delivery === "shared" ? "shared" : "individual",
            directIds: p.directIds ?? [], groupIds: p.groupIds ?? [],
          });
          if (!validated.success)
            return { ok: false as const, httpStatus: 422, error: validated.error.issues[0]?.message ?? "任务参数不合法。" };
          inputs.push(validated.data);
        }
        const published = [];
        for (const input of inputs) {
          const created = await createTask(input, actor, tx);
          published.push({ id:created.id, title:input.title, count:created.memberCount });
        }
        if (!draft.payload.chat) {
          const input = inputs[0];
          updatedPayload = { ...draft.payload, title:input.title, description:input.description,
            deadlineDate:input.deadline?.slice(0,10) ?? null,
            deadlineTime: input.deadline ? batch[0].deadlineTime : null };
        }
        const first = published[0];
        result = {
          summary: "已发布任务" + published.map(t => "「" + t.title + "」（编号 #" + t.id + "）" +
            (draft.payload.chat ? " · " + t.count + " 人" : "")).join("、") + "。",
          href: published.length === 1 ? "/tasks/" + first.id : "/tasks",
          label: "查看任务",
          ...(published.length === 1 ? {recordId:first.id} : {affectedCount:published.length}),
        };
      } else if (draft.kind === "create_work") {
        const p = draft.payload as CreateWorkPayload;
        const mergedTitle = edits?.title ?? p.title;
        const mergedDescription = edits?.description ?? p.description;
        const mergedStatus = edits?.status ?? p.status;

        const validated = workCreateSchema.safeParse({
          title: mergedTitle,
          description: mergedDescription,
          status: mergedStatus,
        });
        if (!validated.success) {
          return {
            ok: false as const,
            httpStatus: 422,
            error: validated.error.issues[0]?.message ?? "工作记录参数不合法。",
          };
        }

        const created = await createWork(validated.data, actor, tx);
        updatedPayload = {
          ...p,
          title: mergedTitle,
          description: mergedDescription,
          status: mergedStatus,
        };
        result = {
          summary: `已保存个人工作记录「${mergedTitle}」（${WORK_STATUS_LABELS[mergedStatus]}）。`,
          href: "/members",
          label: "查看个人工作",
          recordId: created.id,
        };
      } else {
        const p = draft.payload as MarkNotificationsPayload;
        const ids = Array.isArray(p.notificationIds)
          ? p.notificationIds.slice(0, MAX_NOTIFICATIONS_BATCH)
          : [];
        const updatedRows = ids.length
          ? await tx
              .update(taskNotifications)
              .set({ readAt: now })
              .where(
                and(
                  eq(taskNotifications.recipientId, actor.studentId),
                  isNull(taskNotifications.readAt),
                  inArray(taskNotifications.id, ids),
                ),
              )
              .returning({ id: taskNotifications.id })
          : [];
        result = {
          summary: `已将 ${updatedRows.length} 条未读通知标记为已读。`,
          href: "/notifications",
          label: "查看消息中心",
          affectedCount: updatedRows.length,
        };
      }

      await tx
        .update(assistantActionDrafts)
        .set({
          status: "confirmed",
          payload: updatedPayload,
          resultMeta: result,
          confirmedAt: now,
        })
        .where(eq(assistantActionDrafts.id, draft.id));

      const card = buildActionDraftCard({
        id: draft.id,
        kind: draft.kind,
        status: "confirmed",
        payload: updatedPayload,
        expiresAt: draft.expiresAt,
        resultMeta: result,
      });

      return {
        ok: true as const,
        status: "confirmed" as const,
        card,
        result,
      };
    });
  } catch (err) {
    if (err instanceof TaskError) {
      return { ok: false, httpStatus: err.status, error: err.message };
    }
    return { ok: false, httpStatus: 500, error: "执行操作失败，请稍后重试。" };
  }
}

export type CancelActionOutcome =
  | { ok: true; status: "cancelled"; card: ActionDraftCard }
  | { ok: false; httpStatus: number; error: string };

export async function cancelActionDraft(
  actor: { studentId: number },
  draftId: number,
  scope?: string,
): Promise<CancelActionOutcome> {
  const deps = await loadActionDeps();
  const { db, assistantActionDrafts, eq } = deps;
  return db.transaction(async (tx) => {
    const draft = await lockOwnedDraft(tx, actor.studentId, draftId, deps);

    if (!draft) {
      return {
        ok: false as const,
        httpStatus: 404,
        error: "未找到该待确认草稿。",
      };
    }

    if (effectiveStatus(draft, new Date()) === "expired") {
      return expireDraft(tx, draft, deps);
    }
    if (draft.payload.chat && (!scope || scope !== draft.summary.scope))
      return { ok: false as const, httpStatus: 409, error: "请在原对话中取消草稿。" };
    if (draft.status === "confirmed") {
      return {
        ok: false as const,
        httpStatus: 409,
        error: "该操作已确认执行，无法取消。",
      };
    }

    if (draft.status === "pending") {
      await tx
        .update(assistantActionDrafts)
        .set({ status: "cancelled" })
        .where(eq(assistantActionDrafts.id, draft.id));
    }

    const card = actionCardFromRow({ ...draft, status: "cancelled" });

    return { ok: true as const, status: "cancelled" as const, card };
  });
}

// Chat turns only replace drafts. All writes to tasks still go through confirmActionDraft.
export async function prepareChatTask(
  studentId: number, q: string, today: string, chat: import("./assistant-model").TaskChat,
  ephemeral: boolean, conversationId?: number,
): Promise<AssistantReply> {
  if (!isAssistantWritesEnabled()) return { text: "助手目前只支持查询，未修改任何记录。" };
  if (!chat.previous && !chat.attachment) {
    const intent = changeRequest(q);
    if (intent === "clarify" || intent === "query" ||
        (/布置|发布|分派|创建/.test(q) && !/布置|发布|分派|创建/.test(instructionOf(q)) && intent !== "write"))
      return { text: "还没有创建草稿。需要布置任务时，可以说「给算法组布置任务，周五前提交评测报告」。" };
  }
  const scope = ephemeral ? chat.thread && "t:" + chat.thread : conversationId && "c:" + conversationId;
  if (!scope && (ephemeral || chat.previous)) return { text: "请回到原对话修改任务草稿。" };
  const deps = await loadActionDeps();
  const { db, taskOptions, taskFiles, assistantActionDrafts: drafts, and, eq, isNull } = deps;
  const { groups, members } = await taskOptions();
  const self = members.find(m => m.id === studentId);
  if (!self) return { text: "账号不可用，请重新登录后核对成员身份。" };
  try {
    return await db.transaction(async tx => {
      // A second device may still have an empty chat open. Only one active batch per owner/thread.
      if (scope && !chat.previous) {
        const { gt, sql } = deps;
        await tx.execute(sql`select pg_advisory_xact_lock(20261228, hashtext(${studentId + "/" + scope}))`);
        const [pending] = await tx.select({ id: drafts.id }).from(drafts).where(and(
          eq(drafts.studentId, studentId), eq(drafts.status, "pending"), eq(drafts.kind, "create_task"),
          gt(drafts.expiresAt, new Date()), sql`${drafts.summary}->>'scope' = ${scope}`,
        )).limit(1);
        if (pending) return { text: "此对话已有待发布任务，请重新打开对话，使用最新卡片继续修改。" };
      }
      const prior = chat.previous ? await lockOwnedDraft(tx, studentId, chat.previous, deps) : null;
      const now = new Date();
      if (chat.previous && (!prior || prior.kind !== "create_task" || !prior.payload.chat ||
          prior.summary.scope !== scope || effectiveStatus(prior, now) !== "pending"))
        return { text: "这份草稿已失效或不属于当前对话，请刷新后核对最新状态。" };
      const [file] = chat.attachment ? await tx.select({ id: taskFiles.id, name: taskFiles.name })
        .from(taskFiles).where(and(eq(taskFiles.id, chat.attachment), eq(taskFiles.creatorId, studentId),
          isNull(taskFiles.taskId), isNull(taskFiles.deletingAt))) : [];
      if (chat.attachment && !file) return { text: "附件已失效或不可用，请重新上传。" };
      const { payload, text, lead, followUps } = advanceTask(q, { today, groups, members, self },
        prior?.payload as CreateTaskPayload | undefined, file, now.getTime());
      if (prior) {
        payload.chat!.previous = prior.id;
        await tx.update(drafts).set({ status: "cancelled", resultMeta: { reason: "replaced" } })
          .where(eq(drafts.id, prior.id));
      }
      const [row] = await tx.insert(drafts).values({
        studentId, kind: "create_task", status: "pending", payload, summary: { ephemeral, scope },
        createdAt: now, expiresAt: prior?.expiresAt ?? new Date(now.getTime() + DRAFT_TTL_MS),
      }).returning();
      return { text, lead, followUps, card: actionCardFromRow(row), sourceNote: "仅本人可确认 · 草稿自首次创建起 15 分钟内有效" };
    });
  } catch (e) {
    if (e instanceof DraftClarification) return { text: e.message, followUps: e.followUps };
    throw e;
  }
}
