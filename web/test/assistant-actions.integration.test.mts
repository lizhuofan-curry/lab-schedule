import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { after, before, test } from "node:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { ActionDraftCard, AssistantCard } from "@/lib/assistant-card-types";

// Never reuse an application database. The test owns only this randomly named DB.
if (!process.env.POSTGRES_PASSWORD) loadEnvFile(".env");
const password = process.env.POSTGRES_PASSWORD;
if (!password) throw new Error("缺少本地 PostgreSQL 测试配置。");
const port = Number(process.env.ASSISTANT_TEST_PGPORT ?? 5433);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const database = "assistant_test_" + randomUUID().replaceAll("-", "");
const admin = postgres({
  host: "127.0.0.1", port, username: "schedule", password,
  database: "postgres", max: 1, prepare: false,
});
const origin = "http://localhost:3017";
process.env.DATABASE_URL = `postgresql://schedule:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`;
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_TRUSTED_ORIGINS = origin;
process.env.BETTER_AUTH_SECRET = randomUUID() + randomUUID();
process.env.AUTH_DISABLE_RATE_LIMIT = "1";
process.env.ASSISTANT_WRITES_ENABLED = "1";
delete process.env.ASSISTANT_ENDPOINT;
delete process.env.ASSISTANT_API_KEY;

const { db, sqlClient: sql } = await import("@/db");
const { auth } = await import("@/lib/auth");
const assistant = await import("@/app/api/assistant/route");
const history = await import("@/app/api/assistant/conversations/[id]/route");
const receipt = await import("@/app/api/assistant/actions/[id]/route");
const confirm = await import("@/app/api/assistant/actions/[id]/confirm/route");
const cancel = await import("@/app/api/assistant/actions/[id]/cancel/route");
const { purgeTemporaryDrafts } = await import("@/lib/assistant-draft-retention");

const task = "给小林布置任务「核对数据」";
const work = "记录一条个人工作进展：正在整理样本";
const mark = "将我的未读通知全部标记为已读";
const context = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
type Member = { id: number; cookie: string; clientIp?: string };
let owner: Member, recipient: Member, other: Member;
let created = false;

