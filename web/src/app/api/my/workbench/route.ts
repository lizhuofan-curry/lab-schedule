import { sqlClient as sql } from "@/db";
import { memberFor, taskError } from "@/lib/task-http";
import { TaskError } from "@/lib/task-service";

const sections = ["summary", "courses", "todo", "due", "review"];
const pageSize = 20;

export async function GET(request: Request) {
  try {
    const { studentId } = await memberFor(request);
    const query = new URL(request.url).searchParams;
    const section = query.get("section") ?? "summary";
    const offset = Number(query.get("offset") ?? 0);
    if (
      !sections.includes(section) ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new TaskError("INVALID_QUERY", "请重新打开个人工作台。");

    // One read snapshot. Do not call listTasks or taskDetail: both run reconciliation.
    const [data] = await sql`
      with today as (
        select (now() at time zone 'Asia/Shanghai')::date as day
      ), lessons as (
        select c.id, c.name as title, c.location, c.teacher, c.start_period, c.end_period,
          to_char(p.start_time,'HH24:MI') as start, to_char(q.end_time,'HH24:MI') as finish
        from today join semesters s on s.is_current and today.day between s.start_date and s.end_date
          and (today.day-s.start_date)/7 < s.week_count
        join courses c on c.semester_id=s.id and c.student_id=${studentId}
          and c.weekday=extract(isodow from today.day)
          and ((today.day-s.start_date)/7+1)=any(c.weeks)
        left join periods p on p.semester_id=s.id and p.period_no=c.start_period
        left join periods q on q.semester_id=s.id and q.period_no=c.end_period
      ), rounds as (
        select t.id, t.publisher_id, t.delivery, r.id as round_id, r.deadline,r.title
        from collab_tasks t join task_rounds r on r.task_id=t.id and r.number=t.current_round
        where t.status='active' and (t.publisher_id=${studentId} or exists (
          select 1 from task_participants p where p.round_id=r.id and p.active and p.student_id=${studentId}))
      ), subjects as (
        select r.round_id, case when r.delivery='shared' then 'shared'
          else 'member:'||p.student_id||':'||p.generation end as subject,
          bool_or(p.student_id=${studentId}) as mine
        from rounds r left join task_participants p on p.round_id=r.round_id and p.active
        where r.delivery='shared' or p.student_id=${studentId} or r.publisher_id=${studentId}
        group by r.round_id,2
      ), current_items as (
        select r.*,s.mine,v.author_name,v.id as submission_id,v.status
        from subjects s join rounds r using(round_id)
        left join lateral (
          select id,author_name,status from task_submissions
          where round_id=s.round_id and subject_key=s.subject order by version desc limit 1
        ) v on true
      ), items as (
        select *, 'todo' as kind from current_items where mine and (status is null or status='returned')
        union all
        select *, 'review' from current_items where publisher_id=${studentId} and status='pending'
      ), tasks as (
        select *, deadline>now() and deadline<=now()+interval '24 hours' and kind='todo' as due
        from items
      )
      select (select day::text from today) as day,
        (select count(*)::int from lessons) as courses,
        count(*) filter(where kind='todo')::int as todo,
        count(*) filter(where due)::int as due,
        count(*) filter(where kind='review')::int as review,
        case when ${section}::text='summary' then null
        when ${section}::text='courses' then
          (select json_agg(c) from (select * from lessons order by start_period,id
            limit ${pageSize} offset ${offset}) c)
        else (select json_agg(t) from (
          select id,title,round_id,deadline,author_name,submission_id,status,deadline<=now() as late
          from tasks where kind=${section} or (${section}::text='due' and due)
          order by deadline nulls last,id,submission_id limit ${pageSize} offset ${offset}
        ) t) end as rows
      from tasks`;
    return Response.json(
      { data: { ...data, memberId: studentId, rows: data.rows ?? [] } },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (error) {
    return taskError(error);
  }
}
