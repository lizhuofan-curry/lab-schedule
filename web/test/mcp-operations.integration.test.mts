import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { loadEnvFile } from "node:process";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
loadEnvFile(".env");
const password = process.env.POSTGRES_PASSWORD;
if (!password) throw new Error("请在隔离测试库运行");
const origin = "http://localhost:3017";
process.env.DATABASE_URL = `postgresql://schedule:${password}@127.0.0.1:5433/schedule_test`;
process.env.BETTER_AUTH_URL = origin;
process.env.AUTH_DISABLE_RATE_LIMIT = "1";
process.env.MCP_TASK_WRITES = "1";
process.env.BETTER_AUTH_SECRET = randomUUID() + randomUUID();
const { db, sqlClient } = await import("@/db");
const { mcpOperations, students } = await import("@/db/schema");
const { auth } = await import("@/lib/auth");
const api = await import("@/app/api/mcp/tasks/route");
const web = await import("@/app/mcp/confirm/[id]/route");
const agent: string[] = [],
  browser: string[] = [];
before(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await sqlClient`TRUNCATE TABLE students, "user" RESTART IDENTITY CASCADE`;
  for (const [i, name] of ["甲方", "乙方", "丙方"].entries()) {
    const username = "mcpdemo" + i,
      password = randomUUID();
    for (const [url, body, jar] of [
      [
        "sign-up/email",
        { username, email: username + "@members.local", name, password },
        agent,
      ],
      ["sign-in/username", { username, password }, browser],
    ] as const) {
      const r = await auth.handler(
        new Request(origin + "/api/auth/" + url, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify(body),
        }),
      );
      assert.equal(r.status, 200);
      jar.push(r.headers.get("set-cookie")!.split(";", 1)[0]);
    }
  }
});
after(async () => {
  await sqlClient.end();
});
async function call(i: number, body: object, status = 200, source = origin) {
  const r = await api.POST(
    new Request(origin + "/api/mcp/tasks", {
      method: "POST",
      headers: {
        origin: source,
        cookie: i === -2 ? "bci_guest_access=1" : (agent[i] ?? ""),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
  const out = await r.json();
  assert.equal(r.status, status, JSON.stringify(out).slice(0, 180));
  return out.data;
}
const create = {
  action: "create",
  task: {
    title: "模拟任务 <script>alert(1)</script>",
    description: "检查记录",
    kind: "assigned",
    delivery: "individual",
    directIds: [2],
    groupIds: [],
    deadline: null,
    capacity: null,
    fileIds: [],
  },
};
const prep = (i: number, input: object, status = 200, id = randomUUID()) =>
  call(i, { method: "prepare", id, input }, status);
async function page(i: number, id: string, status = 200, same = false) {
  const r = await web.GET(
    new Request(origin + "/mcp/confirm/" + id, {
      headers: { cookie: (same ? agent : browser)[i] },
    }),
    { params: Promise.resolve({ id }) },
  );
  const html = await r.text();
  assert.equal(r.status, status, html.slice(-250));
  assert.ok(!html.includes("<script>"));
  return html.match(/name="ticket" value="([0-9a-f]+)"/)?.[1];
}
async function answer(
  i: number,
  id: string,
  ticket: string,
  choice = "accept",
  status = 200,
  source = origin,
) {
  const r = await web.POST(
    new Request(origin + "/mcp/confirm/" + id, {
      method: "POST",
      headers: {
        cookie: browser[i],
        origin: source,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ ticket, choice }),
    }),
    { params: Promise.resolve({ id }) },
  );
  assert.equal(r.status, status, (await r.text()).slice(-240));
}
const receipt = (i: number, id: string) => call(i, { method: "status", id });
async function accept(i: number, input: object) {
  const { operationId: id } = await prep(i, input);
  await answer(i, id, (await page(i, id))!);
  const done = await receipt(i, id);
  assert.equal(done.state, "done");
  return done.result;
}
const counts = async () =>
  (
    await sqlClient`select (select count(*) from collab_tasks)::int as tasks,
 (select count(*) from task_notifications)::int as notices,(select count(*) from task_events)::int as events`
  )[0];
test("default off, anonymous, guest, origin, strict schema and independent browser", async () => {
  process.env.MCP_TASK_WRITES = "0";
  await call(0, { method: "permissions" }, 404);
  process.env.MCP_TASK_WRITES = "1";
  await call(-1, { method: "permissions" }, 401);
  await call(-2, { method: "permissions" }, 403);
  await call(0, { method: "permissions" }, 403, "https://invalid.example");
  await call(0, { method: "confirm" }, 422);
  await prep(0, { ...create, confirm: true }, 422);
  const before = await counts();
  const key = randomUUID();
  const first = await prep(0, create, 200, key);
  assert.equal(first.state, "pending");
  assert.ok(!("ticket" in first));
  assert.equal((await prep(0, create, 200, key)).operationId, key);
  await prep(
    0,
    { ...create, task: { ...create.task, title: "变更" } },
    409,
    key,
  );
  await call(1, { method: "preview", id: key }, 404);
  await page(0, key, 403, true);
  await page(1, key, 404);
  const token = (await page(0, key))!;
  await answer(1, key, token, "accept", 404);
  await answer(0, key, "0".repeat(64), "accept", 403);
  await answer(0, key, token, "accept", 403, "https://invalid.example");
  await answer(0, key, token, "decline");
  await answer(0, key, token);
  assert.equal((await receipt(0, key)).state, "declined");
  assert.deepEqual(await counts(), before);
});
test("expired and disabled member cannot execute", async () => {
  const { operationId: id } = await prep(0, create);
  const token = (await page(0, id))!;
  const before = await counts();
  await db.update(students).set({ enabled: false }).where(eq(students.id, 1));
  try {
    await answer(0, id, token, "accept", 401);
  } finally {
    await db.update(students).set({ enabled: true }).where(eq(students.id, 1));
  }
  await db
    .update(mcpOperations)
    .set({ expiresAt: new Date(0) })
    .where(eq(mcpOperations.id, id));
  await answer(0, id, token, "accept", 403);
  assert.equal((await receipt(0, id)).state, "expired");
  assert.deepEqual(await counts(), before);
});
test("remote query mode permits only member and task permissions without writes", async () => {
  const { taskId } = await accept(0, create);
  const before = await counts();
  const previous = process.env.MCP_CONNECT_ENABLED;
  process.env.MCP_CONNECT_ENABLED = "1";
  process.env.MCP_TASK_WRITES = "0";
  try {
    const rights = await call(0, { method: "permissions" });
    assert.equal(rights.canPrepare, false);
    assert.equal(rights.canCreate, false);
    assert.deepEqual(rights.confirmationChannels, []);
    assert.equal((await call(1, { method: "actions", taskId })).taskId, taskId);
    await call(-1, { method: "permissions" }, 401);
    await call(-2, { method: "permissions" }, 403);
    await call(0, { method: "actions", taskId }, 403, "https://other.invalid");
    await prep(0, create, 404);
    await call(0, { method: "history", pending: true, offset: 0 }, 404);
    for (const method of ["preview", "status"]) await call(0, { method, id: randomUUID() }, 404);
    await page(0, randomUUID(), 404);
    assert.deepEqual(await counts(), before);
  } finally {
    if (previous === undefined) delete process.env.MCP_CONNECT_ENABLED;
    else process.env.MCP_CONNECT_ENABLED = previous;
    process.env.MCP_TASK_WRITES = "1";
  }
});

test("concurrent confirmation commits once; stale review, role checks and automatic completion", async () => {
  const { operationId: id } = await prep(0, create);
  const token = (await page(0, id))!;
  const before = await counts();
  await Promise.all([answer(0, id, token), answer(0, id, token)]);
  const after = await counts();
  assert.equal(after.tasks, before.tasks + 1);
  assert.equal(after.notices, before.notices + 2);
  const taskId = (await receipt(0, id)).result.taskId;
  const complete = { action: "complete", taskId };
  await prep(1, complete, 403);
  await prep(
    2,
    { action: "assign", taskId, targets: { directIds: [3], groupIds: [] } },
    403,
  );
  const submit = {
    action: "submit",
    taskId,
    body: "模拟成果",
    links: [],
    fileIds: [],
  };
  await prep(2, submit, 403);
  const { submission } = await accept(1, submit);
  const review = {
    action: "review",
    taskId,
    submissionId: submission.submissionId,
    decision: "approve",
    reason: "",
  };
  await prep(1, review, 403);
  const stale = await prep(0, review);
  const old = (await page(0, stale.operationId))!;
  const second = await accept(1, submit);
  await answer(0, stale.operationId, old, "accept", 409);
  await prep(0, review, 409);
  const latest = { ...review, submissionId: second.submission.submissionId };
  await prep(0, { ...latest, decision: "return" }, 422);
  const returned = await accept(0, {
    ...latest,
    decision: "return",
    reason: "请补全",
  });
  assert.equal(returned.submission.status, "returned");
  const third = await accept(1, submit);
  assert.equal(third.submission.version, 3);
  const approved = await accept(0, {
    ...review,
    submissionId: third.submission.submissionId,
  });
  assert.equal(approved.taskStatus, "completed");
  await prep(0, complete, 409);
});
test("assignment invalidates pending submit and manual completion lists missing members", async () => {
  const { taskId } = await accept(0, create);
  const op = await prep(1, {
    action: "submit",
    taskId,
    body: "旧内容",
    links: [],
    fileIds: [],
  });
  const token = (await page(1, op.operationId))!;
  await accept(0, {
    action: "assign",
    taskId,
    targets: {
      directIds: [3],
      groupIds: [],
      personalAssignments: [{ studentId: 3, description: "核对" }],
    },
  });
  await answer(1, op.operationId, token, "accept", 403);
  const pending = await prep(0, { action: "complete", taskId });
  assert.equal(pending.preview.missing[0].id, 3);
  await answer(0, pending.operationId, (await page(0, pending.operationId))!);
  assert.equal(
    (await receipt(0, pending.operationId)).result.taskStatus,
    "completed",
  );
});

test("revision change or double submission cannot execute stale preview", async () => {
  const { taskId } = await accept(0, create);
  const original = await prep(0, { action: "complete", taskId });
  const ticket = (await page(0, original.operationId))!;
  await accept(0, {
    action: "assign",
    taskId,
    targets: { directIds: [2, 3], groupIds: [] },
  });
  const before = await counts();
  await answer(0, original.operationId, ticket, "accept", 409);
  assert.deepEqual(await counts(), before);
  assert.equal((await call(0, { method: "actions", taskId })).status, "active");
  const request = {
    action: "submit",
    taskId,
    body: "并发成果",
    links: [],
    fileIds: [],
  };
  const a = await prep(1, request),
    b = await prep(1, request);
  const t1 = (await page(1, a.operationId))!,
    t2 = (await page(1, b.operationId))!;
  await answer(1, a.operationId, t1);
  await answer(1, b.operationId, t2, "accept", 409);
  assert.equal(
    (await call(0, { method: "actions", taskId })).pending.length,
    1,
  );
});

test("committed receipt and business rows must roll back together on receipt failure", async () => {
  const { operationId: id } = await prep(0, create);
  const t = (await page(0, id))!;
  const before = await counts();
  // A test-only constraint in the disposable schedule_test database fails the final receipt update.
  await sqlClient`ALTER TABLE mcp_operations ADD CONSTRAINT fail_receipt_test CHECK(result IS NULL) NOT VALID`;
  try {
    await answer(0, id, t, "accept", 500);
    assert.deepEqual(await counts(), before);
    assert.equal((await receipt(0, id)).state, "pending");
  } finally {
    await sqlClient`ALTER TABLE mcp_operations DROP CONSTRAINT fail_receipt_test`;
  }
  await answer(0, id, t);
  assert.equal((await counts()).tasks, before.tasks + 1);
});

test("shared result preview shows exact content and a teammate revision blocks approval", async () => {
  const { taskId } = await accept(0, {
    ...create,
    task: { ...create.task, delivery: "shared", directIds: [2, 3] },
  });
  const input = {
    action: "submit",
    taskId,
    body: "小组成果 <script>示例</script>",
    links: ["https://example.invalid/report"],
    fileIds: [],
  };
  const first = await accept(1, input);
  const review = {
    action: "review",
    taskId,
    submissionId: first.submission.submissionId,
    decision: "approve",
    reason: "",
  };
  const a = await prep(0, review);
  assert.equal(a.preview.submission.body, input.body);
  assert.deepEqual(a.preview.submission.links, input.links);
  assert.equal(a.preview.autoComplete, true);
  const t = (await page(0, a.operationId))!;
  const second = await accept(2, { ...input, body: "修订" });
  await answer(0, a.operationId, t, "accept", 409);
  assert.equal(second.submission.version, 2);
  const done = await accept(0, {
    ...review,
    submissionId: second.submission.submissionId,
  });
  assert.equal(done.taskStatus, "completed");
});

test("confirmation is bound to the browser session, content and source session", async () => {
  const { operationId: id } = await prep(2, create);
  const t = (await page(2, id))!;
  const before = await counts();
  const [row] = await db
    .select()
    .from(mcpOperations)
    .where(eq(mcpOperations.id, id));
  await db
    .update(mcpOperations)
    .set({ payload: { ...create, task: { ...create.task, title: "篡改" } } })
    .where(eq(mcpOperations.id, id));
  await answer(2, id, t, "accept", 409);
  await db
    .update(mcpOperations)
    .set({ payload: row.payload })
    .where(eq(mcpOperations.id, id));
  const signout = await auth.handler(
    new Request(origin + "/api/auth/sign-out", {
      method: "POST",
      headers: { origin, cookie: agent[2] },
    }),
  );
  assert.equal(signout.status, 200);
  await answer(2, id, t, "accept", 404);
  assert.deepEqual(await counts(), before);
});

test("reopening a cancelled task requires the owner and an independent, current preview", async () => {
  const { getCurrentMember } = await import("@/lib/server-auth");
  const { commandTask } = await import("@/lib/task-service");
  const actor = await getCurrentMember(new Headers({ cookie: browser[0] }));
  assert.ok(actor);
  const { taskId, revision } = await accept(0, {
    ...create,
    task: {
      ...create.task,
      personalAssignments: [{ studentId: 2, description: "复核" }],
    },
  });
  const input = { action: "reopen", taskId, claimsOpen: false, deadline: null };
  const actions = (i: number) => call(i, { method: "actions", taskId });
  assert.equal((await actions(0)).canReopen, false);
  await prep(0, input, 409);
  await commandTask(
    taskId,
    { action: "cancel", expectedRevision: revision },
    actor,
  );
  assert.equal((await actions(0)).canReopen, true);
  assert.equal((await actions(1)).canReopen, false);
  await prep(1, input, 403);
  await prep(0, { ...input, claimsOpen: true }, 422);
  const before = await counts();
  const draft = await prep(0, input);
  assert.equal(draft.preview.nextRound, 2);
  assert.equal(draft.preview.notifyCount, 2);
  assert.equal(draft.preview.personalAssignments[0].description, "复核");
  await page(0, draft.operationId, 403, true);
  const token = (await page(0, draft.operationId))!;
  await db.update(students).set({ enabled: false }).where(eq(students.id, 2));
  try {
    await answer(0, draft.operationId, token, "accept", 409);
  } finally {
    await db.update(students).set({ enabled: true }).where(eq(students.id, 2));
  }
  await answer(0, draft.operationId, token, "decline");
  assert.deepEqual(await counts(), before);
  const ok = await prep(0, input);
  const ticket = (await page(0, ok.operationId))!;
  await Promise.all([
    answer(0, ok.operationId, ticket),
    answer(0, ok.operationId, ticket),
  ]);
  const result = (await receipt(0, ok.operationId)).result;
  assert.equal(result.round, 2);
  assert.equal(result.taskStatus, "active");
  assert.equal((await actions(1)).canSubmit, true);
  assert.equal((await counts()).notices, before.notices + 2);
  assert.equal((await counts()).tasks, before.tasks);
});

test("completed announcement can reopen for claims with an explicit deadline", async () => {
  const { taskId } = await accept(0, {
    ...create,
    task: { ...create.task, kind: "announcement" },
  });
  await accept(0, { action: "complete", taskId });
  const deadline = "2035-01-01T18:00:00+08:00";
  const input = { action: "reopen", taskId, claimsOpen: true, deadline };
  const draft = await prep(0, input);
  assert.equal(draft.preview.notifyCount, 1);
  const ticket = (await page(0, draft.operationId))!;
  const done = await accept(0, input);
  await answer(0, draft.operationId, ticket, "accept", 409);
  const [row] =
    await sqlClient`select claims_open, deadline from task_rounds where id=${done.roundId}`;
  assert.equal(row.claims_open, true);
  assert.equal(
    new Date(row.deadline).toISOString(),
    new Date(deadline).toISOString(),
  );
});

test("independent decision channel, scoped history and replay", async () => {
  const channel = await import("@/app/api/mcp/decision/route");
  const { operationId: id } = await prep(0, create);
  const history = (i: number, pending = true) =>
    call(i, { method: "history", pending, offset: 0 });
  assert.ok(JSON.stringify(await history(0)).includes(id));
  assert.ok(!JSON.stringify(await history(1)).includes(id));
  assert.ok(!JSON.stringify(await history(0)).includes(create.task.title));
  async function decide(
    cookie: string,
    status: number,
    answer?: object,
    source = origin,
  ) {
    const response = await channel.POST(
      new Request(origin + "/api/mcp/decision", {
        method: "POST",
        headers: { cookie, origin: source, "content-type": "application/json" },
        body: JSON.stringify({ id, answer }),
      }),
    );
    assert.equal(response.status, status);
    return (await response.json()).data;
  }
  await decide(agent[0], 403);
  await decide(browser[1], 404);
  await decide(browser[0], 403, undefined, "https://example.invalid");
  await decide("", 401);
  const view = await decide(browser[0], 200);
  assert.equal(view.preview.task.title, create.task.title);
  await decide(browser[0], 403, { choice: "accept", ticket: "0".repeat(64) });
  assert.equal((await receipt(0, id)).state, "pending");
  const answer = { choice: "decline", ticket: view.ticket };
  assert.equal((await decide(browser[0], 200, answer)).state, "declined");
  assert.equal(
    (await decide(browser[0], 200, { ...answer, choice: "accept" })).state,
    "declined",
  );
  assert.ok(!JSON.stringify(await history(0)).includes(id));
  assert.ok(JSON.stringify(await history(0, false)).includes(id));
});

test("owner edits preserve fields, claims enforce limits, delivery forks after submission", async () => {
  const { taskId } = await accept(0, {
    ...create,
    task: { ...create.task, kind: "announcement", directIds: [] },
  });
  for (const action of [
    "cancel",
    "close",
    "edit",
    "deadline",
    "delivery",
    "capacity",
  ]) {
    const input = {
      taskId,
      action,
      ...(
        {
          deadline: { deadline: null },
          delivery: { delivery: "shared" },
          capacity: { capacity: 1 },
          edit: { title: "新要求" },
        } as Record<string, object>
      )[action],
    };
    await prep(1, input, 403);
  }
  await accept(0, { action: "capacity", taskId, capacity: 1 });
  await accept(1, { action: "claim", taskId });
  await prep(0, { action: "claim", taskId }, 409);
  await prep(1, { action: "claim", taskId }, 409);
  const stale = await prep(0, { action: "edit", taskId, title: "旧草稿" });
  const ticket = await page(0, stale.operationId);
  await accept(0, { action: "edit", taskId, title: "变更标题" });
  await answer(0, stale.operationId, ticket!, "accept", 409);
  const deadline = "2030-02-10T16:00:00+08:00";
  await accept(0, { action: "deadline", taskId, deadline });
  await accept(0, { action: "close", taskId });
  await prep(0, { action: "claim", taskId }, 409);
  await accept(1, {
    action: "submit",
    taskId,
    body: "模拟成果",
    links: [],
    fileIds: [],
  });
  const change = { action: "delivery", taskId, delivery: "shared" };
  const preview = (await prep(0, change)).preview;
  assert.equal(preview.startsNewRound, true);
  assert.equal(preview.after.title, "变更标题");
  assert.equal(preview.after.deadline, new Date(deadline).toISOString());
  assert.equal(preview.after.capacity, 1);
  assert.equal((await accept(0, change)).round, 2);
  assert.equal((await call(1, { method: "actions", taskId })).canSubmit, true);
  assert.equal(
    (await accept(0, { action: "cancel", taskId })).taskStatus,
    "cancelled",
  );
});

test("a stale claim cannot overbook, close preview reflects automatic completion", async () => {
  const { taskId } = await accept(0, {
    ...create,
    task: { ...create.task, kind: "announcement", capacity: 1, directIds: [] },
  });
  const old = await prep(0, { action: "claim", taskId });
  const ticket = await page(0, old.operationId);
  await accept(1, { action: "claim", taskId });
  await answer(0, old.operationId, ticket!, "accept", 409);
  const submitted = await accept(1, {
    action: "submit",
    taskId,
    body: "模拟完成",
    links: [],
    fileIds: [],
  });
  const reviewed = await accept(0, {
    action: "review",
    taskId,
    submissionId: submitted.submission.submissionId,
    decision: "approve",
    reason: "模拟验收",
  });
  assert.equal(reviewed.taskStatus, "active");
  const close = { action: "close", taskId };
  const draft = await prep(0, close);
  assert.equal(draft.preview.autoComplete, true);
  assert.equal(draft.preview.notifyCount, 2);
  assert.equal((await accept(0, close)).taskStatus, "completed");
});

test("direct edit cannot change recipients, ownership or remove attachments", async () => {
  const { taskId } = await accept(0, create);
  const base = { taskId, action: "edit", title: "编辑" };
  for (const field of [
    { fileIds: [] },
    { directIds: [1] },
    { ownerId: 1 },
    { confirm: true },
  ])
    await prep(0, { ...base, ...field }, 422);
  await prep(0, { taskId, action: "capacity", capacity: 10 }, 422);
  await prep(0, { taskId, action: "close" }, 422);
  await prep(1, { taskId, action: "claim" }, 409);
  await prep(0, { taskId, action: "deadline", deadline: null }, 422);
});

test("work CRUD is session owned, respects revision and cannot replay stale deletion", async () => {
  const record = {
    title: "回归模拟",
    description: "独立工作",
    status: "active",
  };
  await prep(
    0,
    { action: "workCreate", record: { ...record, studentId: 2 } },
    422,
  );
  const { recordId } = await accept(0, { action: "workCreate", record });
  const del = { action: "workDelete", recordId };
  await prep(1, del, 404);
  const old = await prep(0, del),
    ticket = (await page(0, old.operationId))!;
  const update = {
    action: "workUpdate",
    recordId,
    record: { ...record, status: "completed" },
  };
  await prep(1, update, 404);
  assert.equal((await accept(0, update)).revision, 2);
  await answer(0, old.operationId, ticket, "accept", 409);
  assert.equal((await accept(0, del)).deleted, true);
});
test("only own loaded messages, unread deletion refused, mixed scope is atomic", async () => {
  const { taskId } = await accept(0, create);
  const rows =
    await sqlClient`select id::int,recipient_id::int from task_notifications where task_id=${taskId}`;
  const ids = rows.filter((r) => r.recipient_id === 2).map((r) => r.id);
  assert.ok(ids.length);
  const read = { action: "notificationsRead", ids };
  const del = { action: "notificationsDelete", ids };
  await prep(0, read, 404);
  await prep(1, del, 409);
  await prep(1, { ...read, ids: [...ids, 999999999] }, 404);
  assert.equal((await accept(1, read)).changed, ids.length);
  await prep(0, del, 404);
  assert.equal((await accept(1, del)).deleted, ids.length);
});
test("own timetable, concrete weeks, conflicts and audit", async () => {
  const { semesters, periods, auditLogs } = await import("@/db/schema");
  const [term] = await db
    .insert(semesters)
    .values({
      name: "MCP " + randomUUID(),
      startDate: "2026-09-01",
      endDate: "2027-01-01",
      weekCount: 18,
    })
    .returning();
  await db
    .insert(periods)
    .values({
      semesterId: term.id,
      periodNo: 1,
      name: "第一节",
      startTime: "08:00",
      endTime: "08:45",
    });
  const course = {
    name: "模拟课程",
    semesterId: term.id,
    weekday: 1,
    startPeriod: 1,
    endPeriod: 1,
    weeks: [3, 1],
  };
  const input = { action: "courseCreate", course };
  await prep(0, { ...input, course: { ...course, studentId: 2 } }, 422);
  await prep(0, { ...input, course: { ...course, weeks: [19] } }, 422);
  const { courseId } = await accept(0, input);
  await prep(0, { ...input, course: { ...course, name: "冲突" } }, 409);
  const del = { action: "courseDelete", courseId };
  await prep(1, del, 404);
  const old = await prep(0, del),
    t = (await page(0, old.operationId))!;
  const edit = {
    action: "courseUpdate",
    courseId,
    course: { ...course, weeks: [2, 4] },
  };
  await prep(1, edit, 404);
  await accept(0, edit);
  await answer(0, old.operationId, t, "accept", 409);
  await accept(0, del);
  const logs = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.entityId, String(courseId)));
  for (const action of ["course.create", "course.update", "course.delete"])
    assert.ok(logs.some((l) => l.action === action));
});
test("workflow verifies every item, disallows duplicates and rechecks before commit", async () => {
  const w = {
    action: "workCreate",
    record: { title: "模拟计划", description: "联测" },
  };
  const batch = {
    action: "workflow",
    steps: [
      create,
      { ...create, task: { ...create.task, title: "第二项" } },
      w,
    ],
  };
  const before = await counts();
  const { results } = await accept(0, batch);
  assert.equal(results.length, 3);
  assert.equal((await counts()).tasks, before.tasks + 2);
  const assign = {
    action: "assign",
    taskId: results[0].taskId,
    targets: {
      directIds: [2],
      groupIds: [],
      personalAssignments: [{ studentId: 2, description: "新分工" }],
    },
  };
  await prep(0, { action: "workflow", steps: [assign, assign] }, 422);
  await prep(
    0,
    {
      action: "workflow",
      steps: [w, { action: "workDelete", recordId: results[2].recordId }],
    },
    422,
  );
  const old = await prep(0, { action: "workflow", steps: [create, assign] });
  const token = (await page(0, old.operationId))!;
  await accept(0, { action: "edit", taskId: assign.taskId, title: "已修改" });
  const snapshot = await counts();
  await answer(0, old.operationId, token, "accept", 409);
  assert.deepEqual(await counts(), snapshot);
});

test("failure during step two rolls back task, events, notifications and receipt", async () => {
  const draft = await prep(0, {
    action: "workflow",
    steps: [
      create,
      { action: "workCreate", record: { title: "模拟写入失败", description: "回滚测试" } },
    ],
  });
  const ticket = (await page(0, draft.operationId))!;
  const before = await counts();
  await sqlClient`ALTER TABLE member_work_records ADD CONSTRAINT fail_work_fixture CHECK (title <> '模拟写入失败')`;
  try {
    await answer(0, draft.operationId, ticket, "accept", 500);
    assert.deepEqual(await counts(), before);
    assert.equal((await receipt(0, draft.operationId)).state, "pending");
  } finally {
    await sqlClient`ALTER TABLE member_work_records DROP CONSTRAINT fail_work_fixture`;
  }
  await answer(0, draft.operationId, ticket, "decline");
  assert.equal((await receipt(0, draft.operationId)).state, "declined");
});

test("group leader, stale roster and no privilege after transfer", async () => {
  const action = (operation:string,fields={})=>({action:"group", change:{operation,...fields}});
  const {groupId}=await accept(0,action("create",{name:"模拟审查组"}));
  await prep(0,action("create",{name:"  模拟审查组  "}),409);
  const pending=await prep(0,action("delete",{groupId}));
  const key=(await page(0,pending.operationId))!;
  await prep(1,action("add",{groupId,studentId:2}),403);
  await accept(0,action("add",{groupId,studentId:2}));
  await answer(0,pending.operationId,key,"accept",409);
  await accept(0,action("rename",{groupId,name:"模拟新名称"}));
  await accept(0,action("transfer",{groupId,studentId:2}));
  await prep(0,action("delete",{groupId}),403);
  await accept(1,action("remove",{groupId,studentId:1}));
  await accept(1,action("delete",{groupId}));
});

test("whole schedule replacement rejects foreign fields, conflicts and concurrent changes",async()=>{
  const {semesters, courses}=await import("@/db/schema");
  const { periods } = await import("@/db/schema");
  await db.update(semesters).set({isCurrent:false});
  const [term]=await db.insert(semesters).values({name:"审查 "+randomUUID(),startDate:"2026-09-01",endDate:"2027-01-01",weekCount:18,isCurrent:true}).returning();
  await db.insert(periods).values({semesterId:term.id,periodNo:1,name:"第一节",startTime:"08:00",endTime:"08:45"});
  const first={name:"模拟导入",semesterId:term.id,weekday:1,startPeriod:1,endPeriod:1,weeks:[3]};
  const draft=(...rows:object[])=>({action:"scheduleImport",courses:rows});
  await prep(0,draft({...first,studentId:2}),422);
  await prep(0,draft(first,first),422);
  const old=await prep(0,draft(first));
  const token=(await page(0,old.operationId))!;
  await accept(0,{action:"courseCreate",course:first});
  await answer(0,old.operationId,token,"accept",409);
  await accept(1,{action:"courseCreate",course:first});
  const version=await accept(0,draft({...first,name:"正式模拟",weeks:[2,4]}));
  assert.equal(version.versionNo,1);
  assert.deepEqual((await db.select().from(courses).where(eq(courses.studentId,1))).map(c=>c.name),["正式模拟"]);
  assert.deepEqual((await db.select().from(courses).where(eq(courses.studentId,2))).map(c=>c.name),["模拟导入"]);
});

test("comprehensive edit requires publisher, explicit assignments, scope and current revision",async()=>{
  const {taskId}=await accept(0,create);
  const task={...create.task,title:"综合预览",kind:"announcement",directIds:[2],personalAssignments:[]};
  const edit={action:"replaceTask",taskId,task};
  await prep(1,edit,403);
  await prep(0,{...edit,task:create.task},422);
  await prep(0,{...edit,task:{...task,fileIds:[randomUUID()]}},403);
  const draft=await prep(0,edit);
  const token=(await page(0,draft.operationId))!;
  await accept(0,{action:"edit",taskId,title:"已改变"});
  await answer(0,draft.operationId,token,"accept",409);
  assert.equal((await accept(0,edit)).taskId,taskId);
});

test("expiry during second step rolls back even if both writes already ran",async()=>{
  const draft=await prep(0,{action:"workflow",steps:[create,create]});
  const token=(await page(0,draft.operationId))!;
  const before=await counts();
  await sqlClient`CREATE FUNCTION mcp_slow_fixture() RETURNS trigger AS $$ BEGIN PERFORM pg_sleep(0.4); RETURN NEW; END $$ LANGUAGE plpgsql`;
  await sqlClient`CREATE TRIGGER mcp_test_wait BEFORE INSERT ON collab_tasks FOR EACH ROW EXECUTE FUNCTION mcp_slow_fixture()`;
  try {
    await db.update(mcpOperations).set({expiresAt:new Date(Date.now()+600)}).where(eq(mcpOperations.id,draft.operationId));
    const fresh=(await page(0,draft.operationId))!;
    assert.notEqual(fresh,token);
    await answer(0,draft.operationId,fresh,"accept",409);
  } finally {
    await sqlClient`DROP TRIGGER mcp_test_wait ON collab_tasks`;
    await sqlClient`DROP FUNCTION mcp_slow_fixture()`;
  }
  assert.deepEqual(await counts(),before);
  assert.equal((await receipt(0,draft.operationId)).state,"expired");
});

test("chat delegation requires fresh opt-in, binds one create draft, rechecks and commits once", async () => {
  const chat = await import("@/app/api/mcp/chat/route");
  const password = randomUUID();
  const username = "delegatedemo";
  const signup = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ username, email: username + "@members.local", name: "委托测试", password }),
  }));
  assert.equal(signup.status, 200);
  const grant = "x-henubci-chat-grant";
  const client = "x-henubci-chat-client";
  async function login(optIn: boolean) {
    const r = await auth.handler(new Request(origin + "/api/auth/sign-in/username", {
      method: "POST", headers: { origin, "content-type": "application/json",
        ...(optIn ? { "x-henubci-delegate": "create" } : {}) },
      body: JSON.stringify({ username, password, rememberMe: false }),
    }));
    assert.equal(r.status, 200);
    return { cookie: r.headers.get("set-cookie")!.split(";", 1)[0], proof: r.headers.get(grant) };
  }
  const previous = process.env.MCP_CHAT_CREATE;
  try {
    process.env.MCP_CHAT_CREATE = "0";
    assert.equal((await login(true)).proof, null);
    process.env.MCP_CHAT_CREATE = "1";
    assert.equal((await login(false)).proof, null);
    const { cookie, proof } = await login(true);
    assert.ok(proof);
    const headers = { origin, cookie, "content-type": "application/json", [grant]: proof, [client]: "c".repeat(32) };
    async function post(path: "tasks" | "chat", body: object, status = 200, extra = {}) {
      const response = await (path === "chat" ? chat : api).POST(new Request(origin + "/api/mcp/" + path, {
        method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body),
      }));
      const result = await response.json();
      assert.equal(response.status, status, result.code || "chat request");
      return result.data;
    }
    const draft = (input: object = create) => post("tasks", { method: "prepare", id: randomUUID(), input });
    const rights = await post("tasks", {method: "permissions"});
    assert.deepEqual(rights.chatActions, ["create"]);
    assert.ok(rights.confirmationChannels.includes("chat"));
    assert.equal((await post("tasks", {method:"permissions"}, 200, { [grant]: "" })).chatActions, undefined);
    const one = await draft(), two = await draft(), stale = await draft();
    const answer = { id: one.operationId, choice: "accept", proof: one.chatTicket };
    assert.ok(answer.proof);
    const before = await counts();
    assert.equal((await post("tasks", { method: "preview", id: answer.id })).chatTicket, undefined);
    assert.equal((await post("tasks", { method: "prepare", id: answer.id, input: create })).chatTicket, undefined);
    const realNow = Date.now;
    try {
      // Advance only wall clock checks. DB session and source login remain intact.
      Date.now = () => Number(proof.split(".")[0]) + 1;
      await post("chat", answer, 403);
    } finally {
      Date.now = realNow;
    }
    await post("chat", answer, 403, { [grant]: "" });
    await post("chat", answer, 403, { [client]: "b".repeat(32) });
    await post("chat", answer, 403, { origin: "https://other.invalid" });
    await post("chat", answer, 401, { cookie: "" });
    await post("chat", answer, 404, { cookie: agent[1] });
    await post("chat", answer, 404, { cookie: (await login(true)).cookie });
    await post("chat", { ...answer, id: two.operationId }, 403);
    assert.equal((await post("chat", { ...answer, choice: "cancel" }, 200)).state, "pending");
    await post("chat", { ...answer, confirm: true }, 422);
    const work = await draft({ action: "workCreate", record: { title: "不可直写", description: "测试", status: "active" } });
    assert.equal(work.chatTicket, undefined);
    await post("chat", { ...answer, id: work.operationId }, 403);
    process.env.MCP_CHAT_CREATE = "0";
    await post("chat", answer, 403);
    process.env.MCP_CHAT_CREATE = "1";
    await db.update(mcpOperations).set({ payload: { ...create, task: { ...create.task, title: "已变更" } } })
      .where(eq(mcpOperations.id, stale.operationId));
    await post("chat", { ...answer, id: stale.operationId, proof: stale.chatTicket }, 409);
    const reject = { id: two.operationId, proof: two.chatTicket, choice: "decline" };
    assert.equal((await post("chat", reject)).state, "declined");
    assert.equal((await post("chat", { ...reject, choice: "accept" })).state, "declined");
    assert.deepEqual(await counts(), before);
    const [first, retry] = await Promise.all([post("chat", answer), post("chat", answer)]);
    assert.equal(first.state, "done");
    assert.equal(first.result.channel, "chat");
    assert.deepEqual(retry, first);
    assert.deepEqual(await post("tasks", { method: "status", id: answer.id }), first);
    assert.equal((await counts()).tasks, before.tasks + 1);
    await auth.handler(new Request(origin + "/api/auth/sign-out", { method: "POST", headers: { origin, cookie } }));
    await post("chat", answer, 401);
  } finally {
    if (previous === undefined) delete process.env.MCP_CHAT_CREATE;
    else process.env.MCP_CHAT_CREATE = previous;
  }
});

