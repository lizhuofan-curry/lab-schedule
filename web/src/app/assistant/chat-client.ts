import {
  isAssistantCard,
  type AssistantReply,
} from "../../lib/assistant-card-types.ts";

export type Turn = {
  q: string;
  model: boolean;
  reply: AssistantReply;
  status: "pending" | "ok" | "failed";
  error?: string;
};

export type Chat = {
  id: number;
  turns: Turn[];
  title?: string;
  pinned?: boolean;
};

export function historyFor(turns: Turn[], model: boolean) {
  return turns
    .filter((t) => t.model === model && t.status === "ok")
    .slice(-6)
    .map(({ q, reply }) => ({ q, text: reply.text.slice(0, 20000) }));
}

export async function streamAnswer(
  input: {
    question: string;
    smart?: boolean;
    model: boolean;
    detail: boolean;
    history: ReturnType<typeof historyFor>;
  },
  signal: AbortSignal,
  update: (reply: Turn["reply"]) => void,
): Promise<string | undefined> {
  const res = await fetch("/api/assistant", {
    method: "POST",
    signal,
    cache: "no-store",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson",
    },
    body: JSON.stringify(input),
  });
  if (
    !res.body ||
    !res.headers.get("content-type")?.includes("application/x-ndjson")
  )
    return res.status === 401
      ? "登录已失效，请刷新页面并重新登录。"
      : "响应格式不正确，请稍后重试。";
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const reply: Turn["reply"] = { text: "" };
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) return "已停止生成。";
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const part = JSON.parse(line);
        if (typeof part.error === "string")
          return part.error || "暂时无法回答，请稍后重试。";
        if (!res.ok) return "请求未完成，请稍后重试。";
        if (part.done === true)
          return reply.text.trim() || reply.card
            ? undefined
            : "回答为空，请重新生成。";
        if (typeof part.delta === "string") reply.text += part.delta;
        if (!input.model) {
          if (
            typeof part.href === "string" &&
            /^\/(?![\/\\])/.test(part.href) &&
            typeof part.label === "string"
          ) {
            const link = new URL(part.href, window.location.origin);
            if (link.origin === window.location.origin) {
              reply.href = link.pathname + link.search + link.hash;
              reply.label = part.label;
            }
          }
          if (typeof part.lead === "string" && part.lead.trim()) {
            reply.lead = part.lead;
          }
          if (isAssistantCard(part.card)) {
            reply.card = part.card;
          }
          if (Array.isArray(part.followUps)) {
            const list = part.followUps
              .filter(
                (item: unknown): item is string =>
                  typeof item === "string" && item.trim().length > 0,
              )
              .slice(0, 3);
            if (list.length > 0) reply.followUps = list;
          }
          if (typeof part.sourceNote === "string" && part.sourceNote.trim()) {
            reply.sourceNote = part.sourceNote;
          }
        }
        update({ ...reply });
      }
      if (done) return "响应中断，请重新生成。";
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
