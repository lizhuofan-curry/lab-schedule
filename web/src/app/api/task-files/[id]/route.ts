import { attachmentLogin } from "@/lib/attachment-navigation";
import { memberFor, readInput, taskError } from "@/lib/task-http";
import { deleteTaskFile, downloadTaskFile, previewTaskFileLocation, previewTaskPdfPage } from "@/lib/task-file-service";
import { taskFileDeleteSchema } from "@/lib/task-schema";
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await memberFor(request, true);
    await readInput(request, taskFileDeleteSchema);
    await deleteTaskFile((await params).id, actor);
    return new Response(null, { status: 204 });
  } catch (e) { return taskError(e); }
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await memberFor(request);
    const { id } = await params;
    const query = new URL(request.url).searchParams;
    const preview = query.get("preview") === "1";
    const page = query.get("page");
    const kind = query.get("kind"), value = query.get("value");
    if (preview && kind && value) return await previewTaskFileLocation(id, actor, kind, value);
    if (preview && page !== null) return await previewTaskPdfPage(id, actor, page);
    return await downloadTaskFile(id, actor, preview, request.headers.get("range"));
  } catch (e) {
    const response = taskError(e);
    if (response.status === 401 || response.status === 403) {
      const location = attachmentLogin(request, (await params).id);
      if (location) return new Response(null, {
        status: 303, headers: { location, "cache-control": "private, no-store", vary: "Accept, Sec-Fetch-Mode" },
      });
    }
    return response;
  }
}
