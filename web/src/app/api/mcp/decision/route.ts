import { z } from "zod";
import { browser, identify } from "@/lib/mcp-operations";
import { readInput, taskError } from "@/lib/task-http";

// Only the independently authenticated approval process uses this route.
// Same session rejection, member checks, expiry, ticket and transaction are
// shared with the HTML flow. Never return a ticket via the proposal bridge.
const input = z
  .object({
    id: z.string().uuid(),
    answer: z
      .object({
        ticket: z.string().regex(/^[a-f0-9]{64}$/),
        choice: z.enum(["accept", "decline"]),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const who = await identify(request);
    const { id, answer } = await readInput(request, input);
    const data = await browser(who, id, answer);
    return Response.json(
      { data },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return taskError(error);
  }
}