function request(user: Member, path: string, body?: string, method = body === undefined ? "GET" : "POST") {
  return new Request(origin + path, {
    method, body, headers: {
      origin, cookie: user.cookie, "content-type": "application/json",
      "x-real-ip": user.clientIp ?? "127.0.0.1",
    },
  });
}
async function register(name: string, username: string): Promise<Member> {
  const response = await auth.handler(request({ id: 0, cookie: "" }, "/api/auth/sign-up/email",
    JSON.stringify({ name, username, email: username + "@members.local", password: randomUUID() })));
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie);
  const [row] = await sql`select id::int from students where student_no = ${username}`;
  return { id: row.id, cookie };
}
before(async () => {
  await admin`create database ${admin(database)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  owner = await register("甲方", "assistant01");
  recipient = await register("小林", "assistant02");
  other = await register("丙方", "assistant03");
});
after(async () => {
  try {
    await sql.end();
    if (created) await admin`drop database ${admin(database)}`;
  } finally {
    await admin.end();
  }
});

type Event = { card?: AssistantCard; conversationId?: number; done?: boolean; error?: string; followUps?: string[] };
async function ask(user: Member, question: string, ephemeral = false) {
  const res = await assistant.POST(request(user, "/api/assistant",
    JSON.stringify({ question, model: false, detail: false, ephemeral })));
  assert.equal(res.status, 200);
  const lines: Event[] = (await res.text()).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(lines.find(line => line.error)?.error, undefined);
  assert.equal(lines.at(-1)?.done, true);
  const conversationId = lines.find(line => line.conversationId)?.conversationId;
  if (ephemeral) assert.equal(conversationId, undefined);
  else assert.ok(conversationId);
  return { conversationId, card: lines.find(line => line.card)?.card, followUps: lines.find(line => line.followUps)?.followUps };
}
async function draft(question: string, user = owner, ephemeral = false) {
  const { conversationId, card } = await ask(user, question, ephemeral);
  assert.ok(card?.kind === "action_draft", question);
  assert.equal(card.status, "pending");
  return { id: card.draftId, conversationId, card };
}
const path = (id: number) => "/api/assistant/actions/" + id;
const execute = (id: number, user = owner, raw = "{}") =>
  confirm.POST(request(user, path(id) + "/confirm", raw), context(id));
const discard = (id: number, user = owner) =>
  cancel.POST(request(user, path(id) + "/cancel", "{}"), context(id));
const read = (id: number, user = owner) =>
  receipt.GET(request(user, path(id)), context(id));
const reopen = (id: number, user = owner) =>
  history.GET(request(user, "/api/assistant/conversations/" + id), context(id));

async function checkState(
  action: Awaited<ReturnType<typeof draft>>, status: ActionDraftCard["status"],
) {
  const res = await read(action.id);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  const { card } = await res.json() as { card: ActionDraftCard };
  assert.equal(card.draftId, action.id);
  assert.equal(card.status, status);
  if (status !== "pending") assert.equal(card.editable, undefined);
  if (action.conversationId) {
    const restored = await reopen(action.conversationId);
    assert.equal(restored.status, 200);
    const { turns } = await restored.json();
    assert.deepEqual(turns[0].reply.card, card);
  }
  return card;
}

const counts = async () => (await sql`
  select (select count(*)::int from collab_tasks) as tasks,
         (select count(*)::int from member_work_records) as work,
         (select count(*)::int from task_notifications) as notices,
         (select count(*)::int from task_notifications where read_at is not null) as reads`)[0];

test("小程序请求只读，即使网页已开启写入也不生成三类草稿，会话仍限本人", async () => {
  const member = { ...await register("移动测试", "mobile01"), clientIp: "192.0.2.21" };
  const before = await counts();
  const askMobile = (question: string, user: Member = member, smart = false) => {
    const req = request(user, "/api/assistant", JSON.stringify({ question, model: false, smart, detail: false }));
    req.headers.set("X-HenuBCI-Assistant-Mode", "read-only");
    return assistant.POST(req);
  };
  for (const cookie of ["", "bci_guest_access=1"]) {
    assert.equal((await askMobile("未读通知", { id: 0, cookie })).status, 401);
  }
  for (const question of [work, task, mark]) {
    const response = await askMobile(question, member, question === task);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /未创建草稿/);
    assert.doesNotMatch(body, /action_draft/);
  }
  assert.equal((await sql`select id from assistant_action_drafts where student_id=${member.id}`).length, 0);
  assert.deepEqual(await counts(), before);
  const answer = await askMobile("我的未读通知");
  assert.equal(answer.status, 200);
  const events: Event[] = (await answer.text()).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.find(event => event.card)?.card?.kind, "notifications");
  const id = events.find(event => event.conversationId)?.conversationId;
  assert.ok(id);
  assert.equal((await reopen(id, member)).status, 200);
  assert.equal((await reopen(id, other)).status, 404);
  const webDraft = await draft(work, member);
  assert.equal((await discard(webDraft.id, member)).status, 200);
});

test("关闭写入时三类操作不能准备，旧草稿不能确认，站内查询仍可用", async () => {
  const prior = await draft(work);
  const before = await counts();
  process.env.ASSISTANT_WRITES_ENABLED = "0";
  try {
    for (const question of [task, work, mark]) {
      assert.notEqual((await ask(owner, question)).card?.kind, "action_draft");
    }
    assert.equal((await ask(owner, "我的未读通知")).card?.kind, "notifications");
    assert.equal((await execute(prior.id)).status, 403);
    assert.deepEqual(await counts(), before);
  } finally {
    process.env.ASSISTANT_WRITES_ENABLED = "1";
  }
  await checkState(prior, "pending");
  assert.equal((await discard(prior.id)).status, 200);
});

test("草稿、回执及对话只允许本人访问，拒绝无效确认内容", async () => {
  const action = await draft(work);
  const before = await counts();
  async function denied(user: Member, status: number) {
    assert.equal((await read(action.id, user)).status, status);
    assert.equal((await reopen(action.conversationId!, user)).status, status);
    assert.equal((await execute(action.id, user)).status, status);
    assert.equal((await discard(action.id, user)).status, status);
  }
  await denied(recipient, 404);
  for (const cookie of ["", "bci_guest_access=1"]) await denied({ id: 0, cookie }, 401);
  await sql`update students set enabled=false where id=${owner.id}`;
  try {
    await denied(owner, 401);
  } finally {
    await sql`update students set enabled=true where id=${owner.id}`;
  }
  for (const raw of ["", "{", "null", "[]", '{"edits":{"title":" "}}', '{"studentId":2}']) {
    assert.equal((await execute(action.id, owner, raw)).status, 400);
  }
  await checkState(action, "pending");
  assert.equal((await discard(action.id)).status, 200);
  assert.equal((await discard(action.id)).status, 200);
  assert.equal((await execute(action.id)).status, 409);
  await checkState(action, "cancelled");
  assert.deepEqual(await counts(), before);
});

test("并发确认同一任务仅发布一次，丢失响应后可从回执和历史恢复", async () => {
  const prior = await counts();
  const action = await draft(task);
  const body = JSON.stringify({ edits: { title: "调整后的标题", description: "核对最新数据" } });
  const responses = await Promise.all([execute(action.id, owner, body), execute(action.id, owner, body)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  // Deliberately ignore both response bodies and recover through independent GETs.
  const card = await checkState(action, "confirmed");
  assert.ok(card.result?.recordId);
  assert.match(card.result.summary, /调整后的标题/);
  assert.equal((await read(action.id, recipient)).status, 404);
  assert.equal((await execute(action.id)).status, 409);
  assert.equal((await discard(action.id)).status, 409);
  assert.equal((await counts()).tasks, prior.tasks + 1);
  const participants = await sql`
    select p.student_id::int, r.title from task_participants p
    join task_rounds r on r.id=p.round_id where r.task_id=${card.result.recordId}`;
  assert.deepEqual([...participants], [{ student_id: recipient.id, title: "调整后的标题" }]);
  const [notice] = await sql`select count(*)::int as n from task_notifications
    where task_id=${card.result.recordId} and assignment`;
  assert.equal(notice.n, 1);
});

test("确认与取消竞争，以实际提交结果为准且工作记录最多一条", async () => {
  const prior = await counts();
  const action = await draft(work);
  const [ok, no] = await Promise.all([execute(action.id), discard(action.id)]);
  assert.deepEqual([ok.status, no.status].sort(), [200, 409]);
  const confirmed = ok.status === 200;
  await checkState(action, confirmed ? "confirmed" : "cancelled");
  assert.equal((await execute(action.id)).status, 409);
  assert.equal((await counts()).work, prior.work + Number(confirmed));
});

test("过期草稿重新打开时不可编辑，确认与取消均不能产生业务变更", async () => {
  const prior = await counts();
  const action = await draft(work);
  await sql`update assistant_action_drafts set expires_at=now() - interval '1 minute' where id=${action.id}`;
  await checkState(action, "expired");
  assert.equal((await execute(action.id)).status, 410);
  assert.equal((await discard(action.id)).status, 410);
  await checkState(action, "expired");
  assert.deepEqual(await counts(), prior);
});

test("小组换人即使人数不变也须重新核对，停用接收人不能误发", async () => {
  const prior = await counts();
  const [group] = await sql`insert into groups(name,created_by_student_id)
    values('视觉算法组', ${owner.id}) returning id`;
  await sql`insert into group_members(group_id,student_id,role) values
    (${group.id},${owner.id},'leader'),(${group.id},${recipient.id},'member')`;
  const assigned = await draft("给视觉算法组布置任务「核对数据」");
  await sql`update group_members set student_id=${other.id}
    where group_id=${group.id} and student_id=${recipient.id}`;
  assert.equal((await execute(assigned.id)).status, 409);
  const direct = await draft(task);
  await sql`update students set enabled=false where id=${recipient.id}`;
  try {
    assert.equal((await execute(direct.id)).status, 409);
  } finally {
    await sql`update students set enabled=true where id=${recipient.id}`;
  }
  assert.deepEqual(await counts(), prior);
});

test("批量已读覆盖 0/1/50/51 条，草稿生成后的消息及他人通知保持未读", async () => {
  const user = await register("通知测试", "assistant04");
  const [round] = await sql`
    with created as (
      insert into collab_tasks (publisher_id, kind, delivery)
      values (${owner.id},'assigned','individual') returning id
    )
    insert into task_rounds (task_id,number,title,description)
    select id, 1, '模拟任务', '用于通知范围测试' from created returning task_id, id`;
  const add = (id: number, n: number) => sql`
    insert into task_notifications (recipient_id,task_id,round_id,title,message,created_at)
    select ${id}, ${round.task_id}, ${round.id}, '提醒', '样例', now()-i*interval '1 minute'
    from generate_series(1,${n}::int) as t(i) returning id`;
  const unread = async (id: number) => (await sql`
    select id from task_notifications where round_id=${round.id}
    and recipient_id=${id} and read_at is null order by id`).map(row => row.id);

  const [foreign] = await add(recipient.id, 1);
  assert.notEqual((await ask(user, mark)).card?.kind, "action_draft");
  for (const size of [1, 50, 51]) {
    const seeded = await add(user.id, size);
    const action = await draft(mark, user);
    assert.equal(action.card.actionKind, "mark_notifications_read");
    const later = size === 51 ? await add(user.id, 1) : [];
    const res = await execute(action.id, user);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.affectedCount, Math.min(size, 50));
    assert.equal((await execute(action.id, user)).status, 409);
    assert.deepEqual(await unread(user.id), [...seeded.slice(50), ...later].map(row => row.id));
    assert.deepEqual(await unread(recipient.id), [foreign.id]);
  }
});

test("临时对话不保留消息，清理过期草稿不影响业务记录或普通对话", async () => {
  const normal = await draft(work);
  const historyCounts = async () => (await sql`
    select (select count(*) from assistant_conversations) as conversations,
           (select count(*) from assistant_messages) as messages`)[0];
  const before = await historyCounts();
  const ephemeral = await draft(work, other, true);
  const pending = await draft(work, other, true);
  const res = await execute(ephemeral.id, other, JSON.stringify({
    edits: { title: "只保留正式工作记录", status: "completed" },
  }));
  assert.equal(res.status, 200);
  const { result } = await res.json();
  assert.ok(result.recordId);
  assert.deepEqual(await historyCounts(), before);
  assert.equal((await read(ephemeral.id, other)).status, 200);
  await sql`update assistant_action_drafts set expires_at=now()-interval '1 minute'
    where id in (${ephemeral.id}, ${normal.id})`;
  assert.equal(await purgeTemporaryDrafts(), 1);
  assert.equal((await read(ephemeral.id, other)).status, 404);
  assert.equal((await read(pending.id, other)).status, 200);
  await checkState(normal, "expired");
  const [record] = await sql`select title, status from member_work_records
    where id=${result.recordId} and student_id=${other.id}`;
  assert.deepEqual(record, { title: "只保留正式工作记录", status: "completed" });
});

test("删除会话不会删除已经提交的工作记录", async () => {
  const action = await draft(work);
  const res = await execute(action.id);
  assert.equal(res.status, 200);
  const { result } = await res.json();
  const id = action.conversationId!;
  const deleted = await history.DELETE(
    request(owner, "/api/assistant/conversations/" + id, undefined, "DELETE"), context(id));
  assert.equal(deleted.status, 200);
  assert.equal((await reopen(id)).status, 404);
  const rows = await sql`select id from member_work_records where id=${result.recordId}`;
  assert.equal(rows.length, 1);
});

// A second synthetic client shares one test address across these scenarios.
const clientIp = "192.0.2.15";

test("重名、找不到成员、否定句和单条通知查询不落草稿，标题中的人名不扩大指派", async () => {
  const first = await register("陈晨", "assistant05");
  const second = await register("陈晨", "assistant06");
  const sender = { ...other, clientIp };
  const action = await draft("给小林布置一个明天截止的任务「整理陈晨的笔记」", sender);
  for (const edits of [{ deadlineDate: "2027-02-29" }, { status: "completed" }]) {
    assert.equal((await execute(action.id, sender, JSON.stringify({ edits }))).status, 400);
  }
  const confirmed = await execute(action.id, sender);
  assert.equal(confirmed.status, 200);
  const { result } = await confirmed.json();
  const people = await sql`select p.student_id::int from task_participants p
    join task_rounds r on r.id=p.round_id where r.task_id=${result.recordId}`;
  assert.deepEqual([...people], [{ student_id: recipient.id }]);
  const notices = await sql`select recipient_id::int from task_notifications
    where task_id=${result.recordId} and assignment and read_at is null`;
  assert.deepEqual([...notices], [{ recipient_id: recipient.id }]);

  const user = { ...recipient, clientIp };
  const before = await counts();
  const countDrafts = async () => (await sql`select count(*)::int as n from assistant_action_drafts`)[0].n;
  const initial = await countDrafts();
  const ambiguous = await ask(user, "给陈晨布置任务「整理周报」");
  assert.equal(ambiguous.card, undefined);
  assert.deepEqual(ambiguous.followUps, [first, second].map(m => `给陈晨#${m.id}布置任务「整理周报」`));
  for (const question of [
    "给小王布置任务「完成报告」", "给小林布置一个 2 月 30 日截止的任务",
    "先别把未读通知全部标为已读", "这条通知标记为已读了吗？",
  ]) assert.notEqual((await ask(user, question)).card?.kind, "action_draft", question);
  assert.equal(await countDrafts(), initial);
  assert.deepEqual(await counts(), before);
});

