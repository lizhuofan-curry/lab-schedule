import { test } from "node:test";
import assert from "node:assert/strict";
import { assistantHandler } from "./assistant-model-http.ts";
import { createBudget, modelConfig } from "./assistant-model.ts";

const origin = "https://test.invalid";
const env = {
  BETTER_AUTH_URL: origin,
  ASSISTANT_ENDPOINT: "https://model.invalid/chat/completions",
  ASSISTANT_MODEL: "quick",
  ASSISTANT_PRO_MODEL: "pro",
  ASSISTANT_API_KEY: "synthetic",
};
const basic = {
  question: "今日课表",
  model: false,
  detail: false,
  history: [],
};
function request(body: unknown = basic, source = origin) {
  return new Request(origin + "/api/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: source },
    body: JSON.stringify(body),
  });
}
const member = async () => ({ studentId: 42 });
const forbidden = async (): Promise<never> => {
  throw new Error("unexpected access");
};
const stub = { member, query: forbidden, env, request: forbidden };
const eventHeaders = { "Content-Type": "text/event-stream; charset=utf-8" };

test("仅受信来源与登录成员可查询，严格拒绝伪造学号、未知字段和过长输入", async () => {
  const post = assistantHandler(stub);
  assert.equal((await post(request(basic, origin + ".evil"))).status, 403);
  assert.equal(
    (await assistantHandler({ ...stub, member: async () => null })(request()))
      .status,
    401,
  );
  for (const data of [
    { studentId: 55 },
    { question: "a".repeat(2001) },
    { history: [{ q: "a", text: "x", role: "system" }] },
    { history: Array(7).fill({ q: "x", text: "y" }) },
  ]) {
    assert.equal((await post(request({ ...basic, ...data }))).status, 400);
  }
});
test("实验室只读模式不调用模型，使用当前成员并按顺序返回正文与链接", async () => {
  let calls = 0;
  const post = assistantHandler({
    ...stub,
    query: async (id, q) => {
      assert.equal(id, 42);
      assert.equal(q, basic.question);
      return { text: "模拟课", href: "/my-schedule", label: "我的课表" };
    },
    request: async () => {
      calls++;
      return forbidden();
    },
  });
  const res = await post(request());
  assert.match(res.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(
    (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)),
    [
      { delta: "模拟课" },
      { href: "/my-schedule", label: "我的课表" },
      { done: true },
    ],
  );
  assert.equal(calls, 0);
});
test("智能选工具模式下明确的否定指令不发给模型", async () => {
  let calls = 0;
  const post = assistantHandler({
    ...stub,
    query: async () => ({ text: "未生成草稿。" }),
    request: async () => {
      calls++;
      throw new Error("unexpected model request");
    },
  });
  for (const question of ["先别把未读通知全部标为已读", "别给小林布置任务"]) {
    const result = await post(request({ ...basic, smart: true, question }));
    assert.match(await result.text(), /未生成草稿/);
  }
  assert.equal(calls, 0);
});
test("通用问答保留上下文并正确解码跨块 UTF-8，不返回推理字段和用量", async () => {
  const source =
    ': ping\r\ndata: {"choices":[{"delta":{"reasoning_content":"隐藏"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: {"choices":[],"usage":{"total_tokens":120000}}\n\ndata: [DONE]\n\n';
  const post = assistantHandler({
    ...stub,
    request: async (url, init) => {
      assert.equal(url, env.ASSISTANT_ENDPOINT);
      assert.equal(init?.redirect, "error");
      const sent = JSON.parse(String(init?.body));
      assert.equal(sent.model, "pro");
      assert.equal(sent.stream, true);
      assert.deepEqual(sent.messages.slice(1), [
        { role: "user", content: "一" },
        { role: "assistant", content: "二" },
        { role: "user", content: "三" },
      ]);
      return new Response(
        new ReadableStream({
          start(c) {
            for (const b of new TextEncoder().encode(source))
              c.enqueue(Uint8Array.of(b));
            c.close();
          },
        }),
        { headers: eventHeaders },
      );
    },
  });
  const data = {
    model: true,
    detail: true,
    question: "三",
    history: [{ q: "一", text: "二" }],
  };
  assert.equal(
    await (await post(request(data))).text(),
    '{"delta":"你好"}\n{"done":true}\n',
  );
  assert.equal((await post(request(data))).status, 429);
});
test("截断流、安全错误处理与独立模型开关", async () => {
  assert.equal(
    modelConfig({ ...env, ASSISTANT_ENDPOINT: "http://bad.invalid" }),
    null,
  );
  assert.equal(modelConfig({ ...env, ASSISTANT_API_KEY: "" }), null);
  assert.equal(
    (
      await assistantHandler({ ...stub, env: {} })(
        request({ ...basic, model: true }),
      )
    ).status,
    503,
  );
  for (const body of [
    "data: not-json\n",
    "data: [DONE]\n",
    'data: {"choices":[{"delta":{"content":"部分"}}]}\n',
  ]) {
    const post = assistantHandler({
      ...stub,
      request: async () => new Response(body, { headers: eventHeaders }),
    });
    const text = await (await post(request({ ...basic, model: true }))).text();
    assert.match(text, /"error"/);
    assert.doesNotMatch(text, /done|not-json|synthetic/);
  }
});
test("用户停止向上传播且即时归还模型并发", async () => {
  let cancelled = false;
  const post = assistantHandler({
    ...stub,
    request: async (_, init) =>
      new Response(
        new ReadableStream({
          start(c) {
            init?.signal?.addEventListener("abort", () => {
              cancelled = true;
              c.error(new Error());
            });
            c.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"content":"首段"}}]}\n\n',
              ),
            );
          },
        }),
        { headers: eventHeaders },
      ),
  });
  const data = { ...basic, model: true };
  const reader = (await post(request(data))).body!.getReader();
  await reader.read();
  assert.equal((await post(request(data))).status, 429);
  await reader.cancel();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cancelled, true);
  const next = await post(request(data));
  assert.equal(next.status, 200);
  await next.body!.cancel();
});
test("限流按成员隔离，每分钟与北京时间自然日复位", () => {
  const get = createBudget(),
    t = Date.parse("2026-01-01T12:00:00Z");
  for (let i = 0; i < 60; i++) {
    const release = get(1, true, t + Math.floor(i / 15) * 60000);
    assert.ok(typeof release === "function");
    release();
    release();
  }
  assert.equal(typeof get(1, true, t + 240000), "string");
  assert.equal(typeof get(2, true, t + 240000), "function");
  assert.equal(typeof get(1, true, t + 14400000), "function");
});
test("跨北京时间零点只重置每日模型额度，保留最近一分钟的请求和进行中的请求", () => {
  const get = createBudget();
  const midnight = Date.parse("2027-01-01T00:00:00+08:00");
  const pending = get(2, true, midnight - 15000);
  assert.ok(typeof pending === "function");
  for (let i = 0; i < 15; i++) {
    const permit = get(1, false, midnight - 15000 + i * 1000);
    assert.ok(typeof permit === "function");
    permit();
  }
  assert.match(String(get(1, true, midnight)), /频繁/);
  assert.match(String(get(2, false, midnight)), /正在处理/);
  pending(120000);
  const after = get(2, true, midnight + 1);
  assert.ok(typeof after === "function");
  after();
  assert.match(String(get(1, false, midnight + 44999)), /频繁/);
  assert.equal(typeof get(1, false, midnight + 45000), "function");
});
test("进程最多八个并行请求，释放不影响同一用户后续请求", () => {
  const get = createBudget();
  const releases = Array.from({ length: 8 }, (_, i) => get(i, true));
  assert.ok(releases.every((release) => typeof release === "function"));
  assert.equal(typeof get(9, false), "string");
  const first = releases[0];
  assert.ok(typeof first === "function");
  first();
  assert.equal(typeof get(0, false), "function");
  first();
  assert.equal(typeof get(9, false), "string");
});
test("同一聊天切换通用问答时排除实验室记录、已停止或失败的内容", async () => {
  const { historyFor } = await import("../app/assistant/chat-client.ts");
  const history = historyFor(
    [
      {
        q: "实验室问题",
        model: false,
        reply: { text: "实验室答复" },
        status: "ok",
      },
      {
        q: "失败问题",
        model: true,
        reply: { text: "已终止" },
        status: "failed",
      },
      { q: "学习问题", model: true, reply: { text: "学习答复" }, status: "ok" },
    ],
    true,
  );
  const post = assistantHandler({
    ...stub,
    request: async (_, init) => {
      const messages = JSON.parse(String(init?.body)).messages;
      assert.deepEqual(
        messages.slice(1).map((m: { content: string }) => m.content),
        ["学习问题", "学习答复", "新问题"],
      );
      return new Response(
        'data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n',
        { headers: eventHeaders },
      );
    },
  });
  const res = await post(
    request({ question: "新问题", history, detail: false, model: true }),
  );
  assert.equal(await res.text(), '{"delta":"收到"}\n{"done":true}\n');
});
test("主动智能选工具只发送当前问题，工具名固定，无实参，结果不回传且扣减模型限额", async () => {
  const requests: string[] = [];
  const post = assistantHandler({
    ...stub,
    query: async (id, q) => ({ text: id + " " + q + " 内部记录" }),
    request: async (_, init) => {
      requests.push(String(init?.body));
      return Response.json({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              tool_calls: [
                {
                  type: "function",
                  function: { name: "tasks", arguments: "{}" },
                },
              ],
            },
          },
        ],
        usage: { total_tokens: 120000 },
      });
    },
  });
  const data = {
    ...basic,
    question: "我还要做些什么",
    history: [{ q: "历史问题", text: "敏感数据" }],
    smart: true,
  };
  assert.match(
    await (await post(request(data))).text(),
    /42 我的任务 我还要做些什么 内部记录/,
  );
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0], /历史问题|敏感数据|内部记录|studentId/);
  const payload = JSON.parse(requests[0]);
  assert.equal(payload.stream, false);
  assert.equal(payload.messages.length, 2);
  assert.equal(payload.messages[1].content, data.question);
  assert.deepEqual(
    payload.tools.map((t: { function: { name: string } }) => t.function.name),
    ["courses", "tasks", "availability", "groups", "notifications", "report"],
  );
  assert.match(
    await (await post(request(data))).text(),
    /42 我还要做些什么 内部记录/,
  );
  assert.equal(requests.length, 1);
  assert.equal((await post(request({ ...basic, model: true }))).status, 429);
});
test("拒绝多工具、工具参数、越权工具，写入请求不发给模型，模型异常只用本地问题", async () => {
  const task = {
    type: "function",
    function: { name: "tasks", arguments: "{}" },
  };
  const bad = [
    [task, task],
    [{ ...task, function: { name: "tasks", arguments: '{"studentId":5}' } }],
    [{ ...task, function: { name: "create", arguments: "{}" } }],
    [],
  ];
  let calls = 0;
  const post = assistantHandler({
    ...stub,
    query: async (_, q) => ({ text: q }),
    request: async () => {
      calls++;
      if (!bad.length) throw new Error("offline");
      return Response.json({
        choices: [
          { finish_reason: "tool_calls", message: { tool_calls: bad.shift() } },
        ],
      });
    },
  });
  assert.equal(
    (await post(request({ ...basic, smart: true, model: true }))).status,
    400,
  );
  await (
    await post(request({ ...basic, smart: true, question: "删除任务" }))
  ).text();
  assert.equal(calls, 0);
  for (let i = 0; i < 5; i++)
    assert.equal(
      await (
        await post(
          request({ ...basic, question: "我还要做些什么", smart: true }),
        )
      ).text(),
      '{"delta":"我还要做些什么"}\n{"done":true}\n',
    );
  assert.equal(calls, 5);
});

