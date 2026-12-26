import { z } from "zod";
import { connectionName } from "./ai-connect-config.ts";
import { remoteEndpoint } from "./ai-connect-discovery.ts";
import { profiles } from "./dsh-assets.generated.ts";

const releases = ["0.14.0-dev.2", "0.14.0-dev.1"] as const;
const engine = "0.2.2-rc.5";

function eligibleHost(hostname: string, trial: boolean) {
  return hostname.length <= 253 && /\.[a-z]{2,}$/.test(hostname)
    && hostname.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    && !/\.(?:local|localhost|localdomain|onion|example|invalid|internal|lan|home|arpa|intranet|corp|private)$/.test(hostname)
    && (trial || !hostname.endsWith(".test"));
}

// Only pass a canonical public repository name to the browser. Never expose
// credentials, a query string or the value of a malformed server setting.
export function dshRepository(value: string | undefined, trial: boolean) {
  if (!value || value.length > 512 || !/^https:\/\/[a-z0-9.-]+(?::[1-9]\d{0,4})?(?:\/[a-zA-Z0-9][a-zA-Z0-9_.-]*){2,}$/.test(value)
      || /\.(?:git|tgz|tar\.gz)$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.href === value && eligibleHost(url.hostname, trial) ? value : null;
  } catch {
    return null;
  }
}

export type DshIndex = {
  url: string;
  repository: string;
  name: string;
  engine: string;
  versions: { version: string; commit: string }[];
};

// DSH receives the entire document. Require a single known read-only plugin
// and verify every version, including rollback targets. Do not render or copy
// descriptions or links from the index.
function parseIndex(data: unknown, origin: string, repository: string, name: string): DshIndex | null {
  const git = z.literal(repository);
  const title = name === profiles.henubci.bundle ? "HenuBCI · 仅查询" : "HenuBCI 模拟站 B · 仅查询";
  const release = z.strictObject({
    version: z.enum(releases),
    publishTimestamp: z.number().int().nonnegative().max(99_999_999_999),
    engines: z.strictObject({ dsh: z.literal(engine) }),
    source: z.strictObject({
      type: z.literal("git"), url: git, commit: z.string().regex(/^(?!0{40})[0-9a-f]{40}$/),
    }),
  });
  const parsed = z.strictObject({
    format: z.literal(1), title: z.literal("HenuBCI 实验室插件"),
    plugins: z.tuple([z.strictObject({
      name: z.literal(name), title: z.literal(title), description: z.literal(title + " · 查询课表、共同空闲和任务进度"),
      homepage: z.literal(origin), repository: z.strictObject({ url: git }),
      versions: z.array(release).min(1).max(releases.length),
    })]),
  }).safeParse(data);
  if (!parsed.success) return null;
  const versions = parsed.data.plugins[0].versions.map(({ version, source }) => ({ version, commit: source.commit }));
  if (versions.some(({ version }, i) => i > 0 && releases.indexOf(version) <= releases.indexOf(versions[i - 1].version))
      || new Set(versions.map(v => v.commit)).size !== versions.length) return null;
  return { url: origin + "/dsh/index.json", repository, name, engine, versions };
}

export async function checkDshIndex(
  endpoint: string, origin: string, trial: boolean, repository: string | null, signal: AbortSignal,
): Promise<DshIndex | null> {
  if (signal.aborted || !repository || dshRepository(repository, trial) !== repository ||
      remoteEndpoint("1", origin) !== endpoint || new URL(endpoint).origin !== origin
      || !eligibleHost(new URL(origin).hostname, trial)) return null;
  const name = profiles[connectionName(endpoint, trial)].bundle;
  try {
    const url = origin + "/dsh/index.json";
    const response = await fetch(url, {
      signal, mode: "same-origin", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error",
    });
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url)
        || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")
        || !response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let json = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32_768) {
        await reader.cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
    return signal.aborted ? null : parseIndex(JSON.parse(json + decoder.decode()), origin, repository, name);
  } catch {
    return null;
  }
}

export function dshInstallSteps(index: DshIndex, service: string, credential: string) {
  const current = index.versions[0];
  return [
    "1. 在 DSH " + index.engine + " 的「插件 → 实验性插件」中开启「自定义插件索引」。",
    "2. 打开「发现 → 添加索引源」，首次添加 " + index.url + "，搜索 HenuBCI。",
    "3. 选择 " + index.name + " " + current.version + "（仅查询）。核对仓库 " + index.repository
      + " 和提交 " + current.commit + "，一致后再安装。不要重复加载同名连接或 ZIP。",
    "4. 在 " + new URL(index.url).origin + "/connect/oauth/manage 创建「仅查询」令牌，只在 DSH 凭据管理器中保存为 "
      + credential + "。不要向聊天或配置文件粘贴令牌。",
    "5. 重新加载插件，在新会话问「只用 " + service + " 查询，今天有哪些课？」。",
  ].join("\n");
}
