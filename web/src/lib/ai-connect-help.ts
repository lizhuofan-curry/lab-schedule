import { clients, type Client } from "./ai-connect-clients.ts";

// Keep public instructions independent from endpoint selection, credentials and live checks.
const help: Record<Client, [string, string, string]> = {
  DSH: [
    "在电脑打开接入中心，选 DeepSeek Harness（DSH）。下载并解压插件，在插件管理器添加解压后的目录，保留该目录。",
    "在本站「管理授权」创建仅查询令牌。在 DSH 凭据管理器按页面显示的名称保存令牌，再重载插件。",
    "找不到工具时核对凭据名和插件目录。请勿同时加载插件和补丁。普通 DeepSeek 聊天页面无法导入这个插件。",
  ],
  "反重力": [
    "电脑打开 Antigravity 的 MCP Servers，添加远程服务器，粘贴接入中心的服务地址。也可将本站生成的配置合并到 mcp_config.json 的 mcpServers。",
    "刷新 MCP 列表，选中刚添加的连接，按浏览器提示用本人的实验室账号授权。",
    "若列表为空，核对使用的是当前配置文件，检查 JSON 层级和同名连接，再刷新。",
  ],
  Codex: [
    "在电脑打开 Codex「设置 → MCP 服务器」，添加 Streamable HTTP 服务。填入接入中心给出的名称和地址，保存后重启连接。",
    "在服务器列表点认证，在浏览器登录并核对要授权的账号。终端用户可改用本站「终端接入」生成的命令。",
    "若命令找不到，可用桌面端设置。若工具未出现，请检查当前项目是否启用该服务，再新建对话。",
  ],
  ChatGPT: [
    "在接入中心选择 ChatGPT。确认本站已支持云端回调，再打开 ChatGPT 网页的插件页。若账号允许添加自定义 MCP，创建 HenuBCI 并粘贴服务地址。",
    "选择 OAuth 连接，在浏览器用自己的实验室账号授权。回到 ChatGPT，新建对话，启用 HenuBCI 后提问。",
    "没有添加入口时请核对工作区策略和账号权限。工具不更新时在插件页刷新连接，再开新对话。",
  ],
  "Claude Desktop": [
    "在本站选择 Claude Desktop，打开预填页，核对连接器名称和服务地址。手动操作可到「自定义 → 连接器」添加自定义连接器。",
    "添加后点连接，在浏览器授权。在 Claude 对话的工具列表开启 HenuBCI。",
    "若无法添加，检查组织权限及接入中心是否提示缺少云端回调。远程连接器需要云端能访问本站。",
  ],
  Cursor: [
    "在电脑的接入中心点「在 Cursor 中添加」，在编辑器中核对地址再保存。也可合并本站配置到 Cursor 的 mcp.json。",
    "在 MCP 列表启用连接，完成浏览器授权，回到支持工具的 Agent 对话。",
    "链接没唤起应用时改用手动配置，保留原有 mcpServers。检查当前工作区是否启用了该服务。",
  ],
  "VS Code": [
    "在接入中心点「在 VS Code 中添加」，核对地址，选个人配置并启动。手动配置时用本站提供的 VS Code 专用 mcp.json 格式。",
    "按提示授权，在 Copilot 聊天中选择支持工具的模式，检查工具列表里是否启用本站服务。",
    "连接未出现时检查配置的 servers 层级和当前配置范围，重新启动该 MCP 服务。",
  ],
  "Claude Code": [
    "在接入中心复制 Claude Code 专用的添加命令，在目标项目终端执行一次，核对命令中使用 HTTP 和本站地址。",
    "打开 Claude Code，输入 /mcp，选择本站服务并在浏览器中完成登录。",
    "提示重名时先检查现有地址。换目录后若不可见，请核对当初添加服务器的作用范围。",
  ],
  "Gemini CLI": [
    "将接入中心生成的配置合并进 .gemini/settings.json 的 mcpServers，核对远程地址字段为 httpUrl，再重启 Gemini CLI。",
    "使用 /mcp 查看服务状态，根据客户端提示进行浏览器授权。",
    "服务未被发现时检查 JSON 结构和当前用户的设置文件，避免把 httpUrl 配成旧的 SSE 地址。",
  ],
  "Qwen Code": [
    "将接入中心的 Qwen Code 配置合并到 .qwen/settings.json 的 mcpServers，保留 httpUrl，重新打开 Qwen Code。",
    "查看 MCP 服务列表，按登录提示完成 OAuth，核对工具是否启用。",
    "若只有其他服务器，请检查项目与用户配置是否存在同名条目，并核对配置路径。",
  ],
  "Kimi Code CLI": [
    "在 Kimi Code CLI 使用 /mcp-config 添加 HTTP 服务，照接入中心填写服务名称和地址。",
    "输入 /mcp-config login 加空格和服务名，在浏览器完成授权。",
    "若提示找不到服务器，核对名称是否与添加时完全相同，重新打开终端会话后再试。",
  ],
  "OpenCode V2": [
    "在电脑将本站生成的 V2 配置合并到 opencode.jsonc 的 mcp.servers，保存后重新打开 OpenCode。",
    "输入 /mcps，选择新服务并登录，等待连接状态更新。",
    "若配置无效，请先核对客户端确实是 V2，再检查配置层级和当前工作目录。",
  ],
  "通用 HTTP": [
    "确认客户端同时支持远程 MCP、Streamable HTTP 和 OAuth。在 MCP 设置中新建服务，使用接入中心给出的名称和地址。",
    "保存后从客户端发起连接，在浏览器核对本站域名、账号和授权范围。首次建议只允许查询。",
    "只有模型名称、API Key 和 Base URL 输入框时，请换支持远程 MCP 的客户端。MCP 地址不能填进模型 API 地址栏。",
  ],
};
export function clientHelp(name: Client) {
  const [setup, auth, problem] = help[name];
  return {
    name, setup, auth, problem,
    verify: "新建对话，问「今天有哪些课？请列出上课时间和教室」。确认调用了本站工具，再与我的课表核对。之后可以问「我有哪些进行中的任务？」或「今天下午大家什么时候有空？」",
  };
}

export function connectionCard(question: string, enabled: boolean, trial: boolean) {
  const q = question.toLowerCase().replace(/\s/g, "");
  const aliases: Partial<Record<Client, string[]>> = {
    DSH:["deepseek","深度求索"], "反重力":["antigravity"], "Claude Desktop":["claude"],
    "Gemini CLI":["gemini"], "Qwen Code":["通义","qwen"], "Kimi Code CLI":["kimi"], "OpenCode V2":["opencode"],
  };
  const match = clients.find(c => q.includes(c.toLowerCase().replace(/\s/g, ""))) ??
    clients.find(c => aliases[c]?.some(alias => q.includes(alias)));
  return {
    kind:"connection" as const, title:"AI 接入指南", badge:"选择客户端",
    subtitle: !enabled ? "本站暂未开放远程连接，以下仅供了解步骤。" : trial ? "隔离测试站，仅使用模拟账号。" :
      "先在电脑配置，每位成员用自己的账号授权。可用性以接入中心实时检查为准。",
    selected:match ?? "DSH", options:clients.map(clientHelp),
  };
}
