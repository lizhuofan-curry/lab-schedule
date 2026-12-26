"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, ArrowUpRight } from "lucide-react";
import { checkGateway, clients, configFor, dshCredential, installLink, type Client } from "@/lib/ai-connect";
import styles from "./connect.module.css";

const questions = [
  ["📅 今日课表", "今天有哪些课？按时间列出课程和教室。"],
  ["📋 临期任务", "未来 24 小时有哪些任务要交？按截止时间排序。"],
  ["🔎 待我验收", "哪些成果在等我验收？请列出任务名称。"],
] as const;

function Remote({ endpoint }: { endpoint: string }) {
  const [client, select] = useState<Client>("通用 HTTP");
  const [status, setStatus] = useState<"checking" | "ready" | "unavailable">("checking");
  const [attempt, retry] = useState(0);
  const [question, choose] = useState(0);
  const [feedback, show] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let active = true;
    checkGateway(endpoint, window.location.origin, controller.signal)
      .catch(() => false)
      .then(ok => { if (active) setStatus(ok ? "ready" : "unavailable"); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [endpoint, attempt]);

  if (status === "checking") return <p role="status">正在检查本站连接和授权入口…</p>;
  if (status === "unavailable") return <>
    <p role="alert">远程连接或授权入口暂不可用。请稍后重试，仍无法连接时联系站点维护者。</p>
    <div className={styles.row}><button onClick={() => { setStatus("checking"); retry(attempt + 1); }}>重新检查</button></div>
  </>;

  const install = installLink(client, endpoint);
  const dsh = client === "DSH" ? dshCredential(endpoint) : null;
  const config = dsh?.config ?? configFor(client, endpoint);
  const native = config === endpoint;
  const cli = client === "Claude Code";
  const ask = questions[question][1];
  async function copy(text: string, label: string) {
    const request = ++generation.current;
    try {
      await navigator.clipboard.writeText(text);
      if (request === generation.current) show(label + "已复制");
    } catch {
      if (request === generation.current) show("未能复制" + label + "，请手动选中内容复制。");
    }
  }

  return <>
    <p className={styles.ready}>🌐 远程连接可用，无需安装本地服务。</p>
    <h2>1. 选择客户端，添加 HenuBCI</h2>
    <div className={styles.row}>{clients.map(name => <button key={name} aria-pressed={name === client}
      onClick={() => { generation.current++; show(""); select(name); }}>{name}</button>)}</div>
    <p className={styles.hint}>地址和配置请放到客户端设置里。第 3 步的例句才发到聊天框。</p>
    <p>{client === "Claude Desktop" ? "在设置中添加自定义连接器，粘贴下方地址。" :
      cli ? "在终端执行下方添加命令，登记远程服务。" :
      client === "DSH" ? "支持浏览器授权时直接添加地址。仅支持请求头时，复制配置并将其合并到 DSH 插件设置，保留凭据占位符。" :
      native ? "在客户端的 MCP 设置中添加远程服务，选择 Streamable HTTP，粘贴下方地址。" :
      "在客户端的 MCP 设置中添加远程服务。如果需要配置文件，请合并下方片段并保留其他连接。不要把配置发给聊天助手。"}</p>
    <code className={styles.address}>{endpoint}</code>
    <div className={styles.row}>
      {install && <a style={{marginTop:0}} href={install}>在 {client} 中添加 <ArrowUpRight size={16}/></a>}
      <button className={styles.primary} onClick={() => copy(endpoint, "地址")}><Copy size={16}/>复制地址</button>
      {!native && <button onClick={() => copy(config, cli ? "命令" : "配置")}>{cli ? "复制命令" : "复制配置"}</button>}
      <span role="status">{!feedback.includes("例句") && feedback}</span>
    </div>
    {!native && <details key={client}><summary>查看{client}{cli ? " 命令" : " 配置"}</summary><pre tabIndex={0}>{config}</pre></details>}
    <h2>2. {dsh ? "选择授权方式" : "在浏览器中授权"}</h2>
    {dsh && <p>若未弹出授权页，请到<a href="/connect/oauth/manage">管理授权 → 创建个人访问令牌</a>选择「仅查询」。把令牌保存在 DSH 凭据管理器中，名称为 <code>{dsh.name}</code>。不要写入配置或聊天。若无凭据管理器，请换用支持浏览器授权的客户端。</p>}
    <p>{cli ? "在 Claude Code 输入 /mcp 发起连接。" : "保存后重新加载连接。"}浏览器授权时核对本站地址和本人账号，首次建议选择「仅允许查询」。</p>
    <p>仅查询可查今日课表和任务摘要。需要查其他日期或找组会时间时，选择「业务查询」。两种权限都不会发布任务。</p>
    <h2>3. 复制一句话，在对话里试试</h2>
    <div className={styles.row}>{questions.map(([label], i) => <button key={label} aria-pressed={question === i}
      onClick={() => { generation.current++; show(""); choose(i); }}>{label}</button>)}</div>
    <p className={styles.example} aria-live="polite">{ask}</p>
    <div className={styles.row}>
      <button className={styles.primary} onClick={() => copy(ask, "例句")}><Copy size={16}/>复制例句</button>
      <span role="status">{feedback.includes("例句") ? feedback : ""}</span>
    </div>
    <p>看到本人课表或任务就接通了。如果回答标注「模拟数据」，请切换到刚添加的远程连接。</p>
    <details>
      <summary>没有出现授权页或查询失败？</summary>
      <p>先检查客户端是否保存了地址并重新加载连接。授权已过期时请重新登录。若仍失败，请确认客户端支持远程 HTTP 和浏览器授权，或用支持凭据管理的 DSH 连接。</p>
    </details>
  </>;
}

export default function Connect({ endpoint, bundle }: { endpoint: string | null; bundle: string | null }) {
  const [demo, select] = useState<Client>("Codex");
  return <div className={styles.layout}>
    <div>
      {endpoint ? <Remote key={endpoint} endpoint={endpoint}/> :
        <p role="status">本站暂未开放远程连接。请等待站点开放，离线演示只能查看模拟数据。</p>}
      {endpoint && <details>
        <summary>管理授权与隐私</summary>
        <p>授权有效期为 15 至 480 分钟，退出网站后失效。请勿将密码或令牌发到聊天中。</p>
        <a href="/connect/oauth/manage">查看或撤销授权 <ArrowUpRight size={16}/></a>
      </details>}
      <details>
        <summary>开发者选项 · 离线演示</summary>
        <p>仅供本机测试，需另行安装 henubci-mcp。请使用独立测试配置，避免覆盖本人连接。</p>
        <div className={styles.row}>{clients.filter(name => name !== "通用 HTTP").map(name =>
          <button key={name} aria-pressed={name === demo} onClick={() => select(name)}>{name}</button>)}</div>
        <pre>{configFor(demo, null)}</pre>
        {demo === "Claude Desktop" && bundle && <a href={bundle}>下载本机扩展</a>}
      </details>
    </div>
  </div>;
}
