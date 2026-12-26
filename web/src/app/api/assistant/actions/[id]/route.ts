import { getCurrentMember } from "@/lib/server-auth";
import { parseDraftId } from "@/lib/assistant-actions";
import { getActionDraftCards } from "@/lib/assistant-store";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

export function OPTIONS() {
  return json({ error: "不允许跨站预检访问助手接口。" }, 403);
}

// Receipts remain accessible to their owner after writes are turned off.
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  const draftId = parseDraftId((await context.params).id);
  if (!draftId) return json({ error: "草稿编号无效。" }, 400);
  try {
    const card = (await getActionDraftCards(user.studentId, [draftId])).get(draftId);
    if (!card) return json({ error: "未找到该操作记录。" }, 404);
    return json({ card });
  } catch {
    return json({ error: "暂时无法核对操作状态，请稍后重新查询。" }, 503);
  }
}
