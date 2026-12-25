import { z } from "zod";
import { decideChat, identify } from "@/lib/mcp-operations";
import { readInput, taskError } from "@/lib/task-http";

const input = z.strictObject({
  id: z.string().uuid(),
  choice: z.enum(["accept", "decline"]),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function POST(request: Request) {
  try {
    const who = await identify(request);
    const { id, choice, proof } = await readInput(request, input);
    const data = await decideChat(who, id, choice, proof);
    return Response.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return taskError(error);
  }
}
