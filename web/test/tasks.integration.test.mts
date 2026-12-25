import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { loadEnvFile } from "node:process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, rmdir, unlink, access } from "node:fs/promises";
import path from "node:path";
loadEnvFile(".env");
const password = process.env.POSTGRES_PASSWORD;
if (!password) throw new Error("缺少测试库配置。");
process.env.DATABASE_URL = `postgresql://schedule:${password}@127.0.0.1:5433/schedule_test`;
const origin = "http://localhost:3017";
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_TRUSTED_ORIGINS = origin;
process.env.AUTH_DISABLE_RATE_LIMIT = "1";
const { db, sqlClient } = await import("@/db");
const { migrate } = await import("drizzle-orm/postgres-js/migrator");
const { eq } = await import("drizzle-orm");
const schema = await import("@/db/schema");
const {
  createTask,
  commandTask,
  taskDetail,
  notifications,
  readNotifications,
  deleteNotifications,
  TaskError,
  taskOptions,
  unboundFiles,
} = await import("@/lib/task-service");
const { createGroup, addGroupMember, removeGroupMember, deleteGroup } =
  await import("@/lib/group-service");
const { uploadTaskFile, downloadTaskFile, deleteTaskFile } =
  await import("@/lib/task-file-service");
const { auth } = await import("@/lib/auth");
const taskRoute = await import("@/app/api/tasks/route");
const detailRoute = await import("@/app/api/tasks/[id]/route");
const fileRoute = await import("@/app/api/task-files/[id]/route");
const fileUploadRoute = await import("@/app/api/task-files/route");
const notificationRoute = await import("@/app/api/notifications/route");
type Actor = {
  userId: string;
  studentId: number;
  studentNo: string;
  name: string;
};
let a: Actor,
  b: Actor,
  c: Actor,
  cookies: Record<string, string>,
  uploadDir = "";
const input = (overrides: Record<string, unknown> = {}) => ({
  title: "测试任务",
  description: "任务要求",
  kind: "assigned" as const,
  delivery: "individual" as const,
  deadline: null,
  capacity: null,
  directIds: [b.studentId],
  groupIds: [],
  fileIds: [],
  ...overrides,
});

test("小组排除未注册及停用成员：选择预览、发布结果与最新详情提示一致且去重", async () => {
  const g = await createGroup("排除提示组", a);
  const [unregistered] = await db.insert(schema.students).values({ name: "待注册丁", studentNo: "v2-unregistered" }).returning();
  await addGroupMember(g.id, b.studentId, a);
  await addGroupMember(g.id, unregistered.id, a);
  await addGroupMember(g.id, c.studentId, a);
  await db.update(schema.students).set({ enabled: false }).where(eq(schema.students.id, c.studentId));
  try {
    const option = (await taskOptions()).groups.find((item) => item.id === g.id)!;
    assert.deepEqual(new Set(option.members.map((m) => m.id)), new Set([a.studentId, b.studentId]));
    assert.deepEqual(new Set(option.excluded.map((m) => m.reason)), new Set(["未注册", "已停用"]));
    const task = await createTask(input({ directIds: [b.studentId], groupIds: [g.id] }), a);
    assert.equal(task.memberCount, 2);
    assert.equal(task.excluded.length, 2);
    const d = await detail(task.id);
    assert.equal(d.targetExclusions.length, 2);
    assert.equal(d.members.filter((p) => p.active).length, 2);
    assert.deepEqual(d.events.find((e) => e.action === "published")?.detail.excluded, task.excluded);
    const adjusted = await commandTask(task.id, { action: "targets", expectedRevision: d.revision, directIds: [], groupIds: [g.id], capacity: null }, a);
    assert.equal(adjusted.memberCount, 2);
    assert.deepEqual(adjusted.excluded, task.excluded);
    await db.update(schema.students).set({ enabled: true }).where(eq(schema.students.id, c.studentId));
    const latest = await detail(task.id);
    assert.equal(latest.members.filter((p) => p.active).length, 3);
    assert.deepEqual(latest.targetExclusions.map((m) => m.id), [unregistered.id]);
    await commandTask(task.id, { action: "cancel", expectedRevision: latest.revision }, a);
    assert.deepEqual((await detail(task.id)).targetExclusions, []);
  } finally {
    await db.update(schema.students).set({ enabled: true }).where(eq(schema.students.id, c.studentId));
  }
});

test("本人未提交附件清理释放额度；失败保留额度、禁止绑定，缺失文件可重试", async () => {
  const originalQuota = process.env.TASK_USER_QUOTA_BYTES;
  const [usage] = await sqlClient`select coalesce(sum(size),0)::int as bytes from task_files where creator_id=${c.studentId}`;
  process.env.TASK_USER_QUOTA_BYTES = String(usage.bytes + 3);
  try {
    const file = await uploadTaskFile(new File(["abc"], "cleanup.txt"), c);
    await assert.rejects(uploadTaskFile(new File(["abc"], "full.txt"), c), errorCode("STORAGE_FULL"));
    await assert.rejects(deleteTaskFile(file.id, b), errorCode("FILE_NOT_FOUND"));
    assert.ok((await unboundFiles(c)).files.some((f) => f.id === file.id));
    assert.ok(!(await unboundFiles(b)).files.some((f) => f.id === file.id));
    // A directory at this isolated file path causes a genuine filesystem failure.
    await unlink(path.join(uploadDir, file.id));
    await mkdir(path.join(uploadDir, file.id));
    await assert.rejects(deleteTaskFile(file.id, c), errorCode("FILE_DELETE_FAILED"));
    assert.ok((await unboundFiles(c)).files.find((f) => f.id === file.id)?.deleting);
    await assert.rejects(downloadTaskFile(file.id, c), errorCode("FILE_NOT_FOUND"));
    await assert.rejects(createTask(input({ fileIds: [file.id] }), c), errorCode("INVALID_FILE"));
    await assert.rejects(uploadTaskFile(new File(["abc"], "still-full.txt"), c), errorCode("STORAGE_FULL"));
    await rmdir(path.join(uploadDir, file.id));
    await deleteTaskFile(file.id, c);
    assert.ok(!(await unboundFiles(c)).files.some((f) => f.id === file.id));
    const replacement = await uploadTaskFile(new File(["abc"], "replacement.txt"), c);
    await deleteTaskFile(replacement.id, c);
    await assert.rejects(access(path.join(uploadDir, replacement.id)));
  } finally {
    if (originalQuota === undefined) delete process.env.TASK_USER_QUOTA_BYTES;
    else process.env.TASK_USER_QUOTA_BYTES = originalQuota;
  }
});