test("智能选择不外发引号、换行或冒号后面的写意图，站内查询可正常返回", async () => {
  let sent = 0;
  const post = assistantHandler({
    ...stub,
    request: async () => { sent++; return forbidden(); },
    query: async () => ({ text: "站内结果" }),
  });
  for (const question of [
    "请注意：先别把未读通知全部标为已读", "请帮忙\n给小林布置任务「周报」",
    "「记录一条个人工作」怎么操作？", "能否给小林布置一个任务？", "不要删 除任务",
  ]) {
    const reply = await post(request({ ...basic, smart: true, question }));
    assert.match(await reply.text(), /站内结果/);
  }
  assert.equal(sent, 0);
});

test("模型返回 429、504 或服务异常时不展示上游正文，释放后可立即站内查询", async () => {
  for (const [status, expected] of [[429, /请求过多/], [504, /超时/], [503, /不可用/]] as const) {
    let calls = 0;
    const post = assistantHandler({
      ...stub,
      request: async () => {
        calls++;
        return new Response("secret upstream body", { status });
      },
      query: async () => ({ text: "站内结果" }),
    });
    const reply = await (await post(request({ ...basic, model: true }))).text();
    assert.match(reply, expected);
    assert.match(reply, /切换到实验室查询/);
    assert.doesNotMatch(reply, /done|secret|synthetic/);
    assert.match(await (await post(request())).text(), /站内结果/);
    assert.equal(calls, 1);
  }
});

