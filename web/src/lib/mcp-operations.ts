import "server-only";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  mcpOperations as ops,
  sessions,
  students,
  taskSubmissions,
} from "@/db/schema";
import { verifiedChat, chatHeader } from "./mcp-chat-grant";
import { auth } from "./auth";
import { memberFor, taskError } from "./task-http";
import { lockTaskGraph, type TaskTx } from "./task-lock";
import { createTask, commandTask, current, TaskError, validActor } from "./task-service";
import { capabilities, MCP_CONTRACT_VERSION, plan, reject } from "./mcp-planning";

import {
  businessProposal as proposal,
  personalPlan,
  isPersonal,
  validateSteps,
  type Step,
  type Plan,
} from "./mcp-business";
import { coursesConflict } from "./course-rules";
const key = z
  .string()
  .uuid()
  .transform((s) => s.toLowerCase());
export const query = z.discriminatedUnion("method", [
  z
    .object({
      method: z.literal("history"),
      pending: z.boolean(),
      offset: z.number().int().min(0).max(100000),
    })
    .strict(),
  z.object({ method: z.literal("permissions") }).strict(),
  z
    .object({
      method: z.literal("actions"),
      taskId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    })
    .strict(),
  z.object({ method: z.literal("prepare"), id: key, input: proposal }).strict(),
  z.object({ method: z.literal("status"), id: key }).strict(),
  z.object({ method: z.literal("preview"), id: key }).strict(),
]);
type Identity = Awaited<ReturnType<typeof identify>>;
export function operationError(error: unknown) {
  return taskError(error instanceof TaskError ? error : new TaskError(
    "TASK_FAILED", "暂时无法核实结果。请按原操作编号查询回执，不要重发决定或新建草稿。", 500,
  ));
}

export async function identify(request: Request, entry: "tasks" | "chat" | "write" = "write") {
  const readOnly = process.env.MCP_TASK_WRITES !== "1";
  const origin = process.env.BETTER_AUTH_URL;
  if (
    (readOnly && (entry !== "tasks" || process.env.MCP_CONNECT_ENABLED !== "1")) ||
    !origin ||
    !process.env.BETTER_AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET.length < 32
  )
    reject("站点未启用 MCP 任务操作。", "DISABLED", 404);
  const trusted = new URL(origin);
  if (
    trusted.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(trusted.hostname)
  )
    reject("请使用可信 HTTPS 站点。", "FORBIDDEN_ORIGIN", 403);
  if (
    request.method === "POST" &&
    request.headers.get("origin") !== trusted.origin
  )
    reject("请回到本站重新操作。", "FORBIDDEN_ORIGIN", 403);
  if (entry === "write" && request.headers.has(chatHeader))
    reject("对话授权不能用于独立确认、上传或续期。", "CHAT_NOT_AUTHORIZED", 403);
  const actor = await memberFor(request, request.method === "POST");
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session || session.user.id !== actor.userId)
    reject("请重新登录。", "UNAUTHORIZED", 401);
  const sid = session.session.id;
  const chat = verifiedChat(sid, actor.studentId, request.headers);
  return { actor, sid, chat, requestedChat: request.headers.has(chatHeader), readOnly };
}
// Stable even after PostgreSQL jsonb normalizes object key order.
function digest(value: unknown) {
  const canonical = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(canonical).digest("hex");
}
async function live(tx: TaskTx, sid: string, userId: string) {
  const [s] = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sid),
        eq(sessions.userId, userId),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .for("share");
  if (!s) reject("发起或确认会话已失效，请重新登录。", "SESSION_ENDED", 401);
}
async function authorize(tx: TaskTx, who: Identity) {
  await lockTaskGraph(tx);
  await live(tx, who.sid, who.actor.userId);
  await tx
    .select({ id: students.id })
    .from(students)
    .where(eq(students.id, who.actor.studentId))
    .for("share");
  await validActor(tx, who.actor);
}
const changed = () =>
  reject(
    "操作内容、人员、轮次或版本已变化，请重新生成预览。",
    "STALE_PREVIEW",
    409,
  );
const unavailable = () =>
  reject("找不到当前账号的操作，请检查编号和登录会话。", "NOT_FOUND", 404);
