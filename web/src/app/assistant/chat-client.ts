import {
  isAssistantCard,
  type ActionDraftCard,
  type ActionDraftEditable,
  type ActionDraftResult,
  type AssistantReply,
} from "../../lib/assistant-card-types.ts";
import { applyReceipt } from "../../lib/assistant-receipt.ts";
import type { TaskChat, TaskForm } from "../../lib/assistant-model.ts";

export type AssistantUsage = {
  calls: number;
  callsLimit: number;
  tokens: number;
  tokensLimit: number;
};

export type ConversationSummary = {
  id: number;
  title: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Turn = {
  id?: number;
  q: string;
  model: boolean;
  reply: AssistantReply;
  status: "pending" | "ok" | "failed";
  error?: string;
  createdAt?: string;
};

export type Chat = {
  id: number;
  turns: Turn[];
  title?: string;
  pinned?: boolean;
  loaded?: boolean;
  persisted?: boolean;
};

export type StreamMeta = {
  local?: boolean;
  conversationId?: number;
  title?: string;
  usage?: AssistantUsage;
};

function parseUsage(value: unknown): AssistantUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (
    typeof v.calls === "number" &&
    typeof v.callsLimit === "number" &&
    typeof v.tokens === "number" &&
    typeof v.tokensLimit === "number"
  ) {
    return {
      calls: v.calls,
      callsLimit: v.callsLimit,
      tokens: v.tokens,
      tokensLimit: v.tokensLimit,
    };
  }
  return undefined;
}

export function historyFor(turns: Turn[], model: boolean) {
  return turns
    .filter((t) => t.model === model && t.status === "ok" && t.reply.card?.kind !== "action_draft")
    .slice(-6)
    .map(({ q, reply }) => ({ q, text: reply.text.slice(0, 20000) }));
}

