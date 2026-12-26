import { clients, guides, type Client } from "./ai-connect-clients.ts";
import { configFor, connectionName } from "./ai-connect-config.ts";
import { cloudOrigins, remoteEndpoint, type Features } from "./ai-connect-discovery.ts";

export { clients, guides, selectedClient, featured, additional, type Client } from "./ai-connect-clients.ts";
export { codexCommand, configFor, connectionName, connectionNotice, setupPrompt, dshCredential, cardChannel, trialSite } from "./ai-connect-config.ts";
export { checkGateway, remoteEndpoint, type Features } from "./ai-connect-discovery.ts";

// Only offer cloud shortcuts on an HTTPS domain. DNS reachability and account
// eligibility cannot be inferred in the browser and are checked by the client.
function publicHost(endpoint: string) {
  const { hostname, origin } = new URL(endpoint);
  return remoteEndpoint("1", origin) === endpoint && hostname.length <= 253
    && hostname.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
    && /\.[a-z]{2,}$/.test(hostname)
    && !/\.(?:local|localhost|localdomain|test|onion|example|invalid|internal|lan|home|arpa)$/.test(hostname);
}

export function cloudIssue(client: Client, endpoint: string, features: Features, trial = false) {
  const cloud = guides[client].cloud;
  if (!cloud) return null;
  if (connectionName(endpoint, trial) !== "henubci")
    return "隔离测试站不允许从云端连接。请改用反重力、Codex 或 DSH。";
  if (!publicHost(endpoint) || (client === "Claude Desktop" && new URL(endpoint).port))
    return "该客户端从云端连接。当前地址不适合云端访问，请改用可直连本站的客户端。";
  if (!features[cloud])
    return "本站尚未为该客户端配置授权回调。请联系站点维护者，或改用其他客户端。";
  return null;
}

// Supported formats are linked in the client-specific guide. Prefill is not permission.
export function installLink(client: Client, endpoint: string | null, features?: Features, trial = false) {
  if (endpoint !== null && remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint) return null;
  if (client === "Claude Desktop" || client === "ChatGPT") {
    if (!endpoint || !features || cloudIssue(client, endpoint, features, trial)) return null;
    if (client === "ChatGPT") return cloudOrigins.ChatGPT + "/plugins";
    const query = new URLSearchParams({ modal: "add-custom-connector", connectorName: "HenuBCI", connectorUrl: endpoint });
    return cloudOrigins[client] + "/customize/connectors?" + query;
  }
  if (client !== "Cursor" && client !== "VS Code") return null;
  const config = JSON.parse(configFor(client, endpoint, false, undefined, trial));
  const name = connectionName(endpoint, trial);
  if (client === "Cursor") {
    const encoded = encodeURIComponent(btoa(JSON.stringify(config.mcpServers[name])));
    return "cursor://anysphere.cursor-deeplink/mcp/install?name=" + name + "&config=" + encoded;
  }
  return "vscode:mcp/install?" + encodeURIComponent(JSON.stringify({ name, ...config.servers[name] }));
}

// Only the selected client travels with the shared URL. Never share a login flow.
export function guideLink(client: Client, endpoint: string, features: Features, trial = false) {
  if (!clients.includes(client) || remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint
      || !publicHost(endpoint) || cloudIssue(client, endpoint, features, trial)) return null;
  const url = new URL("/ai-connect", endpoint);
  url.searchParams.set("client", client);
  return url.href;
}

export function mobileLink(client: Client, endpoint: string, features: Features, trial = false) {
  const guide = guideLink(client, endpoint, features, trial);
  return guide && client === "Claude Desktop" ? installLink(client, endpoint, features, trial) : guide;
}

// Show only a specific operator-verified stable artifact, never a guessed latest filename.
export function bundleLink(version?: string) {
  if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return null;
  return `https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/download/v${version}/HenuBCI-MCP-v${version}.mcpb`;
}

export type GatewayHealth = {
  ok: boolean;
  service?: "henubci-mcp-gateway";
  mode?: "read_only" | "drafts" | "chat";
  resource?: string;
};

// Internal HTTPS gateway only. The public reverse proxy intentionally returns 404.
export async function checkGatewayHealth(
  origin: string,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<GatewayHealth> {
  if (!remoteEndpoint("1", origin)) return { ok: false };
  const external = options?.signal;
  if (external?.aborted) return { ok: false };
  const timeoutMs = options?.timeoutMs ?? 3000;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  external?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const url = new URL(origin).origin + "/healthz";
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    if (response.status !== 200) return { ok: false };
    const data = await response.json();
    if (
      data?.status === "ok" &&
      data?.service === "henubci-mcp-gateway" &&
      (data?.mode === "read_only" || data?.mode === "drafts" || data?.mode === "chat") &&
      data?.resource === "/connect/mcp"
    ) {
      return {
        ok: true,
        service: data.service,
        mode: data.mode,
        resource: data.resource,
      };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onAbort);
  }
}
