import { useState } from "react";
import { ArrowUpRight, Copy, Download, ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  cloudIssue, configFor, connectionName, dshCredential, guideLink, guides, installLink, mobileLink, setupPrompt,
  type Client, type Features,
} from "@/lib/ai-connect";
import { CodexSetup } from "./codex-setup";
import { chatExample, queryExamples } from "./guides";
import { CredentialName, DshInstall, DshReconnect } from "./dsh-install";
import { useActions } from "./use-connect";
import styles from "./connect.module.css";

function FirstQuery({ chat, trial, service }: { chat: boolean; trial: boolean; service: string }) {
  const [question, choose] = useState(0);
  const { copy, reset, feedback } = useActions();
  const questions = chat ? [...queryExamples, chatExample] : queryExamples;
  const selected = questions[question];
  const example = selected[1] + (trial ? "仅使用 " + service + " 连接，注明模拟数据。" : "");
  return <li>
    <div className={styles.step}>
      <div>
        <h2>试着问一句</h2>
        <p aria-live="polite">{example}</p>
      </div>
      <button className={styles.secondary} onClick={() => copy(example, "例句")}><Copy size={16}/>复制例句</button>
    </div>
    <div className={styles.row} role="group" aria-label="试问例句">
      {questions.map(([label], i) => <button key={label} aria-pressed={question === i}
        onClick={() => { reset(); choose(i); }}>{label}</button>)}
    </div>
    <span role="status">{feedback}</span>
    {selected === chatExample && <p>请先核对对象、正文、期限和通知范围，再单独回复「确认」「拒绝」或「暂缓」。回执不明时只查原结果。</p>}
  </li>;
}

function Permissions({ gateway, dsh }: { gateway: Features; dsh: boolean }) {
  return <details>
    <summary>可用工具与权限</summary>
    <dl className={styles.permissions}>
      <dt>仅查询</dt><dd>今日课表、本人任务摘要。建议首次连接选择这一档。</dd>
      <dt>业务查询</dt><dd>可额外查看周课表、共同空闲、任务进度、消息和工作记录。</dd>
      {gateway.chat && <><dt>对话布置</dt>
        <dd>业务查询及本次授权新建的任务与公告。最长 15 分钟，不能直接修改已有任务。请只授权可信客户端，网站无法核实谁输入了回复。</dd></>}
    </dl>
    {dsh ? <p>查询版插件不会发布任务。个人令牌不支持记住设备。若需要业务查询，请为该插件创建「业务查询」令牌。</p>
      : gateway.remember && <p>仅 OAuth 查询授权可选择记住此设备，最长 30 天。网站会话失效或撤销授权后需要重新连接。</p>}
    <p>可用范围取决于本人权限、客户端和实际授权。可在<a href="/connect/oauth/manage">管理授权</a>查看或撤销连接。</p>
  </details>;
}

type SetupProps = { client: Client; endpoint: string; gateway: Features; trial: boolean; repository: string | null };

function ShareGuide({ link, trial }: { link: string; trial: boolean }) {
  const { copy, feedback } = useActions();
  return <>
    <p>{trial ? "只向受邀测试成员" : "向实验室成员"}分享接入页，每个人需单独登录授权。</p>
    <p className={styles.address}>{link}</p>
    <button className={styles.secondary} onClick={() => copy(link, "接入页链接")}><Copy size={16}/>复制接入页链接</button>
    <span role="status">{feedback}</span>
  </>;
}

