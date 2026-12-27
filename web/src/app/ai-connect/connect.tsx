"use client";

import { clientHelp } from "@/lib/ai-connect-help";
import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { additional, clients, configFor, connectionNotice, featured, guides, type Client } from "@/lib/ai-connect";
import { Setup } from "./setup";
import { useGateway } from "./use-connect";
import styles from "./connect.module.css";

function ClientPicker({ client, select }: { client: Client; select: (client: Client) => void }) {
  const [expanded, toggle] = useState(additional.includes(client));
  const moreId = useId();
  const option = (name: Client) => <button key={name} aria-pressed={client === name}
    onClick={() => select(name)}>{name === "DSH" ? "DeepSeek Harness" : name}</button>;
  return <div role="group" aria-label="选择 AI 客户端">
    <div className={styles.clients}>
      {featured.map(option)}
      <button aria-label="更多客户端" aria-expanded={expanded} aria-controls={moreId}
        onClick={() => toggle(!expanded)}>
        {!expanded && additional.includes(client) ? client : "更多客户端"}
        <ChevronDown size={15}/>
      </button>
    </div>
    <div hidden={!expanded} id={moreId}>
      <div className={styles.clients}>{additional.map(option)}</div>
    </div>
  </div>;
}

function ClientGuide({client, preview = false}: {client: Client; preview?: boolean}) {
  const {setup, auth, verify, problem} = clientHelp(client);
  const docs = guides[client].docs;
  return <details key={client} className={styles.clientHelp} open>
    <summary>{client === "DSH" ? "DeepSeek Harness" : client} 接入与使用{preview && "（步骤预览）"}</summary>
    <ol>
      <li><strong>添加服务</strong>{setup}</li>
      <li><strong>本人授权</strong>{auth}</li>
      <li><strong>试用验证</strong>{verify}</li>
    </ol>
    <p><strong>连接不上</strong>{problem}</p>
    <p>请勿向聊天窗口发送密码和令牌。{docs && <a href={docs} target="_blank" rel="noopener noreferrer">官方说明 ↗</a>}</p>
  </details>;
}

function GuidePreview({initialClient}: {initialClient:Client}) {
  const [client, select] = useState(initialClient);
  return <>
    <ClientPicker client={client} select={select}/>
    <ClientGuide client={client} preview/>
  </>;
}

type RemoteProps = { endpoint: string; initialClient: Client; siteChat: boolean; trial: boolean; repository: string | null };

function Remote({ endpoint, initialClient, siteChat, trial, repository }: RemoteProps) {
  const [client, select] = useState(initialClient);
  const { gateway, recheck } = useGateway(endpoint, siteChat);
  if (gateway === "checking") return <p role="status">正在检查本站连接和授权入口…</p>;
  if (gateway === "unavailable") return <>
    <h1>暂时无法连接</h1>
    <p role="alert">远程服务或授权入口暂不可用。请稍后重试，仍无法连接时联系站点维护者。</p>
    <button className={styles.secondary} onClick={recheck}>重新检查</button>
    <GuidePreview initialClient={initialClient}/>
  </>;

  return <>
    <div className={styles.intro}>
      <div>
        <h1>连接 {client === "DSH" ? "DeepSeek Harness" : client}</h1>
        <p>{connectionNotice(endpoint, trial)}</p>
      </div>
      <span role="status">{trial ? "隔离测试站可用" : "远程连接可用"}</span>
    </div>
    <ClientPicker client={client} select={select}/>
    <ClientGuide client={client}/>
    <Setup key={client} client={client} endpoint={endpoint} gateway={gateway} trial={trial} repository={repository}/>
  </>;
}

function OfflineDemo({ bundle, trial }: { bundle: string | null; trial: boolean }) {
  const [demo, select] = useState<Client>("Codex");
  return <details>
    <summary>开发者选项 · 离线演示</summary>
    <p>仅供本机测试，需另行安装 henubci-mcp。请使用独立测试配置，避免覆盖本人连接。</p>
    <div className={styles.row}>{clients.filter(name => name !== "通用 HTTP" && name !== "ChatGPT").map(name =>
      <button key={name} aria-pressed={name === demo} onClick={() => select(name)}>{name}</button>)}</div>
    <pre tabIndex={0}>{configFor(demo, null, false, undefined, trial)}</pre>
    {demo === "Claude Desktop" && bundle && <a href={bundle}>下载本机扩展</a>}
  </details>;
}

type ConnectProps = Omit<RemoteProps, "endpoint"> & { endpoint: string | null; bundle: string | null };

export default function Connect({ endpoint, bundle, initialClient, siteChat, trial, repository }: ConnectProps) {
  return <div className={styles.layout}>
    {endpoint ? <Remote key={endpoint + initialClient + siteChat + trial + repository}
      siteChat={siteChat} trial={trial} repository={repository} endpoint={endpoint} initialClient={initialClient}/> :
      <><h1>AI 接入中心</h1><p role="status">本站暂未开放远程连接。请等待站点开放，离线演示只能查看模拟数据。</p>
        <GuidePreview initialClient={initialClient}/></>}
    <OfflineDemo bundle={bundle} trial={trial}/>
  </div>;
}