test("绑定与清理并发只有一个成功；已关联或历史附件不能清理", async () => {
  const file = await uploadTaskFile(new File(["race"], "race.txt"), b);
  const attempts = await Promise.allSettled([
    createTask(input({ fileIds: [file.id] }), b),
    deleteTaskFile(file.id, b),
  ]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  if (attempts[0].status === "fulfilled") {
    await assert.rejects(deleteTaskFile(file.id, b), errorCode("FILE_IN_USE"));
    const d = await detail(attempts[0].value.id);
    await commandTask(d.id, { action: "cancel", expectedRevision: d.revision }, b);
    await assert.rejects(deleteTaskFile(file.id, b), errorCode("FILE_IN_USE"));
    assert.equal(await (await downloadTaskFile(file.id, a)).text(), "race");
  } else {
    assert.ok(errorCode("INVALID_FILE")(attempts[0].reason));
    await assert.rejects(downloadTaskFile(file.id, b), errorCode("FILE_NOT_FOUND"));
  }
});

test("未提交附件API：游客匿名越权拒绝，删除严格校验Origin和确认对象", async () => {
  const file = await uploadTaskFile(new File(["api"], "delete-api.txt"), a);
  const context = { params: Promise.resolve({ id: file.id }) };
  const request = (cookie?: string, requestOrigin = origin, data: unknown = { confirm: true }) => new Request(`${origin}/api/task-files/${file.id}`, {
    method: "DELETE", headers: { ...(cookie ? { cookie } : {}), origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  assert.equal((await fileUploadRoute.GET(new Request(`${origin}/api/task-files`))).status, 401);
  assert.equal((await fileUploadRoute.GET(new Request(`${origin}/api/task-files`, { headers: { cookie: "bci_guest_access=1" } }))).status, 403);
  assert.equal((await fileRoute.DELETE(request(), context)).status, 401);
  assert.equal((await fileRoute.DELETE(request("bci_guest_access=1"), context)).status, 403);
  assert.equal((await fileRoute.DELETE(request(cookies[b.studentNo]), context)).status, 404);
  assert.equal((await fileRoute.DELETE(request(cookies[a.studentNo], "https://evil.invalid"), context)).status, 403);
  assert.equal((await fileRoute.DELETE(request(cookies[a.studentNo], origin, { confirm: true, studentId: b.studentId }), context)).status, 422);
  const list = await fileUploadRoute.GET(new Request(`${origin}/api/task-files`, { headers: { cookie: cookies[a.studentNo] } }));
  assert.equal(list.headers.get("cache-control"), "private, no-store");
  assert.ok((await list.json()).data.files.some((f: { id: string }) => f.id === file.id));
  assert.equal((await fileRoute.DELETE(request(cookies[a.studentNo]), context)).status, 204);
});
const errorCode = (code: string) => (error: unknown) =>
  error instanceof TaskError && error.code === code;
async function detail(id: number) {
  return taskDetail(id);
}
async function submit(
  id: number,
  actor: Actor,
  body = "成果",
  expectedVersion = 0,
  requestKey = randomUUID(),
) {
  const d = await detail(id);
  const round = d.rounds[0];
  return commandTask(
    id,
    {
      action: "submit",
      roundId: round.id,
      expectedVersion,
      requestKey,
      body,
      links: [],
      fileIds: [],
    },
    actor,
  );
}
async function approve(id: number, actor = a) {
  const d = await detail(id);
  return commandTask(
    id,
    {
      action: "review",
      roundId: d.rounds[0].id,
      submissionId: d.submissions[0].id,
      decision: "approve",
      reason: "",
    },
    actor,
  );
}
before(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await sqlClient`TRUNCATE TABLE courses, audit_logs, students, semesters, periods, "user", "session", "account", "verification" RESTART IDENTITY CASCADE`;
  cookies = {};
  const actors = [];
  for (const [index, name] of ["发布甲", "执行乙", "执行丙"].entries()) {
    const studentNo = `v2-test-${index}`;
    const response = await auth.handler(
      new Request(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({
          name,
          username: studentNo,
          email: `${studentNo}@members.local`,
          password: "v2-test-password-123",
        }),
      }),
    );
    assert.equal(response.status, 200);
    cookies[studentNo] = response.headers.get("set-cookie")!.split(";", 1)[0];
    const [row] = await db
      .select()
      .from(schema.students)
      .where(eq(schema.students.studentNo, studentNo));
    actors.push({ userId: row.userId!, studentId: row.id, studentNo, name });
  }
  [a, b, c] = actors;
  await mkdir("data", { recursive: true });
  uploadDir = await mkdtemp(path.resolve("data/v2-test-"));
  process.env.TASK_UPLOAD_DIR = uploadDir;
});
after(async () => {
  await sqlClient.end();
  if (uploadDir) await rm(uploadDir, { recursive: true, force: true });
});

test("任务所有权：A能看B但不能改验收撤销重开B任务", async () => {
  const t = await createTask(input({ directIds: [a.studentId] }), b);
  assert.equal((await detail(t.id)).publisherId, b.studentId);
  for (const action of ["cancel", "close", "reopen"] as const) {
    const d = await detail(t.id);
    await assert.rejects(
      commandTask(
        t.id,
        {
          action,
          expectedRevision: d.revision,
          ...(action === "reopen" ? { claimsOpen: false, deadline: null } : {}),
        } as Parameters<typeof commandTask>[1],
        a,
      ),
      errorCode("FORBIDDEN_OWNER"),
    );
  }
  await assert.rejects(submit(t.id, c), errorCode("FORBIDDEN_EXECUTOR"));
});
test("游客仅六个列表白名单含分类标识，详情附件消息和写入拒绝，匿名无列表", async () => {
  const personalAssignments = [{ studentId: b.studentId, description: "单独整理这批原始数据" }];
  const t = await createTask(input({ personalAssignments }), a);
  const guestHeaders = { cookie: "bci_guest_access=1", origin };
  const req = (url: string, method = "GET", body?: unknown) =>
    new Request(`${origin}${url}`, {
      method,
      headers: { ...guestHeaders, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const list = await taskRoute.GET(req("/api/tasks"));
  assert.equal(list.status, 200);
  const rows = (await list.json()).data;
  assert.deepEqual(
    Object.keys(rows.find((row: { id: number }) => row.id === t.id)).sort(),
    ["id", "title", "publisher", "deadline", "status", "kind"].sort(),
  );
  const detailUrl = `${origin}/api/tasks/${t.id}`;
  const context = { params: Promise.resolve({ id: String(t.id) }) };
  const reader = await detailRoute.GET(new Request(detailUrl, {
    headers: { cookie: cookies[c.studentNo] },
  }), context);
  assert.equal(reader.status, 200);
  assert.deepEqual((await reader.json()).data.rounds[0].personalAssignments, personalAssignments);
  assert.equal((await detailRoute.GET(new Request(detailUrl), context)).status, 401);
  assert.equal(
    (
      await detailRoute.GET(req(`/api/tasks/${t.id}`), {
        params: Promise.resolve({ id: String(t.id) }),
      })
    ).status,
    403,
  );
  assert.equal(
    (await taskRoute.POST(req("/api/tasks", "POST", input()))).status,
    403,
  );
  assert.equal(
    (
      await fileRoute.GET(req(`/api/task-files/${randomUUID()}`), {
        params: Promise.resolve({ id: randomUUID() }),
      })
    ).status,
    403,
  );
  assert.equal(
    (await notificationRoute.GET(req("/api/notifications"))).status,
    403,
  );
  assert.equal(
    (await taskRoute.GET(new Request(`${origin}/api/tasks`))).status,
    401,
  );
});

test("任务成员选项仅为同名成员提供学号末四位", async () => {
  const unique = (await taskOptions()).members.find((m) => m.id === b.studentId);
  assert.deepEqual(unique, { id: b.studentId, name: b.name, studentNoSuffix: null });
  await db.update(schema.students).set({ name: b.name }).where(eq(schema.students.id, c.studentId));
  try {
    const matches = (await taskOptions()).members.filter((m) => m.name === b.name);
    assert.deepEqual(
      matches.sort((first, second) => first.id - second.id),
      [b, c].map((actor) => ({
        id: actor.studentId, name: b.name, studentNoSuffix: actor.studentNo.slice(-4),
      })),
    );
  } finally {
    await db.update(schema.students).set({ name: c.name }).where(eq(schema.students.id, c.studentId));
  }
});

test("指定任务分工跟随直接指定，修改提醒当事人并保留验收和各轮历史", async () => {
  const group = await createGroup("个人分工验证组", a);
  await addGroupMember(group.id, b.studentId, a);
  const directIds = [b.studentId, c.studentId];
  const groupIds = [group.id];
  const personalAssignments = [
    { studentId: b.studentId, description: "**整理数据**" },
    { studentId: c.studentId, description: "绘制实验图" },
  ];
  const post = (body: unknown) => taskRoute.POST(new Request(`${origin}/api/tasks`, {
    method: "POST",
    headers: { origin, cookie: cookies[a.studentNo], "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  const groupOnly = await post(input({
    directIds: [c.studentId], groupIds, personalAssignments,
  }));
  assert.equal(groupOnly.status, 422);
  const duplicate = await post(input({
    directIds, groupIds, personalAssignments: [personalAssignments[0], personalAssignments[0]],
  }));
  assert.equal(duplicate.status, 422);
  const published = await post(input({ directIds, groupIds, personalAssignments }));
  assert.equal(published.status, 201);
  const { id, memberCount } = (await published.json()).data;
  assert.equal(memberCount, 3);
  let d = await detail(id);
  assert.deepEqual(d.rounds[0].personalAssignments, personalAssignments);
  const originalRoundId = d.rounds[0].id;

  const update = { action: "targets" as const, directIds, groupIds, capacity: null };
  await assert.rejects(commandTask(id, {
    ...update, expectedRevision: d.revision, personalAssignments: [],
  }, b), errorCode("FORBIDDEN_OWNER"));
  await submit(id, b);
  await approve(id);
  d = await detail(id);
  const notificationsFor = async (actor: Actor) =>
    (await notifications(actor)).messages.filter((message) => message.taskId === id).length;
  const [bNotices, cNotices] = await Promise.all([notificationsFor(b), notificationsFor(c)]);
  const updatedAssignments = [
    { studentId: b.studentId, description: "整理数据并核对缺失值" },
    personalAssignments[1],
  ];
  await commandTask(id, {
    ...update, expectedRevision: d.revision, personalAssignments: updatedAssignments,
  }, a);
  d = await detail(id);
  assert.deepEqual(d.rounds[0].personalAssignments, updatedAssignments);
  assert.equal(d.submissions.find((s) => s.authorId === b.studentId)?.status, "approved");
  assert.equal(await notificationsFor(b), bNotices + 1);
  assert.equal(await notificationsFor(c), cNotices);
  const change = d.events.find((event) => event.action === "targets");
  assert.ok(change);
  assert.deepEqual(
    (change.detail.before as { personalAssignments: unknown }).personalAssignments,
    [{ ...personalAssignments[0], name: b.name }],
  );
  assert.deepEqual(
    (change.detail.after as { personalAssignments: unknown }).personalAssignments,
    [{ ...updatedAssignments[0], name: b.name }],
  );

  // Older clients omit the new field. They preserve unaffected assignments and clear removed ones.
  await commandTask(id, {
    ...update, expectedRevision: d.revision, directIds: [c.studentId],
  }, a);
  d = await detail(id);
  assert.ok(d.members.some((p) => p.studentId === b.studentId && p.active));
  assert.deepEqual(d.rounds[0].personalAssignments, [personalAssignments[1]]);
  await commandTask(id, { ...update, expectedRevision: d.revision }, a);
  d = await detail(id);
  assert.deepEqual(d.rounds[0].personalAssignments, [personalAssignments[1]]);
  await commandTask(id, { action: "cancel", expectedRevision: d.revision }, a);
  d = await detail(id);
  await commandTask(id, {
    action: "reopen", expectedRevision: d.revision, claimsOpen: false, deadline: null,
  }, a);
  d = await detail(id);
  assert.equal(d.rounds[0].number, 2);
  assert.deepEqual(d.rounds[0].personalAssignments, [personalAssignments[1]]);
  await commandTask(id, {
    ...update, expectedRevision: d.revision, personalAssignments: [],
  }, a);
  d = await detail(id);
  assert.deepEqual(d.rounds[0].personalAssignments, []);
  assert.deepEqual(d.rounds.find((round) => round.id === originalRoundId)?.personalAssignments, [personalAssignments[1]]);
});

test("公开任务给主动领取者补分工保留参与记录、领取来源和历史", async () => {
  const initial = { studentId: b.studentId, description: "准备实验资料" };
  const { id } = await createTask(input({
    kind: "announcement", delivery: "shared", capacity: 2, personalAssignments: [initial],
  }), a);
  await commandTask(id, { action: "claim" }, c);
  let d = await detail(id);
  const claimant = d.members.find((p) => p.studentId === c.studentId)!;
  const [claim] = d.events.filter((event) => event.action === "claimed");
  const potential = { studentId: c.studentId, description: "记录实验过程" };
  await commandTask(id, {
    action: "targets",
    expectedRevision: d.revision,
    directIds: [b.studentId, c.studentId],
    groupIds: [],
    capacity: 2,
    personalAssignments: [initial, potential],
  }, a);
  d = await detail(id);
  assert.deepEqual(d.rounds[0].personalAssignments, [initial, potential]);
  assert.deepEqual(d.rounds[0].directIds, [b.studentId]);
  assert.equal(d.rounds[0].claimsOpen, true);
  assert.deepEqual(d.members.find((p) => p.studentId === c.studentId), claimant);
  assert.deepEqual(d.events.filter((event) => event.action === "claimed"), [claim]);
  assert.ok(!(await notifications(c)).assignments.some((message) => message.taskId === id));
});

test("统一修改在未提交时原轮次切换类型、交付和名单，失败整体回滚", async () => {
  const { id } = await createTask(input({ kind: "announcement", delivery: "shared", capacity: 3 }), a);
  await commandTask(id, { action: "claim" }, c);
  const before = await detail(id);
  const retainedClaim = before.members.find((p) => p.studentId === c.studentId);
  const file = await uploadTaskFile(new File(["修改后的资料"], "update.txt"), a);
  const update = {
    action: "update",
    expectedRevision: before.revision,
    ...input({ title: "统一修改后的标题", description: "统一修改后的要求" }),
    directIds: [b.studentId, c.studentId],
    personalAssignments: [{ studentId: c.studentId, description: "续做实验" }],
    fileIds: [file.id],
  };
  const post = (actor: Actor, body: unknown) => detailRoute.POST(new Request(`${origin}/api/tasks/${id}`, {
    method: "POST",
    headers: { origin, cookie: cookies[actor.studentNo], "content-type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: String(id) }) });
  assert.equal((await post(b, update)).status, 403);
  const invalidFile = await post(a, { ...update, fileIds: [file.id, randomUUID()] });
  assert.equal(invalidFile.status, 422);
  assert.deepEqual(await detail(id), before);
  assert.ok((await unboundFiles(a)).files.some((item) => item.id === file.id));

  assert.equal((await post(a, update)).status, 200);
  const after = await detail(id);
  assert.equal(after.currentRound, 1);
  assert.equal(after.kind, "assigned");
  assert.equal(after.delivery, "individual");
  assert.equal(after.rounds[0].id, before.rounds[0].id);
  assert.equal(after.rounds[0].title, update.title);
  assert.equal(after.rounds[0].description, update.description);
  assert.equal(after.rounds[0].claimsOpen, false);
  assert.deepEqual(after.rounds[0].directIds, update.directIds);
  assert.deepEqual(after.rounds[0].personalAssignments, update.personalAssignments);
  assert.deepEqual(after.rounds[0].fileIds, [file.id]);
  assert.deepEqual(after.members.find((p) => p.studentId === c.studentId), retainedClaim);
  assert.ok(after.events.some((e) => e.action === "claimed"));
  assert.equal((await post(a, update)).status, 409);
  await assert.rejects(commandTask(id, { action: "claim" }, c), errorCode("CLAIM_CLOSED"));
  assert.equal((await post(a, {
    ...update, expectedRevision: after.revision, kind: "announcement", capacity: 3,
  })).status, 200);
  const open = await detail(id);
  assert.equal(open.rounds[0].id, before.rounds[0].id);
  assert.equal(open.rounds[0].claimsOpen, true);
  assert.deepEqual(open.members.find((p) => p.studentId === c.studentId), retainedClaim);
});

test("已有已验收成果切换配置需确认，旧轮和成果完整保留，新轮按新方式提交", async () => {
  const { id } = await createTask(input({ kind: "announcement", delivery: "shared" }), a);
  await commandTask(id, { action: "claim" }, c);
  await submit(id, b, "旧共同成果");
  await approve(id);
  const before = await detail(id);
  const oldRound = before.rounds[0];
  const update = {
    ...input(),
    action: "update" as const,
    expectedRevision: before.revision,
    directIds: [b.studentId, c.studentId],
    personalAssignments: [{ studentId: c.studentId, description: "新一轮单独提交" }],
  } as Parameters<typeof commandTask>[1] & { action: "update" };
  await assert.rejects(commandTask(id, update, a), errorCode("CONFIRM_NEW_ROUND"));
  assert.deepEqual(await detail(id), before);
  await commandTask(id, { ...update, confirmNewRound: true }, a);
  const after = await detail(id);
  const [next, old] = after.rounds;
  assert.equal(after.currentRound, 2);
  assert.deepEqual([next.kind, next.delivery, next.outcome], ["assigned", "individual", null]);
  assert.deepEqual(next.personalAssignments, update.personalAssignments);
  assert.deepEqual([old.kind, old.delivery, old.outcome], ["announcement", "shared", "superseded"]);
  assert.equal(old.id, oldRound.id);
  assert.ok(old.endedAt);
  assert.deepEqual(after.members.filter((p) => p.roundId === old.id), before.members);
  assert.deepEqual(after.submissions, before.submissions);
  await assert.rejects(commandTask(id, {
    action: "review", roundId: old.id, submissionId: before.submissions[0].id,
    decision: "approve", reason: "",
  }, a), errorCode("STALE_SUBMISSION"));
  await submit(id, c, "新个人成果");
  await approve(id);
  assert.equal((await detail(id)).status, "active");
  await submit(id, b);
  await approve(id);
  assert.equal((await detail(id)).status, "completed");
});

test("并发领取最后一名额仅一次成功，重复领取不增人数", async () => {
  const t = await createTask(
    input({
      kind: "announcement",
      delivery: "shared",
      directIds: [],
      capacity: 1,
    }),
    a,
  );
  const results = await Promise.allSettled([
    commandTask(t.id, { action: "claim" }, b),
    commandTask(t.id, { action: "claim" }, c),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const d = await detail(t.id);
  const winner = d.members[0].studentId === b.studentId ? b : c;
  await commandTask(t.id, { action: "claim" }, winner);
  assert.equal((await detail(t.id)).members.filter((p) => p.active).length, 1);
});
test("公告全部成果通过仍需结束领取，结束后完成且禁止新领取", async () => {
  const t = await createTask(
    input({ kind: "announcement", delivery: "shared", directIds: [] }),
    a,
  );
  await commandTask(t.id, { action: "claim" }, b);
  await submit(t.id, b);
  await approve(t.id);
  let d = await detail(t.id);
  assert.equal(d.status, "active");
  await commandTask(t.id, { action: "close", expectedRevision: d.revision }, a);
  d = await detail(t.id);
  assert.equal(d.status, "completed");
  await assert.rejects(
    commandTask(t.id, { action: "claim" }, c),
    errorCode("TASK_CLOSED"),
  );
});
test("空名单关闭领取不完成，撤销保持历史", async () => {
  const t = await createTask(input({ kind: "announcement", directIds: [] }), a);
  let d = await detail(t.id);
  await commandTask(t.id, { action: "close", expectedRevision: d.revision }, a);
  d = await detail(t.id);
  assert.equal(d.status, "active");
  await commandTask(
    t.id,
    { action: "cancel", expectedRevision: d.revision },
    a,
  );
  d = await detail(t.id);
  assert.equal(d.status, "cancelled");
  assert.ok(d.events.some((e) => e.action === "cancelled"));
});
test("打回要求原因，重提保留历史，旧版验收被拒绝", async () => {
  const t = await createTask(input(), a);
  await submit(t.id, b);
  let d = await detail(t.id);
  const s = d.submissions[0];
  await assert.rejects(
    commandTask(
      t.id,
      {
        action: "review",
        roundId: s.roundId,
        submissionId: s.id,
        decision: "return",
        reason: "",
      },
      a,
    ),
    errorCode("INVALID_REVIEW"),
  );
  await commandTask(
    t.id,
    {
      action: "review",
      roundId: s.roundId,
      submissionId: s.id,
      decision: "return",
      reason: "补充结果",
    },
    a,
  );
  await submit(t.id, b, "补充成果", 1);
  await assert.rejects(
    commandTask(
      t.id,
      {
        action: "review",
        roundId: s.roundId,
        submissionId: s.id,
        decision: "approve",
        reason: "",
      },
      a,
    ),
    errorCode("STALE_SUBMISSION"),
  );
  d = await detail(t.id);
  assert.equal(d.submissions.length, 2);
  assert.equal(d.submissions[1].feedback, "补充结果");
  await approve(t.id);
  assert.equal((await detail(t.id)).status, "completed");
});
test("共享成果并发重提只接受一个新版本，重复requestKey不增版本", async () => {
  const t = await createTask(
    input({ delivery: "shared", directIds: [b.studentId, c.studentId] }),
    a,
  );
  const d = await detail(t.id);
  const key = randomUUID();
  const cmd = {
    action: "submit" as const,
    roundId: d.rounds[0].id,
    expectedVersion: 0,
    requestKey: key,
    body: "第一版",
    links: [],
    fileIds: [],
  };
  await commandTask(t.id, cmd, b);
  await commandTask(t.id, cmd, b);
  assert.equal((await detail(t.id)).submissions.length, 1);
  const results = await Promise.allSettled([
    submit(t.id, b, "第二版乙", 1),
    submit(t.id, c, "第二版丙", 1),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await detail(t.id)).submissions.length, 2);
});
test("重提与验收并发不会通过旧版，已通过后不允许追加本轮", async () => {
  const t = await createTask(input(), a);
  await submit(t.id, b);
  const d = await detail(t.id);
  const old = d.submissions[0];
  await Promise.allSettled([
    submit(t.id, b, "第二版", 1),
    commandTask(
      t.id,
      {
        action: "review",
        roundId: old.roundId,
        submissionId: old.id,
        decision: "approve",
        reason: "",
      },
      a,
    ),
  ]);
  const next = await detail(t.id);
  if (next.submissions.length === 2) {
    assert.equal(next.submissions[0].status, "pending");
    assert.equal(next.submissions[1].status, "pending");
  } else {
    assert.equal(next.status, "completed");
    assert.equal(next.submissions[0].status, "approved");
  }
});
test("多组与个人合并去重，退出一个来源不退出任务，小组写入即时同步", async () => {
  const g1 = await createGroup("v2组一", a),
    g2 = await createGroup("v2组二", a);
  await addGroupMember(g1.id, b.studentId, a);
  await addGroupMember(g2.id, b.studentId, a);
  const t = await createTask(
    input({ directIds: [c.studentId], groupIds: [g1.id, g2.id] }),
    a,
  );
  assert.equal((await detail(t.id)).members.filter((p) => p.active).length, 3);
  await removeGroupMember(g1.id, b.studentId, a);
  const ps = await db
    .select()
    .from(schema.taskParticipants)
    .where(
      eq(schema.taskParticipants.roundId, (await detail(t.id)).rounds[0].id),
    );
  assert.ok(ps.find((p) => p.studentId === b.studentId)?.active);
  await removeGroupMember(g2.id, b.studentId, a);
  assert.equal(
    (await detail(t.id)).members.find((p) => p.studentId === b.studentId)
      ?.active,
    false,
  );
  await addGroupMember(g1.id, b.studentId, a);
  assert.equal(
    (await detail(t.id)).members.find((p) => p.studentId === b.studentId)
      ?.generation,
    2,
  );
});
test("组内不能单独排除，移除所有目标后的历史保留", async () => {
  const g = await createGroup("v2权限组", a);
  await addGroupMember(g.id, b.studentId, a);
  const t = await createTask(
    input({ directIds: [b.studentId], groupIds: [g.id] }),
    a,
  );
  let d = await detail(t.id);
  await commandTask(
    t.id,
    {
      action: "targets",
      expectedRevision: d.revision,
      directIds: [],
      groupIds: [g.id],
      capacity: null,
    },
    a,
  );
  assert.ok(
    (await detail(t.id)).members.find((p) => p.studentId === b.studentId)
      ?.active,
  );
  await submit(t.id, b);
  d = await detail(t.id);
  await commandTask(
    t.id,
    {
      action: "targets",
      expectedRevision: d.revision,
      directIds: [],
      groupIds: [],
      capacity: null,
    },
    a,
  );
  d = await detail(t.id);
  assert.equal(d.status, "active");
  assert.equal(d.members.filter((p) => p.active).length, 0);
  assert.equal(d.submissions.length, 1);
  await assert.rejects(
    submit(t.id, b, "已移出重提", 1),
    errorCode("FORBIDDEN_EXECUTOR"),
  );
});
test("完成轮次固定，重开按当前小组且成果不继承", async () => {
  const g = await createGroup("v2重开组", a);
  await addGroupMember(g.id, b.studentId, a);
  const t = await createTask(
    input({ delivery: "shared", directIds: [], groupIds: [g.id] }),
    a,
  );
  await submit(t.id, b);
  await approve(t.id);
  let d = await detail(t.id);
  const oldRound = d.rounds[0].id;
  await addGroupMember(g.id, c.studentId, a);
  assert.equal((await detail(t.id)).members.filter((p) => p.active).length, 2);
  await commandTask(
    t.id,
    {
      action: "reopen",
      expectedRevision: d.revision,
      claimsOpen: false,
      deadline: null,
    },
    a,
  );
  d = await detail(t.id);
  assert.equal(d.currentRound, 2);
  assert.equal(d.status, "active");
  assert.equal(
    d.members.filter((p) => p.roundId === d.rounds[0].id && p.active).length,
    3,
  );
  assert.equal(
    d.submissions.filter((s) => s.roundId === d.rounds[0].id).length,
    0,
  );
  assert.equal(d.submissions[0].roundId, oldRound);
  assert.ok(
    (await notifications(b)).assignments.some(
      (m) => m.roundId === d.rounds[0].id,
    ),
  );
});
test("公告撤销后重开选择停止领取，原成员保留并重新验收", async () => {
  const t = await createTask(
    input({ kind: "announcement", directIds: [], delivery: "shared" }),
    a,
  );
  await commandTask(t.id, { action: "claim" }, b);
  await submit(t.id, b);
  let d = await detail(t.id);
  await commandTask(
    t.id,
    { action: "cancel", expectedRevision: d.revision },
    a,
  );
  d = await detail(t.id);
  await commandTask(
    t.id,
    {
      action: "reopen",
      expectedRevision: d.revision,
      claimsOpen: false,
      deadline: null,
    },
    a,
  );
  d = await detail(t.id);
  assert.equal(d.rounds[0].claimsOpen, false);
  assert.ok(
    d.members.find(
      (p) => p.roundId === d.rounds[0].id && p.studentId === b.studentId,
    )?.active,
  );
  assert.equal(d.status, "active");
  await assert.rejects(
    commandTask(t.id, { action: "claim" }, c),
    errorCode("CLAIM_CLOSED"),
  );
});
test("逾期仍提交，要求修改保留历史且旧修订不能覆盖", async () => {
  const t = await createTask(input({ deadline: "2020-01-01T00:00:00Z" }), a);
  let d = await detail(t.id);
  const revision = d.revision;
  await commandTask(
    t.id,
    {
      action: "edit",
      expectedRevision: revision,
      title: "新要求",
      description: "补充要求",
      deadline: null,
      capacity: null,
      fileIds: [],
    },
    a,
  );
  await assert.rejects(
    commandTask(t.id, { action: "cancel", expectedRevision: revision }, a),
    errorCode("STALE_REVISION"),
  );
  d = await detail(t.id);
  assert.ok(d.events.some((e) => e.action === "edited"));
  await submit(t.id, b);
});
test("逐人成果移出后不阻塞，重新加入不能继承旧通过", async () => {
  const t = await createTask(
    input({ directIds: [b.studentId, c.studentId] }),
    a,
  );
  await submit(t.id, b);
  await approve(t.id);
  let d = await detail(t.id);
  assert.equal(d.status, "active");
  await commandTask(
    t.id,
    {
      action: "targets",
      expectedRevision: d.revision,
      directIds: [c.studentId],
      groupIds: [],
      capacity: null,
    },
    a,
  );
  d = await detail(t.id);
  await commandTask(
    t.id,
    {
      action: "targets",
      expectedRevision: d.revision,
      directIds: [b.studentId, c.studentId],
      groupIds: [],
      capacity: null,
    },
    a,
  );
  d = await detail(t.id);
  assert.equal(
    d.members.find((p) => p.studentId === b.studentId)?.generation,
    2,
  );
  await submit(t.id, c);
  await approve(t.id);
  assert.equal((await detail(t.id)).status, "active");
  await submit(t.id, b, "再加入的新成果");
  await approve(t.id);
  assert.equal((await detail(t.id)).status, "completed");
});
test("小组解散不误完成空名单，停用成员不能写", async () => {
  const g = await createGroup("v2解散组", a);
  const t = await createTask(input({ directIds: [], groupIds: [g.id] }), a);
  await deleteGroup(g.id, a);
  assert.equal((await detail(t.id)).members.filter((p) => p.active).length, 0);
  assert.equal((await detail(t.id)).status, "active");
  await db
    .update(schema.students)
    .set({ enabled: false })
    .where(eq(schema.students.id, c.studentId));
  await assert.rejects(createTask(input(), c), errorCode("UNAUTHORIZED"));
  await db
    .update(schema.students)
    .set({ enabled: true })
    .where(eq(schema.students.id, c.studentId));
});
test("超过200条消息仍能翻页看历史，未读数计算全部且不能读取他人", async () => {
  const t = await createTask(input(), a);
  const d = await detail(t.id);
  await db
    .insert(schema.taskNotifications)
    .values(
      Array.from({ length: 205 }, (_, i) => ({
        recipientId: b.studentId,
        taskId: t.id,
        roundId: d.rounds[0].id,
        title: "翻页验证",
        message: `消息${i}`,
      })),
    );
  const first = await notifications(b);
  assert.equal(first.messages.length, 200);
  assert.ok(first.nextCursor);
  assert.ok(first.unread > 200);
  const next = await notifications(b, first.nextCursor!);
  assert.ok(next.messages.length > 0);
  assert.ok(
    next.messages.every(
      (m) => m.id < first.nextCursor! && m.recipientId === b.studentId,
    ),
  );
  const empty = await notificationRoute.GET(
    new Request(`${origin}/api/notifications?before=0`, {
      headers: { cookie: cookies[b.studentNo] },
    }),
  );
  assert.equal(empty.status, 422);
});

test("已读清理仅删除目标通知，任务成果附件历史和新未读指派保持", async () => {
  const file = await uploadTaskFile(new File(["reference"], "notice-reference.txt"), a);
  const task = await createTask(input({ fileIds: [file.id] }), a);
  await submit(task.id, b);
  const d = await detail(task.id);
  const [read] = await db.insert(schema.taskNotifications).values({
    recipientId: b.studentId, taskId: task.id, roundId: d.rounds[0].id,
    title: "待清理消息", message: "不得复制到审计的私有正文", readAt: new Date(),
  }).returning();
  const before = await sqlClient`select (select count(*) from collab_tasks)::int tasks,
    (select count(*) from task_rounds)::int rounds, (select count(*) from task_participants)::int participants,
    (select count(*) from task_submissions)::int submissions, (select count(*) from task_events)::int events,
    (select count(*) from task_files)::int files, (select count(*) from courses)::int courses`;
  const unread = (await notifications(b)).unread;
  assert.deepEqual(await deleteNotifications([read.id], b), { deleted: 1 });
  assert.deepEqual(await deleteNotifications([read.id], b), { deleted: 0 });
  const inbox = await notifications(b);
  assert.equal(inbox.unread, unread);
  assert.ok(inbox.assignments.some((n) => n.taskId === task.id));
  const afterCounts = await sqlClient`select (select count(*) from collab_tasks)::int tasks,
    (select count(*) from task_rounds)::int rounds, (select count(*) from task_participants)::int participants,
    (select count(*) from task_submissions)::int submissions, (select count(*) from task_events)::int events,
    (select count(*) from task_files)::int files, (select count(*) from courses)::int courses`;
  assert.deepEqual(afterCounts, before);
  assert.equal(await (await downloadTaskFile(file.id, b)).text(), "reference");
  const [audit] = await sqlClient`select after_json as "after" from audit_logs where action='notification.delete' order by id desc limit 1`;
  assert.deepEqual(JSON.parse(audit.after), { requested: 1, deleted: 1 });
});

test("清理混入他人或未读目标整体拒绝，不产生合法部分删除", async () => {
  const task = await createTask(input(), a);
  const d = await detail(task.id);
  const make = (recipientId: number, readAt: Date | null) => ({ recipientId, taskId: task.id, roundId: d.rounds[0].id, title: "清理权限", message: "保留", readAt });
  const rows = await db.insert(schema.taskNotifications).values([
    make(b.studentId, new Date()), make(c.studentId, new Date()), make(b.studentId, null),
  ]).returning();
  await assert.rejects(deleteNotifications([rows[0].id, rows[1].id], b), errorCode("FORBIDDEN_NOTIFICATION"));
  await assert.rejects(deleteNotifications([rows[0].id, rows[2].id], b), errorCode("NOTIFICATION_UNREAD"));
  const remaining = await sqlClient`select id from task_notifications where id in ${sqlClient(rows.map((row) => row.id))}`;
  assert.equal(remaining.length, 3);
});

test("删除当前页及游标行后更早未加载消息仍可继续翻页", async () => {
  const task = await createTask(input(), a);
  const d = await detail(task.id);
  const rows = await db.insert(schema.taskNotifications).values(Array.from({ length: 405 }, (_, i) => ({
    recipientId: c.studentId, taskId: task.id, roundId: d.rounds[0].id,
    title: "清理分页", message: String(i), readAt: new Date(),
  }))).returning();
  const first = await notifications(c);
  assert.ok(first.nextCursor);
  const ids = first.messages.map((m) => m.id);
  assert.equal((await deleteNotifications(ids, c)).deleted, 200);
  const next = await notifications(c, first.nextCursor!);
  assert.equal(next.messages.length, 200);
  assert.ok(next.messages.every((m) => !ids.includes(m.id)));
  const last = await notifications(c, next.nextCursor!);
  assert.ok(last.messages.some((m) => m.id === rows[0].id));
  assert.ok(next.messages.some((m) => m.id === rows[204].id));
});

test("并发和反序重复清理同一集合收敛，不重复删除其他消息", async () => {
  const task = await createTask(input(), a);
  const d = await detail(task.id);
  const rows = await db.insert(schema.taskNotifications).values(Array.from({ length: 3 }, () => ({
    recipientId: b.studentId, taskId: task.id, roundId: d.rounds[0].id, title: "并发清理", message: "内容", readAt: new Date(),
  }))).returning();
  const ids = rows.map((row) => row.id);
  const results = await Promise.all([
    deleteNotifications(ids.slice(0, 2), b), deleteNotifications(ids.slice(0, 2).reverse(), b),
  ]);
  assert.equal(results.reduce((sum, r) => sum + r.deleted, 0), 2);
  assert.equal((await sqlClient`select id from task_notifications where id=${ids[2]}`).length, 1);
});

test("消息删除路由严格校验身份Origin确认和批次，重复删除成功且禁缓存", async () => {
  const task = await createTask(input(), a);
  const d = await detail(task.id);
  const [row] = await db.insert(schema.taskNotifications).values({
    recipientId: b.studentId, taskId: task.id, roundId: d.rounds[0].id, title: "路由清理", message: "内容", readAt: new Date(),
  }).returning();
  const body = { ids: [row.id], confirm: true };
  const req = (cookie?: string, data: unknown = body, requestOrigin = origin) => new Request(`${origin}/api/notifications`, {
    method: "DELETE", headers: { ...(cookie ? { cookie } : {}), origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  assert.equal((await notificationRoute.DELETE(req())).status, 401);
  const guest = await (await import("@/app/api/guest-session/route")).POST();
  assert.equal((await notificationRoute.DELETE(req(guest.headers.get("set-cookie")!.split(";", 1)[0]))).status, 403);
  assert.equal((await notificationRoute.DELETE(req(cookies[b.studentNo], body, "https://evil.invalid"))).status, 403);
  assert.equal((await notificationRoute.DELETE(req(cookies[a.studentNo]))).status, 403);
  for (const data of [{ ids: [row.id] }, { ...body, recipientId: b.studentId }, { ids: [], confirm: true }, { ids: [row.id, row.id], confirm: true }])
    assert.equal((await notificationRoute.DELETE(req(cookies[b.studentNo], data))).status, 422);
  const response = await notificationRoute.DELETE(req(cookies[b.studentNo]));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual((await response.json()).data, { deleted: 1 });
  assert.deepEqual((await (await notificationRoute.DELETE(req(cookies[b.studentNo]))).json()).data, { deleted: 0 });
  await db.update(schema.students).set({ enabled: false }).where(eq(schema.students.id, c.studentId));
  try { await assert.rejects(deleteNotifications([row.id], c), errorCode("UNAUTHORIZED")); }
  finally { await db.update(schema.students).set({ enabled: true }).where(eq(schema.students.id, c.studentId)); }
});

test("成员移出再加入只显示新指派，不复活旧提醒", async () => {
  for (const kind of ["announcement", "assigned"] as const) {
    const t = await createTask(input({ kind }), a);
    const original = (await notifications(b)).assignments.find(
      (m) => m.taskId === t.id,
    )!;
    assert.ok(original);
    let d = await detail(t.id);
    await commandTask(
      t.id,
      {
        action: "targets",
        expectedRevision: d.revision,
        directIds: [],
        groupIds: [],
        capacity: null,
      },
      a,
    );
    assert.equal(
      (await notifications(b)).assignments.some((m) => m.taskId === t.id),
      false,
    );
    d = await detail(t.id);
    await commandTask(
      t.id,
      {
        action: "targets",
        expectedRevision: d.revision,
        directIds: [b.studentId],
        groupIds: [],
        capacity: null,
      },
      a,
    );
    const current = (await notifications(b)).assignments.filter(
      (m) => m.taskId === t.id,
    );
    assert.equal(current.length, 1);
    assert.notEqual(current[0].id, original.id);
  }
});

test("个人消息越权拒绝，已读持久化，撤销指派不再弹窗", async () => {
  const t = await createTask(input(), a);
  const inbox = await notifications(b);
  const m = inbox.assignments.find((m) => m.taskId === t.id)!;
  assert.ok(m);
  await assert.rejects(
    readNotifications([m.id], c),
    errorCode("FORBIDDEN_NOTIFICATION"),
  );
  await readNotifications([m.id], b);
  assert.equal(
    (await notifications(b)).assignments.some((n) => n.id === m.id),
    false,
  );
  const d = await detail(t.id);
  await commandTask(
    t.id,
    { action: "cancel", expectedRevision: d.revision },
    a,
  );
  assert.equal(
    (await notifications(b)).assignments.some((n) => n.taskId === t.id),
    false,
  );
});
test("文件上传绑定下载校验与配额；未绑定仅本人，游客全部拒绝", async () => {
  const file = await uploadTaskFile(new File(["# 结果"], "结果.md"), b);
  await assert.rejects(
    downloadTaskFile(file.id, a),
    errorCode("FILE_NOT_FOUND"),
  );
  const t = await createTask(input(), a);
  const d = await detail(t.id);
  await commandTask(
    t.id,
    {
      action: "submit",
      roundId: d.rounds[0].id,
      expectedVersion: 0,
      requestKey: randomUUID(),
      body: "",
      links: [],
      fileIds: [file.id],
    },
    b,
  );
  const response = await downloadTaskFile(file.id, c);
  assert.equal(await response.text(), "# 结果");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const preview = await downloadTaskFile(file.id, c, true);
  assert.equal(await preview.text(), "# 结果");
  assert.equal(preview.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.match(preview.headers.get("content-disposition")!, /^inline;/);
  assert.equal(preview.headers.get("x-content-type-options"), "nosniff");
  await assert.rejects(
    uploadTaskFile(new File(["fake"], "fake.pdf"), b),
    errorCode("INVALID_FILE"),
  );
  process.env.TASK_USER_QUOTA_BYTES = "1";
  await assert.rejects(
    uploadTaskFile(new File(["quota"], "quota.txt"), b),
    errorCode("STORAGE_FULL"),
  );
  delete process.env.TASK_USER_QUOTA_BYTES;
});

test("预览鉴权不绕过未关联所有权、游客及匿名；长文本和Office下载回退", async () => {
  const file = await uploadTaskFile(new File(["参考资料"], "预览.txt"), a);
  const context = { params: Promise.resolve({ id: file.id }) };
  const request = (cookie?: string) => new Request(`${origin}/api/task-files/${file.id}?preview=1`, { headers: cookie ? { cookie } : {} });
  assert.equal((await fileRoute.GET(request(), context)).status, 401);
  assert.equal((await fileRoute.GET(request("bci_guest_access=1"), context)).status, 403);
  assert.equal((await fileRoute.GET(request(cookies[b.studentNo]), context)).status, 404);
  await createTask(input({ fileIds: [file.id] }), a);
  const response = await fileRoute.GET(request(cookies[b.studentNo]), context);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "参考资料");
  assert.match(response.headers.get("content-disposition")!, /^inline;/);
  const long = await uploadTaskFile(new File(["x".repeat(256 * 1024 + 1)], "长资料.txt"), a);
  await assert.rejects(downloadTaskFile(long.id, a, true), errorCode("FILE_PREVIEW_TOO_LARGE"));
  assert.equal((await downloadTaskFile(long.id, a)).status, 200);
  const office = await uploadTaskFile(new File([new Uint8Array([208,207,17,224,161,177,26,225])], "文档.doc"), a);
  await assert.rejects(downloadTaskFile(office.id, a, true), errorCode("FILE_PREVIEW_UNSUPPORTED"));
  assert.equal((await downloadTaskFile(office.id, a)).status, 200);
});
test("真实会话API写操作校验Origin、JSON和成员身份", async () => {
  const headers = {
    cookie: cookies[a.studentNo],
    origin,
    "content-type": "application/json",
  };
  const response = await taskRoute.POST(
    new Request(`${origin}/api/tasks`, {
      method: "POST",
      headers,
      body: JSON.stringify(input()),
    }),
  );
  assert.equal(response.status, 201);
  const id = (await response.json()).data.id;
  const badOrigin = await detailRoute.POST(
    new Request(`${origin}/api/tasks/${id}`, {
      method: "POST",
      headers: { ...headers, origin: "https://evil.invalid" },
      body: JSON.stringify({ action: "claim" }),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
  assert.equal(badOrigin.status, 403);
  const malformed = await taskRoute.POST(
    new Request(`${origin}/api/tasks`, { method: "POST", headers, body: "{" }),
  );
  assert.equal(malformed.status, 422);
  const form = new FormData();
  form.append("file", new File(["file"], "api.txt"));
  const upload = await fileUploadRoute.POST(
    new Request(`${origin}/api/task-files`, {
      method: "POST",
      headers: { cookie: cookies[a.studentNo], origin },
      body: form,
    }),
  );
  assert.equal(upload.status, 201);
});

test("微信一次性提醒：绑定校验、四类定向、并发去重和失败隔离", async (t) => {
  const { createHash } = await import("node:crypto");
  const { config, dispatch, kinds } = await import("@/lib/wechat-reminders");
  const route = await import("@/app/api/wechat-reminders/route");
  // HenuBCI field keys in payload order. Template IDs remain synthetic.
  const fields = {
    assignment: ["thing1", "name2", "time5", "date3"],
    delivery: ["thing1", "thing3", "time4", "phrase2"],
    review: ["thing2", "thing5", "thing6", "thing8"],
    deadline: ["thing1", "time8", "thing4", "thing5"],
  };
  const templates = Object.fromEntries(
    kinds.map((kind) => [
      kind,
      { id: kind.repeat(4), fields: fields[kind] },
    ]),
  );
  const env = {
    WECHAT_MINI_APP_ID: "test-app",
    WECHAT_MINI_APP_SECRET: "mock",
    WECHAT_REMINDER_TEMPLATES: JSON.stringify(templates),
    WECHAT_REMINDERS_ENABLED: "1",
    WECHAT_REMINDER_STUDENT_NO: "*",
    WECHAT_REMINDER_STAGE: "developer",
    WECHAT_REMINDER_KEY: "ab".repeat(32),
  };
  const previous = { ...process.env };
  t.after(async () => {
    for (const k of Object.keys(env))
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    await db
      .delete(schema.wechatBindings)
      .where(eq(schema.wechatBindings.userId, a.userId));
    await db
      .delete(schema.wechatBindings)
      .where(eq(schema.wechatBindings.userId, b.userId));
  });
  Object.assign(process.env, env, { WECHAT_REMINDERS_ENABLED: "0" });
  assert.equal(config(), undefined);
  process.env.WECHAT_REMINDERS_ENABLED = "1";
  process.env.WECHAT_REMINDER_STUDENT_NO = "";
  assert.equal(config(), undefined);
  process.env.WECHAT_REMINDER_STUDENT_NO = "*";
  const cfg = config()!;
  const sent: {
    touser: string;
    template_id: string;
    page: string;
    data: Record<string, { value: string }>;
  }[] = [];
  let fail = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      if (url.includes("jscode2session"))
        return Response.json({
          openid: new URL(url).searchParams.get("js_code"),
        });
      if (url.includes("stable_token"))
        return Response.json({ access_token: "mock", expires_in: 7200 });
      sent.push(JSON.parse(String(options.body)));
      if (fail) throw Error("offline");
      return Response.json({ errcode: 0 });
    },
  );
  const request = (actor: Actor | null, body?: object) =>
    new Request(origin + "/api/wechat-reminders", {
      headers: {
        origin,
        cookie: actor ? cookies[actor.studentNo] : "",
        "content-type": "application/json",
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
  const guest = request(null);
  guest.headers.set("cookie", "bci_guest_access=1");
  assert.equal((await route.GET(guest)).status, 403);
  const badOrigin = request(b, {action:"cancel",kind:"deadline"});
  badOrigin.headers.set("origin","https://other.invalid");
  assert.equal((await route.POST(badOrigin)).status,403);
  const forged = request(b,{action:"cancel",kind:"deadline",userId:a.userId});
  assert.equal((await route.POST(forged)).status,422);
  assert.equal((await route.GET(request(null))).status, 401);
  assert.equal((await (await route.GET(request(c))).json()).data.bind, true);
  for (const actor of [a, b]) {
    await db.insert(schema.wechatBindings).values({
      userId: actor.userId,
      identity: createHash("sha256")
        .update("test-app:" + actor.userId)
        .digest("hex"),
    });
  }
  async function grant(actor: Actor, kind: string, code = actor.userId) {
    const res = await route.POST(
      request(actor, {
        action: "subscribe",
        kind,
        template: templates[kind].id,
        code,
      }),
    );
    assert.equal(res.status, 200);
    return (await res.json()).data.ok;
  }
  process.env.WECHAT_REMINDER_STUDENT_NO = b.studentNo;
  const pilot = config()!;
  assert.deepEqual((await (await route.GET(request(a))).json()).data.options, []);
  assert.equal((await (await route.GET(request(b))).json()).data.options.length, 4);
  assert.equal((await route.POST(request(a, {
    action: "subscribe", kind: "delivery", template: templates.delivery.id, code: a.userId,
  }))).status, 409);
  assert.equal(await grant(b, "assignment", a.userId), false);
  assert.equal(await grant(b, "assignment"), true);
  assert.equal(await grant(b, "assignment"), false);
  assert.equal(await grant(b, "deadline"), true);
  process.env.WECHAT_REMINDER_STUDENT_NO = "*";
  assert.equal(await grant(a, "delivery"), true);
  assert.equal(await grant(b, "review"), true);
  const grants = await db.select().from(schema.wechatReminders);
  assert.equal(grants.length, 4);
  assert.ok(grants.every((g) => !g.recipient.includes(g.userId)));
  const task = await createTask(
    input({ deadline: new Date(Date.now() + 3600000).toISOString() }),
    a,
  );
  const before = await db.select().from(schema.taskNotifications);
  await Promise.all([dispatch(cfg), dispatch(cfg)]);
  assert.deepEqual(
    sent.map((m) => m.template_id).sort(),
    [templates.assignment.id, templates.deadline.id].sort(),
  );
  assert.ok(sent.every((m) => m.touser === b.userId));
  assert.deepEqual(await db.select().from(schema.taskNotifications), before);
  await submit(task.id, b);
  await grant(b, "deadline");
  await dispatch(pilot);
  assert.equal(sent.length, 2);
  await dispatch(cfg);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].touser, a.userId);
  assert.equal(sent[2].template_id, templates.delivery.id);
  await approve(task.id);
  await dispatch(cfg);
  assert.equal(sent.length, 4);
  assert.equal(sent[3].template_id, templates.review.id);
  assert.equal(sent[3].touser, b.userId);
  const payload = (kind: (typeof kinds)[number]) =>
    sent.find((m) => m.template_id === templates[kind].id)!.data;
  for (const kind of kinds) {
    assert.deepEqual(Object.keys(payload(kind)), fields[kind]);
    assert.ok(Object.values(payload(kind)).every((f) => f.value.length > 0));
  }
  const dateTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
  assert.match(payload("assignment").time5.value, dateTime);
  assert.match(payload("delivery").time4.value, dateTime);
  assert.match(payload("assignment").date3.value, dateTime);
  assert.equal(payload("assignment").date3.value, payload("deadline").time8.value);
  assert.equal(payload("review").thing6.value, "请进入任务查看详情");
  assert.match(payload("deadline").thing4.value, /^\d+分钟$/);
  assert.equal(payload("deadline").thing5.value, "请及时提交成果");
  assert.equal(payload("delivery").phrase2.value, "待验收");
  assert.equal(payload("review").thing5.value, "已通过");
  assert.equal(payload("review").thing8.value, payload("delivery").thing3.value);
  assert.ok(
    sent.every((m) =>
      m.page.startsWith("pages/index/index?task=" + task.id + "&round="),
    ),
  );
  await route.POST(request(b, { action: "cancel", kind: "deadline" }));
  assert.equal((await db.select().from(schema.wechatReminders)).length, 0);
  await grant(b, "assignment");
  await dispatch(cfg);
  assert.equal(sent.length, 4);
  const next = await createTask(
    input({ deadline: new Date(Date.now() + 7200000).toISOString() }),
    a,
  );
  fail = true;
  await dispatch(cfg);
  await dispatch(cfg);
  assert.equal(sent.length, 5);
  assert.equal((await detail(next.id)).status, "active");
  fail = false;
  await grant(b, "review");
  await submit(next.id, b);
  const d = await detail(next.id);
  await commandTask(
    next.id,
    {
      action: "review",
      roundId: d.rounds[0].id,
      submissionId: d.submissions[0].id,
      decision: "return",
      reason: "private-feedback",
    },
    a,
  );
  await dispatch(cfg);
  assert.equal(sent.length, 6);
  assert.ok(JSON.stringify(sent[5]).includes("需修改"));
  assert.ok(!JSON.stringify(sent).includes("private-feedback"));
  await grant(b, "review");
  await sqlClient`UPDATE wechat_reminders SET created_at=now()-interval '8 days' WHERE user_id=${b.userId}`;
  assert.equal(await grant(b, "review"), true);
  await db
    .delete(schema.wechatBindings)
    .where(eq(schema.wechatBindings.userId, b.userId));
  assert.equal((await db.select().from(schema.wechatReminders)).length, 0);
});

test("工作台只读本人当日课程、当前轮次及最新成果，共同交付不重复", async () => {
  const { GET } = await import("@/app/api/my/workbench/route");
  const get = (cookie: string, query = "") => GET(new Request(origin + "/api/my/workbench?" + query, { headers: { cookie } }));
  const view = async (actor: Actor, section = "summary") => {
    const res = await get(cookies[actor.studentNo], "section=" + section + "&studentId=" + c.studentId);
    assert.equal(res.status, 200);
    return (await res.json()).data;
  };
  assert.equal((await get("")).status, 401);
  assert.equal((await get("bci_guest_access=1")).status, 403);
  assert.equal((await get(cookies[b.studentNo], "offset=-1")).status, 422);
  await sqlClient`insert into semesters(name,start_date,end_date,is_current,week_count)
    select '工作台测试',d-7,d+21,true,5 from (select (now() at time zone 'Asia/Shanghai')::date d) t`;
  await sqlClient`insert into courses(student_id,semester_id,name,weekday,start_period,end_period,weeks)
    select u.id,s.id,'课程',extract(isodow from now() at time zone 'Asia/Shanghai'),1,2,array[w]::smallint[]
    from semesters s cross join students u cross join generate_series(1,2) w
    where s.is_current and u.id=${b.studentId}`;
  const before = await view(b);
  const pub = await view(a);
  assert.equal(before.memberId,b.studentId);
  assert.equal(pub.memberId,a.studentId);
  assert.equal(before.courses,1);
  assert.equal(pub.courses,0);
  assert.deepEqual(before.rows,[]);
  assert.equal((await view(b,"courses")).rows.length,1);
  const task = await createTask(input({delivery:"shared",directIds:[b.studentId,c.studentId],deadline:new Date(Date.now()+3600000).toISOString()}),a);
  const messages = await db.select().from(schema.taskNotifications);
  const due = await view(b,"due");
  assert.equal(due.todo,before.todo+1);
  assert.equal(due.due,before.due+1);
  assert.ok(due.rows.some((r:{id:number})=>r.id===task.id));
  assert.deepEqual(await db.select().from(schema.taskNotifications),messages);
  await submit(task.id,b);
  assert.equal((await view(b)).todo,before.todo);
  assert.equal((await view(a,"review")).review,pub.review+1);
  await submit(task.id,c,"替换",1);
  assert.equal((await view(a)).review,pub.review+1);
  await approve(task.id);
  assert.equal((await view(a)).review,pub.review);
});

test("个人消息检索跨页聚合、筛选、搜索、隔离且不改已读状态", async () => {
  const {POST}=await import("@/app/api/notifications/search/route");
  const search=(cookie:string,params:object)=>POST(new Request(origin+"/api/notifications/search",{
    method:"POST",headers:{cookie,origin,"content-type":"application/json"},body:JSON.stringify(params)
  }));
  const lookup=async(actor:Actor,params:object)=>{
    const res=await search(cookies[actor.studentNo],params);
    assert.equal(res.status,200);
    return (await res.json()).data;
  };
  assert.equal((await search("",{})).status,401);
  assert.equal((await search("bci_guest_access=1",{})).status,403);
  assert.equal((await search(cookies[a.studentNo],{recipientId:b.studentId})).status,422);
  const title="检索AbC%_";
  const task=await createTask(input({title}),a);
  const d=await detail(task.id);
  await db.insert(schema.taskNotifications).values(Array.from({length:25},(_,i)=>({
    taskId:task.id,roundId:d.rounds[0].id,title,message:'进度'+i,recipientId:b.studentId,readAt:i===0?new Date():null
  })));
  const before=await db.select().from(schema.taskNotifications);
  const q={keyword:'检索abc%_',grouped:true};
  const {messages}=await lookup(b,q);
  assert.equal(messages.length,1);
  assert.equal(messages[0].total,26);
  assert.equal(messages[0].unread,25);
  assert.equal((await lookup(c,{...q,taskId:task.id})).messages.length,0);
  const page=await lookup(b,{taskId:task.id,unread:true});
  assert.equal(page.messages.length,20);
  assert.equal((await lookup(b,{taskId:task.id,before:page.nextCursor,unread:true})).messages.length,5);
  assert.equal((await lookup(b,{keyword:title,category:"assignment"})).messages.length,1);
  assert.deepEqual(await db.select().from(schema.taskNotifications),before);
  await submit(task.id,b);
  assert.equal((await lookup(a,{keyword:title,category:"submission"})).messages.length,1);
  await approve(task.id);
  assert.equal((await lookup(b,{keyword:title,category:"review"})).messages.length,1);
});

test("只读快照：重开、历史版本、验收、附件、名单漂移与权限", async () => {
  const route = await import("@/app/api/tasks/[id]/snapshot/route");
  const file = await uploadTaskFile(new File(["模拟任务资料"], "要求.txt"), a);
  const result = await uploadTaskFile(new File(["模拟成果"], "成果.md"), b);
  const { id } = await createTask(input({
    fileIds: [file.id],
    personalAssignments: [{ studentId: b.studentId, description: "核对样例" }],
  }), a);
  const first = (await detail(id)).rounds[0];
  for (let i = 1; i <= 4; i++) {
    await commandTask(id, {
      action: "submit", roundId: first.id, expectedVersion: i - 1, requestKey: randomUUID(),
      body: "版本" + i, links: ["https://example.invalid/result"], fileIds: i === 4 ? [result.id] : [],
    }, b);
    await commandTask(id, {
      action: "review", roundId: first.id, submissionId: (await detail(id)).submissions[0].id,
      decision: i === 4 ? "approve" : "return", reason: i === 4 ? "通过核对" : "补充" + i,
    }, a);
  }
  await commandTask(id, {
    action: "reopen", expectedRevision: (await detail(id)).revision, claimsOpen: false, deadline: null,
  }, a);
  const current = (await detail(id)).rounds[0];
  const other = await createTask(input(), c);
  const foreign = (await detail(other.id)).rounds[0];
  const get = (cookie: string, query = "", key = String(id)) => route.GET(
    new Request(origin + "/api/tasks/" + key + "/snapshot" + query, { headers: { cookie } }),
    { params: Promise.resolve({ id: key }) },
  );
  assert.equal((await get("")).status, 401);
  assert.equal((await get("bci_guest_access=1")).status, 403);
  const mine = cookies[b.studentNo];
  for (const bad of ["?before=-1", "?roundId=0", "?before=2&before=3", "?studentId=2"])
    assert.equal((await get(mine, bad)).status, 422);
  assert.equal((await get(mine, "", "bad")).status, 422);
  assert.equal((await get(mine, "", "9007199254740991")).status, 404);
  assert.equal((await get(mine, "?roundId=" + foreign.id)).status, 404);
  // A normal taskDetail would now add C, change the revision and send notifications.
  await db.update(schema.taskRounds).set({ directIds: [b.studentId, c.studentId] })
    .where(eq(schema.taskRounds.id, current.id));
  const state = () => sqlClient`
    select (select jsonb_agg(t order by id) from collab_tasks t) tasks,
           (select jsonb_agg(t order by id) from task_rounds t) rounds,
           (select jsonb_agg(t order by id) from task_participants t) roster,
           (select jsonb_agg(t order by id) from task_submissions t) submissions,
           (select jsonb_agg(t order by id) from task_events t) events,
           (select jsonb_agg(t order by id) from task_files t) files,
           (select jsonb_agg(t order by id) from task_notifications t) notifications`;
  const before = await state();
  const response = await get(mine);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const { data } = await response.json();
  assert.equal(data.round.id, current.id);
  assert.equal(data.round.number, 2);
  assert.equal(data.round.description, "任务要求");
  assert.equal(data.round.myAssignment, "核对样例");
  assert.equal(data.round.attachments[0].id, file.id);
  assert.equal(data.members.length, 1);
  assert.equal(data.members[0].name, b.name);
  assert.equal(data.members[0].mine, true);
  assert.deepEqual(data.submissions.map((s: {version: number}) => s.version), [4, 3, 2]);
  const [latest, earlier] = data.submissions;
  assert.equal(latest.roundId, first.id);
  assert.equal(latest.attachments[0].id, result.id);
  assert.equal(latest.feedback, "通过核对");
  assert.equal(latest.reviewer, a.name);
  assert.equal(latest.status, "approved");
  assert.equal(earlier.feedback, "补充3");
  assert.equal(earlier.status, "returned");
  assert.doesNotMatch(JSON.stringify(data), /studentNo|studentId|requestKey|sha256|subjectKey|directIds/);
  const last = (await (await get(mine, "?before=" + data.nextBefore)).json()).data;
  assert.equal(last.submissions.length, 1);
  assert.equal(last.submissions[0].body, "版本1");
  assert.equal(last.nextBefore, null);
  const old = (await (await get(mine, "?roundId=" + first.id)).json()).data;
  assert.equal(old.round.outcome, "completed");
  const otherViewer = (await (await get(cookies[c.studentNo], "?roundId=" + current.id)).json()).data;
  assert.equal(otherViewer.round.myAssignment, null);
  assert.deepEqual(otherViewer.submissions, []);
  assert.deepEqual(await state(), before);
  assert.equal((await detail(id)).members.filter(m => m.roundId === current.id && m.active).length, 2);
});

test("附件直达登录、注册成员回读，API 仍然返回 401/403", async () => {
  const file = await uploadTaskFile(new File(["示例内容"], "预览.txt"), a);
  await createTask(input({ fileIds: [file.id] }), a);
  const path = "/api/task-files/" + file.id + "?preview=1";
  const get = (headers: Record<string,string>) => fileRoute.GET(new Request(origin + path,{headers}),{params:Promise.resolve({id:file.id})});
  for (const cookie of ["", "bci_guest_access=1"]) {
    const response = await get({cookie, "sec-fetch-mode":"navigate"});
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("location")!,origin).searchParams.get("next"),path);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    assert.equal((await get({cookie})).status, cookie ? 403 : 401);
  }
  const preview = await get({cookie:cookies[b.studentNo],"sec-fetch-mode":"navigate"});
  assert.equal(preview.status,200);
  assert.equal(await preview.text(),"示例内容");
});

test("只读任务搜索校验成员权限、文字、日期与分页，不同步名单或消息", async () => {
  const route = await import("@/app/api/tasks/search/route");
  const prefix = "SEARCH_TEST_" + randomUUID();
  const { id } = await createTask(input({ title: prefix, description: "资料%说明" }), a);
  const round = (await detail(id)).rounds[0];
  await db.update(schema.taskRounds).set({ directIds:[b.studentId,c.studentId] })
    .where(eq(schema.taskRounds.id,round.id));
  const state = () => sqlClient`
    select (select jsonb_agg(t order by id) from collab_tasks t) tasks,
           (select jsonb_agg(t order by id) from task_participants t) roster,
           (select jsonb_agg(t order by id) from task_notifications t) notifications`;
  const before = await state();
  const get = (q: string, cookie = cookies[b.studentNo]) => route.GET(
    new Request(origin + "/api/tasks/search?" + q, {headers:{cookie}}));
  assert.equal((await get("", "")).status,401);
  assert.equal((await get("", "bci_guest_access=1")).status,403);
  for (const q of ["before=-1","before=2&before=5","start=2025-02-30","status=no","studentId=1",
                   "start=2025-01-02&end=2025-01-01"])
    assert.equal((await get(q)).status,422);
  const q = new URLSearchParams({keyword:prefix.toLowerCase(), publisher:a.name, status:"active"});
  const response = await get(q.toString());
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  const {data} = await response.json();
  assert.deepEqual(data.tasks.map((x:{id:number}) => x.id), [id]);
  assert.doesNotMatch(JSON.stringify(data),/studentId|studentNo|description|personalAssignments/);
  const lookup = async (q:string) => (await (await get(q)).json()).data;
  assert.equal((await lookup("keyword="+encodeURIComponent("资料%说明"))).tasks[0].id,id);
  for (const filter of ["before="+id,"start=2099-01-01","end=2000-01-01"])
    assert.equal((await lookup(q.toString()+"&"+filter)).tasks.length,0);
  const date = new Date(Date.parse(data.tasks[0].createdAt)+28800000).toISOString().slice(0,10);
  assert.equal((await lookup(q.toString()+"&start="+date+"&end="+date)).tasks.length,1);
  assert.deepEqual(await state(),before);
});

test("未关联附件分页和按编号复核始终限本人", async () => {
  const data = Array.from({length: 51}, () => ({
    creatorId: a.studentId, id: randomUUID(), name: "模拟.txt", size: 1, sha256: "0".repeat(64),
  }));
  await db.insert(schema.taskFiles).values(data);
  try {
    const first = await unboundFiles(a);
    const next = await unboundFiles(a, 50);
    assert.ok(first.hasMore);
    assert.equal(first.files.length, 50);
    const id = next.files[0].id;
    assert.ok(!first.files.some(f => f.id === id));
    assert.equal((await unboundFiles(a, 0, id)).files[0].id, id);
    assert.deepEqual((await unboundFiles(b, 0, id)).files, []);
  } finally {
    await sqlClient`delete from task_files where id in ${sqlClient(data.map(f => f.id))}`;
  }
});
