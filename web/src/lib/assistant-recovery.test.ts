import test from "node:test";
import assert from "node:assert/strict";
import { applyReceipt } from "./assistant-receipt.ts";
import { buildActionDraftCard } from "./assistant-actions.ts";
import {
  fetchActionDraft, historyFor, keepReceipts, reconcileDraft, streamAnswer, type Turn,
} from "../app/assistant/chat-client.ts";

function draft(id: number, status: "pending" | "confirmed" | "cancelled" | "expired") {
  return buildActionDraftCard({
    id, kind: "create_work", status,
    payload: { title: "测量", description: "合成记录", status: "active" },
    resultMeta: status === "confirmed" ? {summary: "已保存测量。", recordId: 2} : null,
    expiresAt: "2026-12-27T00:15:00Z",
  });
}
function turn(id: number): Turn {
  return {id, q: "记录工作", model: false, status: "ok",
    reply: { text: "请确认保存", sourceNote: "请确认", card: draft(id,"pending") }};
}

test("按草稿编号对账，响应乱序和切换会话不覆盖其他卡片或终态", () => {
  const input = [turn(5), turn(9)];
  const saved = reconcileDraft(input, draft(9, "confirmed"));
  assert.equal(saved[0], input[0]);
  assert.equal(saved[1].reply.text, "已保存测量。");
  assert.equal(saved[1].reply.sourceNote, undefined);
  for (const status of ["cancelled", "pending", "expired"] as const) {
    assert.deepEqual(reconcileDraft(saved, draft(9, status)), saved);
  }
  assert.deepEqual(reconcileDraft(input, draft(20, "confirmed")), input);
  assert.deepEqual(reconcileDraft(input, { ...draft(9, "confirmed"), actionKind:"create_task" }), input);
  assert.deepEqual(keepReceipts(input, saved), saved);
  assert.deepEqual(keepReceipts(saved, input), saved);
});

test("终态不能再次编辑，取消和过期不继续提示确认", () => {
  for (const status of ["cancelled", "expired", "confirmed"] as const) {
    const card = draft(1, status);
    const reply = applyReceipt(turn(1).reply, card);
    assert.equal(card.editable, undefined);
    assert.doesNotMatch([card.title, reply.text, reply.sourceNote].join(" "), /请确认|待本人确认/);
    assert.equal(Boolean(card.result), status === "confirmed");
  }
});

test("回查只请求本人回执，不把编号错误、无结果或损坏的响应当成已执行", async t => {
  const good = draft(2, "confirmed");
  const list = [draft(3, "confirmed"), {...good, result:undefined}, null, good];
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/assistant/actions/2");
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal);
    return Response.json({card:list[reads++]});
  });
  for (let i=0; i<3; i++) await assert.rejects(fetchActionDraft(2));
  assert.equal((await fetchActionDraft(2)).result?.recordId, 2);
  assert.equal(reads, 4);
});

test("通用问答只包含已完成的模型对话，断流不报告成功", async t => {
  const history = historyFor([turn(1), {...turn(2), model:true, status:"failed"},
    {model:true, q:"一般问题", reply:{text:"合成回答"}, status:"ok"}], true);
  assert.deepEqual(history, [{q:"一般问题", text:"合成回答"}]);
  t.mock.method(globalThis,"fetch", async () => new Response('{"delta":"不完整"}\n', {
    headers: {"content-type":"application/x-ndjson"},
  }));
  const error = await streamAnswer({ question:"测试", model:true, detail:false, history },
    new AbortController().signal, () => {});
  assert.match(error ?? "", /中断/);
});
