import { knowledgeQuestion } from "@/lib/knowledge";
import { AsyncLocalStorage } from "node:async_hooks";
import { assistantHandler } from "@/lib/assistant-model-http";
import { maySelectReadTool } from "@/lib/assistant-model-tools";
import {
  assistantInput,
  createAbuseGuard,
  extractClientIp,
  isModelAllowedForMember,
  modelConfig,
} from "@/lib/assistant-model";
import { plan, siteOperation } from "@/lib/assistant-plan";
import { getCurrentMember } from "@/lib/server-auth";
import { queryAssistant } from "@/lib/assistant-tools";
import { purgeTemporaryDrafts } from "@/lib/assistant-draft-retention";
import type { AssistantReply } from "@/lib/assistant-card-types";
import {
  addDailyModelTokens,
  getDailyUsage,
  recordConversationTurn,
  reserveDailyModelQuota,
  shanghaiUsageDate,
  validateBrowserFetchContext,
  verifyConversationOwnership,
  type AssistantUsage,
} from "@/lib/assistant-store";

type RequestSlot = {
  member?: Awaited<ReturnType<typeof getCurrentMember>>;
  reply?: AssistantReply;
  ephemeral: boolean;
  readOnly: boolean;
  taskChat?: import("@/lib/assistant-model").TaskChat;
  conversationId?: number;
  taskForm?: import("@/lib/assistant-model").TaskForm;
  fallbackNote?: string;
  requestTime: Date;
  usage?: AssistantUsage;
};

const requestStore = new AsyncLocalStorage<RequestSlot>();
const abuseGuard = createAbuseGuard();

const ndjsonHeaders = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Accel-Buffering": "no",
};

function fail(status: number, error: string) {
  return new Response(JSON.stringify({ error }) + "\n", {
    status,
    headers: ndjsonHeaders,
  });
}

function hardenedHeaders(source: Headers) {
  const out = new Headers(source);
  out.set("Cache-Control", "private, no-store");
  out.set("X-Content-Type-Options", "nosniff");
  out.set("X-Robots-Tag", "noindex, nofollow");
  out.delete("Access-Control-Allow-Origin");
  out.delete("Access-Control-Allow-Credentials");
  return out;
}

async function readJsonBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > 512 * 1024) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function memberFromStore(headers: Headers) {
  const slot = requestStore.getStore();
  if (slot && slot.member !== undefined) return slot.member;
  return getCurrentMember(headers);
}

async function queryWithCardCapture(
  studentId: number,
  question: string,
  detail: boolean,
  history: { q: string; text: string }[],
  fallbackNote?: string,
) {
  const slot = requestStore.getStore();
  if (slot?.taskChat && slot.readOnly) {
    slot.reply = { text: "当前入口只支持查询，请使用新版网页或小程序的布置任务入口。" };
    return slot.reply;
  }
  const reply: AssistantReply = slot?.taskChat
    ? await (await import("@/lib/assistant-actions")).prepareChatTask(
        studentId, question, shanghaiUsageDate(slot.requestTime), slot.taskChat, slot.ephemeral, slot.conversationId)
    : await queryAssistant(studentId, question, detail, history, slot?.ephemeral, slot?.readOnly, slot?.taskForm, slot?.member ?? undefined);
  const note = fallbackNote ?? slot?.fallbackNote;
  if (note) reply.sourceNote = [note, reply.sourceNote].filter(Boolean).join(" ");
  if (slot) slot.reply = reply;
  return reply;
}

function buildCardEvent(reply: AssistantReply) {
  const event: Record<string, unknown> = {};
  if (typeof reply.lead === "string" && reply.lead) event.lead = reply.lead;
  if (reply.card) event.card = reply.card;
  if (Array.isArray(reply.followUps) && reply.followUps.length > 0) {
    event.followUps = reply.followUps.slice(0, 3);
  }
  if (typeof reply.sourceNote === "string" && reply.sourceNote) {
    event.sourceNote = reply.sourceNote;
  }
  return Object.keys(event).length > 0 ? event : null;
}

