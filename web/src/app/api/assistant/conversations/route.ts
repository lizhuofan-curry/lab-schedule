import { getCurrentMember } from "@/lib/server-auth";
import { listConversations } from "@/lib/assistant-store";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

export async function GET(req: Request) {
  let user;
  try {
    user = await getCurrentMember(req.headers);
  } catch {
    return json({ error: "暂时无法验证登录，请稍后重试。" }, 503);
  }
  if (!user) return json({ error: "请先使用注册成员账号登录。" }, 401);

  try {
    const data = await listConversations(user.studentId);
    return json(data, 200);
  } catch {
    return json({ error: "加载历史对话失败，请稍后重试。" }, 500);
  }
}
