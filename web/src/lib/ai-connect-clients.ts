// Each entry declares its transport dialect, primary action and public help.
// Documentation URLs never receive a callback, endpoint or credentials.
type Guide = {
  format: "address" | "claude" | "codex" | "dsh" | "url" | "serverUrl" | "httpUrl" | "vscode" | "command" | "opencode";
  primary: "address" | "config" | "command" | "download" | "install";
  add: string;
  authorize?: string;
  manual?: string;
  docs?: string;
  cloud?: "claude" | "chatGPT";
  featured?: boolean;
};
const registry = {
  DSH: {
    featured: true, format: "dsh", primary: "download",
    add: "解压后，在 DSH 插件管理器添加解压目录，保留这个目录。",
    manual: "仅支持固定请求头时，可用 --patch 加载补丁，或合并下方配置。保留凭据占位符。这两种方式不含 Skill，请勿与完整插件同时使用。若客户端支持浏览器授权，可直接复制地址。",
    docs: "https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md",
  },
  "反重力": {
    featured: true, format: "serverUrl", primary: "config",
    add: "在 Antigravity 的 MCP Servers 中合并到 mcp_config.json，再刷新连接。",
    docs: "https://antigravity.google/docs/mcp/",
  },
  Codex: {
    featured: true, format: "codex", primary: "address",
    add: "打开设置 → MCP 服务器 → 添加服务器，选择 Streamable HTTP。",
    manual: "名称填 {service}，把复制的地址粘到 URL 栏。保存后点「重启」。也可以将下方配置合并到 config.toml。",
    authorize: "在 MCP 服务器列表点「认证」，在浏览器核对账号。",
    docs: "https://developers.openai.com/codex/mcp/",
  },
  ChatGPT: {
    featured: true, format: "address", primary: "address", cloud: "chatGPT",
    add: "复制地址，在插件页添加自定义 MCP 服务，名称填 HenuBCI。",
    authorize: "选择 OAuth 并连接，在新对话中用 @ 选中 HenuBCI。",
    manual: "若没有添加选项，请核对账号或工作区权限。",
    docs: "https://developers.openai.com/plugins/deploy/connect-chatgpt",
  },
  "Claude Desktop": {
    featured: true, format: "claude", primary: "install", cloud: "claude",
    add: "打开预填页，核对连接器名称和网站地址。",
    authorize: "选择 OAuth，添加后点「连接」，按提示登录。",
    manual: "也可在「自定义 → 连接器」手动添加网页连接器。",
    docs: "https://claude.com/docs/connectors/building/directory-vs-custom",
  },
  Cursor: {
    format: "url", primary: "install",
    add: "打开 Cursor 后，核对地址并添加服务器。",
    manual: "也可将配置合并到 Cursor 的 mcp.json。",
    docs: "https://cursor.com/docs/context/mcp/install-links",
  },
  "VS Code": {
    format: "vscode", primary: "install",
    add: "核对地址并添加服务器，然后启动服务。",
    manual: "也可将配置合并到 VS Code 的 mcp.json。",
    docs: "https://code.visualstudio.com/api/extension-guides/ai/mcp",
  },
  "Claude Code": {
    format: "command", primary: "command",
    add: "复制添加命令，在终端执行一次。",
    authorize: "在 Claude Code 输入 /mcp，选中 {service} 并登录。",
    docs: "https://code.claude.com/docs/en/mcp",
  },
  "Gemini CLI": {
    format: "httpUrl", primary: "config",
    add: "合并到 .gemini/settings.json 的 mcpServers，重新打开 Gemini CLI。",
    docs: "https://geminicli.com/docs/tools/mcp-server/",
  },
  "Qwen Code": {
    format: "httpUrl", primary: "config",
    add: "合并到 .qwen/settings.json 的 mcpServers，重新打开 Qwen Code。",
    docs: "https://qwenlm.github.io/qwen-code-docs/zh/users/features/mcp/",
  },
  "Kimi Code CLI": {
    format: "url", primary: "address",
    add: "在 Kimi Code CLI 输入 /mcp-config，选择 HTTP 并粘贴地址。",
    manual: "也可将配置合并到 mcp.json。",
    authorize: "输入 /mcp-config login {service}，在浏览器中登录。",
    docs: "https://moonshotai.github.io/kimi-code/en/customization/mcp.html",
  },
  "OpenCode V2": {
    format: "opencode", primary: "config",
    add: "合并到 opencode.jsonc 的 mcp.servers。此格式适用于 V2。",
    authorize: "在 OpenCode 输入 /mcps，选中 {service} 并登录。",
    docs: "https://opencode.ai/docs/mcp-servers",
  },
  "通用 HTTP": {
    format: "address", primary: "address",
    add: "在 MCP 设置添加 {service}，选择 Streamable HTTP 并粘贴地址。需支持 OAuth。",
  },
} satisfies Record<string, Guide>;

export type Client = keyof typeof registry;
export const guides: Record<Client, Guide> = registry;
export const clients = Object.keys(guides) as Client[];
export const featured = clients.filter(client => guides[client].featured);
export const additional = clients.filter(client => !guides[client].featured);

export function selectedClient(value: unknown): Client {
  return clients.find(name => name === value) ?? "通用 HTTP";
}
