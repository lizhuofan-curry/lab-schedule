import { plan } from "./assistant-plan.ts";
import { selectTool } from "./assistant-model-tools.ts";
import {
  assistantInput,
  createBudget,
  modelConfig,
  streamModel,
} from "./assistant-model.ts";

type Reply = { text: string; label?: string; href?: string };
type Services = {
  member: (headers: Headers) => Promise<{ studentId: number } | null>;
  query: (
    studentId: number,
    q: string,
    detail: boolean,
    history: { q: string; text: string }[],
  ) => Promise<Reply>;
  env: Record<string, string | undefined>;
  request?: typeof fetch;
};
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

export function assistantHandler({ member, query, env, request }: Services) {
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
    const smart =
      data.smart && !["write", "connect", "graph"].includes(local.kind);
    const config = data.model || smart ? modelConfig(env, data.detail) : null;
    if (data.model && !config)
      return fail(503, "通用问答暂未配置，请切换到实验室查询。");
    let release = acquire(user.studentId, !!config);
    let canSelect = smart && !!config;
    if (canSelect && typeof release === "string") {
      canSelect = false;
      release = acquire(user.studentId, false);
    }
    if (typeof release === "string") return fail(429, release);
    const abort = new AbortController();
    const signal = AbortSignal.any([req.signal, abort.signal]);
    const encoder = new TextEncoder();
    let tokens = 0;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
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
              (total) => {
                tokens = total;
              },
              request,
            );
          } else {
            let question = data.question;
            if (canSelect && config) {
              const selected = await selectTool(
                data.question,
                config,
                AbortSignal.any([signal, AbortSignal.timeout(10000)]),
                (total) => {
                  tokens = total;
                },
                request,
              ).catch(() => null);
              signal.throwIfAborted();
              // Preserve local follow-up context and avoid dispatching a different tool on ambiguous input.
              if (
                selected &&
                (local.kind === "unknown" || local.kind === selected.name) &&
                local.q === data.question &&
                plan(selected.question, []).kind === selected.name
              )
                question = selected.question;
            }
            const reply = await query(
              user.studentId,
              question,
              data.detail,
              data.history,
            );
            signal.throwIfAborted();
            line({ delta: reply.text });
            if (reply.href && reply.label)
              line({ href: reply.href, label: reply.label });
          }
          line({ done: true });
        } catch {
          if (timedOut) line({ error: "请求超时，请稍后重试。" });
          else if (!signal.aborted)
            line({
              error: data.model
                ? "模型响应中断，请重试或切换到实验室查询。"
                : "查询失败，请稍后重试。",
            });
        } finally {
          clearTimeout(timer);
          release(tokens);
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
