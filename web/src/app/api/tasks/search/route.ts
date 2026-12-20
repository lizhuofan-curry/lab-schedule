import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { collabTasks as tasks, taskRounds as rounds, students } from "@/db/schema";
import { memberFor, readQuery, taskError } from "@/lib/task-http";

const query = z.object({
  keyword: z.string().trim().min(1).max(100).optional(),
  publisher: z.string().trim().min(1).max(50).optional(),
  status: z.enum(["active", "completed", "cancelled"]).optional(),
  start: z.iso.date().optional(),
  end: z.iso.date().optional(),
  before: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().positive()).optional(),
}).strict().refine(q => !q.start || !q.end || q.start <= q.end);

// Do not use listTasks here. It reconciles rosters and can change task state.
export async function GET(request: Request) {
  try {
    await memberFor(request);
    const q = readQuery(request, query);
    const start = (day: string) => new Date(day + "T00:00:00+08:00").getTime();
    const rows = await db.transaction(tx => tx.select({
      id: tasks.id, title: rounds.title, publisher: students.name, status: tasks.status,
      roundId: rounds.id, roundNumber: rounds.number, deadline: rounds.deadline,
      createdAt: tasks.createdAt,
    }).from(tasks)
      .innerJoin(rounds, and(eq(tasks.id, rounds.taskId), eq(tasks.currentRound, rounds.number)))
      .innerJoin(students, eq(tasks.publisherId, students.id))
      .where(and(
        q.keyword ? sql`(strpos(lower(${rounds.title}),lower(${q.keyword}))>0 or strpos(lower(${rounds.description}),lower(${q.keyword}))>0)` : undefined,
        q.publisher ? sql`strpos(lower(${students.name}),lower(${q.publisher}))>0` : undefined,
        q.status ? eq(tasks.status, q.status) : undefined,
        q.start ? gte(tasks.createdAt, new Date(start(q.start))) : undefined,
        q.end ? lt(tasks.createdAt, new Date(start(q.end) + 86400000)) : undefined,
        q.before ? lt(tasks.id, q.before) : undefined,
      )).orderBy(desc(tasks.id)).limit(21), { accessMode: "read only" });
    return Response.json({ data: { tasks: rows.slice(0, 20), nextBefore: rows.length > 20 ? rows[19].id : null } },
      { headers: { "cache-control":"private, no-store" } });
  } catch (error) {
    return taskError(error);
  }
}
