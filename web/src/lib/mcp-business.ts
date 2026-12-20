import "server-only";
import { extendedPlan, extendedSchema } from "./mcp-extended";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  courses,
  memberWorkRecords,
  taskNotifications,
  semesters,
  periods,
} from "@/db/schema";
import type { CurrentMember } from "./server-auth";
import type { TaskTx } from "./task-lock";
import { proposal as taskProposal, reject } from "./mcp-planning";
import { createWork, updateWork, deleteWork } from "./work-service";
import { workCreateSchema } from "./work-schema";
import { courseInputSchema } from "./course-schema";
import {
  checkCourse,
  lockCourseOwner,
  saveCourse,
  removeCourse,
  CourseConflictError,
  DuplicateCourseError,
} from "./course-service";
import { readNotifications, deleteNotifications } from "./task-service";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const ids = z
  .array(id)
  .min(1)
  .max(50)
  .refine((a) => new Set(a).size === a.length, "消息编号不能重复");
const course = courseInputSchema.strict();
const standard = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("workCreate"), record: workCreateSchema }),
  z.strictObject({
    action: z.literal("workUpdate"),
    recordId: id,
    record: workCreateSchema.required(),
  }),
  z.strictObject({ action: z.literal("workDelete"), recordId: id }),
  z.strictObject({ action: z.literal("courseCreate"), course }),
  z.strictObject({ action: z.literal("courseUpdate"), courseId: id, course }),
  z.strictObject({ action: z.literal("courseDelete"), courseId: id }),
  z.strictObject({ action: z.literal("notificationsRead"), ids }),
  z.strictObject({ action: z.literal("notificationsDelete"), ids }),
]);
const personal = z.union([standard, extendedSchema]);
export const stepSchema = z.union([taskProposal, personal]);
export const businessProposal = z.union([
  stepSchema,
  z.strictObject({
    action: z.literal("workflow"),
    steps: z.array(stepSchema).min(2).max(8),
  }),
]);
export type Step = z.infer<typeof stepSchema>;
export type Plan = { preview: object; execute: () => Promise<object> };

export function validateSteps(steps: Step[]) {
  const seen = new Set<string>();
  for (const step of steps) {
    if (
      ![
        "create",
        "assign",
        "review",
        "deadline",
        "workCreate",
        "courseCreate",
        "notificationsRead",
      ].includes(step.action)
    )
      reject(
        "组合仅支持布置、分工、验收、截止时间、新增工作记录或课程及标记已读。",
      );
    const keys =
      "taskId" in step
        ? ["task:" + step.taskId]
        : "ids" in step
          ? step.ids.map((i) => "notification:" + i)
          : step.action === "create"
            ? step.task.fileIds.map((i) => "file:" + i)
            : [];
    for (const k of keys) {
      if (seen.has(k)) reject("同一任务、附件或消息不能重复操作。");
      seen.add(k);
    }
  }
}
function courseIssue(error: unknown): never {
  if (
    error instanceof CourseConflictError ||
    error instanceof DuplicateCourseError
  )
    reject(error.message, "COURSE_CONFLICT", 409);
  if (
    error instanceof Error &&
    ["SEMESTER_NOT_FOUND", "WEEK_OUT_OF_RANGE", "PERIOD_NOT_FOUND"].includes(
      error.message,
    )
  )
    reject("请检查学期、教学周和节次。");
  throw error;
}
export async function personalPlan(
  tx: TaskTx,
  actor: CurrentMember,
  p: z.infer<typeof personal>,
): Promise<Plan> {
  if (p.action === "group" || p.action === "scheduleImport") return extendedPlan(tx, actor, p);
  const owner = actor.studentId;
  const missing = (): never =>
    reject("找不到本人的记录或记录已变化。", "NOT_FOUND", 404);
  if (p.action === "workCreate") {
    return {
      preview: p,
      execute: async () => {
        const row = await createWork(p.record, actor, tx);
        return { recordId: row.id, revision: row.revision };
      },
    };
  }
  if (p.action === "workUpdate" || p.action === "workDelete") {
    const [before] = await tx
      .select()
      .from(memberWorkRecords)
      .where(
        and(
          eq(memberWorkRecords.id, p.recordId),
          eq(memberWorkRecords.studentId, owner),
        ),
      )
      .for("update");
    if (!before) return missing();
    return {
      preview: { ...p, before },
      execute: async () => {
        if (p.action === "workDelete") {
          await deleteWork(p.recordId, before.revision, actor, tx);
          return { recordId: p.recordId, deleted: true };
        }
        const row = await updateWork(
          p.recordId,
          { ...p.record, expectedRevision: before.revision },
          actor,
          tx,
        );
        return { recordId: row.id, revision: row.revision };
      },
    };
  }
  if (p.action === "notificationsRead" || p.action === "notificationsDelete") {
    const rows = await tx
      .select()
      .from(taskNotifications)
      .where(
        and(
          eq(taskNotifications.recipientId, owner),
          inArray(taskNotifications.id, p.ids),
        ),
      )
      .orderBy(asc(taskNotifications.id))
      .for("update");
    if (rows.length !== p.ids.length) return missing();
    if (p.action === "notificationsDelete" && rows.some((r) => !r.readAt))
      reject("仅能删除本人的已读消息。", "NOTIFICATION_UNREAD", 409);
    return {
      preview: { action: p.action, notifications: rows },
      execute: async () => {
        if (p.action === "notificationsDelete")
          return deleteNotifications(p.ids, actor, tx);
        await readNotifications(p.ids, actor, tx);
        return { changed: rows.filter((r) => !r.readAt).length };
      },
    };
  }
  await lockCourseOwner(tx, owner);
  const courseId = p.action === "courseCreate" ? undefined : p.courseId;
  const [before] = courseId
    ? await tx
        .select()
        .from(courses)
        .where(and(eq(courses.id, courseId), eq(courses.studentId, owner)))
        .for("update")
    : [];
  if (courseId && !before) return missing();
  const identity = { studentId: owner, actorUserId: actor.userId };
  if (p.action === "courseDelete") {
    return {
      preview: { ...p, before },
      execute: async () => {
        await removeCourse({ ...identity, courseId: p.courseId }, tx);
        return { courseId: p.courseId, deleted: true };
      },
    };
  }
  const input = p.course;
  const [semester] = await tx
    .select()
    .from(semesters)
    .where(eq(semesters.id, input.semesterId))
    .for("share");
  if (!semester) reject("学期不存在。");
  const slots = await tx
    .select()
    .from(periods)
    .where(eq(periods.semesterId, semester.id))
    .orderBy(asc(periods.periodNo))
    .for("share");
  try {
    await checkCourse(tx, owner, input, courseId);
  } catch (e) {
    courseIssue(e);
  }
  return {
    preview: {
      ...p,
      before,
      semester,
      periods: slots.filter(
        (r) => r.periodNo >= input.startPeriod && r.periodNo <= input.endPeriod,
      ),
    },
    execute: async () => {
      try {
        const row = await saveCourse({ ...identity, input, courseId }, tx);
        return { courseId: row.id };
      } catch (e) {
        return courseIssue(e);
      }
    },
  };
}
export function isPersonal(p: Step): p is z.infer<typeof personal> {
  return personal.safeParse(p).success;
}
