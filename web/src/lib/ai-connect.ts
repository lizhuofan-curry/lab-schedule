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
  if (client === "Claude Code") {
    if (!endpoint) return "claude mcp add --transport stdio henubci -- henubci-mcp --demo";
    if (remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint) throw new Error("地址异常");
    return "claude mcp add --transport http henubci " + endpoint;
  }
  // The normal path is remote Streamable HTTP. The legacy card channel is
  // deliberately local because it is a separate Unix-socket process.
  const channel = cards && endpoint ? cardChannel(client) : null;
  const remote = Boolean(endpoint && !channel);
  const stdio = { command: "henubci-mcp", args: endpoint ? ["--remote", endpoint] : ["--demo"] };
  if (channel) stdio.args.push("--card-channel", channel);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  if (client === "通用 HTTP") return endpoint ?? "";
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
