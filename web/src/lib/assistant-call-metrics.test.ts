import test from "node:test";
import assert from "node:assert/strict";
import { callMetrics } from "./assistant-call-metrics.ts";
import { providerUsage } from "./assistant-model.ts";

test("只使用最后一份累计用量，分项矛盾或缺失时保留总量，零命中与未知分开", async () => {
  const sample = { total_tokens: 9, prompt_tokens: 7, completion_tokens: 2 };
  for (const [raw, expected] of [
    [{ total_tokens: 9 }, [null, null, null]],
    [{ ...sample, prompt_tokens: -1 }, [null, null, null]],
    [{ ...sample, completion_tokens: 4 }, [null, null, null]],
    [{ ...sample, prompt_cache_hit_tokens: 8 }, [7, 2, null]],
    [{ ...sample, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 1 }, [7, 2, null]],
    [{ ...sample, prompt_cache_hit_tokens: 3, prompt_tokens_details: { cached_tokens: 4 } }, [7, 2, null]],
    [{ ...sample, prompt_cache_hit_tokens: 3, prompt_tokens_details: { cached_tokens: 3 } }, [7, 2, 3]],
    [{ ...sample, prompt_cache_hit_tokens: 0 }, [7, 2, 0]],
  ] as const) {
    const m = callMetrics("demo", "chat", false, async () => new Response());
    await m.request("unused");
    m.tokens(3, providerUsage.parse({ total_tokens: 3, prompt_tokens: 3, completion_tokens: 0, prompt_cache_hit_tokens: 2 }));
    m.tokens(9, providerUsage.parse(raw));
    m.finish("ok");
    const row = m.read()!;
    assert.equal(row.totalTokens, 9);
    assert.deepEqual([row.promptTokens, row.completionTokens, row.cachedTokens], expected);
  }
});

test("只计实际发起的请求，幂等结算，保留零用量和缺失用量之间的差别", async () => {
  const noCall = callMetrics("s", "chat", false, fetch);
  noCall.finish("ok");
  assert.equal(noCall.read(), undefined);
  for (const status of [200, 429, 503, 504]) {
    const metric = callMetrics("V4-pro", "selector", true, async () => new Response("secret", { status }));
    await metric.request("https://private.invalid/");
    if (status === 200) metric.tokens(0);
    metric.finish("ok");
    metric.finish("error");
    const row = metric.read();
    assert.ok(row);
    assert.equal(row.outcome, status === 200 ? "ok" : status === 429 ? "rate_limit" : status === 504 ? "timeout" : "unavailable");
    assert.equal(row.totalTokens, status === 200 ? 0 : null);
    assert.doesNotMatch(JSON.stringify(row), /private|secret/);
  }
});
test("取消和超时场景不写入上游错误原文", async () => {
  for (const outcome of ["cancelled", "timeout"]) {
    const signal = new AbortController();
    const m = callMetrics("https://secret.invalid", "chat", true, async () => {throw Error("private");});
    try {
      await m.request("unused");
    } catch (e) {
      signal.abort();
      m.fail(e, signal.signal, outcome === "timeout");
    }
    assert.equal(m.read()?.outcome, outcome);
    assert.doesNotMatch(JSON.stringify(m.read()), /private|secret/);
  }
});
