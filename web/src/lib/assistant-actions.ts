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
import { dateKeys } from "./assistant-plan.ts";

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
  const text = q.trim();
  if (
    /(?:通知|消息).*(?:已读|清空)|(?:标记|标为|设为|全部|一键|帮我).*(?:已读|清空未读)/.test(
      text,
    )
  ) {
    return "mark_notifications_read";
  }
  if (
    /(?:记录|登记|新增|添加|创建|新建|写入)(?:一条|一下|一个)?(?:个人)?(?:工作|进展|进度)|(?:个人工作|工作记录|工作进展).*(?:新增|添加|新建|创建|记录)/.test(
      text,
    )
  ) {
    return "create_work";
  }
  if (
    /(?:布置|发布|新建|创建|发起|新增|添加|安排).*(?:任务|作业|待办)|给.*(?:布置|发布|派发|安排).*(?:任务|作业)/.test(
      text,
    )
  ) {
    return "create_task";
  }
  return "unsupported";
}

export const actionConfirmBodySchema = z
  .strictObject({
    edits: z
      .strictObject({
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
              .regex(/^\d{4}-\d{2}-\d{2}$/, "截止日期格式需为 YYYY-MM-DD。"),
            z.null(),
          ])
          .optional(),
        status: z.enum(["active", "completed", "paused"]).optional(),
      })
      .optional(),
  })
  .default({});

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

function hasExplicitDateCue(q: string) {
  return /(?:(\d{4})[年-])?(\d{1,2})[月-](\d{1,2})[日号]?|(?:下下|下|上|本|这)?(?:周|星期|礼拜)[一二三四五六日天]|今天|今日|明天|明日|后天/.test(
    q,
  );
}

