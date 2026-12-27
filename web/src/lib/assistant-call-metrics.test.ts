import test from "node:test";
import assert from "node:assert/strict";
import { callMetrics } from "./assistant-call-metrics.ts";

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
