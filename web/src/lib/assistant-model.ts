import { z } from "zod";

const question = z.string().trim().min(1).max(2000);
const ids = z.array(z.number().int().positive().max(2147483647));
export const taskFormSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  directIds: ids.max(10),
  groupIds: ids.max(5),
  delivery: z.enum(["individual", "shared"]),
  deadlineDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  deadlineTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
});
export type TaskForm = z.infer<typeof taskFormSchema>;
const taskChatSchema = z.strictObject({
  previous: z.number().int().positive().max(2147483647).optional(),
  compose: z.boolean().optional(),
  thread: z.string().uuid().optional(),
  attachment: z.string().uuid().optional(),
});
export type TaskChat = z.infer<typeof taskChatSchema>;
export const assistantInput = z.strictObject({
  question,
  taskForm: taskFormSchema.optional(),
  taskChat: taskChatSchema.optional(),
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
    for (const [id, meter] of members) {
      if (meter.day === day || meter.active) continue;
      // Only the daily counters follow the calendar. The sliding minute and
      // in-flight requests must survive midnight.
      if (time - (meter.starts.at(-1) ?? 0) >= 60_000) members.delete(id);
      else {
        meter.day = day;
        meter.calls = 0;
        meter.tokens = 0;
      }
    }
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

export function extractClientIp(headers: Headers): string {
  const candidates = [
    headers.get("x-real-ip"),
    headers.get("cf-connecting-ip"),
    headers.get("x-forwarded-for")?.split(",")[0],
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.trim().replace(/^\[|\]$/g, "");
    if (cleaned && cleaned.length <= 64 && /^[0-9a-fA-F:.]+$/.test(cleaned)) {
      return cleaned;
    }
  }
  return "127.0.0.1";
}

export function isModelAllowedForMember(
  member: { studentId: number; studentNo?: string | null },
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.ASSISTANT_MODEL_ALLOWLIST?.trim();
  if (!raw) return true;
  const allowSet = new Set(
    raw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (allowSet.size === 0) return true;
  if (allowSet.has(String(member.studentId))) return true;
  const studentNo = member.studentNo?.trim();
  if (studentNo && allowSet.has(studentNo)) return true;
  return false;
}

export type AbuseGuardOptions = {
  ipPerMinute?: number;
  ipMaxConcurrent?: number;
  strikeWindowMs?: number;
  strikeThreshold?: number;
  cooldownMs?: number;
};

type IpBucket = {
  active: number;
  starts: number[];
};

type StrikeBucket = {
  strikes: number[];
  cooldownUntil: number;
};

export function createAbuseGuard(options: AbuseGuardOptions = {}) {
  const ipPerMinute = options.ipPerMinute ?? 25;
  const ipMaxConcurrent = options.ipMaxConcurrent ?? 3;
  const strikeWindowMs = options.strikeWindowMs ?? 5 * 60_000;
  const strikeThreshold = options.strikeThreshold ?? 5;
  const cooldownMs = options.cooldownMs ?? 10 * 60_000;

  const ipBuckets = new Map<string, IpBucket>();
  const strikeBuckets = new Map<string, StrikeBucket>();
  let nextSweep = 0;

  function sweepExpired(time: number) {
    if (time < nextSweep) return;
    nextSweep = time + 60_000;
    for (const [ip, bucket] of ipBuckets) {
      if (!bucket.active && time - (bucket.starts.at(-1) ?? 0) >= 60_000)
        ipBuckets.delete(ip);
    }
    for (const [key, bucket] of strikeBuckets) {
      if (bucket.cooldownUntil <= time &&
          time - (bucket.strikes.at(-1) ?? 0) >= strikeWindowMs)
        strikeBuckets.delete(key);
    }
  }

  function pruneStrikes(key: string, time: number): StrikeBucket {
    let bucket = strikeBuckets.get(key);
    if (!bucket) {
      bucket = { strikes: [], cooldownUntil: 0 };
      strikeBuckets.set(key, bucket);
    }
    bucket.strikes = bucket.strikes.filter((t) => time - t < strikeWindowMs);
    return bucket;
  }

  function recordViolation(params: {
    studentId: number;
    ip: string;
    time?: number;
  }) {
    const time = params.time ?? Date.now();
    sweepExpired(time);
    for (const key of [`ip:${params.ip}`, `member:${params.studentId}`]) {
      const bucket = pruneStrikes(key, time);
      bucket.strikes.push(time);
      if (bucket.strikes.length >= strikeThreshold) {
        bucket.strikes = bucket.strikes.slice(-strikeThreshold);
        bucket.cooldownUntil = Math.max(
          bucket.cooldownUntil,
          time + cooldownMs,
        );
      }
    }
  }

  function isInCooldown(studentId: number, ip: string, time: number) {
    for (const key of [`ip:${ip}`, `member:${studentId}`]) {
      const bucket = strikeBuckets.get(key);
      if (bucket && bucket.cooldownUntil > time) return true;
    }
    return false;
  }

  function acquire(params: {
    studentId: number;
    ip: string;
    model: boolean;
    time?: number;
  }):
    | { ok: true; release: () => void }
    | {
        ok: false;
        reason: "cooldown" | "ip_concurrent" | "ip_rate";
        message: string;
      } {
    const time = params.time ?? Date.now();
    sweepExpired(time);
    const { studentId, ip, model } = params;

    if (model && isInCooldown(studentId, ip, time)) {
      return {
        ok: false,
        reason: "cooldown",
        message:
          "短时间多次触发限流，外部模型已临时冷却 10 分钟，可先使用实验室只读查询。",
      };
    }

    let bucket = ipBuckets.get(ip);
    if (!bucket) {
      bucket = { active: 0, starts: [] };
      ipBuckets.set(ip, bucket);
    }
    bucket.starts = bucket.starts.filter((t) => time - t < 60_000);

    if (bucket.active >= ipMaxConcurrent) {
      recordViolation({ studentId, ip, time });
      return {
        ok: false,
        reason: "ip_concurrent",
        message: "当前网络并发请求过多，请稍后重试。",
      };
    }

    if (bucket.starts.length >= ipPerMinute) {
      recordViolation({ studentId, ip, time });
      return {
        ok: false,
        reason: "ip_rate",
        message: "当前网络提问过于频繁，请稍等一分钟。",
      };
    }

    bucket.starts.push(time);
    bucket.active += 1;
    let released = false;
    return {
      ok: true,
      release() {
        if (released) return;
        released = true;
        bucket.active = Math.max(0, bucket.active - 1);
      },
    };
  }

  return { acquire, recordViolation };
}

// A provider may only return a total. Optional metadata must not break a reply.
const tokenCount = z.number().int().nonnegative().max(2147483647);
const optionalCount = tokenCount.nullish().catch(null);
export const providerUsage = z.object({
  total_tokens: tokenCount,
  prompt_tokens: optionalCount,
  completion_tokens: optionalCount,
  prompt_cache_hit_tokens: optionalCount,
  prompt_cache_miss_tokens: optionalCount,
  prompt_tokens_details: z.object({ cached_tokens: optionalCount }).nullish().catch(null),
});
export type ProviderUsage = z.infer<typeof providerUsage>;
export type TokenMeter = (total: number, usage: ProviderUsage) => void;

const eventSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).optional(),
        finish_reason: z.string().nullish(),
      }),
    )
    .max(1),
  usage: providerUsage.nullish(),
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

// Keep the upstream response body and provider details out of client errors.
export class ModelResponseError extends Error {
  readonly reason: "rate_limit" | "timeout" | "truncated" | "length" | "unavailable";
  constructor(reason: ModelResponseError["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

export async function streamModel(
  input: Input,
  config: Config,
  signal: AbortSignal,
  emit: (value: string) => void,
  usage: TokenMeter,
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
    await res.body?.cancel().catch(() => {});
    throw new ModelResponseError(
      res.status === 429 ? "rate_limit" :
      res.status === 408 || res.status === 504 ? "timeout" : "unavailable",
    );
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
      if (done) throw new ModelResponseError("truncated");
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
        if (chunk.usage) usage(chunk.usage.total_tokens, chunk.usage);
        const choice = chunk.choices[0];
        if (!choice) continue;
        const text = choice.delta?.content;
        if (text) {
          length += text.length;
          if (length > 20000 || stopped) throw new Error("invalid delta");
          emit(text);
        }
        if (choice.finish_reason) {
          if (choice.finish_reason === "length") throw new ModelResponseError("length");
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
