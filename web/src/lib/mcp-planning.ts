import "server-only";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { taskFiles, taskSubmissions } from "@/db/schema";
import {
  current,
  participants,
  resolveTargets,
  reopenTargets,
  TaskError,
} from "./task-service";
import {
  taskCommandSchema,
  taskCreateSchema,
  type TaskCommand,
} from "./task-schema";
import { taskIsComplete, taskSubject } from "./task-rules";
import type { CurrentMember } from "./server-auth";
import type { TaskTx } from "./task-lock";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
// Only the business operations below can be prepared. All version fields
// and ownership information come from the service, never from the model.
const targets = z
  .object({
    directIds: z.array(id).max(200),
    groupIds: z.array(id).max(200),
    personalAssignments: z
      .array(
        z
          .object({
            studentId: id,
            description: z.string().trim().min(1).max(20000),
          })
          .strict(),
      )
      .max(200)
      .optional(),
  })
  .strict();
export const proposal = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("edit"),
      taskId: id,
      title: z.string().trim().min(1).max(120).optional(),
      description: z.string().trim().min(1).max(20000).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("deadline"),
      taskId: id,
      deadline: z.string().datetime({ offset: true }).nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal("delivery"),
      taskId: id,
      delivery: z.enum(["shared", "individual"]),
    })
    .strict(),
  z
    .object({
      action: z.literal("capacity"),
      taskId: id,
      capacity: z.number().int().min(1).max(1000).nullable(),
    })
    .strict(),
  z.object({ action: z.literal("cancel"), taskId: id }).strict(),
  z.object({ action: z.literal("claim"), taskId: id }).strict(),
  z.object({ action: z.literal("close"), taskId: id }).strict(),
  z.object({ action: z.literal("create"), task: taskCreateSchema }).strict(),
  z.strictObject({ action: z.literal("replaceTask"), taskId:id, task:taskCreateSchema }),
  z.object({ action: z.literal("assign"), taskId: id, targets }).strict(),
  z
    .object({
      action: z.literal("submit"),
      taskId: id,
      body: z.string().trim().max(20000),
      links: z.array(z.string().max(2000)).max(20),
      fileIds: z.array(z.string().uuid()).max(5),
    })
    .strict(),
  z
    .object({
      action: z.literal("review"),
      taskId: id,
      submissionId: id,
      decision: z.enum(["approve", "return"]),
      reason: z.string().trim().max(2000),
    })
    .strict(),
  z.object({ action: z.literal("complete"), taskId: id }).strict(),
  z
    .object({
      action: z.literal("reopen"),
      taskId: id,
      claimsOpen: z.boolean(),
      deadline: z.string().datetime({ offset: true }).nullable(),
    })
    .strict(),
]);
export type Proposal = z.infer<typeof proposal>;
export function reject(
  message: string,
  code = "INVALID_OPERATION",
  status = 422,
): never {
  throw new TaskError(code, message, status);
}
const sorted = (numbers: number[]) => [...numbers].sort((a, b) => a - b);
async function roster(tx: TaskTx, directIds: number[], groupIds: number[]) {
  const r = await resolveTargets(tx, directIds, groupIds, true);
  if (r.excluded.length) reject("小组中有不可用成员，请先核对名单。");
  return {
    members: r.members.sort((a, b) => a.id - b.id),
    groups: r.groupNames,
  };
}
const fileSummary = {
  id: taskFiles.id,
  name: taskFiles.name,
  size: taskFiles.size,
  sha256: taskFiles.sha256,
};
async function files(tx: TaskTx, actor: CurrentMember, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select(fileSummary)
    .from(taskFiles)
    .where(
      and(
        inArray(taskFiles.id, ids),
        eq(taskFiles.creatorId, actor.studentId),
        isNull(taskFiles.taskId),
        isNull(taskFiles.deletingAt),
      ),
    );
  if (rows.length !== ids.length)
    reject("只允许使用本人上传且尚未关联的附件。", "INVALID_FILE", 403);
  return ids.map((id) => rows.find((f) => f.id === id)!);
}
export async function state(tx: TaskTx, actor: CurrentMember, taskId: number) {
  const { task, round } = await current(tx, taskId);
  const active = (await participants(tx, round.id)).filter((p) => p.active);
  const ids = sorted(active.map((p) => p.studentId));
  const expected =
    task.kind === "assigned"
      ? await resolveTargets(tx, round.directIds, round.groupIds, false)
      : await resolveTargets(tx, ids, [], false);
  const aligned =
    sorted(expected.members.map((m) => m.id)).join() === ids.join();
  const member = active.find((p) => p.studentId === actor.studentId);
  const owner = task.publisherId === actor.studentId;
  const enabled = task.status === "active" && aligned;
  const rows = await tx
    .selectDistinctOn([taskSubmissions.subjectKey], {
      id: taskSubmissions.id,
      subject: taskSubmissions.subjectKey,
      version: taskSubmissions.version,
      author: taskSubmissions.authorName,
      authorId: taskSubmissions.authorId,
      status: taskSubmissions.status,
    })
    .from(taskSubmissions)
    .where(eq(taskSubmissions.roundId, round.id))
    .orderBy(taskSubmissions.subjectKey, desc(taskSubmissions.version));
  const subjects = active.map((p) =>
    taskSubject(task.delivery, p.studentId, p.generation),
  );
  const latest = rows.filter((r) => subjects.includes(r.subject));
  const own =
    member &&
    latest.find(
      (r) =>
        r.subject ===
        taskSubject(task.delivery, member.studentId, member.generation),
    );
  const pending = latest.filter((r) => r.status === "pending");
  const actions = {
    taskId,
    roundId: round.id,
    round: round.number,
    revision: task.revision,
    status: task.status,
    rosterCurrent: aligned,
    canReopen:
      owner && (task.status === "completed" || task.status === "cancelled"),
    kind: task.kind,
    delivery: task.delivery,
    capacity: round.capacity,
    claimsOpen: round.claimsOpen,
    canEdit: enabled && owner,
    canChangeDeadline: enabled && owner,
    canChangeDelivery: enabled && owner,
    canCancel: enabled && owner,
    canClaim:
      enabled &&
      task.kind === "announcement" &&
      round.claimsOpen &&
      !member &&
      (round.capacity === null || active.length < round.capacity),
    canCloseClaims:
      enabled && owner && task.kind === "announcement" && round.claimsOpen,
    canSetCapacity: enabled && owner && task.kind === "announcement",
    canAssign: enabled && owner,
    canComplete: enabled && owner && !!active.length,
    canSubmit: enabled && !!member && own?.status !== "approved" && (!round.startsAt || round.startsAt.getTime() <= Date.now()),
    canReview: enabled && owner && !!pending.length,
    pending: enabled && owner ? pending : [],
    targets:
      enabled && owner
        ? {
            directIds: task.kind === "assigned" ? round.directIds : ids,
            groupIds: round.groupIds,
            personalAssignments: round.personalAssignments,
          }
        : undefined,
  };
  return { task, round, active, ids, latest, own, actions };
}
export const MCP_CONTRACT_VERSION = "1.0" as const;

