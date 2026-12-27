import type { ActionDraftCard, AssistantReply } from "./assistant-card-types";

// The current tab, a resumed conversation and a lost-response retry all use
// the same server receipt. Never carry instructions from the old preview.
export function applyReceipt(
  reply: AssistantReply,
  card: ActionDraftCard,
): AssistantReply {
  if (card.status === "pending") {
    return {
      ...reply,
      card,
      lead: reply.lead?.replace("尚未写入数据库", "尚未执行"),
    };
  }
  if (card.taskChat?.replaced) return { text: "已更新任务草稿。", card };
  const text = card.status === "confirmed"
    ? card.result?.summary || "操作已执行。"
    : card.status === "expired"
      ? "草稿已过期，未执行。"
      : "草稿已取消，未执行。";
  return { text, lead: text, card };
}
