import { guides, type Client } from "./ai-connect-clients.ts";
import { remoteEndpoint } from "./ai-connect-discovery.ts";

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

function isLoopback(endpoint: string | null) {
  const host = endpoint && new URL(endpoint).hostname.replace(/\.$/, "");
  return Boolean(host && (host === "localhost" || host.endsWith(".localhost") || /^127(?:\.\d+){3}$/.test(host)));
}

// The server supplies the mode. Neither hostname patterns nor query parameters
// identify a trusted test domain. Existing loopback trials stay isolated.
export function trialSite(endpoint: string | null, flag?: string) {
  return flag === "1" || isLoopback(endpoint);
}

export function connectionName(endpoint: string | null, trial = false) {
  if (typeof trial !== "boolean") throw new Error("请检查隔离站设置。");
  // The second loopback fixture can coexist with a previously saved trial B.
  if (endpoint === "https://127.0.0.1:36443/connect/mcp") return "henubci_trial_rc2";
  return trial || isLoopback(endpoint) ? "henubci_trial_b" : "henubci";
}

export function connectionNotice(endpoint: string, trial = false) {
  if (isLoopback(endpoint)) return "仅限本机测试，请勿转发。其他设备会连接到它们自己。只用模拟账号，保留正式连接。";
  if (new URL(endpoint).hostname.replace(/\.$/, "").endsWith(".test"))
    return "仅限模拟环境，请勿转发。只用模拟账号，保留正式连接。";
  if (trial) return "仅限受邀成员。请用模拟账号查询测试数据，保留正式连接。";
  return "查课表、跟进任务，无需安装本机服务。";
}

export function configFor(client: Client, endpoint: string | null, cards = false, paths?: DshPaths, trial = false) {
  if (endpoint !== null && remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint)
    throw new Error("地址异常");
  const { format } = guides[client];
  const service = connectionName(endpoint, trial);
  if (format === "address") return endpoint ?? "";
  if (format === "command") {
    if (!endpoint) return "claude mcp add --transport stdio " + service + " -- henubci-mcp --demo";
    return "claude mcp add --transport http " + service + " " + endpoint;
  }
  // The normal path is remote Streamable HTTP. The legacy card channel is
  // deliberately local because it is a separate Unix-socket process.
  const channel = cards && endpoint ? cardChannel(client) : null;
  const remote = Boolean(endpoint && !channel);
  const stdio = { command: "henubci-mcp", args: endpoint ? ["--remote", endpoint] : ["--demo"] };
  if (channel) stdio.args.push("--card-channel", channel);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  if (format === "claude" && remote) return endpoint ?? "";
  if (format === "codex") return remote
    ? "[mcp_servers." + service + "]\nurl = " + JSON.stringify(endpoint) + "\nstartup_timeout_sec = 200"
    : "[mcp_servers." + service + "]\ncommand = " + JSON.stringify(stdio.command)
    + "\nargs = " + JSON.stringify(stdio.args) + "\nstartup_timeout_sec = 200"
    + (channel ? "\n\n[mcp_servers." + service + "_cards]\ncommand = \"henubci-mcp\"\nargs = [\"--cards\", \"codex\"]\ntool_timeout_sec = 180" : "");
  if (format === "dsh") {
    const business = {
      id: "mcp-" + service, name: "@deepseek-ai/dsh-mcp-client",
      config: remote
        ? { serverName: service, transport: "streamable-http", url: endpoint,
          toolCallTimeoutMs: 200000, startupTimeoutMs: 200000, reconnect: { enabled: false } }
        : { serverName: service, transport: "stdio", toolCallTimeoutMs: 200000,
          ...(endpoint ? { startupTimeoutMs: 200000, reconnect: { enabled: false } } : {}), ...stdio },
    };
    if (!channel || !paths) return json([{ insert: [business] }]);
    const root = localDirectory(paths.root);
    const plugin = localDirectory(paths.plugin);
    if (!root || !plugin) return "";
    const name = "file://" + plugin.split("/").map(encodeURIComponent).join("/") + "/index.mjs";
    return json([{ insert: [business, { id: service + "-inline", name, config: { root, channel } }] }]);
  }
  if (format === "vscode") return json({ servers: { [service]: remote ? { type: "http", url: endpoint } : { type: "stdio", ...stdio } } });
  if (format === "opencode") return json({ mcp: { servers: { [service]: remote
    ? { type: "remote", url: endpoint } : { type: "local", command: [stdio.command, ...stdio.args] } } } });
  if (remote) {
    return json({ mcpServers: { [service]: { [format]: endpoint } } });
  }
  return json({ mcpServers: { [service]: stdio } });
}

// Names are unique per HTTPS host and port. Never accept credential values here.
export function dshCredential(endpoint: string, chat = false, trial = false) {
  if (typeof chat !== "boolean") throw new Error("请检查插件用途。");
  const entries = JSON.parse(configFor("DSH", endpoint, false, undefined, trial));
  const name = "HENUBCI_" + new URL(endpoint).host.toUpperCase().replace(/[^A-Z0-9]/g,
    ch => ch === "." ? "_DOT_" : ch === "-" ? "_DASH_" : "_PORT_")
    + (trial && !isLoopback(endpoint) ? "_TRIAL_B" : "") + (chat ? "_CHAT" : "");
  Object.assign(entries[0].insert[0].config, {
    expandTemplates: true, headers: { Authorization: "Bearer ${credential:" + name + "}", ...(chat ? {} : {"x-henubci-access": "read"}) },
  });
  return { name, config: JSON.stringify(entries, null, 2) };
}

// Build terminal text only from a canonical, same-origin destination. Keep
// shell metacharacters, credentials, and pasted query parameters out of it.
export function codexCommand(endpoint: string, trial = false) {
  if (remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint) return null;
  return "codex mcp add " + connectionName(endpoint, trial) + " --url " + endpoint;
}

// A user-visible request for a local agent. Never embed an access token, shell
// interpolation, callback, user identity, or data from the discovery response.
export function setupPrompt(client: Client, endpoint: string | null, trial = false): string | null {
  if (!endpoint || (client !== "Codex" && client !== "反重力")) return null;
  if (remoteEndpoint("1", endpoint.replace(/\/connect\/mcp$/, "")) !== endpoint) return null;
  const name = connectionName(endpoint, trial);
  const action = client === "Codex"
    ? "使用 Codex 的 MCP 添加功能。终端找不到 codex 时，先检查桌面应用自带的 CLI，无需安装。若可使用命令行且连接不存在，使用以下命令。\n" + codexCommand(endpoint, trial)
    : "仅把 " + JSON.stringify({ [name]: {serverUrl:endpoint} }) + " 合并到反重力 MCP 配置的 mcpServers。";
  return [
    "请帮我在本机的 " + client + " 添加 HenuBCI 远程 MCP（Streamable HTTP）。",
    connectionNotice(endpoint, trial),
    "先检查服务名 " + name + "。同名同址就复用，同名不同址请停止并告诉我。保留其他配置，不要安装本机服务。",
    action,
    "服务地址只用于配置 MCP，不要在浏览器直接打开。我会从客户端发起登录，在浏览器完成授权。不要读取或输出密钥，不要代授权。缺少权限或证书校验失败时请停止并说明原因。",
    "只检查该服务的连接状态。不要访问其他服务、查询业务数据或发布任务。若需要重载，请告诉我下一步。",
  ].join("\n");
}