export async function fetchConversations(): Promise<{
  conversations: ConversationSummary[];
  usage: AssistantUsage;
}> {
  const res = await fetch("/api/assistant/conversations", {
    method: "GET",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw new Error("无法加载历史对话。");
  const data = (await res.json()) as {
    conversations?: ConversationSummary[];
    usage?: AssistantUsage;
  };
  return {
    conversations: Array.isArray(data.conversations) ? data.conversations : [],
    usage: parseUsage(data.usage) ?? {
      calls: 0,
      callsLimit: 60,
      tokens: 0,
      tokensLimit: 120000,
    },
  };
}

export async function fetchConversationTurns(id: number): Promise<{
  conversation: ConversationSummary;
  turns: Turn[];
}> {
  const res = await fetch(`/api/assistant/conversations/${id}`, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw new Error("无法加载该对话内容。");
  const data = (await res.json()) as {
    conversation: ConversationSummary;
    turns?: Turn[];
  };
  const turns: Turn[] = Array.isArray(data.turns)
    ? data.turns.map((item) => {
        const rawReply = item.reply ?? { text: "" };
        const reply: AssistantReply = {
          text: typeof rawReply.text === "string" ? rawReply.text : "",
        };
        if (
          !item.model &&
          typeof rawReply.href === "string" &&
          /^\/(?![\/\\])/.test(rawReply.href) &&
          typeof rawReply.label === "string"
        ) {
          reply.href = rawReply.href;
          reply.label = rawReply.label;
        }
        if (!item.model) {
          if (typeof rawReply.lead === "string" && rawReply.lead.trim()) {
            reply.lead = rawReply.lead;
          }
          if (isAssistantCard(rawReply.card)) {
            reply.card = rawReply.card;
          }
          if (Array.isArray(rawReply.followUps)) {
            const list = rawReply.followUps
              .filter(
                (f: unknown): f is string =>
                  typeof f === "string" && f.trim().length > 0,
              )
              .slice(0, 3);
            if (list.length > 0) reply.followUps = list;
          }
          if (
            typeof rawReply.sourceNote === "string" &&
            rawReply.sourceNote.trim()
          ) {
            reply.sourceNote = rawReply.sourceNote;
          }
        }
        return {
          id: item.id,
          q: item.q,
          model: Boolean(item.model),
          reply,
          status:
            item.status === "failed" || item.status === "pending"
              ? item.status
              : "ok",
          error: item.error,
          createdAt: item.createdAt,
        };
      })
    : [];
  return { conversation: data.conversation, turns };
}

export async function updateConversation(
  id: number,
  patch: { title?: string; pinned?: boolean },
): Promise<ConversationSummary> {
  const res = await fetch(`/api/assistant/conversations/${id}`, {
    method: "PATCH",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("保存会话更改失败。");
  const data = (await res.json()) as { conversation: ConversationSummary };
  return data.conversation;
}

export async function deleteConversation(id: number): Promise<void> {
  const res = await fetch(`/api/assistant/conversations/${id}`, {
    method: "DELETE",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw new Error("删除会话失败。");
}

export class ActionDraftApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// An old stream or another browser tab can report a receipt after the user has
// switched chats. Match by draft identity, never by the position in the chat.
export function reconcileDraft(turns: Turn[], receipt: ActionDraftCard): Turn[] {
  if (receipt.status === "pending") return turns;
  return turns.map((turn) => {
    const card = turn.reply.card;
    if (card?.kind !== "action_draft" || card.draftId !== receipt.draftId ||
        card.actionKind !== receipt.actionKind || card.status !== "pending") return turn;
    return { ...turn, reply: applyReceipt(turn.reply, receipt) };
  });
}

export function keepReceipts(previous: Turn[], current: Turn[], next?: Turn["reply"]): Turn[] {
  const replaced = next?.card?.kind === "action_draft" && next.card.taskChat?.previous;
  if (replaced) {
    const prior = previous.find(t => t.reply.card?.kind === "action_draft" && t.reply.card.draftId === replaced)?.reply.card;
    if (prior?.kind === "action_draft" && prior.taskChat) previous = reconcileDraft(previous, {
      ...prior, status: "cancelled", badge: "已替换", subtitle: "请核对下方更新后的草稿",
      taskChat: { ...prior.taskChat, replaced: true },
    });
  }
  const completed = new Map<number, ActionDraftCard>();
  for (const turn of current) {
    const card = turn.reply.card;
    if (card?.kind === "action_draft" && card.status !== "pending") {
      completed.set(card.draftId, card);
    }
  }
  if (!completed.size) return previous;
  return previous.map((turn) => {
    const card = turn.reply.card;
    if (card?.kind !== "action_draft" || card.status !== "pending") return turn;
    const latest = completed.get(card.draftId);
    return latest?.actionKind === card.actionKind
      ? { ...turn, reply: applyReceipt(turn.reply, latest) }
      : turn;
  });
}

function matchesDraft(value: unknown, id: number): value is ActionDraftCard {
  return isAssistantCard(value) && value.kind === "action_draft" &&
    value.draftId === id && ["pending", "confirmed", "cancelled", "expired"].includes(value.status) &&
    (value.status !== "confirmed" || typeof value.result?.summary === "string");
}

export async function fetchActionDraft(draftId: number): Promise<ActionDraftCard> {
  const res = await fetch(`/api/assistant/actions/${draftId}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !matchesDraft(data?.card, draftId)) {
    throw new ActionDraftApiError(res.status, res.status === 401
      ? "登录已失效，请重新登录后核对结果。"
      : res.status === 404
        ? "找不到这份草稿，请到对应的业务页面核对结果。"
        : "暂时无法核对结果，请恢复网络后再查询。");
  }
  return data.card;
}

export async function confirmActionDraft(
  draftId: number,
  edits?: ActionDraftEditable,
  scope?: string,
): Promise<{
  status: "confirmed";
  card: ActionDraftCard;
  result: ActionDraftResult;
}> {
  const res = await fetch(`/api/assistant/actions/${draftId}/confirm`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ edits, scope }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    status?: "confirmed";
    card?: ActionDraftCard;
    result?: ActionDraftResult;
    error?: string;
  };
  if (!res.ok || !matchesDraft(data?.card, draftId) || data.card.status !== "confirmed" || !data.result) {
    const fallback =
      res.status === 410
        ? "操作草稿已超过 15 分钟有效期，请重新发起。"
        : res.status === 409
          ? "该操作草稿已被处理，请勿重复执行。"
          : res.status === 403
            ? "当前站点未开启受控写操作或请求来源受限。"
            : res.status === 401
              ? "登录已失效，请刷新页面后重试。"
              : "执行失败，请检查内容后重试。";
    throw new ActionDraftApiError(res.status, data?.error || fallback);
  }
  return { status: "confirmed", card: data.card, result: data.result };
}

export async function cancelActionDraft(
  draftId: number,
  scope?: string,
): Promise<{ status: "cancelled"; card: ActionDraftCard }> {
  const res = await fetch(`/api/assistant/actions/${draftId}/cancel`, {
    method: "POST",
    ...(scope ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope }) } : {}),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
    redirect: "error",
  });
  const data = (await res.json().catch(() => ({}))) as {
    status?: "cancelled";
    card?: ActionDraftCard;
    error?: string;
  };
  if (!res.ok || !matchesDraft(data?.card, draftId) || data.card.status !== "cancelled") {
    const fallback =
      res.status === 409
        ? "该操作草稿已处理。"
        : res.status === 401
          ? "登录已失效，请刷新页面后重试。"
          : "取消失败，请稍后重试。";
    throw new ActionDraftApiError(res.status, data?.error || fallback);
  }
  return { status: "cancelled", card: data.card };
}

export async function streamAnswer(
  input: {
    question: string;
    smart?: boolean;
    model: boolean;
    detail: boolean;
    history: ReturnType<typeof historyFor>;
    conversationId?: number;
    ephemeral?: boolean;
    taskForm?: TaskForm;
    taskChat?: TaskChat;
  },
  signal: AbortSignal,
  update: (reply: Turn["reply"]) => void,
  onMeta?: (meta: StreamMeta) => void,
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
  const local = res.headers.get("X-HenuBCI-Response-Mode") === "local";
  if (local) onMeta?.({ local: true });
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

        const meta: StreamMeta = {};
        if (
          !input.ephemeral &&
          typeof part.conversationId === "number" &&
          Number.isInteger(part.conversationId) &&
          part.conversationId > 0
        ) {
          meta.conversationId = part.conversationId;
        }
        if (
          !input.ephemeral &&
          typeof part.title === "string" &&
          part.title.trim()
        ) {
          meta.title = part.title.trim();
        }
        const usage = parseUsage(part.usage);
        if (usage) meta.usage = usage;
        if (
          onMeta &&
          (meta.conversationId !== undefined ||
            meta.title !== undefined ||
            meta.usage !== undefined)
        ) {
          onMeta(meta);
        }

        if (!input.model || local) {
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

export async function uploadAssistantFile(file: File): Promise<{id:string; name:string}> {
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("文件须非空且不超过 10 MB。");
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/task-files", {method:"POST",body:form,redirect:"error",signal:AbortSignal.timeout(60000)});
  const result = await response.json();
  if (!response.ok || !result.data?.id) throw new Error(result.message ?? "文件上传失败，请重试。");
  return result.data;
}