type Row = typeof ops.$inferSelect;
function info(row: Pick<Row, "id" | "action" | "expiresAt" | "result">) {
  return {
    operationId: row.id,
    action: row.action,
    expiresAt: row.expiresAt,
    state:
      row.result && typeof row.result === "object" && "expired" in row.result
        ? "expired"
        : row.result &&
            typeof row.result === "object" &&
            "declined" in row.result
          ? "declined"
          : row.result
            ? "done"
            : row.expiresAt.getTime() <= Date.now()
              ? "expired"
              : "pending",
    result: row.result,
  };
}
async function checked(tx: TaskTx, who: Identity, row: Row) {
  if (info(row).state !== "pending")
    reject("确认已过期或已处理，请查询状态。", "EXPIRED", 409);
  const p = proposal.parse(row.payload);
  const next = await buildPlan(tx, who, p, row.id);
  if (digest(next.preview) !== row.previewHash || digest(p) !== row.requestHash)
    changed();
  return next;
}
export async function operate(who: Identity, q: z.infer<typeof query>) {
  // Only the two read methods may run with the remote query switch alone.
  if (who.readOnly && q.method !== "permissions" && q.method !== "actions")
    reject("站点未启用 MCP 任务操作。", "DISABLED", 404);
  return db.transaction(async (tx) => {
    await authorize(tx, who);
    // An invalid delegation must not fall back to independent login rights.
    const invalidChat = who.requestedChat && (!who.chat || who.chat.expires <= Date.now());
    if (invalidChat && q.method !== "permissions" && q.method !== "actions")
      reject("对话授权已失效，请重新授权后再准备草稿。", "CHAT_NOT_AUTHORIZED", 403);
    if (who.chat?.remote && (q.method === "history" ||
        (q.method === "prepare" && q.input.action !== "create")))
      reject("当前连接只允许对话布置新任务或公告。", "CHAT_NOT_AUTHORIZED", 403);
    if (q.method === "permissions" || q.method === "actions") {
      if ((who.readOnly || invalidChat) && q.method === "permissions") {
        return {
          mcpContractVersion: MCP_CONTRACT_VERSION,
          memberId: who.actor.studentId, canCreate: false, canUpload: false, canPrepare: false,
          confirmationChannels: [], personalWrites: [], extendedWrites: [], workflowLimit: 0,
          taskPermissions: "当前连接只读。单项任务权限仅说明本人在网站可做的操作。",
        };
      }
      const rights = await capabilities(tx, who.actor, q.method === "actions" ? q.taskId : undefined);
      if (q.method !== "permissions" || !who.chat || !("canCreate" in rights)) return rights;
      if (who.chat.remote) {
        return {
          mcpContractVersion: rights.mcpContractVersion,
          memberId: rights.memberId, canCreate: rights.canCreate, canUpload: false, canPrepare: rights.canCreate,
          personalWrites: [], extendedWrites: [], workflowLimit: 0,
          requiresBrowserConfirmation: false, requiresIndependentConfirmation: false,
          confirmationChannels: ["chat"], chatActions: ["create"],
          chatExpiresAt: new Date(who.chat.expires),
          chatNotice: "仅本次授权新建且返回 chatExecution 的任务或公告可在对话中决定。",
        };
      }
      return {
        ...rights,
        confirmationChannels: ["browser", "terminal", "paired-client", "chat"],
        chatActions: ["create"],
        chatExpiresAt: new Date(who.chat.expires),
        chatNotice: "仅本连接新建且返回 chatExecution 的任务或公告可在对话中决定。其他操作仍需独立确认。",
      };
    }
    if (q.method === "history") {
      const rows = await tx
        .select({
          id: ops.id,
          action: ops.action,
          expiresAt: ops.expiresAt,
          createdAt: ops.createdAt,
          result: ops.result,
        })
        .from(ops)
        .where(
          and(
            eq(ops.ownerId, who.actor.studentId),
            eq(ops.sourceSession, who.sid),
            q.pending
              ? and(isNull(ops.result), gt(ops.expiresAt, new Date()))
              : undefined,
          ),
        )
        .orderBy(desc(ops.createdAt), desc(ops.id))
        .offset(q.offset)
        .limit(21);
      return {
        operations: rows
          .slice(0, 20)
          .map((row) => ({ ...info(row), createdAt: row.createdAt })),
        nextOffset: rows.length > 20 ? q.offset + 20 : null,
      };
    }
    const [row] = await tx.select().from(ops).where(eq(ops.id, q.id));
    if (row) {
      if (row.ownerId !== who.actor.studentId || row.sourceSession !== who.sid)
        return unavailable();
      if (q.method === "prepare" && row.requestHash !== digest(q.input))
        return changed();
      if (q.method === "status" || info(row).state !== "pending")
        return info(row);
      return { ...info(row), preview: (await checked(tx, who, row)).preview };
    }
    if (q.method !== "prepare") return unavailable();
    const { preview } = await buildPlan(tx, who, q.input, q.id);
    // Drop expired draft content on the next preparation. Keep tombstones
    // until logout so the same request key cannot replay a committed action.
    await tx
      .update(ops)
      .set({ payload: null, result: { expired: true } })
      .where(and(lt(ops.expiresAt, new Date()), isNotNull(ops.payload)));
    const [pending] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ops)
      .where(and(eq(ops.ownerId, who.actor.studentId), isNull(ops.result)));
    if (pending.n >= 20)
      reject("待确认操作过多，请处理或等待过期。", "TOO_MANY", 429);
    const [saved] = await tx
      .insert(ops)
      .values({
        id: q.id,
        ownerId: who.actor.studentId,
        sourceSession: who.sid,
        action: q.input.action,
        requestHash: digest(q.input),
        previewHash: digest(preview),
        payload: q.input,
        expiresAt: new Date(Date.now() + 600000),
      })
      .returning();
    // Never upgrade old drafts from a status read, preview or repeated prepare.
    if (who.chat?.remote && who.chat.expires <= Date.now())
      reject("授权已到期，请重新连接。", "CHAT_NOT_AUTHORIZED", 403);
    if (saved.action === "create" && who.chat && who.chat.expires > Date.now())
      return { ...info(saved), preview, chatTicket: chatTicket(who, saved),
        chatExpiresAt: new Date(who.chat.expires) };
    return { ...info(saved), preview };
  });
}
function ticket(who: Identity, row: Row) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(
      JSON.stringify([
        "mcp-confirm-v1",
        who.sid,
        row.id,
        row.ownerId,
        row.previewHash,
        row.expiresAt,
      ]),
    )
    .digest("hex");
}
export async function browser(
  who: Identity,
  id: string,
  answer?: { ticket: string; choice: "accept" | "decline" },
) {
  if (!key.safeParse(id).success) return unavailable();
  return db.transaction(async (tx) => {
    await authorize(tx, who);
    const [row] = await tx
      .select()
      .from(ops)
      .where(and(eq(ops.id, id), eq(ops.ownerId, who.actor.studentId)))
      .for("update");
    if (!row) return unavailable();
    if (row.sourceSession === who.sid)
      reject(
        "请在浏览器单独登录本人账号，再核对任务。",
        "INDEPENDENT_LOGIN",
        403,
      );
    await live(tx, row.sourceSession, who.actor.userId);
    const token = ticket(who, row);
    if (
      answer &&
      (!/^[0-9a-f]{64}$/.test(answer.ticket) ||
        !timingSafeEqual(Buffer.from(answer.ticket), Buffer.from(token)))
    )
      reject("确认凭据无效，请重新打开确认页。", "BAD_TICKET", 403);
    if (info(row).state !== "pending") return info(row);
    return finish(tx, who, row, answer);
  });
}