test("本周待交按北京时间周一零点至下周一零点筛选，仅包含本人执行的任务", async () => {
  const user = { ...await register("周次测试", "assistant07"), clientIp };
  for (const [title, seconds, member] of [
    ["上周", -1, user], ["周一", 0, user], ["周日", 604799, user],
    ["下周", 604800, user], ["无截止", null, user], ["他人", 1, other],
  ] as const) {
    await sql`with task as (
      insert into collab_tasks (publisher_id, kind, delivery)
      values (${owner.id},'assigned','individual') returning id
    ), round as (
      insert into task_rounds (task_id,number,title,description,deadline)
      select id, 1, ${title}, '日期边界',
        date_trunc('week', now(), 'Asia/Shanghai') + ${seconds}::int * interval '1 second'
      from task returning id
    ) insert into task_participants (round_id,student_id,name)
      select id,${member.id},'模拟执行者' from round`;
  }
  const { card } = await ask(user, "这周有哪些任务要提交？");
  assert.ok(card?.kind === "tasks");
  assert.deepEqual(card.items.map(item => item.title), ["周一", "周日"]);
});

test("两组互换成员后即使总名单不变也需重新确认，新草稿能正常发布", async () => {
  const user = { ...other, clientIp };
  const [a, b] = await sql`insert into groups(name,created_by_student_id)
    values('甲组', ${user.id}), ('乙组', ${user.id}) returning id`;
  await sql`insert into group_members(group_id,student_id,role) values
    (${a.id},${owner.id},'leader'), (${b.id},${recipient.id},'leader')`;
  const question = "给甲组、乙组布置任务「核对分工」";
  const stale = await draft(question, user);
  const before = await counts();
  await sql`update group_members set student_id=case when group_id=${a.id}
    then ${recipient.id}::bigint else ${owner.id}::bigint end where group_id in (${a.id},${b.id})`;
  assert.equal((await execute(stale.id, user)).status, 409);
  assert.equal((await (await read(stale.id, user)).json()).card.status, "cancelled");
  assert.deepEqual(await counts(), before);
  const fresh = await draft(question, user);
  assert.equal((await execute(fresh.id, user)).status, 200);
  assert.equal((await counts()).tasks, before.tasks + 1);
});

