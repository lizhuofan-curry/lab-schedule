import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { collabTasks, groupMembers, groups, students, taskRounds } from "@/db/schema";
import type { CurrentMember } from "./server-auth";
import type { TaskTx } from "./task-lock";
import type { Plan } from "./mcp-business";
import { reject } from "./mcp-planning";
import { courseInputSchema } from "./course-schema";
import { checkedImport, confirmScheduleImport, ScheduleImportError } from "./schedule-import-service";
import * as directory from "./group-service";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const name = z.string().trim().min(1).max(40).transform(n => n.replace(/\s+/g, " "));
const change = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("create"), name }),
  z.strictObject({ operation: z.literal("rename"), groupId: id, name }),
  z.strictObject({ operation: z.enum(["add", "remove", "transfer"]), groupId: id, studentId: id }),
  z.strictObject({ operation: z.literal("delete"), groupId: id }),
]);
export const extendedSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("group"), change }),
  z.strictObject({ action: z.literal("scheduleImport"), courses: z.array(courseInputSchema.strict()).min(1).max(200) }),
]);

const verbs = {create:"创建", rename:"重命名", add:"添加成员", remove:"移除成员", transfer:"转让组长", delete:"解散小组"};

export async function extendedPlan(tx: TaskTx, actor: CurrentMember, p: z.infer<typeof extendedSchema>): Promise<Plan> {
  if (p.action === "scheduleImport") {
    try {
      const data = await checkedImport(tx, actor, p.courses);
      return {
        preview: { action:p.action, notice:"整表替换本学期课程并创建新版本。未列出的课程将被移除。", ...data },
        execute: async () => confirmScheduleImport({ member:actor, source:"text", fileName:"MCP 本人确认导入", imported:p.courses },tx)
      };
    } catch (error) {
      if (error instanceof ScheduleImportError) return reject(error.message);
      throw error;
    }
  }
  const c = p.change;
  const preview = { action:p.action, change:c, operation:verbs[c.operation] };
  async function checkName(value: string, exclude?: number) {
    try {
      await directory.assertUniqueName(value, exclude, tx);
    } catch (error) {
      if (error instanceof directory.GroupServiceError) return reject(error.message, error.code, error.status);
      throw error;
    }
  }
  if (c.operation === "create") {
    await checkName(c.name);
    return { preview, execute:async () => ({groupId:(await directory.createGroup(c.name,actor,tx)).id}) };
  }
  const groupId=c.groupId;
  const [group] = await tx.select().from(groups).where(eq(groups.id,groupId));
  const members = await tx.select({studentId:students.id,name:students.name,role:groupMembers.role,enabled:students.enabled})
    .from(groupMembers).innerJoin(students,eq(groupMembers.studentId,students.id))
    .where(and(eq(groupMembers.groupId,groupId),eq(students.enabled,true))).orderBy(asc(students.id)).for("share");
  if (!group || !members.some(m=>m.role==="leader" && m.studentId===actor.studentId))
    return reject("仅当前组长可以管理该小组。","FORBIDDEN_GROUP_LEADER",403);
  if (c.operation === "rename") await checkName(c.name, groupId);
  let target;
  if ("studentId" in c) {
    [target] = await tx.select({id:students.id,name:students.name,enabled:students.enabled}).from(students)
      .where(eq(students.id,c.studentId)).for("share");
    const exists = members.some(m=>m.studentId===c.studentId);
    if (!target || !target.enabled || c.studentId===actor.studentId ||
        (c.operation==="add" ? exists : !exists)) return reject("请核对成员状态和当前小组名单。");
  }
  const affected = await tx.select({taskId:collabTasks.id,revision:collabTasks.revision,round:taskRounds.number,title:taskRounds.title})
    .from(collabTasks).innerJoin(taskRounds,and(eq(taskRounds.taskId,collabTasks.id),eq(taskRounds.number,collabTasks.currentRound)))
    .where(and(eq(collabTasks.status,"active"),sql`${taskRounds.groupIds} @> jsonb_build_array(${groupId}::bigint)`))
    .orderBy(asc(collabTasks.id));
  return {
    preview:{...preview,group,members,target,affected,notice:"成员变更和解散会联动进行中的任务，可能改变执行权限、进度并发出通知。"},
    execute:async ()=>{
      switch(c.operation) {
        case "rename": await directory.renameGroup(groupId,c.name,actor,tx); break;
        case "add": await directory.addGroupMember(groupId,c.studentId,actor,tx); break;
        case "remove": await directory.removeGroupMember(groupId,c.studentId,actor,tx); break;
        case "transfer": await directory.transferGroupLeader(groupId,c.studentId,actor,tx); break;
        case "delete": await directory.deleteGroup(groupId,actor,tx); break;
      }
      return {groupId, operation:verbs[c.operation]};
    }
  };
}