const basePost = assistantHandler({
  member: memberFromStore,
  query: queryWithCardCapture,
  env: process.env,
  async reserveUsage(studentId) {
    const slot = requestStore.getStore();
    if (!slot) throw new Error("Missing assistant request context");
    const quota = await reserveDailyModelQuota(studentId, slot.requestTime, process.env);
    slot.usage = quota.usage;
    return quota.ok ? null : quota.reason ?? "member";
  },
  async recordAttempt(studentId, attempt) {
    const slot = requestStore.getStore();
    if (!slot || slot.member?.studentId !== studentId) throw new Error("Missing request context");
    const [{ db }, { assistantModelCalls }] = await Promise.all([import("@/db"), import("@/db/schema")]);
    await db.insert(assistantModelCalls).values({
      ...attempt, studentId, usageDate: shanghaiUsageDate(slot.requestTime),
    });
  },
  // Both model adapters already validate usage. Store the final cumulative
  // total once, even when the stream ends early, on the reservation's date.
  async recordUsage(studentId, total) {
    const slot = requestStore.getStore();
    if (slot) slot.usage = await addDailyModelTokens(studentId, total, slot.requestTime);
  },
});

export function OPTIONS() {
  return fail(403, "不允许跨站预检访问助手接口。");
}

export async function POST(req: Request) {
  const fetchCheck = validateBrowserFetchContext(req, process.env);
  if (!fetchCheck.ok) return fail(fetchCheck.status, fetchCheck.error);
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return fail(415, "请刷新助手页面重试。");
  }

  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return fail(503, "暂时无法验证登录，请稍后重试。");
  }
  if (!user) return fail(401, "请先使用注册成员账号登录。");

  const parsed = assistantInput.safeParse(
    await readJsonBody(req).catch(() => null),
  );
  if (!parsed.success) {
    return fail(400, "请将问题控制在 1 至 2000 字，或新建对话后重试。");
  }
  const input = parsed.data;
  if (input.taskForm && input.question !== "准备发布任务")
    return fail(400, "请通过任务表单重新生成草稿。");
  if (input.taskChat && input.taskForm) return fail(400, "请一次只创建一份任务草稿。");
  if (!input.taskChat && knowledgeQuestion(input.question) !== undefined)
    return fail(400, "请打开实验室工具中的知识库检索，问题未发送给模型。");
  const useLocal = siteOperation(input.question) || Boolean(input.taskForm || input.taskChat);
  const data = useLocal
    ? { ...input, model: false, smart: false, history: [] }
    : input;
  if (input.smart && input.model) return fail(400, "请仅选择一种问答模式。");

  if (!data.ephemeral && data.conversationId !== undefined) {
    let owned;
    try {
      owned = await verifyConversationOwnership(
        user.studentId,
        data.conversationId,
      );
    } catch {
      return fail(500, "校验对话归属失败，请稍后重试。");
    }
    if (!owned) return fail(404, "未找到该对话记录。");
  }

  const local = plan(data.question, data.history);
  let effectiveSmart = data.smart;
  const smartNeedsModel = () => effectiveSmart && maySelectReadTool(local.kind, data.question);
  let fallbackNote: string | undefined;

  const modelAllowed = isModelAllowedForMember(user, process.env);
  if (!modelAllowed) {
    if (data.model) {
      return fail(
        403,
        "当前账号尚未在通用问答灰度白名单内，可继续使用实验室只读查询。",
      );
    }
    if (smartNeedsModel()) {
      effectiveSmart = false;
      fallbackNote = "当前账号未启用智能选择，已改用站内查询。";
    }
  }

  const clientIp = extractClientIp(req.headers);
  const willUseModel = Boolean(
    (data.model || smartNeedsModel()) && modelConfig(process.env, data.detail),
  );

  let ipGuard = abuseGuard.acquire({
    studentId: user.studentId,
    ip: clientIp,
    model: willUseModel,
  });
  if (!ipGuard.ok && ipGuard.reason === "cooldown" && !data.model && smartNeedsModel()) {
    effectiveSmart = false;
    fallbackNote = "智能选择暂时限流，已改用站内查询。";
    ipGuard = abuseGuard.acquire({
      studentId: user.studentId,
      ip: clientIp,
      model: false,
    });
  }
  if (!ipGuard.ok) return fail(429, ipGuard.message);

  const releaseIp = ipGuard.release;
  let handoffToStream = false;

  try {
    const requestTime = new Date();
    const forwardPayload =
      effectiveSmart === data.smart ? data : { ...data, smart: effectiveSmart };
    const forwardedReq = new Request(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(forwardPayload),
      signal: req.signal,
    });

    // A failed sweep must not prevent a read-only query. The next request will retry.
    await purgeTemporaryDrafts().catch(() => {
      console.warn("助手临时草稿清理失败，将在下次提问时重试。");
    });
    const slot: RequestSlot = {
      member: user, requestTime, ephemeral: data.ephemeral, fallbackNote,
      // An opt-out only. Never grant a capability based on a client header.
      taskForm: data.taskForm, taskChat: data.taskChat, conversationId: data.conversationId,
      readOnly: req.headers.get("x-henubci-assistant-mode") === "read-only",
    };
    const res = await requestStore.run(slot, () => basePost(forwardedReq));
    if (res.status === 429 && !slot.usage) {
      abuseGuard.recordViolation({ studentId: user.studentId, ip: clientIp });
    }
    if (
      !res.ok ||
      !res.body ||
      !res.headers.get("content-type")?.includes("application/x-ndjson")
    ) {
      return new Response(res.body, {
        status: res.status,
        headers: hardenedHeaders(res.headers),
      });
    }

    const decoder = new TextDecoder("utf-8");
    const encoder = new TextEncoder();
    let buffer = "";
    let injected = false;
    let hasError = false;
    let accumulatedText = "";
    let capturedHref: string | undefined;
    let capturedLabel: string | undefined;

    const emitLine = async (
      rawLine: string,
      controller: TransformStreamDefaultController<Uint8Array>,
    ) => {
      if (rawLine.trim()) {
        try {
          const parsedLine = JSON.parse(rawLine) as Record<string, unknown>;
          if (typeof parsedLine.error === "string") {
            hasError = true;
          }
          if (typeof parsedLine.delta === "string") {
            accumulatedText += parsedLine.delta;
          }
          if (
            typeof parsedLine.href === "string" &&
            typeof parsedLine.label === "string"
          ) {
            capturedHref = parsedLine.href;
            capturedLabel = parsedLine.label;
          }
          if (!injected && parsedLine.done === true) {
            injected = true;
            if (!data.model && slot.reply) {
              const cardEvent = buildCardEvent(slot.reply);
              if (cardEvent) {
                controller.enqueue(
                  encoder.encode(JSON.stringify(cardEvent) + "\n"),
                );
              }
            }

            // A response can finish on a different billing day. Keep its tokens
            // on the original reservation, but show today's remaining allowance.
            let latestUsage = shanghaiUsageDate(requestTime) === shanghaiUsageDate()
              ? slot.usage : undefined;
            try {
              latestUsage ??= await getDailyUsage(user.studentId);
            } catch {
              // Keep streaming resilient even if usage refresh fails.
            }

            const metaEvent: Record<string, unknown> = {};
            if (!data.ephemeral && !hasError && accumulatedText.trim()) {
              const finalReply: AssistantReply =
                !data.model && slot.reply
                  ? slot.reply
                  : {
                      text: accumulatedText,
                      ...(capturedHref && capturedLabel
                        ? { href: capturedHref, label: capturedLabel }
                        : {}),
                    };
              try {
                const saved = await recordConversationTurn({
                  studentId: user.studentId,
                  conversationId: data.conversationId,
                  question: data.question,
                  model: data.model,
                  reply: finalReply,
                  status: "ok",
                });
                if (saved) {
                  metaEvent.conversationId = saved.conversationId;
                  metaEvent.title = saved.title;
                }
              } catch {
                // Do not fail an already-delivered answer if persistence fails.
              }
            }
            if (latestUsage) {
              metaEvent.usage = latestUsage;
            }
            if (Object.keys(metaEvent).length > 0) {
              controller.enqueue(
                encoder.encode(JSON.stringify(metaEvent) + "\n"),
              );
            }
          }
        } catch {
          // Keep malformed or partial lines untouched.
        }
      }
      controller.enqueue(encoder.encode(rawLine + "\n"));
    };

    const transform = new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const rawLine of lines) {
          await emitLine(rawLine, controller);
        }
      },
      async flush(controller) {
        buffer += decoder.decode();
        if (buffer.length > 0) await emitLine(buffer, controller);
      },
    });

    // Cancellation skips flush(). Settle the forwarding pipe on either path.
    void res.body.pipeTo(transform.writable, { signal: req.signal }).then(releaseIp, releaseIp);
    handoffToStream = true;
    const headers = hardenedHeaders(res.headers);
    if (useLocal) headers.set("X-HenuBCI-Response-Mode", "local");
    return new Response(transform.readable, {
      status: res.status,
      headers,
    });
  } finally {
    if (!handoffToStream) releaseIp();
  }
}
