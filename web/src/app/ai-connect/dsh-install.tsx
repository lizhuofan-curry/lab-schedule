import { useEffect, useState } from "react";
import { Copy, Download } from "lucide-react";
import { connectionName, guides } from "@/lib/ai-connect";
import { checkDshIndex, dshInstallSteps, type DshIndex } from "@/lib/dsh-index";
import { useActions } from "./use-connect";
import styles from "./connect.module.css";

type Props = {
  endpoint: string;
  trial: boolean;
  repository: string | null;
  credential: string;
  chat: boolean;
  canChat: boolean;
  select: (chat: boolean) => void;
  download: () => void;
};

// The parent remounts this step on client, site or mode changes. A slow
// response must never promote the read-only index on the chat screen.
export function DshInstall({ endpoint, trial, repository, credential, chat, canChat, select, download }: Props) {
  const [index, setIndex] = useState<DshIndex | null>();
  const { copy, feedback, manual } = useActions();
  useEffect(() => {
    if (!repository || chat) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    let active = true;
    checkDshIndex(endpoint, window.location.origin, trial, repository, controller.signal)
      .then(result => { if (active) setIndex(result); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [endpoint, trial, repository, chat]);

  const steps = index && dshInstallSteps(index, connectionName(endpoint, trial), credential);
  const zip = <button className={index ? styles.secondary : styles.primary} aria-label="下载 DSH 插件 ZIP"
    onClick={download}><Download size={17}/>下载插件 ZIP</button>;
  return <>
    <div className={styles.step}>
      <div>
        <h2>{index ? "在 DSH 发现并安装插件" : "导入实验室插件"}</h2>
        {index ? <p>在「插件 → 实验性插件」开启「自定义插件索引」，再到「发现 → 添加索引源」粘贴地址。搜索 HenuBCI，核对来源后安装仅查询版。</p>
          : <p>{guides.DSH.add}</p>}
        {canChat && <div className={styles.row} role="group" aria-label="插件用途">
          {["仅查询", "对话布置"].map((label, i) => <button key={label} aria-pressed={chat === Boolean(i)}
            onClick={() => select(Boolean(i))}>{label}</button>)}
        </div>}
      </div>
      {index ? <button className={styles.primary} onClick={() => copy(index.url, "索引地址")}>
        <Copy size={16}/>复制索引地址</button> : zip}
    </div>
    {index && steps ? <>
      <span className={styles.address}>{index.url}</span>
      <details ref={manual}>
        <summary>核对来源与安装步骤 · DSH {index.engine}</summary>
        <p className={styles.prompt}>{steps}</p>
        {index.versions.slice(1).map(v => <p key={v.version}>可回退至 {v.version}，提交 {v.commit}。</p>)}
      </details>
      <div className={styles.row}>
        <button className={styles.secondary} onClick={() => copy(steps, "安装步骤")}><Copy size={16}/>复制安装步骤</button>
        {zip}
      </div>
      <p>没有索引选项时，改用 ZIP。解压后导入并保留目录，同名插件只装一次。</p>
      <span role="status">{feedback}</span>
    </> : repository && !chat && <span role="status">
      {index === null ? "暂时无法核实实验室索引，请使用 ZIP。" : "正在核对实验室索引…"}
    </span>}
  </>;
}

export function CredentialName({ name }: { name: string }) {
  const { copy, feedback } = useActions();
  return <>
    <div className={styles.credential}>
      <samp>{name}</samp>
      <button type="button" className={styles.secondary} onClick={() => copy(name, "凭据名")}>
        <Copy size={16}/>复制凭据名
      </button>
    </div>
    <span role="status">{feedback}</span>
  </>;
}

export function DshReconnect({ chat }: { chat: boolean }) {
  return <details>
    <summary>更新、回退与重连</summary>
    {!chat && <p>使用索引时，在「发现」刷新实验室索引，进入 HenuBCI 的「版本」。核对仓库和提交后，选新版更新或选回已核实的旧版。仅安装来源明确的版本。</p>}
    <p>使用 ZIP 时，保留原目录。停用旧版后添加新目录，回退时改回原目录。请勿同时加载同名插件。</p>
    <p>{chat ? "对话布置授权最长 15 分钟。" : "个人查询令牌最长 8 小时。"}授权到期、网站登录失效或网关重启后，重新登录并在
      <a href="/connect/oauth/manage">管理授权</a>撤销旧令牌，创建同一用途的新令牌。在凭据管理器中按原名替换，重新加载插件，再开新会话查课表。</p>
    <p>停用时先撤销令牌，再卸载插件并删除对应凭据。只卸载插件不会撤销授权。</p>
  </details>;
}
