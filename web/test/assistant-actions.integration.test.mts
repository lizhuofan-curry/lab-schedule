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
  const readOnly = request(member,"/api/assistant",JSON.stringify({
    question:task,taskChat:{compose:true},model:true,detail:false,
  }));
  readOnly.headers.set("X-HenuBCI-Assistant-Mode","read-only");
  const refused = await assistant.POST(readOnly);
  assert.equal(refused.status,200);
  assert.match(await refused.text(),/当前入口只支持查询/);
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

async function trialMembers(prefix: string, sharedNetwork: boolean) {
  const members: Member[] = [];
  for (let i = 0; i < 5; i++) {
    const member = await register(prefix + "成员" + i, prefix + "00" + i);
    members.push({ ...member, clientIp: "192.0.2." + (sharedNetwork ? 100 : 101 + i) });
  }
  return members;
}

test("五位模拟成员并行查课、找组会时间、修改确认与取消，回执和历史互相隔离", async () => {
  const members = await trialMembers("trial", false);
  const [term] = await sql`insert into semesters (name,start_date,end_date,week_count,is_current)
    select '模拟学期', d, d+125,18,true from
    (select date_trunc('week', now() at time zone 'Asia/Shanghai')::date as d) t returning id`;
  await sql`insert into periods(semester_id,period_no,name,start_time,end_time)
    values(${term.id},1,'第一节','08:00','08:45'),(${term.id},2,'第二节','09:00','09:45'),
    (${term.id},3,'第三节','10:00','10:45')`;
  const [group] = await sql`insert into groups(name,created_by_student_id)
    values('模拟协作组', ${members[0].id}) returning id`;
  for (const [i, member] of members.entries()) {
    await sql`insert into group_members(group_id,student_id,role)
      values(${group.id}, ${member.id}, ${i ? "member" : "leader"})`;
    const period = 1 + (i % 2);
    await sql`insert into courses(student_id,semester_id,name,weekday,start_period,end_period,weeks)
      values(${member.id}, ${term.id}, ${"模拟课程" + i},
      extract(isodow from now() at time zone 'Asia/Shanghai'),${period},${period},ARRAY[1]::smallint[])`;
  }
  await Promise.all(members.map(async (user, i) => {
    const { card } = await ask(user, "今天我有哪些课？");
    assert.ok(card?.kind === "schedule");
    assert.deepEqual(card.days.flatMap(day => day.courses.map(course => course.name)), ["模拟课程" + i]);
    const { card: free } = await ask(user, "模拟协作组今天共同空闲");
    assert.ok(free?.kind === "availability");
    assert.equal(free.memberCount, 5);
    assert.deepEqual(free.days.flatMap(day => day.slots.map(slot => slot.startTime)), ["10:00"]);
  }));
  const before = await counts();
  const actions = await Promise.all(members.map((user, i) => draft(work + i, user)));
  assert.equal(new Set(actions.map(a => a.id)).size, members.length);
  await Promise.all(actions.map(async (action, i) => {
    const foreign = members[(i + 1) % members.length];
    const denied = await Promise.all([
      read(action.id, foreign), reopen(action.conversationId!, foreign),
      execute(action.id, foreign), discard(action.id, foreign),
    ]);
    assert.deepEqual(denied.map(r => r.status), [404, 404, 404, 404]);
  }));
  assert.deepEqual(await counts(), before);
  await Promise.all(members.map(async (user, i) => {
    const action = actions[i];
    const raw = JSON.stringify({ edits: { title: "模拟进展" + i, description: "核对结果" + i } });
    const result = await Promise.all([execute(action.id, user, raw), execute(action.id, user, raw)]);
    assert.deepEqual(result.map(r => r.status).sort(), [200, 409]);
    const receipt = await read(action.id, user);
    assert.equal(receipt.status, 200);
    const { card } = await receipt.json();
    assert.equal(card.status, "confirmed");
    const history = await reopen(action.conversationId!, user);
    assert.equal(history.status, 200);
    assert.deepEqual((await history.json()).turns[0].reply.card, card);

    const unwanted = await draft("记录一条个人工作进展：待取消" + i, user);
    assert.equal((await discard(unwanted.id, user)).status, 200);
    assert.equal((await execute(unwanted.id, user)).status, 409);
    const archived = await reopen(unwanted.conversationId!, user);
    assert.equal((await archived.json()).turns[0].reply.card.status, "cancelled");
    const rows = await sql`select title,description from member_work_records where student_id=${user.id}`;
    assert.deepEqual(rows.map(r => [r.title, r.description]), [["模拟进展" + i, "核对结果" + i]]);
  }));
  assert.deepEqual(await counts(), { ...before, work: before.work + 5 });
});

test("五位模拟成员共享出口，三个在途请求占满后其余请求不扣费，释放后均可重试", async t => {
  const members = await trialMembers("shared", true);
  const cfg = {
    ASSISTANT_ENDPOINT: "https://model.invalid/chat/completions",
    ASSISTANT_API_KEY: "synthetic", ASSISTANT_MODEL: "synthetic",
    ASSISTANT_GLOBAL_DAILY_CALLS: "100",
    ASSISTANT_MODEL_ALLOWLIST: members.map(m => m.id).join(","),
  };
  const initial = Object.keys(cfg).map(k => [k, process.env[k]] as const);
  Object.assign(process.env, cfg);
  t.after(() => {
    for (const [k, v] of initial) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const marker = /SIM_[0-4]/.exec(String(init.body))?.[0];
    assert.ok(marker);
    attempts++;
    await release.promise;
    const data = { choices: [{delta: {content: marker}, finish_reason: "stop"}], usage: {total_tokens: 7} };
    return new Response("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } });
  });
  const run = (user: Member, i: number) => assistant.POST(request(user, "/api/assistant", JSON.stringify({
    question: "模拟通用问答 SIM_" + i, model: true, smart: false, detail: false, ephemeral: true,
  })));
  const responses: Response[] = [];
  try {
    responses.push(...await Promise.all(members.map(run)));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 200, 200, 429, 429]);
    for (const [i, res] of responses.entries()) {
      if (res.status !== 429) continue;
      assert.match(await res.text(), /网络并发请求过多/);
      const usage = await sql`select * from assistant_daily_usage where student_id=${members[i].id}`;
      assert.equal(usage.length, 0);
    }
  } finally {
    release.resolve();
  }
  async function checkAnswer(res: Response, i: number) {
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /"done":true/);
    assert.deepEqual([...new Set(text.match(/SIM_\d/g))], ["SIM_" + i]);
  }
  await Promise.all(responses.map((r, i) => r.ok ? checkAnswer(r, i) : null));
  // The streaming response can be returned before its model request has started.
  assert.equal(attempts, 3);
  await Promise.all(responses.map(async (r, i) => {
    if (!r.ok) await checkAnswer(await run(members[i], i), i);
  }));
  assert.equal(attempts, 5);
  for (const user of members) {
    const usage = await sql`select model_calls,total_tokens from assistant_daily_usage where student_id=${user.id}`;
    assert.deepEqual(usage.map(r => [r.model_calls, r.total_tokens]), [[1, 7]]);
    const logs = await sql`select * from assistant_model_calls where student_id=${user.id}`;
    assert.deepEqual(logs.map(r => [r.outcome, r.total_tokens]), [["ok", 7]]);
    assert.doesNotMatch(JSON.stringify(logs), /SIM_|模拟通用问答|model.invalid/);
    assert.equal((await sql`select id from assistant_messages where student_id=${user.id}`).length, 0);
  }
});