async function remoteFixture(t: TestContext) {
  const issue = await import("@/app/api/mcp/remote-grant/route");
  const chat = await import("@/app/api/mcp/chat/route");
  const token = () => (randomUUID() + randomUUID()).replaceAll("-", "");
  const key = token();
  const gate = "x-henubci-gateway-key";
  const client = "x-henubci-chat-client";
  const grant = "x-henubci-chat-grant";
  const binding = { memberId: 1, client: token().slice(0, 32), expires: Date.now() + 895_000 };
  async function post(path: "remote-grant" | "tasks" | "chat", body: object,
    headers: Record<string, string>, status: number) {
    const route = path === "remote-grant" ? issue : path === "tasks" ? api : chat;
    const response = await route.POST(new Request(origin + "/api/mcp/" + path, {
      method: "POST", headers: { origin, cookie: browser[0], "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, status, result.code || path);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.ok(!JSON.stringify(result).includes(key));
    if (status !== 200) assert.ok(!result.data);
    if (status === 500) {
      assert.equal(result.code, "TASK_FAILED");
      assert.match(result.message, /按原操作编号查询/);
    }
    return result.data;
  }
  const exchange = (status: number, changes = {}, headers = {}) =>
    post("remote-grant", { ...binding, ...changes }, { [gate]: key, ...headers }, status);
  const flags = ["MCP_TASK_WRITES", "MCP_CONNECT_ENABLED", "MCP_CHAT_CREATE"];
  const original = [...flags, "MCP_REMOTE_CHAT_SECRET"].map(name => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const name of flags) process.env[name] = "1";
  process.env.MCP_REMOTE_CHAT_SECRET = key;
  const connect = async () => ({ [client]: binding.client, [grant]: (await exchange(200)).grant });
  return { flags, key, binding, gate, client, grant, token, post, exchange, connect };
}

test("remote exchange needs a gateway, matching session and short explicit creation scope", async (t) => {
    const { flags, key, binding, gate, client, grant, token, post, exchange } = await remoteFixture(t);
    for (const bad of ["", "a".repeat(63), "Z".repeat(64)]) {
      process.env.MCP_REMOTE_CHAT_SECRET = bad;
      await exchange(404);
    }
    const previousSecret = process.env.BETTER_AUTH_SECRET;
    process.env.MCP_REMOTE_CHAT_SECRET = key;
    try {
      process.env.BETTER_AUTH_SECRET = key;
      await exchange(404);
    } finally {
      process.env.BETTER_AUTH_SECRET = previousSecret;
    }
    for (const name of flags) {
      process.env[name] = "0";
      await exchange(404);
      process.env[name] = "1";
    }
    for (const bad of ["", token()]) await exchange(403, {}, { [gate]: bad });
    await exchange(403, {}, { origin: "https://other.invalid" });
    await exchange(401, {}, { cookie: "" });
    await exchange(403, {}, { cookie: "bci_guest_access=1" });
    await exchange(403, {}, { cookie: agent[1] });
    await exchange(403, { memberId: 2 });
    await exchange(403, { expires: Date.now() + 901_000 });
    await exchange(403, { expires: Date.now() });
    for (const invalid of [{ client: "test" }, { expires: "tomorrow" }, { memberId: 0 }, { choice: "accept" }])
      await exchange(422, invalid);
    await db.update(students).set({ enabled: false }).where(eq(students.id, 1));
    try {
      await exchange(401);
    } finally {
      await db.update(students).set({ enabled: true }).where(eq(students.id, 1));
    }
    const issued = await exchange(200);
    assert.deepEqual(Object.keys(issued).sort(), ["grant", "memberId"]);
    assert.equal(issued.memberId, 1);
    assert.match(issued.grant, /^\d{13}\.[a-f0-9]{64}$/);
    assert.equal(Number(issued.grant.split(".")[0]), binding.expires);
    const headers = { [client]: binding.client, [grant]: issued.grant };
    await exchange(403, {}, headers);
    const decisionRoute = await import("@/app/api/mcp/decision/route");
    const independent = await decisionRoute.POST(new Request(origin + "/api/mcp/decision", {
      method: "POST", headers: { origin, cookie: browser[0], ...headers }, body: JSON.stringify({ id: randomUUID() }),
    }));
    assert.equal(independent.status, 403);
    assert.equal((await independent.json()).code, "CHAT_NOT_AUTHORIZED");
    const rights = await post("tasks", { method: "permissions" }, headers, 200);
    assert.deepEqual(rights.chatActions, ["create"]);
    assert.deepEqual(rights.confirmationChannels, ["chat"]);
    assert.equal(rights.canUpload, false);
    assert.equal(rights.requiresIndependentConfirmation, false);
    const before = await counts();
    const draft = { method: "prepare", id: randomUUID(), input: create };
    const wrongClient = { ...headers, [client]: "c".repeat(32) };
    await post("tasks", draft, wrongClient, 403);
    await post("tasks", draft, { ...headers, cookie: agent[0] }, 403);
    await post("tasks", { ...draft, input: { action: "workflow", steps: [create, create] } }, headers, 403);
    const preview = await post("tasks", draft, headers, 200);
    assert.equal(preview.state, "pending");
    assert.ok(preview.chatTicket);
    assert.equal((await post("tasks", draft, headers, 200)).chatTicket, undefined);
    const decision = { id: draft.id, proof: preview.chatTicket, choice: "accept" };
    const paused = await post("chat", { ...decision, choice: "cancel" }, headers, 200);
    assert.equal(paused.state, "pending");
    assert.equal(paused.chatDecision, "cancel");
    assert.equal((await post("tasks", { method: "status", id: draft.id }, headers, 200)).state, "pending");
    await post("chat", decision, wrongClient, 403);
    const other = await exchange(200, { client: wrongClient[client] });
    await post("chat", decision, { ...wrongClient, [grant]: other.grant }, 403);
    process.env.MCP_REMOTE_CHAT_SECRET = token();
    await post("chat", decision, headers, 403);
    process.env.MCP_REMOTE_CHAT_SECRET = key;
    process.env.MCP_CONNECT_ENABLED = "0";
    await post("chat", decision, headers, 403);
    process.env.MCP_CONNECT_ENABLED = "1";
    const now = Date.now;
    try {
      Date.now = () => binding.expires;
      await post("chat", decision, headers, 403);
    } finally {
      Date.now = now;
    }
    assert.deepEqual(await counts(), before);
    const [finished, repeat] = await Promise.all([
      post("chat", decision, headers, 200),
      post("chat", decision, headers, 200),
    ]);
    assert.equal(finished.state, "done");
    assert.equal(finished.result.channel, "chat");
    assert.deepEqual(repeat, finished);
    assert.deepEqual(await post("tasks", { method: "status", id: draft.id }, headers, 200), finished);
    assert.equal((await counts()).tasks, before.tasks + 1);
});

test("invalid or expired chat scope never falls back to independent writes or history", async (t) => {
  const { binding, grant, post, connect } = await remoteFixture(t);
  const headers = await connect();
  const rights = await post("tasks", { method: "permissions" }, headers, 200);
  assert.equal(rights.mcpContractVersion, "1.0");
  const history = { method: "history", pending: true, offset: 0 };
  await post("tasks", history, headers, 403);
  const now = Date.now;
  try {
    for (const invalid of [{ ...headers, [grant]: "" }, headers]) {
      if (invalid === headers) Date.now = () => binding.expires;
      const denied = await post("tasks", { method: "permissions" }, invalid, 200);
      assert.equal(denied.canCreate, false);
      assert.equal(denied.canPrepare, false);
      assert.equal(denied.canUpload, false);
      assert.deepEqual(denied.confirmationChannels, []);
      await post("tasks", history, invalid, 403);
      await post("tasks", { method: "prepare", id: randomUUID(), input: create }, invalid, 403);
    }
  } finally {
    Date.now = now;
  }
});

test("remote announcement races resolve to one receipt and no surplus notifications", async (t) => {
  const { post, connect } = await remoteFixture(t);
  const headers = await connect();
  const input = {
    ...create, task: { ...create.task, title: "模拟开放领取", kind: "announcement", directIds: [], capacity: 2 },
  };
  const before = await counts();
  const id = randomUUID();
  const pending = await post("tasks", { method: "prepare", id, input }, headers, 200);
  assert.equal(pending.preview.notifyCount, 0);
  const decide = (choice: string) => post("chat", { choice, id, proof: pending.chatTicket }, headers, 200);
  const [published, replay] = await Promise.all([decide("accept"), decide("accept")]);
  assert.equal(published.state, "done");
  assert.deepEqual(replay, published);
  assert.deepEqual(await decide("decline"), published);
  assert.deepEqual(await post("tasks", { method: "status", id }, {}, 200), published);
  const rounds = await sqlClient`select kind, claims_open, capacity from task_rounds
    where task_id = ${published.result.taskId}`;
  assert.deepEqual([...rounds], [{ kind: "announcement", claims_open: true, capacity: 2 }]);
  assert.deepEqual(await counts(), { ...before, tasks: before.tasks + 1, events: before.events + 1 });

  const next = await post("tasks", { method: "prepare", id: randomUUID(), input }, headers, 200);
  const choice = (value: string) => post("chat", {
    choice: value, id: next.operationId, proof: next.chatTicket,
  }, headers, 200);
  const baseline = await counts();
  const [accept, reject] = await Promise.all([choice("accept"), choice("decline")]);
  assert.deepEqual(reject, accept);
  assert.ok(["declined", "done"].includes(accept.state));
  const additions = Number(accept.state === "done");
  assert.deepEqual(await counts(), {
    ...baseline, tasks: baseline.tasks + additions, events: baseline.events + additions,
  });
  assert.deepEqual(await post("tasks", { method: "status", id: next.operationId }, {}, 200), accept);
});

test("remote receipt failure returns a read-only recovery instruction and rolls back business rows", async (t) => {
  const { post, connect } = await remoteFixture(t);
  const headers = await connect();
  const id = randomUUID();
  const pending = await post("tasks", { method: "prepare", id, input: create }, headers, 200);
  const before = await counts();
  await sqlClient`ALTER TABLE mcp_operations ADD CONSTRAINT fail_chat_receipt CHECK(result IS NULL) NOT VALID`;
  try {
    await post("chat", { id, proof: pending.chatTicket, choice: "accept" }, headers, 500);
  } finally {
    await sqlClient`ALTER TABLE mcp_operations DROP CONSTRAINT fail_chat_receipt`;
  }
  const status = await post("tasks", { method: "status", id }, {}, 200);
  assert.equal(status.state, "pending");
  assert.equal(status.result, null);
  assert.deepEqual(await counts(), before);
});

test("remote grant expiring during the receipt write rolls back tasks, notices and events", async (t) => {
  const { binding, post, connect } = await remoteFixture(t);
  const before = await counts();
  const id = randomUUID();
  await sqlClient`CREATE FUNCTION slow_chat_rcpt() RETURNS trigger AS $$
    BEGIN PERFORM pg_sleep(1.2); RETURN NEW; END $$ LANGUAGE plpgsql`;
  await sqlClient`CREATE TRIGGER delay_chat_receipt BEFORE UPDATE OF result ON mcp_operations
    FOR EACH ROW WHEN (NEW.result->>'channel' = 'chat') EXECUTE FUNCTION slow_chat_rcpt()`;
  try {
    binding.expires = Date.now() + 900;
    const headers = await connect();
    const pending = await post("tasks", { method: "prepare", id, input: create }, headers, 200);
    await post("chat", { id, proof: pending.chatTicket, choice: "accept" }, headers, 403);
  } finally {
    await sqlClient`DROP TRIGGER delay_chat_receipt ON mcp_operations`;
    await sqlClient`DROP FUNCTION slow_chat_rcpt()`;
  }
  assert.deepEqual(await counts(), before);
  assert.equal((await post("tasks", { method: "status", id }, {}, 200)).state, "pending");
});
