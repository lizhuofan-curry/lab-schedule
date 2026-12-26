import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_CALLS_LIMIT,
  DAILY_TOKENS_LIMIT,
  DEFAULT_GLOBAL_DAILY_CALLS,
  DEFAULT_GLOBAL_DAILY_TOKENS,
  deriveConversationTitle,
  extractReplyMeta,
  formatUsage,
  globalDailyLimits,
  isGlobalQuotaExhausted,
  isSameOriginRequest,
  isUsageExhausted,
  parseConversationId,
  serializeConversationRow,
  serializeTurnRow,
  shanghaiUsageDate,
  validateBrowserFetchContext,
} from "./assistant-store.ts";
import {
  assistantInput,
  buildModelContext,
  createAbuseGuard,
  extractClientIp,
  isModelAllowedForMember,
} from "./assistant-model.ts";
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

test("全站每日总预算熔断：支持环境变量覆盖、非法值回退与双阈值熔断", () => {
  const defaults = globalDailyLimits({});
  assert.equal(defaults.callsLimit, DEFAULT_GLOBAL_DAILY_CALLS);
  assert.equal(defaults.tokensLimit, DEFAULT_GLOBAL_DAILY_TOKENS);

  const custom = globalDailyLimits({
    ASSISTANT_GLOBAL_DAILY_CALLS: "120",
    ASSISTANT_GLOBAL_DAILY_TOKENS: "250000",
  });
  assert.deepEqual(custom, { callsLimit: 120, tokensLimit: 250000 });

  const invalid = globalDailyLimits({
    ASSISTANT_GLOBAL_DAILY_CALLS: "-5",
    ASSISTANT_GLOBAL_DAILY_TOKENS: "abc",
  });
  assert.deepEqual(invalid, defaults);

  assert.equal(isGlobalQuotaExhausted({ calls: 119, tokens: 249999 }, custom), false);
  assert.equal(isGlobalQuotaExhausted({ calls: 120, tokens: 0 }, custom), true);
  assert.equal(isGlobalQuotaExhausted({ calls: 1, tokens: 250000 }, custom), true);
});