function extractQuotedOrColonTitle(q: string): string | null {
  const quoted = q.match(/[「『“"《]([^」』”"》]{1,120})[」』”"》]/);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const colon = q.match(/[：:]\s*([^\n]{1,120})$/);
  if (colon?.[1]?.trim()) return colon[1].trim();
  return null;
}

function deadlineDateToIso(dateStr: string | null): string | null {
  if (!dateStr) return null;
  const ms = Date.parse(`${dateStr}T23:59:59+08:00`);
  if (!Number.isFinite(ms)) return null;
  return `${dateStr}T23:59:59+08:00`;
}

export type CreateTaskPayload = {
  title: string;
  description: string;
  delivery: "individual" | "shared";
  deadlineDate: string | null;
  groupIds: number[];
  directIds: number[];
  targetNames: string[];
};

export function parseCreateTaskDraft(
  q: string,
  options: {
    today: string;
    groups: { id: number; name: string }[];
    members: { id: number; name: string }[];
    self: { id: number; name: string };
  },
): CreateTaskPayload {
  const matchedGroups = options.groups
    .filter((g) => g.name && q.includes(g.name))
    .sort((a, b) => b.name.length - a.name.length);
  const matchedMembers = options.members
    .filter((m) => m.name && q.includes(m.name))
    .sort((a, b) => b.name.length - a.name.length);

  const groupIds = matchedGroups.slice(0, 5).map((g) => g.id);
  const directIds = matchedMembers
    .slice(0, 10)
    .map((m) => m.id);
  const targetNames: string[] = [
    ...matchedGroups.slice(0, 5).map((g) => `${g.name}（小组）`),
    ...matchedMembers.slice(0, 10).map((m) => m.name),
  ];

  if (groupIds.length === 0 && directIds.length === 0) {
    directIds.push(options.self.id);
    targetNames.push(`${options.self.name}（本人）`);
  }

  let deadlineDate: string | null = null;
  if (hasExplicitDateCue(q)) {
    const keys = dateKeys(q, options.today);
    if (keys.length === 1) deadlineDate = keys[0];
  }

  const delivery: "individual" | "shared" =
    /共同交付|一起提交|共享交付/.test(q) ? "shared" : "individual";

  let title = extractQuotedOrColonTitle(q);
  if (!title) {
    let cleaned = q.trim();
    for (const g of matchedGroups) cleaned = cleaned.replaceAll(g.name, " ");
    for (const m of matchedMembers) cleaned = cleaned.replaceAll(m.name, " ");
    cleaned = cleaned
      .replace(
        /(?:帮我|请帮我|麻烦|请|给我|给|向|为)?(?:新建|创建|布置|发布|发起|新增|添加|安排)(?:一个|一项|一条)?/g,
        " ",
      )
      .replace(
        /(?:(\d{4})[年-])?(\d{1,2})[月-](\d{1,2})[日号]?(?:前|之前|截止)?|(?:下下|下|本|这)?(?:周|星期|礼拜)[一二三四五六日天](?:前|之前|截止)?|(?:今天|今日|明天|明日|后天)(?:前|之前|截止)?/g,
        " ",
      )
      .replace(/(?:截止的?|的?(?:任务|作业|待办)|共同交付|逐人提交)/g, " ")
      .replace(/[，。！？、,!.?]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    title = cleaned.slice(0, 120) || "新建协作任务";
  }

  const description = `由 AI 助手草稿整理：${title}。请按时完成并在任务页提交成果。`;

  return {
    title,
    description,
    delivery,
    deadlineDate,
    groupIds,
    directIds,
    targetNames,
  };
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
    return [
      { label: "任务名称", value: p.title || "未命名任务" },
      {
        label: "执行对象",
        value:
          Array.isArray(p.targetNames) && p.targetNames.length > 0
            ? p.targetNames.join("、")
            : "当前成员",
      },
      {
        label: "截止时间",
        value: p.deadlineDate ? `${p.deadlineDate} 23:59（北京时间）` : "不限截止时间",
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
  const p = payload as MarkNotificationsPayload;
  const preview =
    Array.isArray(p.previewTitles) && p.previewTitles.length > 0
      ? p.previewTitles.map((t) => `• ${t}`).join("；")
      : "无";
  return [
    { label: "待标已读数量", value: `${p.count ?? 0} 条（单次上限 ${MAX_NOTIFICATIONS_BATCH} 条）` },
    { label: "最新消息摘要", value: preview },
  ];
}

export function buildActionDraftEditable(
  kind: ActionDraftKind,
  payload: Record<string, unknown>,
): ActionDraftEditable | undefined {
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
    create_task: "任务发布确认",
    create_work: "个人工作记录确认",
    mark_notifications_read: "未读消息批量已读确认",
  };
  const subtitleMap: Record<ActionDraftKind, string> = {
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

  return {
    kind: "action_draft",
    draftId: params.id,
    actionKind: params.kind,
    status: params.status,
    title: titleMap[params.kind],
    subtitle: subtitleMap[params.kind],
    badge: DRAFT_BADGE_LABELS[params.status],
    expiresAt: expiresAtIso,
    fields: buildActionDraftFields(params.kind, params.payload),
    editable:
      params.status === "pending"
        ? buildActionDraftEditable(params.kind, params.payload)
        : undefined,
    result,
  };
}

async function loadActionDeps() {
  const [{ db }, schema, orm, taskSvc, workSvc, taskSchema, workSchema] =
    await Promise.all([
      import("@/db"),
      import("@/db/schema"),
      import("drizzle-orm"),
      import("./task-service"),
      import("./work-service"),
      import("./task-schema"),
      import("./work-schema"),
    ]);
  return {
    db,
    ...schema,
    and: orm.and,
    desc: orm.desc,
    eq: orm.eq,
    inArray: orm.inArray,
    isNull: orm.isNull,
    createTask: taskSvc.createTask,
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
): Promise<AssistantReply> {
  const intent = classifyWriteIntent(q);
  if (intent === "unsupported") {
    return {
      text: "当前仅支持「布置任务」「记录个人工作」「批量标记未读通知已读」三类受控写操作，其他修改或删除操作未开放。",
    };
  }

  const {
    db,
    assistantActionDrafts,
    groups,
    students,
    taskNotifications,
    and,
    desc,
    eq,
    isNull,
  } = await loadActionDeps();

  const now = new Date();
  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS);

  if (intent === "create_task") {
    const [groupRows, memberRows] = await Promise.all([
      db.select({ id: groups.id, name: groups.name }).from(groups),
      db
        .select({ id: students.id, name: students.name })
        .from(students)
        .where(eq(students.enabled, true)),
    ]);
    const self = memberRows.find((m) => m.id === studentId) ?? {
      id: studentId,
      name: "本人",
    };
    const payload = parseCreateTaskDraft(q, {
      today,
      groups: groupRows,
      members: memberRows,
      self,
    });
    const summary = {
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
      lead: "已为你整理好任务发布草稿，尚未写入数据库，请核对后确认执行。",
      card,
      sourceNote: "需本人确认后才会执行写入，草稿 15 分钟内有效。",
    };
  }

  if (intent === "create_work") {
    const payload = parseCreateWorkDraft(q);
    const summary = { title: payload.title, status: payload.status };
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
      lead: "已为你整理好个人工作记录草稿，尚未写入数据库，请核对后确认保存。",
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
    .orderBy(desc(taskNotifications.createdAt))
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
  const summary = { count: payload.count, previewTitles: payload.previewTitles };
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

export async function confirmActionDraft(
  actor: {
    userId: string;
    studentId: number;
    studentNo: string;
    name: string;
  },
  draftId: number,
  edits?: ActionEdits,
): Promise<ConfirmActionOutcome> {
  const {
    db,
    assistantActionDrafts,
    taskNotifications,
    and,
    eq,
    inArray,
    isNull,
    createTask,
    TaskError,
    createWork,
    taskCreateSchema,
    workCreateSchema,
  } = await loadActionDeps();

  const now = new Date();

  try {
    return await db.transaction(async (tx) => {
      const [draft] = await tx
        .select()
        .from(assistantActionDrafts)
        .where(
          and(
            eq(assistantActionDrafts.id, draftId),
            eq(assistantActionDrafts.studentId, actor.studentId),
          ),
        )
        .for("update");

      if (!draft) {
        return {
          ok: false as const,
          httpStatus: 404,
          error: "未找到该待确认草稿。",
        };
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

      if (draft.expiresAt.getTime() <= now.getTime()) {
        await tx
          .update(assistantActionDrafts)
          .set({ status: "expired" })
          .where(eq(assistantActionDrafts.id, draft.id));
        return {
          ok: false as const,
          httpStatus: 410,
          error: "该确认草稿已超过 15 分钟有效期，请重新提问生成。",
        };
      }

      let updatedPayload: Record<string, unknown> = { ...draft.payload };
      let result: ActionDraftResult;

      if (draft.kind === "create_task") {
        const p = draft.payload as CreateTaskPayload;
        const mergedTitle = edits?.title ?? p.title;
        const mergedDescription = edits?.description ?? p.description;
        const mergedDeadlineDate =
          edits?.deadlineDate !== undefined ? edits.deadlineDate : p.deadlineDate;
        const isoDeadline = deadlineDateToIso(mergedDeadlineDate);
        if (mergedDeadlineDate && !isoDeadline) {
          return {
            ok: false as const,
            httpStatus: 400,
            error: "截止日期无效，请检查后重试。",
          };
        }

        const validated = taskCreateSchema.safeParse({
          title: mergedTitle,
          description: mergedDescription,
          deadline: isoDeadline,
          capacity: null,
          fileIds: [],
          kind: "assigned",
          delivery: p.delivery === "shared" ? "shared" : "individual",
          directIds: Array.isArray(p.directIds) ? p.directIds : [],
          groupIds: Array.isArray(p.groupIds) ? p.groupIds : [],
        });
        if (!validated.success) {
          return {
            ok: false as const,
            httpStatus: 422,
            error: validated.error.issues[0]?.message ?? "任务参数不合法。",
          };
        }

        const created = await createTask(validated.data, actor, tx);
        updatedPayload = {
          ...p,
          title: mergedTitle,
          description: mergedDescription,
          deadlineDate: mergedDeadlineDate,
        };
        result = {
          summary: `已发布任务「${mergedTitle}」（编号 #${created.id}）。`,
          href: "/tasks",
          label: "查看任务",
          recordId: created.id,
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
): Promise<CancelActionOutcome> {
  const { db, assistantActionDrafts, and, eq } = await loadActionDeps();
  return db.transaction(async (tx) => {
    const [draft] = await tx
      .select()
      .from(assistantActionDrafts)
      .where(
        and(
          eq(assistantActionDrafts.id, draftId),
          eq(assistantActionDrafts.studentId, actor.studentId),
        ),
      )
      .for("update");

    if (!draft) {
      return {
        ok: false as const,
        httpStatus: 404,
        error: "未找到该待确认草稿。",
      };
    }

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

    const card = buildActionDraftCard({
      id: draft.id,
      kind: draft.kind,
      status: "cancelled",
      payload: draft.payload,
      expiresAt: draft.expiresAt,
    });

    return { ok: true as const, status: "cancelled" as const, card };
  });
}