test("确认等待行锁期间草稿失效，取得锁后不再创建工作记录", async () => {
  const user = { ...await register("锁等待测试", "assistant08"), clientIp:"192.0.2.18" };
  const action = await draft(work, user);
  const before = await counts();
  let result!: Promise<Response>;
  await sql.begin(async tx => {
    await tx`select id from assistant_action_drafts where id=${action.id} for update`;
    result = execute(action.id, user);
    for (let i=0; i<150; i++) {
      const [row] = await tx`select exists (
        select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock'
      ) as waiting`;
      if (row.waiting) {
        await tx`update assistant_action_drafts set expires_at=now()-interval '1 second' where id=${action.id}`;
        return;
      }
      await tx`select pg_stat_clear_snapshot(),pg_sleep(0.02)`;
    }
    assert.fail("未观察到确认请求等待草稿行锁");
  });
  assert.equal((await result).status,410);
  assert.deepEqual(await counts(),before);
});

test("模拟模型计量与降级，智能查询失效时回到站内，失败流不写历史", async t => {
  const user = { ...await register("模型测试", "assistant09"), clientIp:"192.0.2.19" };
  const config = {
    ASSISTANT_ENDPOINT: "https://model.invalid/chat/completions",
    ASSISTANT_API_KEY: "synthetic", ASSISTANT_MODEL:"synthetic",
    ASSISTANT_GLOBAL_DAILY_CALLS:"2", ASSISTANT_MODEL_ALLOWLIST:String(user.id),
  };
  const original = Object.keys(config).map(k => [k,process.env[k]] as const);
  Object.assign(process.env, config);
  t.after(() => {
    for (const [k, v] of original) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, config.ASSISTANT_ENDPOINT);
    const { stream } = JSON.parse(String(init.body));
    if (!stream) return Response.json({choices:[], usage:{total_tokens:13, prompt_tokens:10,
      completion_tokens:3, prompt_cache_hit_tokens:6, prompt_cache_miss_tokens:4}});
    const lines = [
      {choices:[{delta:{content:"片段"}}], usage:{total_tokens:4}},
      {choices:[], usage:{total_tokens:11, prompt_tokens:7, completion_tokens:4,
        prompt_tokens_details:{cached_tokens:2}}},
    ].map(chunk => "data: " + JSON.stringify(chunk) + "\n").join("");
    return new Response(lines,{headers:{"content-type":"text/event-stream"}});
  });
  const run = async (question: string, model=false) => {
    const res = await assistant.POST(request(user,"/api/assistant",
      JSON.stringify({question,model,smart:!model,detail:false})));
    return {status:res.status, text:await res.text()};
  };
  const local = await run("先别把未读通知全部标为已读");
  assert.doesNotMatch(local.text,/action_draft/);
  assert.equal(calls,0);
  const smart = await run("我有哪些未读通知？");
  assert.match(smart.text,/已改用站内查询/);
  assert.match(smart.text,/notifications/);
  const failed = await run("模拟通用问答",true);
  assert.match(failed.text,/中断/);
  assert.doesNotMatch(failed.text,/conversationId/);
  assert.equal((await run("通用问答",true)).status,429);
  const fallback = await run("我有哪些未读通知？");
  assert.match(fallback.text,/额度已用完/);
  assert.match(fallback.text,/notifications/);
  assert.equal(calls,2);
  const [row] = await sql`select model_calls, total_tokens from assistant_daily_usage where student_id=${user.id}`;
  assert.deepEqual({...row},{model_calls:2,total_tokens:24});
  const failedHistory = await sql`select id from assistant_messages where student_id=${user.id} and model`;
  assert.equal(failedHistory.length,0);
  const entries = await sql`select * from assistant_model_calls where student_id=${user.id} order by id`;
  assert.deepEqual(entries.map(r => [r.purpose, r.outcome, r.total_tokens, r.http_status]), [
    ["selector","fallback",13,200], ["chat","truncated",11,200],
  ]);
  assert.ok(entries.every(r => r.duration_ms >= 0 && r.model === "synthetic"));
  assert.deepEqual(entries.map(r => [r.prompt_tokens, r.completion_tokens, r.cached_tokens]), [
    [10,3,6], [7,4,2],
  ]);
  assert.doesNotMatch(JSON.stringify(entries), /模拟通用问答|片段|未读通知|model.invalid|Bearer/);
});

