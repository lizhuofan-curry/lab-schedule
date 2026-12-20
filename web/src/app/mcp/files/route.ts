import { identify } from "@/lib/mcp-operations";
import { describe, escape, failure, page } from "@/lib/mcp-page";
import { POST as upload } from "@/app/api/task-files/route";
import { TASK_FILE_ACCEPT } from "@/lib/task-file-rules";

export async function GET(request: Request) {
  try {
    const who = await identify(request);
    return page(
      "本人选择附件",
      `<p>${escape(who.actor.name)} #${who.actor.studentId} · 每次 1 个文件，最大 10 MiB</p>
    <p>文件将存入本人的未关联附件，上传后仍需在操作确认页核对归属和摘要。取消任务不会自动删除文件。</p>
    <form method="post" enctype="multipart/form-data"><input type="file" name="file" accept="${TASK_FILE_ACCEPT}" required>
    <button>确认上传所选文件</button></form>`,
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    await identify(request);
    const result = await upload(request);
    const body = await result.json();
    if (!result.ok)
      return page("上传未完成", escape(body.message), result.status);
    return page(
      "已上传，尚未关联任务",
      describe(body.data) +
        "<p>将附件编号用于布置任务或提交成果。请勿重复刷新上传。</p>",
    );
  } catch (e) {
    return failure(e);
  }
}
