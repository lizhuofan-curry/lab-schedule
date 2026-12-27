import { callMetrics, type ModelAttempt } from "./assistant-call-metrics.ts";
import { plan } from "./assistant-plan.ts";
import { maySelectReadTool, selectTool } from "./assistant-model-tools.ts";
import {
  assistantInput,
  createBudget,
  ModelResponseError,
  modelConfig,
  streamModel,
  type ProviderUsage,
} from "./assistant-model.ts";

type Reply = { text: string; label?: string; href?: string };
type Services = {
  member: (headers: Headers) => Promise<{ studentId: number } | null>;
  query: (
    studentId: number,
    q: string,
    detail: boolean,
    history: { q: string; text: string }[],
    fallbackNote?: string,
  ) => Promise<Reply>;
  env: Record<string, string | undefined>;
  request?: typeof fetch;
  reserveUsage?: (studentId: number) => Promise<"member" | "global" | null>;
  recordAttempt?: (studentId: number, attempt: ModelAttempt) => Promise<void>;
  recordUsage?: (studentId: number, tokens: number) => Promise<void>;
};
function modelFailure(error: unknown, timedOut: boolean) {
  if (timedOut || (error instanceof DOMException && error.name === "TimeoutError") ||
      (error instanceof ModelResponseError && error.reason === "timeout"))
    return "模型响应超时，请稍后重试或切换到实验室查询。";
  if (error instanceof ModelResponseError) {
    switch (error.reason) {
      case "rate_limit": return "模型服务请求过多，请稍后重试或切换到实验室查询。";
      case "length": return "回答已达到长度限制，内容不完整。请缩小问题范围后重试。";
      case "unavailable": return "模型服务暂时不可用，请稍后重试或切换到实验室查询。";
      case "truncated": return "模型响应中断，内容不完整。请重试或切换到实验室查询。";
    }
  }
  return "模型响应中断，请重试或切换到实验室查询。";
}
const headers = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Accel-Buffering": "no",
};
function fail(status: number, error: string) {
  return new Response(JSON.stringify({ error }) + "\n", { status, headers });
}
async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    body = "";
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

