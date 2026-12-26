import { AsyncLocalStorage } from "node:async_hooks";
import { assistantHandler } from "@/lib/assistant-model-http";
import {
  assistantInput,
  createAbuseGuard,
  extractClientIp,
  isModelAllowedForMember,
  modelConfig,
} from "@/lib/assistant-model";
import { plan } from "@/lib/assistant-plan";
import { getCurrentMember } from "@/lib/server-auth";
import { queryAssistant } from "@/lib/assistant-tools";
import type { AssistantReply } from "@/lib/assistant-card-types";
import {
  addDailyModelTokens,
  getDailyUsage,
  recordConversationTurn,
  reserveDailyModelQuota,
  validateBrowserFetchContext,
  verifyConversationOwnership,
  type AssistantUsage,
} from "@/lib/assistant-store";

type RequestSlot = {
  member?: { studentId: number } | null;
  reply?: AssistantReply;
  tokens: number;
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
) {
  const reply = await queryAssistant(studentId, question, detail, history);
  const slot = requestStore.getStore();
  if (slot) slot.reply = reply;
  return reply;
}

function recordTokensFromJson(raw: string, slot: RequestSlot) {
  try {
    const parsed = JSON.parse(raw) as {
      usage?: { total_tokens?: unknown } | null;
    };
    const total = parsed?.usage?.total_tokens;
    if (typeof total === "number" && Number.isFinite(total) && total > 0) {
      slot.tokens += Math.trunc(total);
    }
  } catch {
    // Ignore non-JSON payloads.
  }
}

async function fetchWithTokenCapture(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  const res = await fetch(input, init);
  const slot = requestStore.getStore();
  if (!slot || !res.ok || !res.body) return res;

  const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.startsWith("application/json")) {
    const cloned = res.clone();
    cloned
      .text()
      .then((text) => recordTokensFromJson(text, slot))
      .catch(() => {});
    return res;
  }
  if (!contentType.startsWith("text/event-stream")) return res;

  const decoder = new TextDecoder("utf-8");
  let sseBuffer = "";
  const tap = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      sseBuffer += decoder.decode(chunk, { stream: true });
      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload && payload !== "[DONE]") {
          recordTokensFromJson(payload, slot);
        }
      }
      controller.enqueue(chunk);
    },
    flush() {
      sseBuffer += decoder.decode();
      if (sseBuffer.startsWith("data:")) {
        const payload = sseBuffer.slice(5).trim();
        if (payload && payload !== "[DONE]") {
          recordTokensFromJson(payload, slot);
        }
      }
    },
  });

  return new Response(res.body.pipeThrough(tap), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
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
  request: fetchWithTokenCapture,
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
  const data = parsed.data;
  if (data.smart && data.model) return fail(400, "请仅选择一种问答模式。");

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
  const smartNeedsModel = () =>
    effectiveSmart && !["write", "connect", "graph"].includes(local.kind);

  const modelAllowed = isModelAllowedForMember(user, process.env);
  if (!modelAllowed) {
    if (data.model) {
      return fail(
        403,
        "当前账号尚未在通用问答灰度白名单内，可继续使用实验室只读查询。",
      );
    }
    if (smartNeedsModel()) effectiveSmart = false;
  }

  const clientIp = extractClientIp(req.headers);
  let willUseModel = Boolean(
    (data.model || smartNeedsModel()) && modelConfig(process.env, data.detail),
  );

  let ipGuard = abuseGuard.acquire({
    studentId: user.studentId,
    ip: clientIp,
    model: willUseModel,
  });
  if (!ipGuard.ok && ipGuard.reason === "cooldown" && !data.model && smartNeedsModel()) {
    effectiveSmart = false;
    willUseModel = false;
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
    let reservedUsage: AssistantUsage | undefined;
    if (willUseModel) {
      try {
        const quota = await reserveDailyModelQuota(
          user.studentId,
          new Date(),
          process.env,
        );
        reservedUsage = quota.usage;
        if (!quota.ok) {
          if (data.model) {
            return fail(
              429,
              quota.reason === "global"
                ? "今日全站模型额度已触发保护熔断，请切换到站内实验室只读查询。"
                : "今日模型额度已用完，可切换到实验室查询。",
            );
          }
          effectiveSmart = false;
        }
      } catch {
        return fail(503, "暂时无法核验今日额度，请稍后重试。");
      }
    }

    const forwardPayload =
      effectiveSmart === data.smart ? data : { ...data, smart: effectiveSmart };
    const forwardedReq = new Request(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(forwardPayload),
      signal: req.signal,
    });

    const slot: RequestSlot = { member: user, tokens: 0 };
    const res = await requestStore.run(slot, () => basePost(forwardedReq));
    if (res.status === 429) {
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

            let latestUsage: AssistantUsage | undefined = reservedUsage;
            try {
              if (slot.tokens > 0) {
                latestUsage = await addDailyModelTokens(
                  user.studentId,
                  slot.tokens,
                );
              } else if (!latestUsage) {
                latestUsage = await getDailyUsage(user.studentId);
              }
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
        try {
          buffer += decoder.decode();
          if (buffer.length > 0) {
            await emitLine(buffer, controller);
            buffer = "";
          }
        } finally {
          releaseIp();
        }
      },
    });

    req.signal.addEventListener("abort", releaseIp, { once: true });
    handoffToStream = true;
    return new Response(res.body.pipeThrough(transform), {
      status: res.status,
      headers: hardenedHeaders(res.headers),
    });
  } finally {
    if (!handoffToStream) releaseIp();
  }
}
