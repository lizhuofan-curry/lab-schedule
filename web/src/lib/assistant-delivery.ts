import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assistantActionDrafts, collabTasks as tasks, taskParticipants as people,
  taskRounds as rounds, taskSubmissions as submissions, taskFiles,
} from "@/db/schema";
import { type ActionEdits, actionCardFromRow, DRAFT_TTL_MS } from "./assistant-actions";
import type { AssistantReply, ActionDraftField, ActionDraftKind } from "./assistant-card-types";
import { plan as planTask, state, reject } from "./mcp-planning";
import { lockTaskGraph, type TaskTx } from "./task-lock";
import { commandTask, TaskError, validActor } from "./task-service";
import { taskStatusLabels, submissionStatusLabels } from "./task-rules";
import type { CurrentMember } from "./server-auth";
import { dateKeys } from "./assistant-plan";
import { shanghaiDate } from "./assistant";

export type DeliveryPayload = {
  taskId: number; roundId: number; revision: number; submissionId?: number;
  fields: ActionDraftField[]; summary: string; version: number;
};
const field = (label: string, value: string) => ({ label, value });
const cut = (s: string, limit = 1200) => s.length > limit ? s.slice(0, limit) + "…（原文见任务详情）" : s;
const num = (s?: string) => s && /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : undefined;
const preview = (taskId: number, submissionId?: number) =>
  "查看任务 #" + taskId + (submissionId ? " 成果 #" + submissionId : " 的成果");
const unavailable = "没有可核对的当前成果，请确认任务编号、轮次和本人分工。";

