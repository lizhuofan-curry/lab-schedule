import { z } from "zod";

const question = z.string().trim().min(1).max(2000);
export const assistantInput = z.strictObject({
  question,
  model: z.boolean(),
  smart: z.boolean().default(false),
  detail: z.boolean(),
  conversationId: z.number().int().positive().optional(),
  ephemeral: z.boolean().default(false),
  history: z
    .array(z.strictObject({ q: question, text: z.string().min(1).max(20000) }))
    .max(6)
    .default([]),
});
type Input = z.infer<typeof assistantInput>;

export function modelConfig(
  env: Record<string, string | undefined>,
  detail = false,
) {
  const model =
    (detail ? env.ASSISTANT_PRO_MODEL?.trim() : "") ||
    env.ASSISTANT_MODEL?.trim();
  const key = env.ASSISTANT_API_KEY?.trim();
  if (!key || !model || !env.ASSISTANT_ENDPOINT) return null;
  try {
    const url = new URL(env.ASSISTANT_ENDPOINT);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return { url: url.href, key, model };
  } catch {
    return null;
  }
}

type Config = NonNullable<ReturnType<typeof modelConfig>>;
type Meter = {
  day: string;
  active: boolean;
  starts: number[];
  calls: number;
  tokens: number;
};

// A process-local guard, not a persistent billing ledger.
export function createBudget() {
  const members = new Map<number, Meter>();
  let active = 0;
  return function acquire(
    studentId: number,
    model: boolean,
    time = Date.now(),
  ) {
    const day = new Date(time + 28800000).toISOString().slice(0, 10);
    for (const [id, meter] of members)
      if (meter.day !== day && !meter.active) members.delete(id);
    let meter = members.get(studentId);
    if (!meter) {
      meter = { day, active: false, starts: [], calls: 0, tokens: 0 };
      members.set(studentId, meter);
    }
    if (meter.active || active >= 8) return "还有请求正在处理，请稍后重试。";
    meter.starts = meter.starts.filter((t) => time - t < 60000);
    if (meter.starts.length >= 15) return "提问过于频繁，请稍等一分钟。";
    if (model && (meter.calls >= 60 || meter.tokens >= 120000))
      return "今日模型额度已用完，可切换到实验室查询。";
    meter.starts.push(time);
    meter.active = true;
    active++;
    if (model) meter.calls++;
    const current = meter;
    let released = false;
    return function release(tokens = 0) {
      if (released) return;
      released = true;
      active--;
      current.active = false;
      if (model) current.tokens += tokens;
    };
  };
}

const eventSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).optional(),
        finish_reason: z.string().nullish(),
      }),
    )
    .max(1),
  usage: z.object({ total_tokens: z.number().int().nonnegative() }).nullish(),
});

function compactSnippet(text: string, maxLen: number) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) return normalized;
  return normalized.slice(0, Math.max(1, maxLen - 1)) + "…";
}

export function buildModelContext(
  history: { q: string; text: string }[],
  maxChars = 12000,
): { role: "system" | "user" | "assistant"; content: string }[] {
  if (!history.length) return [];
  const total = history.reduce((sum, t) => sum + t.q.length + t.text.length, 0);
  if (total <= maxChars) {
    return history.flatMap((turn) => [
      { role: "user" as const, content: turn.q },
      { role: "assistant" as const, content: turn.text },
    ]);
  }

  const summaryBudget = Math.min(1800, Math.floor(maxChars * 0.25));
  const recentBudget = Math.max(400, maxChars - summaryBudget);
  const recent: { q: string; text: string }[] = [];
  let used = 0;

  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    const size = turn.q.length + turn.text.length;
    if (recent.length > 0 && used + size > recentBudget) break;
    if (size > recentBudget) {
      const qKeep = compactSnippet(turn.q, Math.min(turn.q.length, 400));
      const textBudget = Math.max(120, recentBudget - qKeep.length);
      recent.unshift({ q: qKeep, text: compactSnippet(turn.text, textBudget) });
      used = recentBudget;
      break;
    }
    recent.unshift(turn);
    used += size;
  }

  const olderCount = history.length - recent.length;
  const messages: { role: "system" | "user" | "assistant"; content: string }[] =
    [];
  if (olderCount > 0) {
    const older = history.slice(0, olderCount);
    const header = "更早对话摘要（自动压缩，供背景参考）：\n";
    let summary = header;
    for (const turn of older) {
      const line = `- 问：${compactSnippet(turn.q, 80)}｜答：${compactSnippet(turn.text, 140)}\n`;
      if (summary.length + line.length > summaryBudget) break;
      summary += line;
    }
    if (summary.length > header.length) {
      messages.push({ role: "system", content: summary.trimEnd() });
    }
  }

  for (const turn of recent) {
    messages.push(
      { role: "user", content: turn.q },
      { role: "assistant", content: turn.text },
    );
  }
  return messages;
}

export async function streamModel(
  input: Input,
  config: Config,
  signal: AbortSignal,
  emit: (value: string) => void,
  usage: (tokens: number) => void,
  request = fetch,
) {
  // Only the current general-chat context is supplied. No session, tools or DB rows.
  if (!input.model) throw new Error("local-only");
  const context = buildModelContext(input.history, 12000);
  const res = await request(config.url, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + config.key,
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      model: config.model,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: input.detail ? 1800 : 600,
      messages: [
        {
          role: "system",
          content:
            "你是学习助手。你没有课表、任务或工具权限，不得虚构查询或操作结果。实验室相关问题请引导用户切换到实验室查询。" +
            (input.detail ? "分步解释，说明依据和限制。" : "简洁回答。"),
        },
        ...context,
        { role: "user", content: input.question },
      ],
    }),
  });
  if (
    !res.ok ||
    !res.body ||
    !res.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("text/event-stream")
  ) {
    await res.body?.cancel();
    throw new Error("upstream");
  }
  const reader = res.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "",
    bytes = 0,
    length = 0,
    stopped = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) throw new Error("truncated");
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) throw new Error("too large");
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          if (!length) throw new Error("empty");
          return;
        }
        const chunk = eventSchema.parse(JSON.parse(data));
        if (chunk.usage) usage(chunk.usage.total_tokens);
        const choice = chunk.choices[0];
        if (!choice) continue;
        const text = choice.delta?.content;
        if (text) {
          length += text.length;
          if (length > 20000 || stopped) throw new Error("invalid delta");
          emit(text);
        }
        if (choice.finish_reason) {
          if (choice.finish_reason !== "stop") throw new Error("incomplete");
          stopped = true;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
