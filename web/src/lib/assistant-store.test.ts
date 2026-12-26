import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_CALLS_LIMIT,
  DAILY_TOKENS_LIMIT,
  deriveConversationTitle,
  extractReplyMeta,
  formatUsage,
  isSameOriginRequest,
  isUsageExhausted,
  parseConversationId,
  serializeConversationRow,
  serializeTurnRow,
  shanghaiUsageDate,
} from "./assistant-store.ts";
import { assistantInput, buildModelContext } from "./assistant-model.ts";
import { buildNotificationsCardMeta } from "./assistant.ts";

test("会话标题提取：裁剪空白、最多 24 个 Unicode 字符且不截断表情", () => {
  assert.equal(deriveConversationTitle("   今天   下午   有什么课？  "), "今天 下午 有什么课？");
  assert.equal(deriveConversationTitle("   "), "新对话");
  const longText = "一二三四五六七八九十十一十二十三十四十五十六十七十八十九二十";
  assert.equal(Array.from(deriveConversationTitle(longText)).length, 24);
  const withEmoji = "😀".repeat(30);
  assert.equal(Array.from(deriveConversationTitle(withEmoji)).length, 24);
});

test("会话 ID 解析严格校验正整数边界", () => {
  assert.equal(parseConversationId("1"), 1);
  assert.equal(parseConversationId("42"), 42);
  for (const bad of ["0", "-1", "01", "1.5", "abc", "", "9999999999"]) {
    assert.equal(parseConversationId(bad), null);
  }
});

test("每日配额按北京时间自然日划分并正确判定上限", () => {
  assert.equal(
    shanghaiUsageDate(new Date("2026-12-31T15:59:59Z")),
    "2026-12-31",
  );
  assert.equal(
    shanghaiUsageDate(new Date("2026-12-31T16:00:00Z")),
    "2027-01-01",
  );
  const okUsage = formatUsage(59, 119999);
  assert.equal(okUsage.callsLimit, DAILY_CALLS_LIMIT);
  assert.equal(okUsage.tokensLimit, DAILY_TOKENS_LIMIT);
  assert.equal(isUsageExhausted(okUsage), false);
  assert.equal(isUsageExhausted({ calls: 60, tokens: 0 }), true);
  assert.equal(isUsageExhausted({ calls: 1, tokens: 120000 }), true);
});

test("消息元数据提取与反序列化完整还原三段式结构化卡片", () => {
  const cardMeta = buildNotificationsCardMeta([{ title: "新任务提醒" }], false);
  const extracted = extractReplyMeta({
    text: "未读通知\n• 新任务提醒",
    href: "/notifications",
    label: "消息中心",
    ...cardMeta,
  });
  assert.ok(extracted);
  assert.equal(extracted?.card?.kind, "notifications");
  assert.equal(extracted?.href, "/notifications");

  assert.equal(extractReplyMeta({ text: "纯文本回复" }), null);

  const now = new Date("2026-12-27T08:00:00Z");
  const conv = serializeConversationRow({
    id: 7,
    title: "未读消息",
    pinned: true,
    createdAt: now,
    updatedAt: now,
  });
  assert.deepEqual(conv, {
    id: 7,
    title: "未读消息",
    pinned: true,
    createdAt: "2026-12-27T08:00:00.000Z",
    updatedAt: "2026-12-27T08:00:00.000Z",
  });

  const turn = serializeTurnRow({
    id: 11,
    question: "未读消息",
    model: false,
    replyText: "未读通知\n• 新任务提醒",
    replyMeta: extracted,
    status: "ok",
    error: null,
    createdAt: now,
  });
  assert.equal(turn.q, "未读消息");
  assert.equal(turn.reply.card?.kind, "notifications");
  assert.equal(turn.reply.href, "/notifications");
  assert.equal(turn.reply.label, "消息中心");
  assert.ok(turn.reply.lead);
  assert.ok(turn.reply.sourceNote);
});

test("同源校验拦截跨源请求", () => {
  const reqOk = new Request("https://lab.example/api/assistant/conversations/1", {
    method: "DELETE",
    headers: { Origin: "https://lab.example" },
  });
  assert.equal(
    isSameOriginRequest(reqOk, { BETTER_AUTH_URL: "https://lab.example" }).ok,
    true,
  );

  const reqEvil = new Request(
    "https://lab.example/api/assistant/conversations/1",
    {
      method: "DELETE",
      headers: { Origin: "https://evil.example" },
    },
  );
  const res = isSameOriginRequest(reqEvil, {
    BETTER_AUTH_URL: "https://lab.example",
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.status, 403);
});

test("assistantInput 兼容可选 conversationId 与 ephemeral，并保持严格校验", () => {
  const defaultParsed = assistantInput.parse({
    question: "今日课表",
    model: false,
    detail: false,
  });
  assert.equal(defaultParsed.ephemeral, false);
  assert.equal(defaultParsed.conversationId, undefined);

  const withFields = assistantInput.parse({
    question: "继续刚才的话题",
    model: true,
    detail: false,
    conversationId: 12,
    ephemeral: true,
    history: [],
  });
  assert.equal(withFields.conversationId, 12);
  assert.equal(withFields.ephemeral, true);

  for (const invalid of [
    { conversationId: 0 },
    { conversationId: -5 },
    { conversationId: 1.5 },
    { ephemeral: "yes" },
    { studentId: 99 },
  ]) {
    assert.equal(
      assistantInput.safeParse({
        question: "测试",
        model: false,
        detail: false,
        ...invalid,
      }).success,
      false,
    );
  }
});

test("长对话上下文压缩：预算内原样保留，超限时保留最近完整轮次并压缩更早轮次", () => {
  const shortHistory = [
    { q: "第一问", text: "第一答" },
    { q: "第二问", text: "第二答" },
  ];
  const shortCtx = buildModelContext(shortHistory, 12000);
  assert.equal(shortCtx.length, 4);
  assert.equal(shortCtx[0].role, "user");
  assert.equal(shortCtx[0].content, "第一问");

  const longHistory = [
    { q: "关于脑电滤波的第一轮提问", text: "甲".repeat(4500) },
    { q: "关于伪迹去除的第二轮提问", text: "乙".repeat(4500) },
    { q: "关于特征提取的第三轮提问", text: "丙".repeat(4500) },
    { q: "最新一轮提问", text: "最新一轮完整回答" },
  ];
  const compressed = buildModelContext(longHistory, 12000);
  assert.equal(compressed[0].role, "system");
  assert.match(compressed[0].content, /更早对话摘要/);
  assert.match(compressed[0].content, /脑电滤波/);
  const lastAssistant = compressed[compressed.length - 1];
  const lastUser = compressed[compressed.length - 2];
  assert.equal(lastUser.role, "user");
  assert.equal(lastUser.content, "最新一轮提问");
  assert.equal(lastAssistant.role, "assistant");
  assert.equal(lastAssistant.content, "最新一轮完整回答");

  const totalChars = compressed.reduce((sum, m) => sum + m.content.length, 0);
  assert.ok(totalChars <= 12000, `expected <= 12000, got ${totalChars}`);
});