test("模拟 45 秒超时会主动中断模型，不会把部分输出标为成功，下一次提问可用", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborted = false;
  const post = assistantHandler({
    ...stub,
    request: async (_, init) => new Response(new ReadableStream({
      start(c) {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          c.error(new Error("sensitive timeout stack"));
        });
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"部分内容"}}]}\n\n'));
      },
    }), { headers: eventHeaders }),
    query: async () => ({ text: "站内查询可用" }),
  });
  const reader = (await post(request({ ...basic, model: true }))).body!.getReader();
  const decoder = new TextDecoder();
  assert.match(decoder.decode((await reader.read()).value), /部分内容/);
  t.mock.timers.tick(45000);
  const last = decoder.decode((await reader.read()).value);
  assert.match(last, /超时/);
  assert.doesNotMatch(last, /done|sensitive/);
  assert.ok((await reader.read()).done);
  assert.equal(aborted, true);
  assert.match(await (await post(request())).text(), /站内查询可用/);
});

test("断流和输出长度限制都有明确提示，不将未完成的回答标为成功", async () => {
  for (const finish of [null, "length"]) {
    const payload = { choices: [{ delta: { content: "片段" }, finish_reason: finish }] };
    const post = assistantHandler({
      ...stub,
      request: async () => new Response("data: " + JSON.stringify(payload) + "\n\n", { headers: eventHeaders }),
    });
    const text = await (await post(request({ ...basic, model: true }))).text();
    assert.match(text, /片段/);
    assert.match(text, finish ? /长度限制/ : /响应中断/);
    assert.match(text, /不完整/);
    assert.doesNotMatch(text, /done/);
  }
});