test("通用问答、智能选工具和小程序都能准备任务，站内交付、退回、重交、验收只执行一次", async t => {
  const lead = await register("发布同学", "flow1601");
  const runner = await register("交付同学", "flow1602");
  const outsider = await register("隔离同学", "flow1603");
  const ip = () => "10.7.0." + (++seq);
  let seq = 0;
  async function post(who:Member, question:string, options:Record<string,unknown> = {}) {
    who.clientIp = ip();
    const req = request(who, "/api/assistant", JSON.stringify({question, detail:false, model:true, ...options}));
    req.headers.set("X-HenuBCI-Assistant-Mode", "task-confirm-v1");
    const res = await assistant.POST(req);
    const text = await res.text();
    assert.equal(res.status,200,text);
    assert.equal(res.headers.get("x-henubci-response-mode"),"local", text);
    const lines = text.trim().split("\n").map(l=>JSON.parse(l));
    assert.ok(!lines.some(l=>l.error),text);
    return { text, card: lines.find(l=>l.card)?.card, prompts: lines.find(l=>l.followUps)?.followUps ?? [] };
  }
  const count = async () => (await sql`select count(*)::int as n from collab_tasks where publisher_id=${lead.id}`)[0].n;
  const vague = await post(lead,"帮我布置和发布任务");
  assert.equal(vague.card, undefined);
  assert.ok(vague.prompts.includes("填写任务信息"));
  const typed = await post(lead, "帮我给交付同学发布任务：整理组会材料，明天18:00截止");
  assert.equal(typed.card?.actionKind,"create_task",typed.text);
  assert.match(typed.text,/18:00/);
  assert.equal((await discard(typed.card.draftId,lead)).status,200);
  const taskForm = {title:"组会材料",description:"请附统计表",delivery:"individual",deadlineDate:null,deadlineTime:null,directIds:[runner.id],groupIds:[]};
  const draft = await post(lead,"准备发布任务",{taskForm,model:false});
  assert.equal(draft.card?.actionKind,"create_task",draft.text);
  const draftId = draft.card.draftId;
  assert.equal(await count(),0);
  assert.equal((await execute(draftId,outsider)).status,404);
  const results = await Promise.all([execute(draftId,lead),execute(draftId,lead)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const id = (await results.find(r=>r.status===200)!.json()).result.recordId;
  assert.equal(await count(),1);
  const target = "任务 #" + id;
  const query = "查看" + target + " 的成果";
  assert.doesNotMatch((await post(outsider, query)).text,/请附统计表|组会材料/);
  const submit = await post(runner,"提交" + target + "：初版",{model:false,smart:true});
  assert.equal(submit.card?.actionKind,"submit_result",submit.text);
  assert.equal((await execute(submit.card.draftId, lead)).status,404);
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const oldDir = process.env.TASK_UPLOAD_DIR;
  const dir = await mkdtemp(join(tmpdir(),"assistant-evidence-"));
  process.env.TASK_UPLOAD_DIR = dir;
  t.after(async()=>{
    if (oldDir === undefined) delete process.env.TASK_UPLOAD_DIR;
    else process.env.TASK_UPLOAD_DIR = oldDir;
    await rm(dir,{recursive:true,force:true});
  });
  const {uploadTaskFile} = await import("@/lib/task-file-service");
  const {getCurrentMember} = await import("@/lib/server-auth");
  const actor = await getCurrentMember(request(runner,"/").headers);
  assert.ok(actor);
  const file = await uploadTaskFile(new File(["# 数据\n仅限核对原文"],"初稿.md"),actor);
  const personal = await import("@/app/api/assistant/knowledge/route");
  const lookup = (user:Member,local=false) => personal.POST(request(user,"/api/assistant/knowledge",
    JSON.stringify({file:file.id,question:local ? "可见性" : "仅限核对原文",local})));
  // A local HTTP fixture exercises real request serialization without a model or credentials.
  const {createServer} = await import("node:http");
  const calls:string[] = [];
  let revokeDuringSearch:(()=>Promise<void>)|undefined;
  const fixture = createServer(async (req,res)=>{
    let body = "";
    for await (const chunk of req) body += chunk;
    if(req.url==="/api/embed" && revokeDuringSearch) {
      const revoke=revokeDuringSearch;
      revokeDuringSearch=undefined;
      await revoke();
    }
    calls.push(req.url!);
    const data = JSON.parse(body);
    res.setHeader("Content-Type","application/json");
    if (req.url==="/api/show") res.end(JSON.stringify({details:{family:"test"}}));
    else if (req.url==="/api/embed") res.end(JSON.stringify({
      embeddings:data.input.map((v:string)=>v==="可见性" || v==="仅限核对原文" ? [1,0] : [0,1]),
    }));
    else res.end(JSON.stringify({response:JSON.stringify({
      source:1,quote:"仅限核对原文",answer:"仅限核对原文",
    })}));
  });
  await new Promise<void>(resolve=>fixture.listen(0,"127.0.0.1",resolve));
  const address = fixture.address();
  assert.ok(address && typeof address!=="string");
  const prev = process.env;
  process.env = {...prev,KNOWLEDGE_OLLAMA_PORT:String(address.port),KNOWLEDGE_CHAT_MODEL:"test",KNOWLEDGE_EMBED_MODEL:"test"};
  try {
    assert.equal((await lookup(outsider,true)).status,404);
    assert.equal((await lookup(lead)).status,404);
    assert.equal((await (await lookup(runner)).json()).hits[0].file,file.id);
    assert.deepEqual(calls,[]);
    const answer = await (await lookup(runner,true)).json();
    assert.deepEqual(calls,["/api/show","/api/show","/api/embed","/api/generate"]);
    assert.equal(answer.hits[answer.answer.source-1].location,"第 2 行");
    assert.equal(answer.answer.quote,"仅限核对原文");
    const a=await uploadTaskFile(new File(["材料费为 18 元"],"方案一.md"),actor);
    const b=await uploadTaskFile(new File(["材料费为 23 元"],"方案二.md"),actor);
    const multi=(user:Member,files:string[],extra={})=>personal.POST(request(user,"/api/assistant/knowledge",
      JSON.stringify({files,question:"对比材料费",...extra})));
    const pair=[b.id,a.id];
    const sharing=await import("@/app/api/assistant/knowledge/shares/route");
    const path="/api/assistant/knowledge/shares";
    const set=(user:Member,audience:string,group?:number)=>sharing.POST(request(user,path,JSON.stringify({file:a.id,audience,group})));
    const list=async(user:Member)=>(await (await sharing.GET(request(user,path+"?scope=shared"))).json()).data.files;
    const read=async(user:Member)=>{
      const route=await import("@/app/api/task-files/[id]/route");
      return route.GET(request(user,"/api/task-files/"+a.id),{params:Promise.resolve({id:a.id})});
    };
    const [team]=await sql`insert into groups(name,created_by_student_id) values('知识共享组',${runner.id}) returning id`;
    const gid=Number(team.id);
    assert.equal((await set(runner,"group",gid)).status,404);
    await sql`insert into group_members(group_id,student_id,role) values (${gid},${runner.id},'leader'),(${gid},${lead.id},'member')`;
    assert.equal((await set(runner,"group",gid)).status,200);
    assert.equal((await list(lead))[0].id,a.id);
    assert.deepEqual(await list(outsider),[]);
    assert.equal((await read(lead)).status,200);
    assert.equal((await read(outsider)).status,404);
    assert.equal((await set(lead,"lab")).status,404);
    const sharedResult=await (await multi(lead,[a.id],{question:"材料费"})).json();
    assert.equal(sharedResult.hits[0].source,"共享文档");
    assert.match(sharedResult.hits[0].text,/18 元/);
    const attachment=await import("@/app/api/task-files/[id]/route");
    const directPath="/api/task-files/"+a.id;
    const params=Promise.resolve({id:a.id});
    const preview=()=>attachment.GET(request(lead,directPath+"?preview=1&kind=text-line&value=1"),{params});
    assert.equal((await preview()).status,200);
    assert.equal((await attachment.DELETE(request(lead,directPath,JSON.stringify({confirm:true}),"DELETE"),{params})).status,404);
    assert.equal((await multi(lead,pair)).status,404);
    assert.equal((await multi(lead,[a.id],{local:true,index:"rebuild"})).status,404);
    await sql`delete from group_members where group_id=${gid} and student_id=${lead.id}`;
    assert.equal((await read(lead)).status,404);
    assert.equal((await preview()).status,404);
    assert.equal((await multi(lead,[a.id])).status,404);
    assert.equal((await set(runner,"lab")).status,200);
    assert.equal((await read(outsider)).status,200);
    revokeDuringSearch=async()=>{ assert.equal((await set(runner,"private")).status,200); };
    const revoked=await multi(outsider,[a.id],{question:"材料费",local:true});
    assert.equal(revoked.status,404);
    assert.doesNotMatch(await revoked.text(),/18 元|方案一/);
    assert.equal((await read(outsider)).status,404);
    assert.deepEqual(await list(outsider),[]);
    assert.equal((await set(runner,"group",gid)).status,200);
    await sql`delete from groups where id=${gid}`;
    assert.equal((await read(outsider)).status,404);
    assert.equal((await multi(outsider,pair)).status,404);
    assert.equal((await multi(runner,[a.id,a.id])).status,400);
    assert.equal((await multi(runner,pair,{task:1})).status,400);
    assert.equal((await multi(runner,[a.id,file.id,b.id,a.id,b.id])).status,422);
    const compared=await (await multi(runner,pair)).json();
    assert.deepEqual(compared.hits.map((v:{file:string})=>v.file),pair);
    assert.match(compared.comparison.notes[0],/相差 5元/);
    process.env.KNOWLEDGE_INDEX_DIR=join(dir,"vectors");
    assert.deepEqual(await (await multi(runner,[a.id],{local:true,index:"inspect"})).json(),{indexed:0,total:1});
    assert.deepEqual(await (await multi(runner,[a.id],{local:true,index:"rebuild"})).json(),{indexed:1,total:1});
    assert.deepEqual(await (await multi(runner,[a.id],{local:true,index:"inspect"})).json(),{indexed:1,total:1});
  } finally {
    process.env = prev;
    fixture.close();
    fixture.closeAllConnections();
  }
  assert.equal((await execute(submit.card.draftId, runner)).status,200);
  const check = await post(lead,query);
  assert.match(check.text,/初版/);
  const knowledge = await import("@/app/api/assistant/knowledge/route");
  const search = (user:Member, question="初版") =>
    knowledge.POST(request(user,"/api/assistant/knowledge",JSON.stringify({question,task:id})));
  assert.equal((await knowledge.POST(new Request(origin+"/api/assistant/knowledge",{method:"POST"}))).status,401);
  assert.deepEqual((await (await search(outsider)).json()).hits,[]);
  for (const viewer of [lead,runner]) {
    const result = await search(viewer);
    assert.equal(result.status,200);
    assert.match(result.headers.get("cache-control")!,/no-store/);
    const hit = (await result.json()).hits[0];
    assert.match(hit.text,/初版/);
    assert.equal(hit.location,"第 1 行");
    assert.equal(hit.task,id);
  }
  assert.equal(check.prompts.length,2,check.text);
  const old = await post(lead,check.prompts[0]);
  const back = await post(lead,check.prompts[1]);
  assert.equal(back.card.actionKind,"return_result");
  const edits = (description:string) => JSON.stringify({edits:{description}});
  assert.equal((await execute(back.card.draftId, lead)).status,422);
  assert.equal((await execute(back.card.draftId, lead, edits("补上样本量；附统计表"))).status,200);
  const feedback = await post(runner, "我的任务为什么被退回？");
  assert.match(feedback.text,/补上样本量/);
  assert.match(feedback.text,/本版未附文件/);
  const next = await post(runner,feedback.prompts[0]);
  assert.equal(next.card.actionKind,"submit_result");
  assert.equal((await execute(next.card.draftId,runner,edits("新增说明，样本量 20"))).status,200);
  assert.equal((await execute(old.card.draftId, lead)).status,409);
  const comparison = await post(lead,query);
  assert.match(comparison.text,/上版意见/);
  assert.match(comparison.text,/样本量 20/);
  const done = await post(lead, comparison.prompts[0]);
  assert.equal((await execute(done.card.draftId,lead)).status,200);
  assert.equal((await execute(done.card.draftId,lead)).status,409);
  assert.equal((await (await read(done.card.draftId,lead)).json()).card.status, "confirmed");
  const versions = await sql`select s.version, s.status from task_submissions s join task_rounds r on r.id=s.round_id where task_id=${id} order by version`;
  assert.deepEqual([...versions],[{version:1,status:"returned"},{version:2,status:"approved"}]);
  assert.equal((await sql`select count(*)::int n from assistant_model_calls where student_id in (${lead.id},${runner.id})`)[0].n,0);
});

test("会话任务批量确认的归属、旧版、附件回滚、重复请求与未来开始时间", async () => {
  const user = {...await register("会话发布人","batch101"),clientIp:"192.0.2.73"};
  const runner = {...await register("会话执行人","batch102"),clientIp:"192.0.2.74"};
  let conversationId: number | undefined;
  let previous: number | undefined;
  const post = async (q:string, attachment?:string) => {
    const body = {question:q, model:true, detail:false, taskChat:{previous,attachment,compose:true},conversationId};
    const res = await assistant.POST(request(user,"/api/assistant",JSON.stringify(body)));
    assert.equal(res.status,200);
    assert.equal(res.headers.get("X-HenuBCI-Response-Mode"),"local");
    const lines:Event[] = (await res.text()).trim().split("\n").map(line=>JSON.parse(line));
    assert.ok(!lines.find(l=>l.error));
    conversationId = lines.find(l=>l.conversationId)?.conversationId;
    assert.ok(conversationId);
    const card = lines.find(l=>l.card)?.card;
    if (card?.kind === "action_draft") previous = card.draftId;
    return card;
  };
  const before = await counts();
  const start = await post("给会话执行人布置任务「第一项评测」");
  assert.ok(start?.kind === "action_draft" && start.taskChat?.incomplete);
  const scope = "c:" + conversationId;
  const raw = JSON.stringify({scope});
  // A stale second tab cannot create a parallel batch using a missing previous id.
  previous = undefined;
  assert.equal(await post("给会话执行人布置任务，明天提交报告"),undefined);
  previous = start.draftId;
  assert.equal((await cancel.POST(request(user,path(start.draftId)+"/cancel",
    JSON.stringify({scope,unexpected:true})),context(start.draftId))).status,400);
  assert.equal((await execute(start.draftId,user,raw)).status,409);
  const next = await post("明天上午九点开始，下周五下午六点截止");
  assert.ok(next?.kind === "action_draft" && !next.taskChat?.incomplete);
  assert.equal((await execute(start.draftId,user,raw)).status,409);
  assert.equal((await execute(next.draftId,runner,raw)).status,404);
  assert.equal((await execute(next.draftId,user,JSON.stringify({scope:"c:99999"}))).status,409);
  assert.equal((await execute(next.draftId,user,JSON.stringify({scope,edits:{title:"跳过预览"}}))).status,409);
  await post("再加一个任务：整理代码");
  await post("README 补充：列出运行环境");
  const fileId = randomUUID();
  const otherFile = randomUUID();
  await sql`insert into task_files(id,creator_id,name,size,sha256) values
    (${fileId},${user.id},'sample.txt',1,repeat('a',64)),(${otherFile},${runner.id},'private.txt',1,repeat('b',64))`;
  assert.equal(await post("添加任务附件",otherFile),undefined);
  const last = await post("添加任务附件",fileId);
  assert.ok(last?.kind === "action_draft" && last.taskChat?.count === 2);
  assert.equal(await post("确认发布"),undefined);
  assert.deepEqual(await counts(),before);
  await sql`update task_files set deleting_at=now() where id=${fileId}`;
  const refused = await execute(last.draftId,user,raw);
  assert.ok(refused.status>=400 && refused.status<500,await refused.text());
  assert.deepEqual(await counts(),before);
  await sql`update task_files set deleting_at=null where id=${fileId}`;
  const result = await Promise.all([execute(last.draftId,user,raw),execute(last.draftId,user,raw)]);
  assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
  const saved = await sql`select r.id::int, r.task_id::int, r.title, r.description, r.file_ids
    from task_rounds r join collab_tasks t on t.id=r.task_id where t.publisher_id=${user.id} order by r.id`;
  assert.deepEqual(saved.map(r=>r.title),["第一项评测","整理代码"]);
  assert.match(saved[1].description,/列出运行环境/);
  assert.deepEqual(saved[0].file_ids,[]);
  assert.deepEqual(saved[1].file_ids,[fileId]);
  const after = await counts();
  assert.equal(after.tasks-before.tasks,2);
  assert.equal(after.notices-before.notices,4); // one assignment and one publisher roster update per task
  for (const row of saved) {
    const notifications = await sql`select recipient_id::int,assignment from task_notifications
      where task_id=${row.task_id} order by assignment`;
    assert.deepEqual([...notifications],[{recipient_id:user.id,assignment:false},{recipient_id:runner.id,assignment:true}]);
  }
  const {commandTask} = await import("@/lib/task-service");
  const {getCurrentMember} = await import("@/lib/server-auth");
  const actor = await getCurrentMember(request(runner,"/").headers);
  assert.ok(actor);
  await assert.rejects(commandTask(saved[0].task_id,{ action:"submit",roundId:saved[0].id,
    expectedVersion:0,requestKey:randomUUID(),fileIds:[],links:[],body:"提前提交"},actor), /尚未开始/);
  const restored = await (await reopen(conversationId!,user)).json();
  assert.equal(restored.turns.filter((t:{reply:{card?:{status:string}}})=>t.reply.card?.status==="confirmed").length,1);
  const pending = await post("修改第一项",undefined);
  assert.equal(pending,undefined);
});

test("同一临时会话同时新建或修订只保留一个有效版本，不能串会话，修订不续期", async () => {
  const {prepareChatTask} = await import("@/lib/assistant-actions");
  const owner = await register("临时草稿成员","thread101");
  const thread = randomUUID();
  const scope = "t:" + thread;
  const prepare = (q:string, previous?:number, id:string=thread) =>
    prepareChatTask(owner.id,q,"2026-12-28",{thread:id,previous,compose:true},true);
  const command = "给本人布置一个任务，不设截止时间，提交评测报告";
  const before = await counts();
  const prompts = ["怎么给本人布置一个任务？","先不要布置任务","「给本人布置一个任务」"];
  for (const q of prompts) assert.equal((await prepare(q)).card,undefined);
  const start = await Promise.all([prepare(command),prepare(command)]);
  const first = start.filter(r=>r.card).map(r=>r.card as ActionDraftCard);
  assert.equal(first.length,1);
  assert.equal((await prepare("再加一个任务：整理代码",first[0].draftId,randomUUID())).card,undefined);
  const revisions = await Promise.all(["测试步骤","统计图表"].map(s => prepare("README 补充："+s,first[0].draftId)));
  const current = revisions.filter(r=>r.card).map(r=>r.card as ActionDraftCard);
  assert.equal(current.length,1);
  assert.equal(current[0].expiresAt,first[0].expiresAt);
  const id = current[0].draftId;
  assert.equal((await execute(id,owner,JSON.stringify({scope:"t:"+randomUUID()}))).status,409);
  await sql`update assistant_action_drafts set expires_at=now()-interval '1 minute',created_at=now()-interval '16 minutes' where id=${id}`;
  assert.equal((await prepare("再加一个任务：整理代码",id)).card,undefined);
  assert.equal((await execute(id,owner,JSON.stringify({scope}))).status,410);
  assert.deepEqual(await counts(),before);
});

test("错名候选需本人在原会话另行选人，选人不发布，停用后不再推荐",async()=>{
  const {prepareChatTask} = await import("@/lib/assistant-actions");
  const person = await register("林嘉鹏","suggest101");
  const thread = randomUUID();
  const scope = JSON.stringify({scope:"t:"+thread});
  const ask = (q:string,previous?:number,actor=owner,id=thread) =>
    prepareChatTask(actor.id,q,"2026-12-28",{thread:id,previous,compose:true},true);
  const baseline = await counts();
  const first = await ask("给林嘉棚布置任务「汇报」，不设截止时间");
  assert.match(first.lead!,/你指的是「林嘉鹏」吗/);
  assert.ok(first.card?.kind==="action_draft" && first.card.taskChat?.incomplete);
  const id = first.card.draftId;
  assert.equal((await execute(id,owner,scope)).status,409);
  assert.equal((await ask("是",id,other)).card,undefined);
  assert.equal((await ask("是",id,owner,randomUUID())).card,undefined);
  const selected = await ask(first.followUps![0],id);
  assert.ok(selected.card?.kind==="action_draft" && !selected.card.taskChat?.incomplete);
  assert.ok(selected.card.fields.some(f=>f.label==="执行人" && f.value.includes("林嘉鹏")));
  assert.deepEqual(await counts(),baseline);
  await sql`update students set enabled=false where id=${person.id}`;
  assert.equal((await execute(selected.card.draftId,owner,scope)).status,409);
  const now = await ask("布置任务给林嘉棚",undefined,owner,randomUUID());
  assert.doesNotMatch(JSON.stringify(now),/林嘉鹏/);
  assert.deepEqual(await counts(),baseline);
});

test("MCP 知识库只读：私有隔离、共享检索、对比、精确复核与撤销", async t => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "mcp-library-"));
  const prev = process.env;
  process.env = {...prev, TASK_UPLOAD_DIR: dir, MCP_CONNECT_ENABLED:"1", MCP_TASK_WRITES:"0",
    KNOWLEDGE_OLLAMA_PORT:""};
  t.after(async () => { process.env = prev; await rm(dir, {recursive:true,force:true}); });
  const { POST } = await import("@/app/api/mcp/knowledge/route");
  const sharing = await import("@/app/api/assistant/knowledge/shares/route");
  const { uploadTaskFile } = await import("@/lib/task-file-service");
  const { getCurrentMember } = await import("@/lib/server-auth");
  const writer = await register("资料甲","library01");
  const reader = await register("资料乙","library02");
  const actor = await getCurrentMember(request(writer,"/").headers);
  assert.ok(actor);
  const a = await uploadTaskFile(new File(["初版\n材料费为 32 元"],"城南.md"),actor);
  const b = await uploadTaskFile(new File(["材料费为 21 元"],"城北.md"),actor);
  const call = (member:Member, data:object) =>
    POST(request(member,"/api/mcp/knowledge",JSON.stringify(data)));
  const share = (audience:string) => sharing.POST(request(writer,"/api/assistant/knowledge/shares",
    JSON.stringify({file:a.id,audience})));
  const list = {method:"list",scope:"shared",offset:0};
  const query = {method:"search",files:[a.id],question:"材料费"};
  assert.equal((await call({...reader,cookie:""},list)).status,401);
  const foreign = request(reader,"/api/mcp/knowledge",JSON.stringify(list));
  foreign.headers.set("origin","https://invalid.example");
  assert.equal((await POST(foreign)).status,403);
  process.env.MCP_CONNECT_ENABLED="0";
  assert.equal((await call(writer,query)).status,404);
  process.env.MCP_CONNECT_ENABLED="1";
  assert.equal((await call(reader,query)).status,404);
  for (const invalid of [{...query,index:"rebuild"},{...query,studentId:writer.id},
    {...query,task:1},{method:"share",file:a.id},{...query,files:[]},{...query,method:"compare"}]) {
    assert.equal((await call(reader,invalid)).status,422);
  }
  assert.equal((await share("lab")).status,200);
  const docs = await (await call(reader,list)).json();
  assert.deepEqual(docs.data.documents,[{id:a.id,title:"城南.md"}]);
  assert.equal((await call(reader,{...query,files:[a.id,b.id]})).status,404);
  const result = await call(reader,query);
  assert.match(result.headers.get("cache-control")!,/no-store/);
  const hit = (await result.json()).data.hits[0];
  assert.equal(hit.locator.value,"2");
  const citation = {method:"citation",file:hit.file,location:hit.location,quote:hit.text};
  assert.equal((await (await call(reader,citation)).json()).data.hits[0].text,"材料费为 32 元");
  assert.equal((await call(reader,{...citation,location:"第 1 行"})).status,404);
  const ask = await (await call(reader,{method:"ask",file:a.id,question:"材料费"})).json();
  assert.equal(ask.data.answer,undefined);
  assert.equal(ask.data.hits[0].file,a.id);
  const pair = await (await call(writer,{method:"compare",files:[b.id,a.id],question:"对比材料费"})).json();
  assert.match(pair.data.comparison.notes[0],/相差 11元/);
  assert.equal((await share("private")).status,200);
  const denied = await call(reader,citation);
  assert.equal(denied.status,404);
  assert.doesNotMatch(await denied.text(),/城南|材料费|32 元/);
});