function chatTicket(who: Identity, row: Row) {
  const chat = who.chat!;
  const domain = chat.remote ? "henubci.remote.draft.v1" : "henubci.chat.draft.v1";
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(JSON.stringify([domain, who.sid, chat.client, chat.expires,
      row.id, row.ownerId, row.requestHash, row.previewHash, row.expiresAt]))
    .digest("hex");
}

function requireChat(who: Identity, row: Row) {
  if (!who.chat || who.chat.expires <= Date.now() || row.sourceSession !== who.sid ||
      row.ownerId !== who.actor.studentId || row.action !== "create")
    reject("对话授权未启用、已到期或不适用于此草稿。", "CHAT_NOT_AUTHORIZED", 403);
}

export async function decideChat(who: Identity, id: string, choice: "accept" | "decline" | "cancel", proof: string) {
  return db.transaction(async (tx) => {
    await authorize(tx, who);
    const [row] = await tx.select().from(ops).where(and(
      eq(ops.id, id), eq(ops.ownerId, who.actor.studentId), eq(ops.sourceSession, who.sid)
    )).for("update");
    if (!row) return unavailable();
    requireChat(who, row);
    if (!/^[a-f0-9]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(chatTicket(who, row))))
      reject("这份草稿不属于当前对话授权。", "BAD_CHAT_TICKET", 403);
    if (info(row).state !== "pending") return info(row);
    if (choice === "cancel")
      return { ...info(row), chatDecision: "cancel", notice: "⏸️ 已暂缓，草稿保留至到期。" };
    return finish(tx, who, row, { choice }, true);
  });
}