export async function capabilities(
  tx: TaskTx,
  actor: CurrentMember,
  taskId?: number,
) {
  if (taskId) return (await state(tx, actor, taskId)).actions;
  return {
    mcpContractVersion: MCP_CONTRACT_VERSION,
    memberId: actor.studentId,
    canCreate: true,
    canUpload: true,
    personalWrites: ["work", "course", "notifications"],
    workflowLimit: 8,
    extendedWrites: ["group","scheduleImport","replaceTask"],
    requiresBrowserConfirmation: false,
    requiresIndependentConfirmation: true,
    confirmationChannels: ["browser", "terminal", "paired-client"],
    taskPermissions: "请用 get_task_actions 查询指定任务的当前权限。",
  };
}
function checkAssignments(ids: number[], entries?: { studentId: number }[]) {
  if (entries?.some((x) => !ids.includes(x.studentId)))
    reject("个人分工必须对应直接指定的成员。");
}
function validate(value: unknown): TaskCommand {
  const parsed = taskCommandSchema.safeParse(value);
  if (!parsed.success) reject(parsed.error.issues[0].message);
  return parsed.data;
}

export async function plan(
  tx: TaskTx,
  actor: CurrentMember,
  p: Proposal,
  requestKey: string,
) {
  if (p.action === "create") {
    const t = p.task;
    const selected = await roster(tx, t.directIds, t.groupIds);
    checkAssignments(t.directIds, t.personalAssignments);
    if (t.kind === "assigned" && !selected.members.length)
      reject("请选择有效执行人。");
    if (t.capacity !== null && selected.members.length > t.capacity)
      reject("成员超过人数上限。");
    return {
      preview: {
        ...p,
        ...selected,
        files: await files(tx, actor, t.fileIds),
        notifyCount: selected.members.length
          ? new Set([
              ...(t.kind === "assigned" ? [actor.studentId] : []),
              ...selected.members.map((m) => m.id),
            ]).size
          : 0,
      },
    };
  }
  const { task, round, ids, active, latest, own, actions } = await state(
    tx,
    actor,
    p.taskId,
  );
  if (p.action === "reopen") {
    if (task.publisherId !== actor.studentId)
      reject("只有发布者可以重新开启任务。", "FORBIDDEN_OWNER", 403);
    if (!actions.canReopen)
      reject("仅已完成或已撤销的任务可重新开启。", "TASK_ACTIVE", 409);
    if (p.claimsOpen && task.kind !== "announcement")
      reject("只有公告任务可以恢复领取。");
    const { valid, directIds, personalAssignments } = await reopenTargets(
      tx,
      task,
      round,
    );
    const members = valid.members.sort((a, b) => a.id - b.id);
    const nextIds = new Set(members.map((m) => m.id));
    const previous = new Set(ids);
    const notified = new Set(nextIds);
    if (task.kind === "assigned" && members.length)
      notified.add(task.publisherId);
    return {
      cmd: validate({
        action: "reopen",
        expectedRevision: task.revision,
        deadline: p.deadline,
        claimsOpen: p.claimsOpen,
      }),
      preview: {
        ...p,
        title: round.title,
        kind: task.kind,
        delivery: task.delivery,
        taskStatus: task.status,
        revision: task.revision,
        roundId: round.id,
        round: round.number,
        nextRound: task.currentRound + 1,
        previousDeadline: round.deadline?.toISOString() ?? null,
        description: round.description,
        capacity: round.capacity,
        fileIds: round.fileIds,
        directIds,
        groupIds: round.groupIds,
        groups: valid.groupNames,
        personalAssignments,
        members,
        added: members.filter((m) => !previous.has(m.id)),
        removed: active
          .filter((m) => !nextIds.has(m.studentId))
          .map((m) => ({ id: m.studentId, name: m.name }))
          .sort((a, b) => a.id - b.id),
        notifyCount: notified.size,
        effect:
          "保留原轮记录。新一轮须重新提交和验收。请核对更新后的名单和截止时间。",
      },
    };
  }
  if (!actions.rosterCurrent)
    reject("名单有变化，请先在网站同步后重新预览。", "STALE_ROSTER", 409);
  if (task.status !== "active") reject("本轮已结束。", "TASK_CLOSED", 409);
  if (
    p.action !== "submit" &&
    p.action !== "claim" &&
    task.publisherId !== actor.studentId
  )
    reject("仅发布者可管理或验收。", "FORBIDDEN_OWNER", 403);
  const members = active.map((a) => ({
    id: a.studentId,
    name: a.name,
    generation: a.generation,
  }));
  const base = {
    taskId: task.id,
    title: round.title,
    delivery: task.delivery,
    revision: task.revision,
    round: round.number,
    roundId: round.id,
    deadline: round.deadline,
    overdue: !!round.deadline && round.deadline.getTime() < Date.now(),
  };
  const revision = { expectedRevision: task.revision };
  if (p.action === "replaceTask") {
    const t=p.task;
    if (t.kind==="assigned" && t.capacity!==null) reject("指定任务不能设置人数上限。");
    if (!t.personalAssignments) reject("请明确提交完整分工，空数组表示清空。");
    checkAssignments(t.directIds,t.personalAssignments);
    const selected=await roster(tx,t.directIds,t.groupIds);
    if (t.kind==="assigned" && !selected.members.length) reject("请选择有效执行人。");
    if (t.capacity!==null && selected.members.length>t.capacity) reject("超出人数上限。");
    const added=t.fileIds.filter(f=>!round.fileIds.includes(f));
    const unchanged=t.fileIds.filter(f=>round.fileIds.includes(f));
    const retained=unchanged.length ? await tx.select(fileSummary).from(taskFiles)
      .where(and(eq(taskFiles.taskId,task.id),inArray(taskFiles.id,unchanged),isNull(taskFiles.deletingAt)))
      .orderBy(taskFiles.id) : [];
    if (retained.length!==unchanged.length) reject("附件已变化。");
    const startsNewRound=(task.kind!==t.kind || task.delivery!==t.delivery) &&
      (await tx.select({id:taskSubmissions.id}).from(taskSubmissions).where(eq(taskSubmissions.roundId,round.id)).limit(1)).length>0;
    const cmd=validate({action:"update",...revision,...t,...(startsNewRound ? {confirmNewRound:true} : {})});
    return {cmd,preview:{...base,action:p.action,before:{...actions.targets,kind:task.kind,members,description:round.description,
      capacity:round.capacity,fileIds:round.fileIds,claimsOpen:round.claimsOpen},after:{...t,...selected},
      retained,addedFiles:await files(tx,actor,added),removedFileIds:round.fileIds.filter(f=>!t.fileIds.includes(f)),
      startsNewRound,nextRound:round.number+Number(startsNewRound),latest,
      notice:"整项替换，移除的原附件保留在历史中。名单或轮次变化可能通知原成员和新成员。"}};
  }
  const common = { ...base, members, latest };
  const complete = (approved: number | undefined, subjects: string[]) =>
    taskIsComplete(
      task.kind,
      round.claimsOpen,
      task.delivery,
      subjects,
      new Set(
        latest
          .filter((r) => r.status === "approved" || r.id === approved)
          .map((r) => r.subject),
      ),
    );
  const subjects = members.map((m) =>
    taskSubject(task.delivery, m.id, m.generation),
  );
  if (p.action === "claim") {
    if (!actions.canClaim)
      reject(
        "当前无法领取，请核对公告、剩余名额和本人参与状态。",
        "CLAIM_UNAVAILABLE",
        409,
      );
    return {
      cmd: validate({ action: "claim" }),
      preview: {
        ...base,
        ...p,
        description: round.description,
        capacity: round.capacity,
        memberCount: ids.length,
        studentId: actor.studentId,
        name: actor.name,
        notifyCount: 1,
        effect: "本人将作为执行成员加入当前轮。",
      },
    };
  }
  if (p.action === "cancel" || p.action === "close") {
    if (p.action === "close" && !actions.canCloseClaims)
      reject("只能停止正在开放领取的公告。");
    const autoComplete =
      p.action === "close" &&
      taskIsComplete(
        task.kind,
        false,
        task.delivery,
        subjects,
        new Set(
          latest.filter((r) => r.status === "approved").map((r) => r.subject),
        ),
      );
    return {
      cmd: validate({ action: p.action, ...revision }),
      preview: {
        ...common,
        ...p,
        autoComplete,
        notifyCount:
          p.action === "cancel"
            ? ids.length
            : autoComplete
              ? new Set([...ids, task.publisherId]).size
              : 0,
        effect:
          p.action === "cancel"
            ? "撤销当前轮，停止提交，已有成果保留。"
            : autoComplete
              ? "停止领取后将自动完成本轮。"
              : "已有领取人员保留，停止新领取。",
      },
    };
  }
  if (
    p.action === "edit" ||
    p.action === "deadline" ||
    p.action === "capacity" ||
    p.action === "delivery"
  ) {
    if (
      p.action === "capacity" &&
      (!actions.canSetCapacity ||
        (p.capacity !== null && p.capacity < ids.length))
    )
      reject("仅公告可设人数上限，且不能低于当前执行人数。");
    const before = {
      title: round.title,
      description: round.description,
      deadline: round.deadline?.toISOString() ?? null,
      capacity: round.capacity,
      fileIds: round.fileIds,
      delivery: task.delivery,
    };
    const values = {
      title: p.action === "edit" ? (p.title ?? before.title) : before.title,
      description:
        p.action === "edit"
          ? (p.description ?? before.description)
          : before.description,
      deadline:
        p.action === "deadline"
          ? p.deadline
            ? new Date(p.deadline).toISOString()
            : null
          : before.deadline,
      capacity: p.action === "capacity" ? p.capacity : before.capacity,
      fileIds: before.fileIds,
    };
    const after = {
      ...values,
      delivery: p.action === "delivery" ? p.delivery : before.delivery,
    };
    if (JSON.stringify(before) === JSON.stringify(after))
      reject("未检测到变更，请核对后再试。");
    const startsNewRound =
      p.action === "delivery" &&
      (
        await tx
          .select({ id: taskSubmissions.id })
          .from(taskSubmissions)
          .where(eq(taskSubmissions.roundId, round.id))
          .limit(1)
      ).length > 0;
    const cmd =
      p.action === "delivery"
        ? validate({
            action: "update",
            ...revision,
            ...after,
            kind: task.kind,
            directIds: task.kind === "announcement" ? ids : round.directIds,
            groupIds: round.groupIds,
            ...(startsNewRound ? { confirmNewRound: true } : {}),
          })
        : validate({ action: "edit", ...revision, ...values });
    const recipients = new Set(ids);
    return {
      cmd,
      preview: {
        ...common,
        action: p.action,
        before,
        after,
        startsNewRound,
        nextRound: startsNewRound ? round.number + 1 : round.number,
        notifyCount: recipients.size,
        effect: startsNewRound
          ? "本轮已有成果。修改交付方式将结束原轮并开启新一轮，原成果保留，新轮须重新提交。"
          : "更新当前轮，保留执行名单和附件。",
      },
    };
  }
  if (p.action === "submit") {
    if (!actions.canSubmit)
      reject("仅当前执行成员可提交尚未通过的成果。", "FORBIDDEN_EXECUTOR", 403);
    if (!p.body && !p.links.length && !p.fileIds.length)
      reject("请填写成果、链接或附件。");
    const expectedVersion = own?.version ?? 0;
    const cmd = validate({
      action: "submit",
      roundId: round.id,
      expectedVersion,
      requestKey,
      body: p.body,
      links: p.links,
      fileIds: p.fileIds,
    });
    return {
      cmd,
      preview: {
        ...base,
        action: p.action,
        body: p.body,
        links: p.links,
        files: await files(tx, actor, p.fileIds),
        version: expectedVersion + 1,
        previous: own ?? null,
        notifyCount: 1,
      },
    };
  }
  if (p.action === "review") {
    const item = actions.pending.find((r) => r.id === p.submissionId);
    if (!item)
      reject("只能验收当前有效的最新待验收成果。", "STALE_SUBMISSION", 409);
    if (p.decision === "return" && !p.reason) reject("退回时请填写原因。");
    const cmd = validate({
      action: "review",
      roundId: round.id,
      submissionId: item.id,
      decision: p.decision,
      reason: p.reason,
    });
    // Only reveal the exact submission to its authorized reviewer.
    const [content] = await tx
      .select({
        body: taskSubmissions.body,
        links: taskSubmissions.links,
        fileIds: taskSubmissions.fileIds,
      })
      .from(taskSubmissions)
      .where(
        and(
          eq(taskSubmissions.id, item.id),
          eq(taskSubmissions.roundId, round.id),
        ),
      );
    if (!content) reject("成果已变化，请重新查询。", "STALE_SUBMISSION", 409);
    const attached = content.fileIds.length
      ? await tx
          .select(fileSummary)
          .from(taskFiles)
          .where(
            and(
              inArray(taskFiles.id, content.fileIds),
              eq(taskFiles.taskId, task.id),
              isNull(taskFiles.deletingAt),
            ),
          )
          .orderBy(taskFiles.id)
      : [];
    if (attached.length !== content.fileIds.length)
      reject("成果附件已变化，请重新核对。", "STALE_SUBMISSION", 409);
    const autoComplete =
      p.decision === "approve" && complete(item.id, subjects);
    return {
      cmd,
      preview: {
        ...common,
        ...p,
        submission: {
          ...item,
          body: content.body,
          links: content.links,
          files: attached,
        },
        autoComplete,
        notifyCount: autoComplete
          ? new Set([...ids, task.publisherId]).size
          : task.delivery === "shared"
            ? ids.length
            : 1,
      },
    };
  }
  if (p.action === "complete") {
    if (!actions.canComplete)
      reject("本轮没有可执行成员。", "NO_EXECUTORS", 409);
    const missing = members.filter(
      (_, i) => !latest.some((r) => r.subject === subjects[i]),
    );
    return {
      cmd: validate({ action: "complete", ...revision, confirm: true }),
      preview: {
        ...common,
        ...p,
        missing,
        notifyCount: new Set([...ids, task.publisherId]).size,
        effect:
          "本轮立即结束，未提交者也无法继续提交。此操作不会让待验收的成果变成已通过。",
      },
    };
  }
  const t = p.targets;
  if (task.kind === "announcement" && t.groupIds.length)
    reject("公告任务只能选择个人。");
  const selected = await roster(tx, t.directIds, t.groupIds);
  if (!selected.members.length) reject("请至少保留一位执行成员。");
  if (round.capacity !== null && selected.members.length > round.capacity)
    reject("超过人数上限。");
  const assignments =
    t.personalAssignments ??
    round.personalAssignments.filter((a) => t.directIds.includes(a.studentId));
  checkAssignments(t.directIds, assignments);
  const cmd = validate({
    action: "targets",
    ...revision,
    ...t,
    personalAssignments: assignments,
    capacity: round.capacity,
  });
  const next = selected.members.map((m) => m.id);
  const added = selected.members.filter((m) => !ids.includes(m.id));
  const removed = members.filter((m) => !next.includes(m.id));
  const notified = new Set([...added, ...removed].map((m) => m.id));
  for (const id of next.filter((id) => ids.includes(id))) {
    if (
      assignments.find((a) => a.studentId === id)?.description !==
      round.personalAssignments.find((a) => a.studentId === id)?.description
    )
      notified.add(id);
  }
  if ((added.length || removed.length) && task.kind === "assigned")
    notified.add(task.publisherId);
  const autoComplete = complete(
    undefined,
    next.map((id) =>
      taskSubject(
        task.delivery,
        id,
        members.find((m) => m.id === id)?.generation ?? 0,
      ),
    ),
  );
  if (autoComplete)
    for (const id of [task.publisherId, ...next]) notified.add(id);
  return {
    cmd,
    preview: {
      ...common,
      ...p,
      before: actions.targets,
      after: { ...selected, personalAssignments: assignments },
      added,
      removed,
      autoComplete,
      notifyCount: notified.size,
      effect:
        "按完整名单替换。被移除成员的历史成果保留，个人成果不再计入本轮。",
    },
  };
}