test("个人整理与共享分离，跨页筛选、批量边界及文件生命周期", async t => {
  const { mkdtemp, rm, stat } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "library-organize-"));
  const prev = process.env;
  process.env = {...prev, TASK_UPLOAD_DIR:dir};
  t.after(async () => { process.env=prev; await rm(dir,{recursive:true,force:true}); });
  const { POST } = await import("@/app/api/assistant/knowledge/organization/route");
  const shares = await import("@/app/api/assistant/knowledge/shares/route");
  const { getCurrentMember } = await import("@/lib/server-auth");
  const { uploadTaskFile } = await import("@/lib/task-file-service");
  const writer = await register("整理甲","organizer01");
  const reader = await register("整理乙","organizer02");
  const api = "/api/assistant/knowledge/organization";
  const path = "/api/assistant/knowledge/shares";
  const post = (m:Member,args:object) => POST(request(m,api,JSON.stringify(args)));
  const list = async (m:Member,q="") => {
    const resp=await shares.GET(request(m,path+"?"+q));
    assert.equal(resp.status,200);
    assert.match(resp.headers.get("Cache-Control")??"",/no-store/);
    return (await resp.json()).data;
  };
  const add = async (m:Member,kind:string,name:string) => {
    const resp=await post(m,{action:"create",kind,name});
    assert.equal(resp.status,200);
    return (await resp.json()).data.id as number;
  };
  const a = await getCurrentMember(request(writer,"/").headers);
  const b = await getCurrentMember(request(reader,"/").headers);
  assert.ok(a && b);
  const first = await uploadTaskFile(new File(["甲"],"进度_100%.md"),a);
  const second = await uploadTaskFile(new File(["乙"],"实验.txt"),a);
  const own = await uploadTaskFile(new File(["丙"],"乙的笔记.md"),b);
  const files = [first.id,second.id];
  const fav = {action:"favorite",files,value:true};
  for (const [cookie,status] of [["",401],["bci_guest_access=1",403]] as const) {
    const guest={id:0,cookie};
    assert.equal((await post(guest,fav)).status,status);
    assert.equal((await shares.GET(request(guest,path))).status,status);
  }
  const cross=request(writer,api,JSON.stringify(fav));
  cross.headers.set("origin","https://example.org");
  assert.equal((await POST(cross)).status,403);
  assert.equal((await post(writer,{...fav,studentId:reader.id})).status,422);
  assert.equal((await post(writer,{...fav,files:[...files,own.id]})).status,404);
  assert.equal((await list(writer,"favorite=1")).files.length,0);
  const folder = await add(writer,"folder","实验 A");
  const folder2 = await add(writer,"folder","归档");
  const tag = await add(writer,"tag","实验 A");
  const tag2 = await add(writer,"tag","待复查");
  assert.equal((await post(writer,{action:"create",kind:"folder",name:" 实验 ａ "})).status,409);
  assert.equal((await post(reader,{action:"rename",kind:"tag",id:tag,name:"其他"})).status,404);
  assert.equal((await post(reader,{action:"remove",kind:"folder",id:folder})).status,404);
  assert.equal((await post(reader,{action:"move",folder,files:[own.id]})).status,404);
  assert.equal((await post(writer,{action:"move",folder:tag,files})).status,404);
  for (const cmd of [fav,fav,{action:"move",folder,files},{action:"tag",tag,value:true,files},
    {action:"tag",tag:tag2,value:true,files},{action:"rename",kind:"tag",id:tag,name:"第一组"}])
    assert.equal((await post(writer,cmd)).status,200);
  const filtered=await list(writer,`folder=${folder}&tag=${tag}&favorite=1&type=MD&q=_100%25`);
  assert.equal(filtered.files.length,1);
  assert.deepEqual(filtered.files[0].tags,[tag,tag2]);
  assert.equal(filtered.files[0].id,first.id);
  assert.ok(filtered.labels.some((l:{name:string})=>l.name==="第一组"));
  assert.equal((await post(writer,{action:"move",folder:folder2,files})).status,200);
  assert.equal((await list(writer,"folder="+folder)).files.length,0);
  assert.equal((await post(writer,{action:"tag",tag:tag2,files,value:false})).status,200);
  assert.equal((await list(writer,"tag="+tag2)).files.length,0);
  assert.equal((await list(writer,"tag="+tag)).files.length,2);
  const share=(audience:string)=>shares.POST(request(writer,path,JSON.stringify({file:first.id,audience})));
  assert.equal((await share("lab")).status,200);
  const incoming=(await list(reader,"scope=shared"));
  assert.deepEqual(incoming.labels,[]);
  const seen=incoming.files.find((d:{id:string})=>d.id===first.id);
  assert.ok(seen && !seen.favorite && !seen.folder && !seen.tags.length);
  const personal=await add(reader,"folder","实验 A");
  assert.equal((await post(reader,{action:"move",folder:personal,files:[first.id]})).status,200);
  assert.equal((await post(reader,{...fav,files:[first.id]})).status,200);
  assert.equal((await list(reader,"scope=shared&favorite=1&folder="+personal)).files.length,1);
  const badDelete={action:"delete",files:[own.id,first.id],confirm:true};
  assert.equal((await post(reader,badDelete)).status,404);
  assert.ok((await stat(join(dir,own.id))).isFile());
  assert.equal((await list(reader)).files.length,1);
  assert.equal((await list(writer,"folder="+folder2)).files.length,2);
  assert.equal((await share("private")).status,200);
  const revoked=await list(reader,"scope=shared&favorite=1&pin="+first.id);
  assert.deepEqual(revoked.files,[]);
  assert.deepEqual(revoked.pinned,[]);
  assert.equal((await post(reader,{...fav,files:[first.id]})).status,404);
  for (const entry of [{kind:"folder",id:folder2},{kind:"tag",id:tag}])
    assert.equal((await post(writer,{action:"remove",...entry})).status,200);
  assert.equal((await list(writer,"folder=none&favorite=1")).files.length,2);
  assert.equal((await post(writer,{...fav,value:false})).status,200);
  assert.equal((await list(writer,"favorite=1")).files.length,0);
  const more = Array.from({length:50},(_,i)=>({id:randomUUID(),creator_id:writer.id,name:"占位"+i+".md",size:10,sha256:"a".repeat(64)}));
  await sql`insert into task_files ${sql(more)}`;
  assert.equal((await list(writer)).hasMore,true);
  assert.equal((await list(writer,"offset=50")).files.length,2);
  const result=await list(writer,"pin="+[first.id,more[0].id,own.id].join(","));
  assert.deepEqual(result.pinned.map((f:{id:string})=>f.id),[first.id]);
  assert.equal((await list(writer,"type=TXT&pin="+first.id)).pinned.length,0);
  assert.equal((await list(writer,"q=进度")).files[0].id,first.id);
  assert.equal((await post(writer,{...fav,files:more.map(f=>f.id)})).status,200);
  assert.equal((await list(writer,"favorite=1")).files.length,50);
  assert.equal((await post(writer,{action:"delete",files})).status,422);
  assert.equal((await post(writer,{action:"delete",files,confirm:true})).status,200);
  for(const id of files) await assert.rejects(stat(join(dir,id)),{code:"ENOENT"});
  assert.equal((await sql`select * from knowledge_favorites where file_id=${first.id}`).length,0);
  assert.equal((await sql`select * from knowledge_file_labels where file_id=${first.id}`).length,0);
});

