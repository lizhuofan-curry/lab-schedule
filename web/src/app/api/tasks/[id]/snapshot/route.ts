import { and, asc, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  collabTasks as tasks, taskRounds as rounds, taskParticipants as members,
  taskSubmissions as submissions, taskFiles as files, students,
} from "@/db/schema";
import { memberFor, readQuery, taskError, taskId } from "@/lib/task-http";
import { TaskError } from "@/lib/task-service";

const positive = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().positive());
const querySchema = z.object({ roundId: positive.optional(), before: positive.optional() }).strict();
const pageSize = 3;

// Same member visibility as the task page. Never call taskDetail, sync or reconcile here.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await memberFor(request);
    const id = taskId((await context.params).id);
    const { roundId, before } = readQuery(request, querySchema);
    const data = await db.transaction(async (tx) => {
      const [task] = await tx.select({
        id: tasks.id, publisher: students.name, status: tasks.status,
        currentRound: tasks.currentRound, createdAt: tasks.createdAt,
        kind: tasks.kind, delivery: tasks.delivery,
      }).from(tasks).innerJoin(students, eq(students.id, tasks.publisherId))
        .where(eq(tasks.id, id));
      if (!task) throw new TaskError("TASK_NOT_FOUND", "任务不存在，请核对编号。", 404);

      const index = await tx.select({
        id: rounds.id, number: rounds.number, title: rounds.title, outcome: rounds.outcome,
        createdAt: rounds.createdAt, endedAt: rounds.endedAt,
      }).from(rounds).where(eq(rounds.taskId, id)).orderBy(desc(rounds.number));
      const selected = index.find(r => roundId ? r.id === roundId : r.number === task.currentRound);
      if (!selected) throw new TaskError("ROUND_NOT_FOUND", "任务中没有该轮次。", 404);
      const [round] = await tx.select({
        description: rounds.description, deadline: rounds.deadline, fileIds: rounds.fileIds,
        assignments: rounds.personalAssignments, kind: rounds.kind, delivery: rounds.delivery,
      }).from(rounds).where(eq(rounds.id, selected.id));
      const roster = await tx.select({
        name: members.name, studentId: members.studentId, active: members.active,
        joinedAt: members.joinedAt, removedAt: members.removedAt,
      }).from(members).where(eq(members.roundId, selected.id)).orderBy(asc(members.id));

      // By default include previous rounds, even if the current round has no submissions.
      const rows = await tx.select({
        id: submissions.id, roundId: rounds.id, roundNumber: rounds.number,
        version: submissions.version, authorName: submissions.authorName,
        authorId: submissions.authorId, createdAt: submissions.createdAt,
        body: submissions.body, links: submissions.links, fileIds: submissions.fileIds,
        status: submissions.status, feedback: submissions.feedback,
        reviewer: students.name, reviewedAt: submissions.reviewedAt,
      }).from(submissions).innerJoin(rounds, eq(rounds.id, submissions.roundId))
        .leftJoin(students, eq(students.id, submissions.reviewerId))
        .where(and(eq(rounds.taskId, id), roundId ? eq(rounds.id, roundId) : undefined,
          before ? lt(submissions.id, before) : undefined))
        .orderBy(desc(submissions.id)).limit(pageSize + 1);
      const page = rows.slice(0, pageSize);
      const ids = [...new Set([...round.fileIds, ...page.flatMap(s => s.fileIds)])];
      const metadata = ids.length ? await tx.select({
        id: files.id, name: files.name, size: files.size,
      }).from(files).where(and(eq(files.taskId, id), isNull(files.deletingAt), inArray(files.id, ids))) : [];
      const byId = new Map(metadata.map(f => [f.id, f]));
      const attachments = (refs: string[]) => refs.map(key => byId.get(key) ?? { id: key, unavailable: true });
      return {
        task, rounds: index,
        round: {
          ...selected, description: round.description, deadline: round.deadline,
          kind: round.kind ?? task.kind, delivery: round.delivery ?? task.delivery,
          myAssignment: round.assignments.find(a => a.studentId === actor.studentId)?.description ?? null,
          attachments: attachments(round.fileIds),
        },
        members: roster.map(({ studentId, ...m }) => ({ ...m, mine: studentId === actor.studentId })),
        submissions: page.map(({ authorId, fileIds, ...s }) => ({
          ...s, mine: authorId === actor.studentId, attachments: attachments(fileIds),
        })),
        nextBefore: rows.length > pageSize ? page[page.length - 1].id : null,
      };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    return Response.json({ data }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return taskError(error);
  }
}
