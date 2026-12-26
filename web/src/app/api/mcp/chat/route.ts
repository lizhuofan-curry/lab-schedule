import { z } from "zod";
import { decideChat, identify, operationError } from "@/lib/mcp-operations";
import { readInput } from "@/lib/task-http";

const input = z.strictObject({
  id: z.string().uuid(),
  choice: z.enum(["accept", "decline", "cancel"]),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function POST(request: Request) {
  try {
    const who = await identify(request, "chat");
    const { id, choice, proof } = await readInput(request, input);
    const data = await decideChat(who, id, choice, proof);
    return Response.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return operationError(error);
  }
}
