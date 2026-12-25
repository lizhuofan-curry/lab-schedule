"use client";

import { useRef, useState } from "react";
import { Copy, KeyRound, Plug, ArrowUpRight } from "lucide-react";
import { cardChannel, clients, configFor, installLink, type Client } from "@/lib/ai-connect";
import styles from "./connect.module.css";

export default function Connect({ endpoint, bundle }: { endpoint: string | null; bundle: string | null }) {
  const [client, select] = useState<Client>("Codex");
  const [mode, setMode] = useState(Boolean(endpoint));
  const [feedback, show] = useState("");
  const generation = useRef(0);
  function resetFeedback() {
    generation.current++;
    show("");
  }
  const url = mode ? endpoint : null;
  const install = installLink(client, url);
  const [cards, setCards] = useState(false);
  const channel = url ? cardChannel(client) : null;
  const [root, setRoot] = useState("");
  const [plugin, setPlugin] = useState("");
  const [existing, setExisting] = useState(false);
  const config = configFor(client, url, cards, existing ? undefined : {root, plugin});
  const remote = Boolean(url && !cards);
  const cli = client === "Claude Code";
  const http = client === "通用 HTTP";
  const destination = client === "Codex" ? "Codex 的 config.toml" :
    client === "DSH" ? "DSH 的插件配置" : client === "VS Code" ? "VS Code 的 mcp.json" :
    client === "Claude Desktop" ? "claude_desktop_config.json" : client + " 的 MCP 配置";

  async function copy() {
    if (!config) return;
    const request = ++generation.current;
    try {
      await navigator.clipboard.writeText(config);
      if (generation.current === request) show("已复制。请在客户端添加此连接。");
    } catch {
      if (generation.current === request) show("浏览器未允许复制，请选中下方内容手动复制。");
    }
  }

  return <div className={styles.layout}>
    <section className={styles.card}>
      <h2><Plug size={20} /> 选择连接方式</h2>
      <div className={styles.row}>
        <button disabled={!endpoint} aria-pressed={mode} onClick={() => { setMode(true); resetFeedback(); }}>浏览器授权</button>
        <button aria-pressed={!mode} onClick={() => { setMode(false); setCards(false); setExisting(false); if (http) select("Codex"); resetFeedback(); }}>离线演示</button>
      </div>
      {!endpoint && <p>本站尚未开放远程授权。离线演示只使用模拟数据。</p>}
      {endpoint && !cards && <p role="status"><strong>🌐 远程免安装模式</strong>　配置只包含本站地址。客户端通过 Streamable HTTP 连接，首次使用在浏览器完成 OAuth 授权，不需要安装 Python、uv 或 henubci-mcp。</p>}
      {endpoint && cards && <p role="status"><strong>🧩 本机兼容通道</strong>　对话内卡片需要本机进程和插件，仅用于兼容验收。普通远程接入请关闭此选项。</p>}
      {endpoint && client === "DSH" && !cards && <p role="note">DSH 版本需要支持 OAuth。若只支持固定请求头，请从客户端密钥管理器注入令牌，不要把令牌写进配置或聊天。</p>}
      <h3>选择你的客户端</h3>
      <div className={styles.row}>{clients.map(name => <button key={name}
        disabled={!url && name === "通用 HTTP"} aria-pressed={name === client}
        onClick={() => { if (client === name) return; select(name); setCards(false); setExisting(false); resetFeedback(); }}>{name}</button>)}</div>
      {url && client === "反重力" && <p role="note">
        反重力桌面端请先新建会话触发加载。授权完成后，等工具就绪再开新会话查询课表。
        Mac 版 2.35.2 直连时未显示任务决定卡。允许调用工具不会发布任务，未确认的草稿仍需本人核对。
      </p>}
      {channel && <div className={styles.cards}>
        <label><input type="checkbox" checked={cards}
          onChange={event => {setCards(event.target.checked); setExisting(false); resetFeedback();}} /> {client === "反重力" ? "在支持表单的 ACP 编辑器中启用本人确认" : "启用对话内本人确认（Mac 本地测试）"}</label>
        {cards && <>
          <p>仅用于可信且不会自动回答的客户端。首次授权选「业务查询和草稿」，在新版控制中心点「对话配对」，通道名填 <strong>{channel}</strong>。请本人独立登录并核对两处配对字符。</p>
          <p>{client === "Codex" ? "配置含业务和卡片两项服务。在当前对话用 get_confirmation_status 检查表单支持，再用 pair_confirmation_client 配对。" :
             client === "DSH" ? "先安装同版本 DSH 卡片插件及依赖。填入两个可信目录即可生成完整配置，路径只在此页处理。" :
             "还需支持 ACP 表单的编辑器，用安装目录的 .venv/bin/python antigravity_acp.py --cards agy 启动。登录反重力后，在同一对话输入 /henubci-pair，核对时输入 /henubci-review 加空格和操作编号。此配置需要 ACP 编辑器。"}</p>
          {client === "DSH" && <>
            <label><input type="checkbox" checked={existing} onChange={event => {
              setExisting(event.target.checked); resetFeedback();
            }} /> 已配置 dsh 通道的卡片插件，只复制业务配置</label>
            {!existing && <>
              <label>MCP 安装目录（含 .venv）
                <input type="text" autoComplete="off" spellCheck={false} placeholder="/…/HenuBCI-MCP" value={root}
                  onChange={event => { setRoot(event.target.value); resetFeedback(); }} />
              </label>
              <label>插件目录（含 index.mjs）
                <input type="text" autoComplete="off" spellCheck={false} placeholder="/…/henubci-dsh" value={plugin}
                  onChange={event => { setPlugin(event.target.value); resetFeedback(); }} />
              </label>
              {!config && <p>请填写以 / 开头的完整目录，不能使用 ~、. 或 .. 代替目录。</p>}
            </>}
          </>}
          <p>仅支持布置、分工、提交、验收。每份都要本人选择。取消或未显示卡片时保留原草稿，请查原回执。</p>
        </>}
      </div>}
      <ol>
        <li>{cli ? (url ? "运行下面的 Claude Code 添加命令。它只登记远程地址，不安装本地服务。" : "先安装 Claude Code 和本地 henubci-mcp 命令。") : http ? "在支持 Streamable HTTP 和 OAuth 的客户端中添加远程服务。" :
          remote ? "将下方远程片段合并到 " + destination + "，保留其他服务，再重新加载。" : "先安装 HenuBCI MCP 新版工具，再合并本地配置。"}</li>
        <li>{cli ? "在 Claude Code 中输入 /mcp 查看连接并按提示授权。" : http ? "粘贴地址并连接，按浏览器提示登录和选择权限。" :
          remote ? "客户端首次调用时会打开浏览器授权。核对站点、账号和权限后继续。" : "将下方片段合并到 " + destination + "，保留其他服务，再重新加载。"}</li>
        <li>{url ? "只在自己发起的连接中核对站点和回调地址，选择权限。授权不等于发布任务。" : "试着问「今天有哪些待办？」并核对模拟数据标记。"}</li>
      </ol>
      <div className={styles.row}><button className={styles.primary} disabled={!config} onClick={copy}>
        <Copy size={16} />{cli ? "复制命令" : http ? "复制地址" : "复制配置"}</button>
        {install && <a style={{marginTop:0}} href={install}>在 {client} 中添加 <ArrowUpRight size={16}/></a>}
        <span role="status">{feedback}</span></div>
      {config && <pre tabIndex={0}>{config}</pre>}
      {client === "Claude Desktop" && <>
        <h3>本机扩展 · macOS / Linux</h3>
        <p>扩展使用 uv 与本机独立登录。与上方远程配置二选一，安装前核对版本与 SHA-256。</p>
        {bundle ? <a href={bundle}>下载已发布的 .mcpb 扩展 ↓</a> :
          <a href="https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/latest">在稳定版附件中查看 .mcpb</a>}
      </>}
    </section>
    <aside className={styles.card}>
      <h2><KeyRound size={19} /> 授权范围</h2>
      <h3>仅查询</h3><p>共享本人今日课程、地点、待交、临期及待验收任务摘要。建议首次使用时选择。</p>
      <h3>查询和生成草稿</h3><p>另可按姓名匹配成员、生成任务草稿并查看回执。须本人在另一会话登录确认才能发布。</p>
      <h3>业务查询</h3><p>可以读取你有权查看的任务详情、分工和附件清单，也可查询小组、成员、课表与空闲、个人工作记录和消息。请只向可信客户端开放。</p>
      <h3>业务查询和草稿</h3><p>另可准备分工、成果提交、验收、小组管理、课表导入、工作记录与消息等操作。核对整份预览后由你独立确认或拒绝。只有回执为 done 才算执行。</p>
      <h3>安全退出</h3><p>可选 15 至 480 分钟。退出网站后授权失效。请勿在 AI 对话或配置中填写密码、Cookie 或令牌。</p>
      {endpoint && <p>仅当客户端不支持 OAuth 时创建个人令牌。只显示一次，请存入客户端密钥管理器。</p>}
      {endpoint && <a href="/connect/oauth/manage">管理授权与个人访问令牌 <ArrowUpRight size={16}/></a>}
    </aside>
  </div>;
}