export function Setup({ client, endpoint, gateway, trial, repository }: SetupProps) {
  const [chatMode, setChatMode] = useState(false);
  const { manual, copy, download, feedback, reset } = useActions();
  const guide = guides[client];
  const service = connectionName(endpoint, trial);
  const instructionText = (text?: string) => text?.replaceAll("{service}", service);
  const issue = cloudIssue(client, endpoint, gateway, trial);
  const install = installLink(client, endpoint, gateway, trial);
  const mobile = mobileLink(client, endpoint, gateway, trial);
  const link = guideLink(client, endpoint, gateway, trial);
  const isDsh = guide.primary === "download";
  const chat = gateway.chat && (!isDsh || chatMode);
  const dsh = isDsh ? dshCredential(endpoint, chat, trial) : null;
  const config = dsh?.config ?? configFor(client, endpoint, false, undefined, trial);
  const instruction = setupPrompt(client, endpoint, trial);
  const copyLabel = guide.primary === "command" ? "命令" : "配置";
  const installLabel = client === "ChatGPT" ? "打开 ChatGPT 插件页" : client === "Claude Desktop" ? "在 Claude 中预填" : "在 " + client + " 中添加";
  const docs = guide.docs && <a href={guide.docs} target="_blank" rel="noopener noreferrer">{client} 官方说明 <ArrowUpRight size={14}/></a>;
  if (issue) return <div className={styles.notice}><p role="status">{issue}</p>{docs}</div>;

  const copyAddress = <button className={!instruction && guide.primary === "address" ? styles.primary : styles.secondary}
    onClick={() => copy(endpoint, "地址")}><Copy size={16}/>复制地址</button>;
  const primaryConfig = !instruction && (guide.primary === "config" || guide.primary === "command");
  const copyConfig = config !== endpoint && <button className={primaryConfig ? styles.primary : styles.secondary}
    onClick={() => copy(config, copyLabel)}><Copy size={16}/>复制{copyLabel}</button>;
  const shortcut = install && <a href={install} target="_blank" rel="noopener noreferrer"
    className={guide.primary === "install" ? styles.primary : styles.link}>{installLabel}<ArrowUpRight size={16}/></a>;

  const alternatives = <>
    <details ref={manual} data-manual="">
      <summary>{client === "Codex" ? "在设置中添加，或复制配置文件" : "手动接入"}</summary>
      <p>{instruction && instructionText(guide.add)}{instructionText(guide.manual)}请保留已有连接，遇到同名服务先核对地址。</p>
      <p>以下服务地址仅供客户端配置 MCP。请勿在浏览器直接打开它登录。</p>
      {trial && <p>测试连接只用 {service}。同名连接指向其他地址时，请停止并联系维护者。</p>}
      <code className={styles.address}>{endpoint}</code>
      <div className={styles.row}>
        {(instruction || guide.primary !== "address") && copyAddress}
        {!primaryConfig && copyConfig}
        {dsh && <a href={"data:application/yaml;charset=utf-8," + encodeURIComponent(config)}
          download={chat ? "henubci-chat.patch.yml" : "henubci-read.patch.yml"}><Download size={16}/>下载 DSH 补丁</a>}
      </div>
      {config !== endpoint && <pre tabIndex={0}>{config}</pre>}
      {client === "Codex" && <span role="status">{feedback}</span>}
      {docs}
    </details>
    {mobile && <details>
      <summary>{client === "Claude Desktop" ? "扫码打开 Claude 预填页或分享接入页" : "扫码查看说明或分享接入页"}</summary>
      <QRCodeSVG className={styles.qr} title={client + " 接入二维码"} value={mobile} level="M" size={228} marginSize={4}/>
      <p>二维码在此页面生成，不含账号或凭据。扫码后仍需本人授权。</p>
      {link && <ShareGuide link={link} trial={trial}/>}
    </details>}
  </>;
  const troubleshoot = (
    <details>
      <summary>没有出现授权页或查询失败？</summary>
      <p>检查地址是否已保存，再重新加载连接。授权过期请重新登录。{trial ? "如返回正式数据，请立即停止并检查服务名。" : "如显示「模拟数据」，请切换到远程连接。"}各端可用权限以实际授权结果为准。</p>
    </details>
  );
  if (client === "Codex" && instruction) return <>
    <CodexSetup endpoint={endpoint} trial={trial} instruction={instruction}/>
    {alternatives}
    <details data-examples="">
      <summary>试问例句与授权范围</summary>
      <ol className={styles.examples}><FirstQuery chat={chat} trial={trial} service={service}/></ol>
      <Permissions dsh={false} gateway={gateway}/>
    </details>
    {troubleshoot}
  </>;

  return <>
    <ol className={styles.steps}>
      <li>
        {dsh ? <DshInstall key={String(chat)} endpoint={endpoint} trial={trial} repository={repository}
          canChat={gateway.chat} chat={chat} credential={dsh.name}
          select={mode => { reset(); setChatMode(mode); }} download={() => download(endpoint, chat, trial)}/>
        : <div className={styles.step}>
          <div>
            <h2>{instruction ? "把接入指令发给助手" : "添加远程 MCP 服务"}</h2>
            {instruction
              ? <p>点「复制接入指令」，粘贴到 {client} 的新对话并发送。仅限有本机配置权限的助手。无法自动添加时，展开下方手动接入。</p>
              : <p>{instructionText(guide.add)}{guide.primary !== "install" && shortcut}</p>}
          </div>
          {instruction ? <button className={styles.primary} onClick={() => copy(instruction, "接入指令")}><Copy size={16}/>复制接入指令</button>
            : guide.primary === "install" ? shortcut : primaryConfig ? copyConfig : copyAddress}
        </div>}
        <span role="status">{feedback}</span>
        {instruction && <details open={feedback.startsWith("未能复制接入指令") || undefined}>
          <summary>查看将发给助手的内容</summary>
          <p className={styles.prompt}>{instruction}</p>
        </details>}
        {alternatives}
      </li>
      <li>
        <h2>用{trial ? "模拟" : "实验室"}账号授权</h2>
        {dsh ? <>
          <p>在<a href="/connect/oauth/manage" target="_blank" rel="noopener noreferrer">管理授权<ArrowUpRight size={14}/></a>创建「{chat ? "对话布置" : "仅查询"}」令牌。在 DSH 凭据管理器中按下方名称保存，再重载插件。</p>
          <CredentialName key={dsh.name} name={dsh.name}/>
          <details>
            <summary>如何安全保存令牌？</summary>
            <p>令牌只存入 DSH 凭据管理器，不要写入配置或发到聊天里。没有凭据管理器时，请改用支持浏览器授权的客户端。</p>
          </details>
          <DshReconnect chat={chat}/>
        </> : <p>{instructionText(guide.authorize) ?? "保存后重新加载连接，在浏览器核对账号并授权。"}首次建议选「仅允许查询」。</p>}
        {dsh && chat && <p>仅限可信客户端，15 分钟内可直接发布任务。网站无法核实谁输入了回复。</p>}
        <Permissions dsh={isDsh} gateway={gateway}/>
      </li>
      <FirstQuery key={String(chat)} chat={chat} trial={trial} service={service}/>
    </ol>
    <div className={styles.notice}>
      <ShieldCheck size={18}/>
      <span>{chat ? "仅在可信客户端授权「对话布置」。核对摘要后再单独回复「确认」，网站无法核验回复人。"
        : trial ? "请核对测试账号的模拟课表，查到正确结果才表示连接成功。" : "只有查到本人的课表或任务，才表示连接成功。"}</span>
    </div>
    {troubleshoot}
  </>;
}
