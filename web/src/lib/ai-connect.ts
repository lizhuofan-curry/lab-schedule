export const clients = ["Codex", "反重力", "DSH", "Cursor", "VS Code", "Claude Desktop", "Claude Code", "通用 HTTP"] as const;
export type Client = typeof clients[number];

export function remoteEndpoint(enabled?: string, base?: string) {
  if (enabled !== "1" || !base || !/^https:\/\/[a-z0-9][a-z0-9.-]*(?::[1-9][0-9]{0,4})?\/?$/.test(base)) return null;
  try {
    return new URL(base).origin + "/connect/mcp";
  } catch {
    return null;
  }
}

export function cardChannel(client: Client) {
  if (client === "Codex") return "codex";
  if (client === "反重力") return "agy";
  if (client === "DSH") return "dsh";
  return null;
}

type DshPaths = { root: string; plugin: string };

function localDirectory(input: string) {
  const path = input.trim().replace(/\/+$/, "");
  if (!path.startsWith("/") || /[\\\p{Cc}\p{Cf}]/u.test(path)
      || path.slice(1).split("/").some(part => !part || part === "." || part === "..")) return null;
  return path;
}

export function configFor(client: Client, endpoint: string | null, cards = false, paths?: DshPaths) {
  if (endpoint !== null && remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint)
    throw new Error("地址异常");
  if (client === "Claude Code") {
    if (!endpoint) return "claude mcp add --transport stdio henubci -- henubci-mcp --demo";
    return "claude mcp add --transport http henubci " + endpoint;
  }
  // The normal path is remote Streamable HTTP. The legacy card channel is
  // deliberately local because it is a separate Unix-socket process.
  const channel = cards && endpoint ? cardChannel(client) : null;
  const remote = Boolean(endpoint && !channel);
  const stdio = { command: "henubci-mcp", args: endpoint ? ["--remote", endpoint] : ["--demo"] };
  if (channel) stdio.args.push("--card-channel", channel);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  if (client === "通用 HTTP" || (client === "Claude Desktop" && remote)) return endpoint ?? "";
  if (client === "Codex") return remote
    ? "[mcp_servers.henubci]\nurl = " + JSON.stringify(endpoint) + "\nstartup_timeout_sec = 200"
    : "[mcp_servers.henubci]\ncommand = " + JSON.stringify(stdio.command)
    + "\nargs = " + JSON.stringify(stdio.args) + "\nstartup_timeout_sec = 200"
    + (channel ? "\n\n[mcp_servers.henubci_cards]\ncommand = \"henubci-mcp\"\nargs = [\"--cards\", \"codex\"]\ntool_timeout_sec = 180" : "");
  if (client === "DSH") {
    const business = {
      id: "mcp-henubci", name: "@deepseek-ai/dsh-mcp-client",
      config: remote
        ? { serverName: "henubci", transport: "streamable-http", url: endpoint,
          toolCallTimeoutMs: 200000, startupTimeoutMs: 200000, reconnect: { enabled: false } }
        : { serverName: "henubci", transport: "stdio", toolCallTimeoutMs: 200000,
          ...(endpoint ? { startupTimeoutMs: 200000, reconnect: { enabled: false } } : {}), ...stdio },
    };
    if (!channel || !paths) return json([{ insert: [business] }]);
    const root = localDirectory(paths.root);
    const plugin = localDirectory(paths.plugin);
    if (!root || !plugin) return "";
    const name = "file://" + plugin.split("/").map(encodeURIComponent).join("/") + "/index.mjs";
    return json([{ insert: [business, { id: "henubci-inline", name, config: { root, channel } }] }]);
  }
  if (client === "VS Code") return json({ servers: { henubci: remote ? { type: "http", url: endpoint } : { type: "stdio", ...stdio } } });
  if (remote) return json({ mcpServers: { henubci: client === "反重力" ? { serverUrl: endpoint } : { url: endpoint } } });
  return json({ mcpServers: { henubci: stdio } });
}

// Both hosts show their own installation prompt. Never put credentials in a link.
export function installLink(client: Client, endpoint: string | null) {
  if (client !== "Cursor" && client !== "VS Code") return null;
  if (endpoint && remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint) return null;
  const config = JSON.parse(configFor(client, endpoint));
  if (client === "Cursor") {
    const encoded = encodeURIComponent(btoa(JSON.stringify(config.mcpServers.henubci)));
    return "cursor://anysphere.cursor-deeplink/mcp/install?name=henubci&config=" + encoded;
  }
  return "vscode:mcp/install?" + encodeURIComponent(JSON.stringify({ name: "henubci", ...config.servers.henubci }));
}

// Show only a specific operator-verified stable artifact, never a guessed latest filename.
export function bundleLink(version?: string) {
  if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return null;
  return `https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/download/v${version}/HenuBCI-MCP-v${version}.mcpb`;
}

export type GatewayHealth = {
  ok: boolean;
  service?: "henubci-mcp-gateway";
  mode?: "read_only" | "drafts";
  resource?: string;
};

// Probe the gateway /healthz readiness endpoint with timeout and safe fallback.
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
    if (!response.ok) return { ok: false };
    const data = await response.json();
    if (
      data?.status === "ok" &&
      data?.service === "henubci-mcp-gateway" &&
      (data?.mode === "read_only" || data?.mode === "drafts") &&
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

// The browser checks only this origin, without cookies, redirects or user data.
export async function checkGateway(endpoint: string, origin: string, signal: AbortSignal) {
  if (remoteEndpoint("1", origin) !== endpoint) return false;
  const options = { credentials: "omit", cache: "no-store", redirect: "error", signal } as const;
  const issuer = origin + "/connect/oauth";
  const resourceDoc = origin + "/.well-known/oauth-protected-resource/connect/mcp";
  const [probe, resource, server] = await Promise.all([
    fetch(endpoint, options),
    fetch(resourceDoc, options),
    fetch(origin + "/.well-known/oauth-authorization-server/connect/oauth", options),
  ]);
  if (probe.status !== 401 || !probe.headers.get("www-authenticate")?.includes('resource_metadata="' + resourceDoc + '"')
      || !resource.ok || !server.ok) return false;
  const [r, s] = await Promise.all([resource.json(), server.json()]);
  return r?.resource === endpoint && Array.isArray(r.authorization_servers)
    && r.authorization_servers.length === 1 && r.authorization_servers[0] === issuer
    && s?.issuer === issuer && s.authorization_endpoint === issuer + "/authorize"
    && s.token_endpoint === issuer + "/token" && s.registration_endpoint === issuer + "/register"
    && Array.isArray(s.code_challenge_methods_supported) && s.code_challenge_methods_supported.includes("S256");
}

// Names are unique per HTTPS host and port. Never accept credential values here.
export function dshCredential(endpoint: string) {
  const entries = JSON.parse(configFor("DSH", endpoint));
  const name = "HENUBCI_" + new URL(endpoint).host.toUpperCase().replace(/[^A-Z0-9]/g,
    ch => ch === "." ? "_DOT_" : ch === "-" ? "_DASH_" : "_PORT_");
  Object.assign(entries[0].insert[0].config, {
    expandTemplates: true, headers: { Authorization: "Bearer ${credential:" + name + "}" },
  });
  return { name, config: JSON.stringify(entries, null, 2) };
}
