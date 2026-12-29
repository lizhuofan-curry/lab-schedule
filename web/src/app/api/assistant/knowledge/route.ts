import { knowledgeInput, queryKnowledge } from "@/lib/knowledge-query";
import { memberFor, readInput, taskError } from "@/lib/task-http";

export async function POST(request: Request) {
  try {
    const actor = await memberFor(request, true);
    const input = await readInput(request, knowledgeInput);
    const result = await queryKnowledge(request, actor, input);
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return taskError(error);
  }
}
