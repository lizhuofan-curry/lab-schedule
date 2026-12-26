import { z } from "zod";
import { gatewayAuthorized, remoteChatGrant } from "@/lib/mcp-chat-grant";
import { identify } from "@/lib/mcp-operations";
import { reject } from "@/lib/mcp-planning";
import { readInput, taskError } from "@/lib/task-http";

const input = z.strictObject({
  client: z.string().regex(/^[a-f0-9]{32}$/),
  memberId: z.number().int().positive(),
  expires: z.number().int().positive(),
});

// Internal exchange. The gateway has already obtained explicit, time-limited
// chat consent. Never trust a member ID supplied by the gateway as identity.
export async function POST(request: Request) {
  try {
    const gateway = gatewayAuthorized(request.headers);
    if (gateway === "disabled") reject("站点未启用远程对话布置。", "DISABLED", 404);
    if (gateway !== "ok") reject("请通过授权网关重新连接。", "FORBIDDEN_GATEWAY", 403);
    const { actor, sid } = await identify(request);
    const binding = await readInput(request, input);
    if (actor.studentId !== binding.memberId)
      reject("登录身份已变化，请重新连接。", "FORBIDDEN_MEMBER", 403);
    const grant = remoteChatGrant(sid, binding);
    if (!grant) reject("授权时间无效，请重新授权对话布置。", "INVALID_GRANT", 403);
    return Response.json(
      { data: { grant, memberId: actor.studentId } },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return taskError(error);
  }
}
