import { AsyncLocalStorage } from "node:async_hooks";
import { assistantHandler } from "@/lib/assistant-model-http";
import { getCurrentMember } from "@/lib/server-auth";
import { queryAssistant } from "@/lib/assistant-tools";
import type { AssistantReply } from "@/lib/assistant-card-types";

type CardSlot = { reply?: AssistantReply };

const cardStore = new AsyncLocalStorage<CardSlot>();

async function queryWithCardCapture(
  studentId: number,
  question: string,
  detail: boolean,
  history: { q: string; text: string }[],
) {
  const reply = await queryAssistant(studentId, question, detail, history);
  const slot = cardStore.getStore();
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
  member: getCurrentMember,
  query: queryWithCardCapture,
  env: process.env,
});

export async function POST(req: Request) {
  const slot: CardSlot = {};
  const res = await cardStore.run(slot, () => basePost(req));
  if (
    !res.ok ||
    !res.body ||
    !res.headers.get("content-type")?.includes("application/x-ndjson")
  ) {
    return res;
  }

  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();
  let buffer = "";
  let injected = false;

  const emitLine = (
    rawLine: string,
    controller: TransformStreamDefaultController<Uint8Array>,
  ) => {
    if (!injected && slot.reply && rawLine.trim()) {
      try {
        const parsed = JSON.parse(rawLine) as Record<string, unknown>;
        if (parsed && parsed.done === true) {
          const cardEvent = buildCardEvent(slot.reply);
          if (cardEvent) {
            controller.enqueue(encoder.encode(JSON.stringify(cardEvent) + "\n"));
          }
          injected = true;
        }
      } catch {
        // Keep malformed or partial lines untouched.
      }
    }
    controller.enqueue(encoder.encode(rawLine + "\n"));
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        emitLine(rawLine, controller);
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer.length > 0) {
        emitLine(buffer, controller);
        buffer = "";
      }
    },
  });

  return new Response(res.body.pipeThrough(transform), {
    status: res.status,
    headers: res.headers,
  });
}