async function finish(tx: TaskTx, who: Identity, row: Row,
    answer?: { choice: "accept" | "decline" }, delegated = false) {
    const save = async (result: object) => {
      await tx
        .update(ops)
        .set({ payload: null, result })
        .where(eq(ops.id, row.id));
      // Receipt persistence itself may block. Recheck inside the transaction
      // so a late receipt rolls back the task, notifications and decision too.
      await live(tx, row.sourceSession, who.actor.userId);
      if (row.sourceSession !== who.sid) await live(tx, who.sid, who.actor.userId);
      if (row.expiresAt.getTime() <= Date.now()) return changed();
      if (delegated) requireChat(who, row);
      return info({ ...row, result });
    };
    const channel = delegated ? { channel: "chat" } : {};
    if (answer?.choice === "decline") return save({ declined: true, ...channel });
    const { preview, execute } = await checked(tx, who, row);
    if (!answer) return { ...info(row), preview, ticket: ticket(who, row) };
    if (row.expiresAt.getTime() <= Date.now()) return changed();
    if (delegated) requireChat(who, row);
    const result = await execute();
    return save({ ...result, ...channel, confirmedAt: new Date().toISOString() });
}

async function single(
  tx: TaskTx,
  who: Identity,
  input: Step,
  id: string,
): Promise<Plan> {
  if (isPersonal(input)) {
    const step = await personalPlan(tx, who.actor, input);
    return {
      preview: step.preview,
      execute: async () => ({
        action: input.action,
        ...(await step.execute()),
      }),
    };
  }
  const { preview, cmd } = await plan(tx, who.actor, input, id);
  return {
    preview,
    execute: async () => {
      // Task, submissions, notifications and receipt commit or roll back together.
      // Client operation IDs never double as website submission deduplication keys.
      const requestKey = randomUUID();
      if (cmd?.action === "submit") cmd.requestKey = requestKey;
      const { id: taskId } =
        input.action === "create"
          ? await createTask(input.task, who.actor, tx)
          : await commandTask(input.taskId, cmd!, who.actor, tx);
      const { task, round } = await current(tx, taskId);
      const submission =
        input.action === "submit" || input.action === "review"
          ? (
              await tx
                .select({
                  submissionId: taskSubmissions.id,
                  version: taskSubmissions.version,
                  status: taskSubmissions.status,
                })
                .from(taskSubmissions)
                .where(
                  and(
                    eq(taskSubmissions.roundId, round.id),
                    input.action === "submit"
                      ? eq(taskSubmissions.requestKey, requestKey)
                      : eq(taskSubmissions.id, input.submissionId),
                  ),
                )
            )[0]
          : undefined;
      return {
        taskId,
        roundId: round.id,
        round: round.number,
        revision: task.revision,
        taskStatus: task.status,
        submission,
        confirmedAt: new Date().toISOString(),
      };
    },
  };
}
async function buildPlan(
  tx: TaskTx,
  who: Identity,
  input: z.infer<typeof proposal>,
  id: string,
): Promise<Plan> {
  if (input.action !== "workflow") return single(tx, who, input, id);
  validateSteps(input.steps);
  const plans: Plan[] = [];
  const courses: import("./course-schema").CourseInput[] = [];
  for (const step of input.steps) {
    if (step.action === "courseCreate") {
      const next = step.course;
      if (
        courses.some(
          (c) => c.semesterId === next.semesterId && coursesConflict(c, next),
        )
      )
        reject("组合内课程冲突。", "COURSE_CONFLICT", 409);
      courses.push(next);
    }
    plans.push(await single(tx, who, step, id));
  }
  const preview = {
    action: "workflow",
    atomic: true,
    steps: plans.map((p) => p.preview),
  };
  if (JSON.stringify(preview).length > 30000)
    reject("组合预览过长，请分批操作。");
  return {
    preview,
    execute: async () => {
      const results: object[] = [];
      for (const step of plans) results.push(await step.execute());
      return { action: "workflow", results };
    },
  };
}
