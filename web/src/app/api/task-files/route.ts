import { readUpload, memberFor, taskError } from "@/lib/task-http";
import { TaskError, unboundFiles } from "@/lib/task-service";
import { uploadTaskFile } from "@/lib/task-file-service";
export async function GET(request: Request) {
  try {
    const actor = await memberFor(request);
    const query = new URL(request.url).searchParams;
    const offset = query.get("offset") ?? "0";
    const id = query.get("id");
    if (!/^(0|[1-9][0-9]{0,8})$/.test(offset) ||
        (id !== null && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))) {
      throw new TaskError("INVALID_QUERY", "请核对附件编号和分页位置。", 422);
    }
    return Response.json({ data: await unboundFiles(actor, Number(offset), id ?? undefined) }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) { return taskError(e); }
}
export async function POST(request: Request) {
  try {
    const actor = await memberFor(request, true);
    const file = await readUpload(request);
    return Response.json(
      { data: await uploadTaskFile(file, actor) },
      { status: 201 },
    );
  } catch (e) {
    return taskError(e);
  }
}
