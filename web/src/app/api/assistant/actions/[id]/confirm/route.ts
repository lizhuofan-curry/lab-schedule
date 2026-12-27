import { getCurrentMember } from "@/lib/server-auth";
import { validateBrowserFetchContext } from "@/lib/assistant-store";
import {
  actionConfirmBodySchema,
  confirmActionDraft,
  isAssistantWritesEnabled,
  parseDraftId,
} from "@/lib/assistant-actions";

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
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return json({ error: "请刷新助手页面重试。" }, 415);
  }
  if (!isAssistantWritesEnabled(process.env)) {
    return json({ error: "当前站点未开启助手受控写操作。" }, 403);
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

  // Only an explicit {} means "confirm without changes".
  const rawBody = await req.json().catch(() => null);
  const parsed = actionConfirmBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message;
    return json(
      {
        error: message && /[\u4e00-\u9fa5]/.test(message)
          ? message
          : "确认内容格式不正确，请重新核对草稿后提交。",
      },
      400,
    );
  }

  const outcome = await confirmActionDraft(user, draftId, parsed.data.edits, parsed.data.scope);
  if (!outcome.ok) {
    return json({ error: outcome.error }, outcome.httpStatus);
  }
  return json(
    { status: outcome.status, card: outcome.card, result: outcome.result },
    200,
  );
}