export function assistantHandler({ member, query, env, request, reserveUsage, recordUsage, recordAttempt }: Services) {
  const acquire = createBudget();
  return async function POST(req: Request) {
    const origin = req.headers.get("origin");
    let trusted: string;
    try {
      trusted = new URL(env.BETTER_AUTH_URL || req.url).origin;
    } catch {
      return fail(503, "站点地址未配置，请联系维护者。");
    }
    if (origin !== trusted) return fail(403, "请从本站打开助手后重试。");
    if (
      req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    )
      return fail(415, "请刷新助手页面重试。");
    let user;
    try {
      user = await member(req.headers);
    } catch {
      return fail(503, "暂时无法验证登录，请稍后重试。");
    }
    if (!user) return fail(401, "请先使用注册成员账号登录。");
    const parsed = assistantInput.safeParse(
      await readBody(req).catch(() => null),
    );
    if (!parsed.success)
      return fail(400, "请将问题控制在 1 至 2000 字，或新建对话后重试。");
    const data = parsed.data;
    if (data.smart && data.model) return fail(400, "请仅选择一种问答模式。");
    const local = plan(data.question, data.history);
    const smart = data.smart && maySelectReadTool(local.kind, data.question);
    const config = data.model || smart ? modelConfig(env, data.detail) : null;
    if (data.model && !config)
      return fail(503, "通用问答暂未配置，请切换到实验室查询。");
    // Enforce concurrency and the sliding minute before reserving a database
    // call. Use only one authority for the daily budget.
    let release = acquire(user.studentId, !!config && !reserveUsage);
    let canSelect = smart && !!config;
    if (canSelect && !reserveUsage && typeof release === "string") {
      canSelect = false;
      release = acquire(user.studentId, false);
    }
    if (typeof release === "string") return fail(429, release);
    let quotaNote: string | undefined;
    if (config && reserveUsage) {
      if (req.signal.aborted) {
        release();
        return fail(408, "请求已取消。");
      }
      let denied: "member" | "global" | "unavailable" | null;
      try {
        denied = await reserveUsage(user.studentId);
      } catch {
        denied = "unavailable";
      }
      if (denied && data.model) {
        release();
        if (denied === "unavailable")
          return fail(503, "暂时无法核验今日额度，请稍后重试或切换到实验室查询。");
        return fail(429, denied === "global"
          ? "今日全站模型额度已触发保护熔断，请切换到站内实验室只读查询。"
          : "今日模型额度已用完，可切换到实验室查询。");
      }
      if (denied) {
        canSelect = false;
        quotaNote = denied === "unavailable"
          ? "暂时无法核验模型额度，已改用站内查询。"
          : "今日模型额度已用完，已改用站内查询。";
      }
    }
    const abort = new AbortController();
    const signal = AbortSignal.any([req.signal, abort.signal]);
    const encoder = new TextEncoder();
    let tokens = 0;
    const metrics = config && (data.model || canSelect)
      ? callMetrics(config.model, data.model ? "chat" : "selector", data.detail, request ?? fetch)
      : undefined;
    function meter(total: number, usage: ProviderUsage) {
      tokens = total;
      metrics?.tokens(total, usage);
    }
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let terminal: { done: true } | { error: string } | undefined;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          abort.abort();
        }, 45000);
        function line(event: Record<string, unknown>) {
          if (controller.desiredSize !== null)
            controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        }
        try {
          signal.throwIfAborted();
          if (data.model && config) {
            await streamModel(
              data,
              config,
              signal,
              (delta) => line({ delta }),
              meter,
              metrics?.request,
            );
            signal.throwIfAborted();
            metrics?.finish("ok");
          } else {
            let question = data.question;
            let fallbackNote = smart
              ? quotaNote ?? "本次未能使用智能选择，已改用站内查询。"
              : undefined;
            if (canSelect && config) {
              const selectionSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
              const selected = await selectTool(
                data.question, config, selectionSignal, meter, metrics?.request,
              ).catch((error) => {
                metrics?.fail(error, selectionSignal, timedOut);
                return null;
              });
              signal.throwIfAborted();
              // Preserve local follow-up context and avoid dispatching a different tool on ambiguous input.
              if (
                selected &&
                (local.kind === "unknown" || local.kind === selected.name) &&
                local.q === data.question &&
                plan(selected.question, []).kind === selected.name
              ) {
                question = selected.question;
                fallbackNote = undefined;
              }
              metrics?.finish(fallbackNote ? "fallback" : "ok");
            }
            const reply = await query(
              user.studentId,
              question,
              data.detail,
              data.history,
              fallbackNote,
            );
            signal.throwIfAborted();
            line({ delta: reply.text });
            if (reply.href && reply.label)
              line({ href: reply.href, label: reply.label });
          }
          terminal = { done: true };
        } catch (error) {
          metrics?.fail(error, signal, timedOut);
          if (timedOut || !signal.aborted)
            terminal = {
              error: data.model
                ? modelFailure(error, timedOut)
                : timedOut ? "查询超时，请稍后重试。" : "查询失败，请稍后重试。",
            };
        } finally {
          clearTimeout(timer);
          if (recordUsage && tokens > 0) {
            try {
              await recordUsage(user.studentId, tokens);
            } catch {
              console.warn("助手模型令牌用量保存失败，调用次数已预留。");
            }
          }
          const attempt = metrics?.read();
          if (attempt && recordAttempt) {
            try {
              await recordAttempt(user.studentId, attempt);
            } catch {
              console.warn("助手调用指标写入失败。");
            }
          }
          release(tokens);
          if (terminal) line(terminal);
          if (controller.desiredSize !== null) controller.close();
        }
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, { headers });
  };
}
