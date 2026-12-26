import { z } from "zod";
import { getCurrentMember } from "@/lib/server-auth";
import {
  deleteConversation,
  getConversationWithTurns,
  isSameOriginRequest,
  parseConversationId,
  updateConversation,
} from "@/lib/assistant-store";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

const patchSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(80).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.pinned !== undefined, {
    message: "请至少提供标题或置顶状态。",
  });

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext) {
  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  const { id } = await context.params;
  const conversationId = parseConversationId(id);
  if (!conversationId) return json({ error: "会话编号无效。" }, 400);

  try {
    const data = await getConversationWithTurns(user.studentId, conversationId);
    if (!data) return json({ error: "未找到该对话记录。" }, 404);
    return json(data, 200);
  } catch {
    return json({ error: "加载对话详情失败，请稍后重试。" }, 500);
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  const originCheck = isSameOriginRequest(req, process.env);
  if (!originCheck.ok) {
    return json({ error: originCheck.error }, originCheck.status);
  }
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return json({ error: "请刷新助手页面重试。" }, 415);
  }

  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  const { id } = await context.params;
  const conversationId = parseConversationId(id);
  if (!conversationId) return json({ error: "会话编号无效。" }, 400);

  const rawBody = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return json({ error: "标题需为 1 至 80 字，或提供有效的置顶状态。" }, 400);
  }

  try {
    const updated = await updateConversation(
      user.studentId,
      conversationId,
      parsed.data,
    );
    if (!updated) return json({ error: "未找到该对话记录。" }, 404);
    return json({ conversation: updated }, 200);
  } catch {
    return json({ error: "更新对话失败，请稍后重试。" }, 500);
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const originCheck = isSameOriginRequest(req, process.env);
  if (!originCheck.ok) {
    return json({ error: originCheck.error }, originCheck.status);
  }

  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  const { id } = await context.params;
  const conversationId = parseConversationId(id);
  if (!conversationId) return json({ error: "会话编号无效。" }, 400);

  try {
    const deleted = await deleteConversation(user.studentId, conversationId);
    if (!deleted) return json({ error: "未找到该对话记录。" }, 404);
    return json({ ok: true, id: conversationId }, 200);
  } catch {
    return json({ error: "删除对话失败，请稍后重试。" }, 500);
  }
}
