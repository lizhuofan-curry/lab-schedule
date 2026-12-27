import { z } from "zod";
import { changeRequest } from "./assistant-plan.ts";
import { providerUsage, type modelConfig, type TokenMeter } from "./assistant-model.ts";

// Use one policy for quota reservation and dispatch. Clarifications about
// write recipients and rejected actions must stay on the site.
export function maySelectReadTool(kind: string, question = "") {
  if (["delivery", "write", "clarify", "connect", "graph"].includes(kind)) return false;
  // Unlike local parsing, inspect the whole outgoing prompt, including titles
  // and text after a colon. A question about a write can be answered locally.
  const whole = question.replace(/[「」『』“”"《》：:\s]/gu, "");
  return changeRequest(whole) === "none";
}

const prefixes = {
  courses: "个人课表",
  tasks: "我的任务",
  availability: "共同空闲",
  groups: "项目小组",
  notifications: "我的通知",
  report: "工作周报",
};
const selection = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.literal("tool_calls"),
        message: z.object({
          tool_calls: z
            .array(
              z.object({
                type: z.literal("function"),
                function: z.strictObject({
                  name: z.enum([
                    "courses",
                    "tasks",
                    "availability",
                    "groups",
                    "notifications",
                    "report",
                  ]),
                  arguments: z.string().regex(/^\{\s*\}$/),
                }),
              }),
            )
            .length(1),
        }),
      }),
    )
    .length(1),
});
const usage = z.object({ usage: providerUsage });

// The model chooses only a function name. Parameters, permissions and results stay on the server.
export async function selectTool(
  question: string,
  config: NonNullable<ReturnType<typeof modelConfig>>,
  signal: AbortSignal,
  meter: TokenMeter,
  request = fetch,
) {
  const response = await request(config.url, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + config.key,
    },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      max_tokens: 256,
      tool_choice: "auto",
      tools: Object.entries(prefixes).map(([name, description]) => ({
        type: "function",
        function: {
          name,
          description,
          parameters: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      })),
      messages: [
        {
          role: "system",
          content:
            "根据本次问题选择唯一匹配的只读工具。工具参数必须为空对象。写操作、意图不明或无匹配时不要调用任何工具。",
        },
        { role: "user", content: question },
      ],
    }),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "",
    size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) return null;
      raw += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const body: unknown = JSON.parse(raw + decoder.decode());
  const billed = usage.safeParse(body);
  if (billed.success) meter(billed.data.usage.total_tokens, billed.data.usage);
  const result = selection.safeParse(body);
  if (!result.success) return null;
  const name = result.data.choices[0].message.tool_calls[0].function.name;
  return { name, question: prefixes[name] + " " + question };
}
