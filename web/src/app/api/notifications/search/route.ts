import { z } from "zod";
import { sqlClient as sql } from "@/db";
import { memberFor, readInput, taskError } from "@/lib/task-http";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const schema = z.strictObject({
  keyword: z.string().trim().max(80).default(""),
  category: z
    .enum(["all", "assignment", "submission", "review", "other"])
    .default("all"),
  unread: z.boolean().default(false),
  grouped: z.boolean().default(false),
  taskId: id.optional(),
  before: id.optional(),
});

// A read-only search. Keep keywords out of access-log URLs.
export async function POST(request: Request) {
  try {
    const actor = await memberFor(request, true);
    const q = await readInput(request, schema);
    const size = 20;
    // Match the existing notification formats; unknown historical text stays in "other".
    const matches = sql`
      select n.id,n.task_id as "taskId",n.round_id as "roundId",n.title,n.message,
        n.read_at as "readAt",n.created_at as "createdAt",s.name as publisher,
        case when n.assignment then 'assignment'
          when n.message ~ '提交了第[0-9]+版成果，请验收。$' then 'submission'
          when n.message='成果已通过验收。' or n.message like '成果被打回：%' then 'review'
          else 'other' end category
      from task_notifications n join collab_tasks t on t.id=n.task_id
      join students s on s.id=t.publisher_id
      where n.recipient_id=${actor.studentId}
        ${q.taskId ? sql`and n.task_id=${q.taskId}` : sql``}
        ${q.unread ? sql`and n.read_at is null` : sql``}
        ${q.keyword ? sql`and strpos(lower(concat_ws(chr(10),n.title,n.message,s.name)),lower(${q.keyword}))>0` : sql``}`;
    const filtered = sql`select * from (${matches}) m ${q.category === "all" ? sql`` : sql`where category=${q.category}`}`;
    // Apply the cursor after grouping so each task occurs on just one page.
    const rows = q.grouped
      ? sql`
      select distinct on ("taskId") id,"taskId",title,"createdAt",publisher,
        (count(*) over(partition by "taskId"))::int as total,
        (count(*) filter(where "readAt" is null) over(partition by "taskId"))::int as unread
      from (${filtered}) f order by "taskId",id desc`
      : filtered;
    const result = await sql`select * from (${rows}) page
      ${q.before ? sql`where id<${q.before}` : sql``} order by id desc limit ${size + 1}`;
    const messages = result
      .slice(0, size)
      .map((r) => ({
        ...r,
        id: Number(r.id),
        taskId: Number(r.taskId),
        ...(q.grouped ? {} : { roundId: Number(r.roundId) }),
      }));
    return Response.json(
      {
        data: {
          messages,
          nextCursor: result.length > size ? messages[size - 1].id : null,
        },
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (error) {
    return taskError(error);
  }
}