test("任务绑定移除共享与全部个人分类，批量清理失败仍可重试", async t => {
  const { mkdtemp, rm, mkdir, rename, stat } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"library-life-"));
  const prev=process.env;
  process.env={...prev,TASK_UPLOAD_DIR:dir};
  t.after(async()=>{process.env=prev;await rm(dir,{recursive:true,force:true});});
  const { getCurrentMember }=await import("@/lib/server-auth");
  const { uploadTaskFile, deleteTaskFile }=await import("@/lib/task-file-service");
  const { createTask }=await import("@/lib/task-service");
  const { taskCreateSchema }=await import("@/lib/task-schema");
  const { POST }=await import("@/app/api/assistant/knowledge/organization/route");
  const shares=await import("@/app/api/assistant/knowledge/shares/route");
  const owner=await register("归档甲","archive01");
  const reader=await register("归档乙","archive02");
  const actor=await getCurrentMember(request(owner,"/").headers);
  assert.ok(actor);
  const upload=(name:string)=>uploadTaskFile(new File(["附件"],name+".md"),actor);
  const bound=await upload("任务要求");
  const ok=await upload("成功");
  const failed=await upload("重试");
  const post=(m:Member,cmd:object)=>POST(request(m,"/api/assistant/knowledge/organization",JSON.stringify(cmd)));
  assert.equal((await shares.POST(request(owner,"/api/assistant/knowledge/shares",
    JSON.stringify({file:bound.id,audience:"lab"})))).status,200);
  for (const member of [owner,reader]) {
    const label=await post(member,{action:"create",kind:"tag",name:"审核"});
    const tag=(await label.json()).data.id;
    assert.equal((await post(member,{action:"tag",tag,files:[bound.id],value:true})).status,200);
    assert.equal((await post(member,{action:"favorite",files:[bound.id],value:true})).status,200);
  }
  await createTask(taskCreateSchema.parse({
    title:"绑定附件",description:"阅读文档",kind:"assigned",delivery:"individual",deadline:null,
    capacity:null,directIds:[reader.id],groupIds:[],fileIds:[bound.id],
  }),actor);
  for (const table of ["knowledge_file_labels","knowledge_favorites","knowledge_shares"]) {
    assert.equal((await sql`select 1 from ${sql(table)} where file_id=${bound.id}`).length,0);
  }
  const remove=(files:string[])=>post(owner,{action:"delete",files,confirm:true});
  assert.equal((await remove([ok.id,bound.id])).status,409);
  assert.ok((await stat(join(dir,ok.id))).isFile());
  // A directory in place of the test file forces unlink to fail, even for a privileged test process.
  const path=join(dir,failed.id);
  await rename(path,path+".saved");
  await mkdir(path);
  const partial=await remove([ok.id,failed.id]);
  assert.equal(partial.status,503);
  assert.match((await partial.json()).message,/已清理 1 份，另有 1 份/);
  const rows=await sql`select id,deleting_at from task_files where id in (${ok.id},${failed.id})`;
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,failed.id);
  assert.ok(rows[0].deleting_at);
  assert.equal((await post(owner,{action:"favorite",files:[failed.id],value:true})).status,404);
  await rm(path,{recursive:true});
  await rename(path+".saved",path);
  await deleteTaskFile(failed.id,actor);
  assert.equal((await sql`select 1 from task_files where id=${failed.id}`).length,0);
  assert.ok((await stat(join(dir,bound.id))).isFile());
});