// Only exact, current-turn commands can request a preview. Questions, discussion
// of a rejection and role changes cannot pick a submission on the member's behalf.
function operation(q: string) {
  const m = q.match(/^(?:请|帮我|请帮我)?(?:准备)?(提交|重交|重新提交|通过|退回)(?:成果)?\s*任务\s*#(\d+)(?:\s*成果\s*#(\d+))?(?:[：:]([\s\S]+))?$/);
  if (!m || !num(m[2])) return;
  const review = ["通过", "退回"].includes(m[1]);
  if (review !== !!m[3] || (review && !num(m[3])) || (m[1] === "通过" && m[4])) return;
  const kind = !review ? "submit_result" : m[1] === "通过" ? "approve_result" : "return_result";
  return { kind, taskId: Number(m[2]), submissionId: num(m[3]), summary: m[4]?.trim() ?? "" } as const;
}

async function findTasks(tx: TaskTx, actor: CurrentMember, q: string, id?: number) {
  const title = q.match(/[「『“"《]([^」』”"》]+)[」』”"》]/)?.[1];
  const day = q.match(/昨天|昨日|今天|今日/);
  const when = day && dateKeys(day[0], shanghaiDate(new Date(), false))[0];
  const mine = eq(people.studentId, actor.studentId);
  const owner = eq(tasks.publisherId, actor.studentId);
  const scope = /我.*(?:提交|重交|退回|打回)/.test(q) ? mine : /待验收|我发布/.test(q) ? owner : or(mine,owner);
  const byStatus = /被退回|被打回|退回原因|退回意见|被驳回/.test(q) ? "returned" :
    /待验收/.test(q) ? "pending" : null;
  return tx.select({ id: tasks.id, title: rounds.title })
    .from(tasks).innerJoin(rounds, and(eq(rounds.taskId, tasks.id), eq(rounds.number, tasks.currentRound)))
    .leftJoin(people, and(eq(people.roundId, rounds.id), mine, eq(people.active, true)))
    .where(and(scope, id ? eq(tasks.id, id) : undefined, title && !id ? eq(rounds.title,title) : undefined,
      !id && (byStatus || when) ? sql`exists (
        select 1 from task_submissions s where s.round_id = ${rounds.id}
        and (${tasks.publisherId} = ${actor.studentId} or s.subject_key = ${sql`case when ${tasks.delivery}='shared' then 'shared'
          else concat('member:', ${people.studentId}, ':', ${people.generation}) end`})
        and ${byStatus ? sql`s.status = ${byStatus}` : sql`true`}
        and ${when ? sql`(s.created_at at time zone 'Asia/Shanghai')::date = ${when}::date` : sql`true`}
        and not exists (select 1 from task_submissions later where later.round_id=s.round_id
          and later.subject_key=s.subject_key and later.version>s.version)
      )` : undefined))
    .orderBy(desc(tasks.updatedAt), desc(tasks.id)).limit(11);
}

export async function deliveryReply(actor: CurrentMember, q: string, writable: boolean, ephemeral: boolean): Promise<AssistantReply> {
  const command = operation(q);
  if (command && !writable) return { text: "当前只支持查询，未创建草稿。请在任务详情处理。", href: "/tasks", label: "查看任务" };
  const taskId = num(q.match(/任务\s*#(\d+)/)?.[1]);
  const submissionId = num(q.match(/成果\s*#(\d+)/)?.[1]);
  if ((q.includes("#") && !taskId) || (q.match(/任务\s*#/g)?.length ?? 0) > 1)
    return { text: "请一次核对一个任务，例如「查看任务 #12 的成果」。" };
  try {
    return await db.transaction(async (tx): Promise<AssistantReply> => {
      await lockTaskGraph(tx);
      await validActor(tx, actor);
      const rows = await findTasks(tx, actor, q, taskId);
      if (!rows.length) return { text: unavailable };
      if (rows.length > 1) return {
        text: "请指定要核对的任务。可直接回复「查看任务 #编号 的成果」。\n" +
          rows.slice(0,10).map(r => "#" + r.id + " " + r.title).join("\n") +
          (rows.length > 10 ? "\n这里只列最近 10 项。" : ""),
        followUps: rows.slice(0,3).map(r => preview(r.id)),
      };
      const { task, round, actions, latest, own, active } = await state(tx, actor, rows[0].id);
      if (!actions.rosterCurrent) return { text: "执行名单已变化，请打开任务同步后重新核对。", href: "/tasks/" + task.id, label: "核对名单" };
      const publisher = task.publisherId === actor.studentId;
      const submitting = command?.kind === "submit_result";
      const visible = publisher && !submitting ? latest : own ? [own] : [];
      const current = submissionId ? visible.find(r => r.id === submissionId) :
        visible.length === 1 ? visible[0] : undefined;
      if (submissionId && !current) return { text: "成果已更新或无权查看，请重新查询当前版本。", followUps: [preview(task.id)] };
      if (command && (submitting ? !actions.canSubmit :
          !actions.canReview || !current || current.status !== "pending"))
        return {text: "当前身份或成果状态不允许这项操作，请重新核对任务。", followUps: [preview(task.id)]};
      const ref = "#" + task.id + " · 第 " + round.number + " 轮 · " + (task.delivery === "shared" ? "共同交付" : "逐人提交");
      const fields = [field("任务要求", cut(round.description))];
      const person = active.find(m => m.studentId === actor.studentId);
      const personal = round.personalAssignments.find(a => a.studentId === (publisher && current ? current.authorId : actor.studentId));
      if (personal) fields.push(field("个人分工",cut(personal.description)));
      const followUps: string[] = [];
      if (!current && visible.length > 1) {
        for (const row of visible.slice(0,10)) fields.push(field(row.author + " · 成果 #" + row.id,
          "第 " + row.version + " 版 · " + submissionStatusLabels[row.status]));
        followUps.push(...visible.slice(0,3).map(r => preview(task.id,r.id)));
      }
      let suggestion = "";
      if (current) {
        const [v, prev] = await tx.select().from(submissions)
          .where(and(eq(submissions.roundId, round.id), eq(submissions.subjectKey, current.subject)))
          .orderBy(desc(submissions.version)).limit(2);
        if (!v || v.id !== current.id) return { text: unavailable };
        const ids = [...v.fileIds,...(prev?.fileIds ?? [])];
        const files = ids.length ? await tx.select({id:taskFiles.id,name:taskFiles.name}).from(taskFiles)
          .where(and(eq(taskFiles.taskId, task.id), isNull(taskFiles.deletingAt),inArray(taskFiles.id, ids))) : [];
        const names = (list: string[]) => list.map(id => files.find(f => f.id === id)?.name ?? "文件不可用").join("、") || "无";
        fields.push(field("成果 #" + v.id + " · " + v.authorName, "第 " + v.version + " 版 · " + submissionStatusLabels[v.status]),
          field("提交说明", cut(v.body) || "没有文字说明"), field("本版附件", names(v.fileIds)));
        if (v.links.length) fields.push(field("提交链接", cut(v.links.join("\n"))));
        if (prev) {
          fields.push(field("对比第 " + prev.version + " 版", (prev.body === v.body ? "说明未变化" : "上版说明 · " + cut(prev.body,500)) +
            "\n新增附件 · " + names(v.fileIds.filter(id => !prev.fileIds.includes(id))) +
            "\n不再包含 · " + names(prev.fileIds.filter(id => !v.fileIds.includes(id))) +
            "\n链接" + (JSON.stringify(v.links) === JSON.stringify(prev.links) ? "未变化" : "有变化")));
          if (prev.feedback) fields.push(field("上版意见", prev.feedback));
        }
        if (v.feedback) fields.push(field("本版验收意见", v.feedback));
        const feedback = v.status === "returned" ? v.feedback : prev?.feedback;
        if (feedback) {
          const items = feedback.split(/[。；;\n]+/).map(s => s.trim()).filter(Boolean);
          fields.push(field("逐项核对", items.slice(0,8).map((item,i) =>
            (i+1) + ". " + item + (/附件|表格|文件|原始表|统计表/.test(item) && !v.fileIds.length ? "（本版未附文件）" : "（请核实）")).join("\n")));
          suggestion = items.length ? "请补充或说明以下事项的处理结果。\n" + items.join("\n") : "";
        }
        if (writable && actions.canReview && current.status === "pending") {
          const target = "任务 #" + task.id + " 成果 #" + v.id;
          followUps.push("准备通过" + target, "准备退回" + target);
        }
      }
      if (writable && actions.canSubmit && person)
        followUps.push("准备" + (own ? "重交" : "提交") + "任务 #" + task.id);
      if (!command) return {
        text: "已核对「" + round.title + "」当前轮次。", lead: "以下是当前轮次的提交与验收记录。",
        card: { kind: "delivery", title: round.title, subtitle: ref,
          badge: current ? submissionStatusLabels[current.status] : taskStatusLabels[task.status], fields },
        followUps, sourceNote: "依据任务记录和已关联文件清单，未核实附件正文。仅上传文件不算提交。",
        href: "/tasks/" + task.id, label: "查看任务原文",
      };
      const version = submitting ? (own?.version ?? 0) + 1 : current!.version;
      const summary = command.summary || (command.kind === "return_result" ? suggestion : "");
      const op = submitting ? "提交第 " + version + " 版" : command.kind === "return_result" ? "退回修改" : "通过验收";
      fields.unshift(field("任务", round.title + " · " + ref), field("本次操作", op));
      if (submitting) fields.push(field("提交范围", "本次提交不继承上一版附件。"));
      if (command.kind === "approve_result") fields.push(field("请确认", "通过后可能自动完成本轮任务。"));
      if (command.kind !== "approve_result")
        fields.push(field(submitting ? "本次汇报" : "退回原因", summary || "请在确认前填写"));
      const payload: DeliveryPayload = { taskId: task.id, roundId: round.id, revision: task.revision, submissionId, fields, version, summary };
      const [draft] = await tx.insert(assistantActionDrafts).values({
        kind: command.kind, studentId: actor.studentId, status: "pending", payload,
        summary:{ ephemeral, title:round.title }, expiresAt:new Date(Date.now()+DRAFT_TTL_MS),
      }).returning();
      return { text: "请核对「" + round.title + "」的" + op + "草稿。", lead:"这是待确认草稿，尚未执行。",
        card:actionCardFromRow(draft), sourceNote:"本人确认后才执行，15 分钟内有效。" };
    });
  } catch (e) {
    if (e instanceof TaskError) return { text:e.message };
    throw e;
  }
}

export async function executeDelivery(tx: TaskTx, actor: CurrentMember, kind: ActionDraftKind,
  raw: Record<string,unknown>, edits: ActionEdits | undefined, expiresAt: Date) {
  const p = raw as DeliveryPayload;
  const { task, round } = await state(tx, actor, p.taskId);
  if (task.revision !== p.revision || round.id !== p.roundId)
    reject("任务或成果已更新，请取消旧草稿并重新核对。","STALE_SUBMISSION",409);
  const summary = edits?.description ?? p.summary;
  const submitting = kind === "submit_result";
  const action = await planTask(tx, actor, submitting
    ? { action:"submit", taskId:p.taskId, body:summary, fileIds:edits?.fileIds ?? [], links:[] }
    : { action:"review", taskId:p.taskId, submissionId:p.submissionId!, decision:kind === "return_result" ? "return" : "approve", reason:summary },
    randomUUID());
  if (!action.cmd || (action.cmd.action !== "submit" && action.cmd.action !== "review"))
    reject("操作已不可用，请重新核对。");
  if (expiresAt.getTime() <= Date.now()) reject("草稿已过期，请重新准备。","EXPIRED",410);
  await commandTask(p.taskId, action.cmd, actor, tx);
  const fields = p.fields.filter(f => f.label !== "本次汇报" && f.label !== "退回原因");
  if (summary) fields.push(field(submitting ? "本次汇报" : "退回原因", summary));
  if (action.preview.action === "submit" && action.preview.files.length)
    fields.push(field("已提交附件", action.preview.files.map(f => f.name).join("、")));
  return {payload:{...p,summary,fields},result:{
    summary:"任务 #" + p.taskId + " 第 " + p.version + " 版" +
      (submitting ? "已提交，等待验收。" : kind === "return_result" ? "已退回修改。" : "已通过验收。"),
    href:"/tasks/" + p.taskId, label:"查看任务", recordId:p.taskId,
  }};
}
