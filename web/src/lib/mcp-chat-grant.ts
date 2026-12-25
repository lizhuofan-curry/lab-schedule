import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Issued only during a fresh username sign-in. Neither the session cookie
// alone nor an existing browser confirmation ticket grants this capability.
export const chatHeader = "x-henubci-chat-grant";
export const chatLifetime = 15 * 60_000;

function enabled() {
  return process.env.MCP_CHAT_CREATE === "1" &&
    process.env.MCP_TASK_WRITES === "1" &&
    (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32;
}

function signature(sid: string, expires: number) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(JSON.stringify(["henubci.chat.create.v1", sid, expires]))
    .digest("hex");
}

export function issueChatGrant(sid: string, headers?: Headers) {
  if (!enabled() || !headers || headers.get("x-henubci-delegate") !== "create" ||
      headers.get("origin") !== process.env.BETTER_AUTH_URL) return;
  const expires = Date.now() + chatLifetime;
  return [expires, signature(sid, expires)].join(".");
}

export function chatExpiry(sid: string, grant: string | null) {
  if (!enabled() || !grant || !/^\d{13}\.[a-f0-9]{64}$/.test(grant)) return 0;
  const [stamp, mac] = grant.split(".");
  const expires = Number(stamp);
  if (expires <= Date.now() || expires > Date.now() + chatLifetime) return 0;
  return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(sid, expires))) ? expires : 0;
}