test("同一成员在处理请求时被限流的第二次请求不占用数据库模型额度", async t => {
  const user = { ...await register("限流测试", "assistant10"), clientIp:"192.0.2.20" };
  const cfg = {
    ASSISTANT_ENDPOINT: "https://model.invalid/chat/completions",
    ASSISTANT_API_KEY: "synthetic", ASSISTANT_MODEL: "synthetic",
    ASSISTANT_GLOBAL_DAILY_CALLS:"100", ASSISTANT_MODEL_ALLOWLIST:String(user.id),
  };
  const initial = Object.keys(cfg).map(k => [k,process.env[k]] as const);
  Object.assign(process.env,cfg);
  t.after(() => {
    for (const [k, v] of initial) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    started.resolve();
    await pending.promise;
    return new Response('data: {"choices":[{"delta":{"content":"合成回答"},"finish_reason":"stop"}],"usage":{"total_tokens":7}}\n\ndata: [DONE]\n\n',
      {headers:{"content-type":"text/event-stream"}});
  });
  const run = () => assistant.POST(request(user,"/api/assistant", JSON.stringify({
    question:"模拟通用问答",model:true,smart:false,detail:false,ephemeral:true
  })));
  const first = await run();
  assert.equal(first.status, 200);
  try {
    await started.promise;
    const blocked = await run();
    assert.equal(blocked.status,429);
    assert.match(await blocked.text(),/正在处理/);
  } finally {
    pending.resolve();
  }
  assert.match(await first.text(),/"done":true/);
  assert.equal(calls,1);
  const [row] = await sql`select model_calls, total_tokens from assistant_daily_usage where student_id=${user.id}`;
  assert.deepEqual({...row},{model_calls:1,total_tokens:7});
  const callsLogged = await sql`select * from assistant_model_calls where student_id=${user.id}`;
  assert.equal(callsLogged.length,1);
  assert.equal(callsLogged[0].outcome,"ok");
  assert.equal(callsLogged[0].total_tokens,7);
  assert.equal(callsLogged[0].prompt_tokens,null);
  assert.doesNotMatch(JSON.stringify(callsLogged), /模拟通用问答|合成回答|model.invalid/);
});

test("跨年并发预留全站最后一次额度，延迟返回的令牌归入原请求日", async () => {
  const { reserveDailyModelQuota, addDailyModelTokens, getDailyUsage } =
    await import("@/lib/assistant-store");
  const before = new Date("2031-12-31T23:59:59.999+08:00");
  const after = new Date("2032-01-01T00:00:00.000+08:00");
  const limits = { ASSISTANT_GLOBAL_DAILY_CALLS: "1" };
  const members = [owner.id, recipient.id];
  const reservations = await Promise.all(members.map(id => reserveDailyModelQuota(id, before, limits)));
  assert.equal(reservations.filter(item => item.ok).length, 1);
  assert.equal(reservations.find(item => !item.ok)?.reason, "global");
  const id = members[reservations.findIndex(item => item.ok)];
  assert.ok((await reserveDailyModelQuota(id, after, limits)).ok);
  await addDailyModelTokens(id, 17, after);
  await addDailyModelTokens(id, 42, before);
  const yesterday = await getDailyUsage(id, before);
  const today = await getDailyUsage(id, after);
  assert.deepEqual([yesterday.calls,yesterday.tokens,today.calls,today.tokens], [1,42,1,17]);
});