test("IP + 账号双维度防护：单 IP 并发、多号轮换限流与连续触发 10 分钟外部模型冷却", () => {
  const ipHeaders = new Headers({
    "x-forwarded-for": "203.0.113.10, 10.0.0.1",
  });
  assert.equal(extractClientIp(ipHeaders), "203.0.113.10");
  assert.equal(extractClientIp(new Headers()), "127.0.0.1");

  const guard = createAbuseGuard({
    ipPerMinute: 25,
    ipMaxConcurrent: 3,
    strikeWindowMs: 5 * 60_000,
    strikeThreshold: 5,
    cooldownMs: 10 * 60_000,
  });
  const t0 = 1_700_000_000_000;

  // 同 IP 3 个并发占用
  const r1 = guard.acquire({ studentId: 1, ip: "198.51.100.2", model: true, time: t0 });
  const r2 = guard.acquire({ studentId: 2, ip: "198.51.100.2", model: true, time: t0 });
  const r3 = guard.acquire({ studentId: 3, ip: "198.51.100.2", model: true, time: t0 });
  assert.equal(r1.ok && r2.ok && r3.ok, true);

  // 第 4 个不同账号同 IP 并发被拦
  const r4 = guard.acquire({ studentId: 4, ip: "198.51.100.2", model: true, time: t0 });
  assert.equal(r4.ok, false);
  if (!r4.ok) assert.equal(r4.reason, "ip_concurrent");

  if (r1.ok) r1.release();
  if (r2.ok) r2.release();
  if (r3.ok) r3.release();

  // 多号轮换打满单 IP 每分钟 25 次（上面已用 3 次，再放行 22 次）
  for (let i = 0; i < 22; i++) {
    const res = guard.acquire({
      studentId: 100 + i,
      ip: "198.51.100.2",
      model: true,
      time: t0 + 1000,
    });
    assert.equal(res.ok, true);
    if (res.ok) res.release();
  }

  // 再触发 4 次限流（加上前面并发拦截 1 次，共 5 次）触发 10 分钟外部模型冷却
  for (let i = 0; i < 4; i++) {
    const blocked = guard.acquire({
      studentId: 200 + i,
      ip: "198.51.100.2",
      model: true,
      time: t0 + 2000,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.reason, "ip_rate");
  }

  // 2 分钟后（窗口已过 1 分钟，但仍在 10 分钟冷却期内）：外部模型被冷却拦截，站内只读放行
  const cooled = guard.acquire({
    studentId: 300,
    ip: "198.51.100.2",
    model: true,
    time: t0 + 120_000,
  });
  assert.equal(cooled.ok, false);
  if (!cooled.ok) assert.equal(cooled.reason, "cooldown");

  const localAllowed = guard.acquire({
    studentId: 300,
    ip: "198.51.100.2",
    model: false,
    time: t0 + 120_000,
  });
  assert.equal(localAllowed.ok, true);
  if (localAllowed.ok) localAllowed.release();

  // 11 分钟后冷却解除
  const recovered = guard.acquire({
    studentId: 300,
    ip: "198.51.100.2",
    model: true,
    time: t0 + 11 * 60_000,
  });
  assert.equal(recovered.ok, true);
  if (recovered.ok) recovered.release();
});

test("防反代特征校验：验证 Sec-Fetch-Site 与 Sec-Fetch-Mode 同源约束", () => {
  const env = { BETTER_AUTH_URL: "https://lab.example" };
  const okReq = new Request("https://lab.example/api/assistant", {
    method: "POST",
    headers: {
      Origin: "https://lab.example",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
    },
  });
  assert.equal(validateBrowserFetchContext(okReq, env).ok, true);

  for (const extra of [
    { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" },
    { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Mode": "cors" },
    { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate" },
    { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "navigate" },
  ]) {
    const badReq = new Request("https://lab.example/api/assistant", {
      method: "POST",
      headers: { Origin: "https://lab.example", ...extra },
    });
    const res = validateBrowserFetchContext(badReq, env);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 403);
  }
});

test("外部模型灰度白名单：未配置默认开放，配置后按学号或内部 ID 精确放行", () => {
  assert.equal(
    isModelAllowedForMember({ studentId: 7, studentNo: "2024001" }, {}),
    true,
  );
  const env = { ASSISTANT_MODEL_ALLOWLIST: "2024001, 42" };
  assert.equal(
    isModelAllowedForMember({ studentId: 7, studentNo: "2024001" }, env),
    true,
  );
  assert.equal(
    isModelAllowedForMember({ studentId: 42, studentNo: "2024999" }, env),
    true,
  );
  assert.equal(
    isModelAllowedForMember({ studentId: 8, studentNo: "2024002" }, env),
    false,
  );
});

test("定期清理过期 IP 时保留进行中的请求、窗口内违规和未结束的冷却", () => {
  const guard = createAbuseGuard({ ipMaxConcurrent: 1, strikeThreshold: 2 });
  const params = { studentId: 41, ip: "198.51.100.1", model: true };
  const start = Date.parse("2026-12-31T15:59:59Z");
  const active = guard.acquire({ ...params, time: start });
  assert.ok(active.ok);
  guard.recordViolation({ ...params, time: start });
  const blocked = guard.acquire({ ...params, time: start + 60_001 });
  assert.ok(!blocked.ok);
  assert.equal(blocked.reason, "ip_concurrent");
  active.release();
  const cooling = guard.acquire({ ...params, time: start + 400_000 });
  assert.ok(!cooling.ok);
  assert.equal(cooling.reason, "cooldown");
  const local = guard.acquire({ ...params, time: start + 400_001, model: false });
  assert.ok(local.ok);
  local.release();
  assert.ok(guard.acquire({ ...params, time: start + 660_002 }).ok);
});
