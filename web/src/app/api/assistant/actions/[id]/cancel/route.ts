import { getCurrentMember } from "@/lib/server-auth";
import { validateBrowserFetchContext } from "@/lib/assistant-store";
import { actionConfirmBodySchema, cancelActionDraft, parseDraftId } from "@/lib/assistant-actions";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

type RouteContext = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return json({ error: "不允许跨站预检访问助手接口。" }, 403);
}

export async function POST(req: Request, context: RouteContext) {
  const fetchCheck = validateBrowserFetchContext(req, process.env);
  if (!fetchCheck.ok) {
    return json({ error: fetchCheck.error }, fetchCheck.status);
  }

  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  const { id } = await context.params;
  const draftId = parseDraftId(id);
  if (!draftId) return json({ error: "草稿编号无效。" }, 400);

  const raw = await req.text().catch(() => null);
  let input: unknown;
  try {
    input = raw === "" ? {} : raw && JSON.parse(raw);
  } catch {
    return json({ error: "无法读取请求，请重试。" }, 400);
  }
  const body = actionConfirmBodySchema.pick({ scope: true }).safeParse(input);
  if (!body.success) return json({ error: "取消参数无效，请重新打开草稿。" }, 400);
  const outcome = await cancelActionDraft(user, draftId, body.data.scope);
  if (!outcome.ok) {
    return json({ error: outcome.error }, outcome.httpStatus);
  }
  return json({ status: outcome.status, card: outcome.card }, 200);
}
