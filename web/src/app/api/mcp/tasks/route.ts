import { identify, operate, operationError, query } from "@/lib/mcp-operations";
import { readInput } from "@/lib/task-http";

export async function POST(request: Request) {
  try {
    const who = await identify(request, "tasks");
    const input = await readInput(request, query);
    return Response.json(
      { data: await operate(who, input) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return operationError(e);
  }
}
