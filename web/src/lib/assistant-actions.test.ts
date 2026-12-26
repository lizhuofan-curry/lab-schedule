import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actionConfirmBodySchema,
  buildActionDraftCard,
  classifyWriteIntent,
  isAssistantWritesEnabled,
  parseCreateTaskDraft,
  parseCreateWorkDraft,
  parseDraftId,
} from "./assistant-actions.ts";
import { isAssistantCard } from "./assistant-card-types.ts";
import { plan } from "./assistant-plan.ts";

test("ASSISTANT_WRITES_ENABLED 默认关闭，仅显式置为 1 时开启", () => {
  assert.equal(isAssistantWritesEnabled({}), false);
  assert.equal(isAssistantWritesEnabled({ ASSISTANT_WRITES_ENABLED: "0" }), false);
  assert.equal(
    isAssistantWritesEnabled({ ASSISTANT_WRITES_ENABLED: "true" }),
    false,
  );
  assert.equal(isAssistantWritesEnabled({ ASSISTANT_WRITES_ENABLED: "1" }), true);
});

test("草稿 ID 严格校验正整数边界", () => {
  assert.equal(parseDraftId("1"), 1);
  assert.equal(parseDraftId("999"), 999);
  for (const bad of ["0", "-1", "01", "1.5", "abc", "", "9999999999"]) {
    assert.equal(parseDraftId(bad), null);
  }
});

test("受控写意图分类准确区分三类合法操作与不支持的危险写操作", () => {
  assert.equal(
    classifyWriteIntent("帮我给脑机算法组新建一个明天截止的任务：完成预处理脚本"),
    "create_task",
  );
  assert.equal(
    classifyWriteIntent("记录一条个人工作进展：已完成信号滤波联调"),
    "create_work",
  );
  assert.equal(
    classifyWriteIntent("帮我把未读通知全部标记已读"),
    "mark_notifications_read",
  );
  for (const readAllQ of [
    "把我的未读通知全部标记为已读",
    "把消息标为已读",
    "未读通知设为已读",
    "全部已读",
  ]) {
    assert.equal(plan(readAllQ, []).kind, "write");
    assert.equal(classifyWriteIntent(readAllQ), "mark_notifications_read");
  }
  assert.equal(classifyWriteIntent("帮我删除周三的高数课"), "unsupported");
  assert.equal(classifyWriteIntent("修改张三的课表"), "unsupported");

  // 确认 plan() 正确识别记录个人工作为 write，且不误伤只读“工作记录/周报”
  assert.equal(plan("记录一条个人工作进展：完成基线测试", []).kind, "write");
  assert.equal(plan("本周工作记录", []).kind, "report");
});

test("任务草稿解析支持目标小组/成员、截止日期、交付方式与本人兜底", () => {
  const groups = [{ id: 10, name: "脑机算法组" }];
  const members = [
    { id: 1, name: "张三" },
    { id: 2, name: "李四" },
  ];
  const self = { id: 1, name: "张三" };

  const draft = parseCreateTaskDraft(
    "给脑机算法组布置一个明天截止的共同交付任务「完成脑电特征提取」",
    { today: "2026-12-27", groups, members, self },
  );
  assert.equal(draft.title, "完成脑电特征提取");
  assert.deepEqual(draft.groupIds, [10]);
  assert.deepEqual(draft.directIds, []);
  assert.equal(draft.deadlineDate, "2026-12-28");
  assert.equal(draft.delivery, "shared");

  const fallback = parseCreateTaskDraft("新建一个任务：整理周会纪要", {
    today: "2026-12-27",
    groups,
    members,
    self,
  });
  assert.equal(fallback.title, "整理周会纪要");
  assert.deepEqual(fallback.directIds, [1]);
  assert.equal(fallback.deadlineDate, null);
  assert.equal(fallback.delivery, "individual");
});

test("个人工作草稿解析支持状态识别与标题提取", () => {
  const doneWork = parseCreateWorkDraft("记录一条个人工作：已完成脑电数据清洗");
  assert.equal(doneWork.status, "completed");
  assert.equal(doneWork.title, "已完成脑电数据清洗");

  const pausedWork = parseCreateWorkDraft("登记个人工作进展：暂停模型量化实验");
  assert.equal(pausedWork.status, "paused");
  assert.match(pausedWork.title, /量化实验/);

  const activeWork = parseCreateWorkDraft("记录一条工作进展：正在联调在线接口");
  assert.equal(activeWork.status, "active");
});

test("确认接口 edits 参数严格 Zod 校验", () => {
  assert.equal(actionConfirmBodySchema.safeParse({}).success, true);
  assert.equal(
    actionConfirmBodySchema.safeParse({
      edits: {
        title: "修改后的任务标题",
        description: "补充提交格式要求",
        deadlineDate: "2026-12-31",
      },
    }).success,
    true,
  );
  assert.equal(
    actionConfirmBodySchema.safeParse({
      edits: { deadlineDate: null, status: "completed" },
    }).success,
    true,
  );
  for (const invalid of [
    { edits: { title: "   " } },
    { edits: { deadlineDate: "2026/12/31" } },
    { edits: { status: "deleted" } },
    { edits: { studentId: 2 } },
    { extraField: true },
  ]) {
    assert.equal(actionConfirmBodySchema.safeParse(invalid).success, false);
  }
});

test("ActionDraftCard 构建与 isAssistantCard 守卫覆盖四种状态", () => {
  const expiresAt = new Date("2026-12-27T12:15:00Z");
  const pendingCard = buildActionDraftCard({
    id: 5,
    kind: "create_task",
    status: "pending",
    payload: {
      title: "提交实验报告",
      description: "提交 PDF 版本",
      delivery: "individual",
      deadlineDate: "2026-12-30",
      groupIds: [1],
      directIds: [],
      targetNames: ["算法组（小组）"],
    },
    expiresAt,
  });
  assert.equal(isAssistantCard(pendingCard), true);
  assert.equal(pendingCard.badge, "待本人确认");
  assert.ok(pendingCard.editable);
  assert.equal(pendingCard.result, undefined);

  const confirmedCard = buildActionDraftCard({
    id: 5,
    kind: "create_task",
    status: "confirmed",
    payload: {
      title: "提交实验报告",
      description: "提交 PDF 版本",
      delivery: "individual",
      deadlineDate: "2026-12-30",
      groupIds: [1],
      directIds: [],
      targetNames: ["算法组（小组）"],
    },
    expiresAt,
    resultMeta: {
      summary: "已发布任务「提交实验报告」（编号 #18）。",
      href: "/tasks",
      label: "查看任务",
      recordId: 18,
    },
  });
  assert.equal(isAssistantCard(confirmedCard), true);
  assert.equal(confirmedCard.badge, "已执行");
  assert.equal(confirmedCard.editable, undefined);
  assert.equal(confirmedCard.result?.recordId, 18);

  const cancelledCard = buildActionDraftCard({
    id: 6,
    kind: "mark_notifications_read",
    status: "cancelled",
    payload: { notificationIds: [1, 2], count: 2, previewTitles: ["通知A"] },
    expiresAt,
  });
  assert.equal(cancelledCard.badge, "已取消");
  assert.equal(cancelledCard.editable, undefined);
});