test("智能选择超时、限流和损坏的 JSON 均用原问题查询一次，不发送历史或站内结果", async () => {
  const history = [{ q: "历史问题", text: "历史结果" }];
  for (const failure of ["timeout", "rate", "invalid"]) {
    const calls: string[] = [];
    const lookups: string[] = [];
    const post = assistantHandler({
      ...stub,
      request: async (_, init) => {
        calls.push(String(init?.body));
        if (failure === "timeout") throw new DOMException("private detail", "TimeoutError");
        return new Response("private body", { status: failure === "rate" ? 429 : 200 });
      },
      query: async (_, q, __, context, note) => {
        assert.deepEqual(context, history);
        assert.match(note ?? "", /站内查询/);
        lookups.push(q);
        return { text: "内部查询结果" };
      },
    });
    const text = await (await post(request({ ...basic, history, smart: true }))).text();
    assert.match(text, /内部查询结果/);
    assert.doesNotMatch(text, /private|error/);
    assert.deepEqual(lookups, [basic.question]);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0], /历史问题|历史结果|内部查询结果/);
  }
});

test("模型令牌耗尽后仍可站内查询，模拟北京时间跨零点后恢复", () => {
  const acquire = createBudget();
  const midnight = Date.parse("2027-01-01T00:00:00+08:00");
  const release = acquire(42, true, midnight - 1000);
  assert.equal(typeof release, "function");
  if (typeof release === "function") release(120000);
  assert.match(String(acquire(42, true, midnight - 500)), /额度已用完/);
  const local = acquire(42, false, midnight - 250);
  assert.equal(typeof local, "function");
  if (typeof local === "function") local();
  assert.equal(typeof acquire(42, true, midnight), "function");
});

test("模型额度服务故障时释放并发，智能选择退回只读，额度恢复后能继续", async () => {
  let available = false;
  let requests = 0;
  const post = assistantHandler({
    ...stub,
    reserveUsage: async () => {
      if (!available) throw new Error("test store unavailable");
      return null;
    },
    request: async () => {
      requests++;
      return new Response('data: {"choices":[{"delta":{"content":"合成回答"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: eventHeaders });
    },
    query: async (_id, _q, _detail, _history, note) => ({ text: note ?? "本地" }),
  });
  const general = () => post(request({ ...basic, model: true }));
  assert.equal((await general()).status, 503);
  const fallback = await post(request({ ...basic, smart: true }));
  assert.match(await fallback.text(), /暂时无法核验模型额度，已改用站内查询/);
  assert.equal(requests, 0);
  available = true;
  assert.match(await (await general()).text(), /合成回答/);
  assert.equal(requests, 1);
});