test("版本归属、共享撤销、并发替换、还原与删除后序号",async t=>{
  const { mkdtemp, rm, readdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"revision-"));
  const prev=process.env;
  process.env={...prev,TASK_UPLOAD_DIR:dir};
  t.after(async()=>{process.env=prev;await rm(dir,{recursive:true,force:true});});
  const { getCurrentMember }=await import("@/lib/server-auth");
  const { uploadTaskFile, deleteTaskFile, readVerifiedTaskFile }=await import("@/lib/task-file-service");
  const { PUT,POST }=await import("@/app/api/assistant/knowledge/versions/route");
  const shares=await import("@/app/api/assistant/knowledge/shares/route");
  const organization=await import("@/app/api/assistant/knowledge/organization/route");
  const author=await register("版本作者","docversion01");
  const reader=await register("版本读者","docversion02");
  const actor=await getCurrentMember(request(author,"/").headers);
  const other=await getCurrentMember(request(reader,"/").headers);
  assert.ok(actor && other);
  const path="/api/assistant/knowledge/versions";
  const read=(m:Member,file:string,args:object={})=>POST(request(m,path,JSON.stringify({action:"read",file,...args})));
  const list=async()=> (await (await shares.GET(request(author,"/api/assistant/knowledge/shares"))).json()).data.files;
  const put=(m:Member,id:string,text:string,name="文档.md")=>{
    const form=new FormData();
    form.append("file",new File([text],name));
    return PUT(new Request(origin+path+"?previous="+id,{method:"PUT",headers:{origin,cookie:m.cookie},body:form}));
  };
  const share=(file:string)=>shares.POST(request(author,"/api/assistant/knowledge/shares",JSON.stringify({file,audience:"lab"})));
  const first=await uploadTaskFile(new File(["统计\n项目预算 123 元"],"原稿.md"),actor);
  const otherFile=await uploadTaskFile(new File(["无关正文"],"其他.md"),actor);
  assert.equal((await read({cookie:"",id:0},first.id)).status,401);
  assert.equal((await read({cookie:"bci_guest_access=1",id:0},first.id)).status,403);
  assert.equal((await read(reader,first.id)).status,404);
  assert.equal((await share(first.id)).status,200);
  const initial=await read(reader,first.id);
  assert.match(initial.headers.get("Cache-Control")??"",/no-store/);
  assert.equal((await initial.json()).data.summary[1].text,"项目预算 123 元");
  assert.equal((await put(reader,first.id,"读者修改")).status,404);
  assert.equal((await put(author,first.id,"另存格式","文档.txt")).status,422);
  assert.equal((await put(author,first.id,"统计\n项目预算 123 元")).status,409);
  const organize=(args:object)=>organization.POST(request(author,"/api/assistant/knowledge/organization",JSON.stringify(args)));
  const folder=(await (await organize({action:"create",kind:"folder",name:"本周"})).json()).data.id;
  for(const cmd of [{action:"move",folder},{action:"favorite",value:true}])
    assert.equal((await organize({...cmd,files:[first.id]})).status,200);
  const writes=await Promise.all([put(author,first.id,"统计\n项目预算 156 元"),put(author,first.id,"统计\n项目预算 160 元")]);
  assert.deepEqual(writes.map(r=>r.status).sort(),[201,404]);
  assert.equal((await readdir(dir)).length,3);
  const second=(await writes.find(r=>r.ok)!.json()).data.id;
  const files=await list();
  assert.equal(files.length,2);
  assert.equal(files[0].id,second);
  assert.ok(files[0].favorite && files[0].folder===folder && files[0].version===2);
  assert.equal((await read(reader,first.id)).status,404);
  assert.equal((await read(reader,second)).status,404);
  await assert.rejects(readVerifiedTaskFile(first.id,other));
  assert.equal((await share(first.id)).status,404);
  assert.equal((await share(second)).status,200);
  assert.equal((await read(reader,second,{from:first.id})).status,404);
  assert.equal((await (await read(reader,second)).json()).data.versions.length,1);
  assert.equal((await read(author,second,{from:otherFile.id})).status,404);
  const diff=(await (await read(author,second,{from:first.id})).json()).data.comparison;
  assert.equal(diff.counts.modified,1);
  assert.equal(diff.changes[0].before.text,"项目预算 123 元");
  const restore=(m:Member,source:string,confirm=true)=>read(m,second,{action:"restore",source,confirm});
  assert.equal((await restore(reader,first.id)).status,404);
  assert.equal((await restore(author,otherFile.id)).status,404);
  assert.equal((await restore(author,first.id,false)).status,422);
  const third=(await (await restore(author,first.id)).json()).data.id;
  assert.equal((await readVerifiedTaskFile(third,actor)).bytes.toString(),"统计\n项目预算 123 元");
  const history=(await (await read(author,third,{from:first.id,to:second})).json()).data;
  assert.deepEqual(history.versions.map((v:{version:number})=>v.version),[3,2,1]);
  assert.equal(history.selected,second);
  assert.equal((await read(reader,second)).status,404);
  await deleteTaskFile(third,actor);
  assert.equal((await read(reader,second)).status,404);
  const fourth=(await (await put(author,second,"最终结算")).json()).data.id;
  assert.equal((await (await read(author,fourth)).json()).data.versions[0].version,4);
});
