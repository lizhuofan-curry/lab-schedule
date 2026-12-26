import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export const chatHeader = "x-henubci-chat-grant";
export const chatLifetime = 15 * 60_000;

function enabled() {
  return process.env.MCP_CHAT_CREATE === "1" &&
    process.env.MCP_TASK_WRITES === "1" &&
    (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32;
}

// Keep local sign-in grants separate from short-lived remote OAuth consent.
// Neither a site cookie nor a browser approval ticket authorizes chat writes.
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

const keyPattern = /^[a-f0-9]{64}$/;

function remoteKey() {
  const key = process.env.MCP_REMOTE_CHAT_SECRET;
  if (enabled() && process.env.MCP_CONNECT_ENABLED === "1" &&
      key && keyPattern.test(key) && key !== process.env.BETTER_AUTH_SECRET?.toLowerCase()) return key;
}

// The public page receives only this flag, never a key or a session.
export function remoteChatEnabled() {
  return Boolean(remoteKey());
}

export function gatewayAuthorized(headers: Headers) {
  const key = remoteKey();
  if (!key) return "disabled";
  const supplied = headers.get("x-henubci-gateway-key");
  return supplied && keyPattern.test(supplied) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(key)) ? "ok" : "denied";
}

type Binding = { client: string; memberId: number; expires: number };

export function remoteChatGrant(sid: string, { client, memberId, expires }: Binding) {
  const key = remoteKey();
  const now = Date.now();
  if (!key || expires <= now || expires > now + chatLifetime) return;
  // Rotating either secret invalidates outstanding remote grants. The gateway
  // may request an exchange but cannot mint grants with its own key alone.
  const mac = createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(JSON.stringify(["henubci.remote.create.v1", key, process.env.BETTER_AUTH_URL,
      sid, memberId, client, expires]))
    .digest("hex");
  return [expires, mac].join(".");
}

export function verifiedChat(sid: string, memberId: number, headers: Headers) {
  const grant = headers.get(chatHeader);
  const client = headers.get("x-henubci-chat-client");
  if (!enabled() || !grant || !/^\d{13}\.[a-f0-9]{64}$/.test(grant) ||
      !client || !/^[a-f0-9]{32}$/.test(client)) return null;
  const [stamp, mac] = grant.split(".");
  const expires = Number(stamp);
  if (expires <= Date.now() || expires > Date.now() + chatLifetime) return null;
  if (timingSafeEqual(Buffer.from(mac), Buffer.from(signature(sid, expires))))
    return { client, expires, remote: false };
  const expected = remoteChatGrant(sid, { client, expires, memberId });
  return expected && timingSafeEqual(Buffer.from(grant), Buffer.from(expected))
    ? { client, expires, remote: true } : null;
}
