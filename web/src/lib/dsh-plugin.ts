import { dshCredential, remoteEndpoint } from "./ai-connect.ts";
import { profiles, version } from "./dsh-assets.generated.ts";

const line = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

export function dshPluginFiles(endpoint: string, chat = false, trial = false): Record<string, string> {
  const site = new URL(endpoint);
  if (typeof chat !== "boolean" || remoteEndpoint("1", site.origin) !== endpoint ||
      site.hostname.length > 253 ||
      !site.hostname.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error("请检查本站 HTTPS 接入地址。");
  }
  const { name: key, config } = dshCredential(endpoint, chat, trial);
  const patch = chat ? "henubci-chat.patch.yml" : "henubci-read.patch.yml";
  const mode = chat ? "业务查询和对话布置 · 最长 15 分钟" : "仅查询";
  const entries = JSON.parse(config);
  const service: unknown = entries[0].insert[0].config.serverName;
  if (service !== "henubci" && service !== "henubci_trial_b" && service !== "henubci_trial_rc2") throw new Error("无法识别 DSH 连接。");
  const { assets, bundle, skillId, install } = profiles[service];
  entries[0].insert.push({ id: skillId, name: bundle });
  return {
    "package.json": line({
      name: bundle, version, private: true,
      description: "HenuBCI 远程助手 · " + mode + " · " + site.host,
      type: "module", main: "./skill.mjs", dsh: { bundle: { patch: "./cordis.patch.yml" } },
    }),
    "cordis.patch.yml": line(entries),
    ...assets,
    [patch]: config + "\n",
    "README.md": [
      "# HenuBCI 远程助手 · " + mode, "",
      "1. 核对站点 " + site.origin + "。从 [管理授权](" + site.origin + "/connect/oauth/manage) 创建「" + mode + "」个人访问令牌。",
      "2. 只在 DSH 凭据管理器中保存令牌，凭据名称为 **" + key + "**。请勿把令牌粘贴到文件、链接或聊天中。",
      install,
      "4. 新会话中问「今天有哪些课？」。停用后可回管理授权页撤销令牌。",
      chat ? "⚠️ 此授权可让受信任的客户端代为发布。网站无法独立核实是否本人回复。核对摘要后单独回复「确认」「拒绝」或「暂缓」。"
        : "🔎 仅查询，无法发布任务。", "",
      "需要临时测试时可单独用 " + patch + " 作为 DSH 的 --patch 文件。它不会加载插件内的 Skill。两种方式任选其一。",
      "",
    ].join("\n"),
  };
}

/** Build the fixed plugin in browser memory. The result never uploads the files. */
export async function dshPluginZip(endpoint: string, chat = false, trial = false): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const [path, body] of Object.entries(dshPluginFiles(endpoint, chat, trial))) {
    zip.file(path, body, {binary: false, unixPermissions: 0o600});
  }
  return zip.generateAsync({type: "blob", compression: "DEFLATE", compressionOptions: {level: 9}});
}
