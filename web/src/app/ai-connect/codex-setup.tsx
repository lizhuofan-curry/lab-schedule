import { Check, Copy, Terminal } from "lucide-react";
import { codexCommand, connectionName } from "@/lib/ai-connect";
import { queryExamples } from "./guides";
import { useActions } from "./use-connect";
import styles from "./connect.module.css";

type Props = { endpoint: string; trial: boolean; instruction: string };

export function CodexSetup({ endpoint, trial, instruction }: Props) {
  const { copy, feedback } = useActions();
  const command = codexCommand(endpoint, trial);
  if (!command) return <p role="alert">请核对网站提供的服务地址。</p>;
  const service = connectionName(endpoint, trial);
  const copied = feedback === "命令已复制";
  const ask = queryExamples[0][1] + (trial ? "仅使用 " + service + " 连接，注明模拟数据。" : "");
  const showQuestion = copied || feedback.includes("首问") || feedback === "接入指令已复制";
  return <>
    <details data-assistant="">
      <summary>Codex 桌面版 · 在聊天中添加，无需终端</summary>
      <p>复制接入指令，粘贴到 Codex 新聊天。确认配置后，在浏览器中自行授权。</p>
      <div className={styles.row}>
        <button className={styles.secondary} onClick={() => copy(instruction, "接入指令")}><Copy size={16}/>复制接入指令</button>
        <span role="status">{feedback.includes("接入指令") && feedback}</span>
      </div>
      <details open={feedback.startsWith("未能复制接入指令") || undefined}>
        <summary>查看将发给助手的内容</summary>
        <p className={styles.prompt}>{instruction}</p>
      </details>
    </details>
    <section className={styles.terminal} aria-label="终端接入">
      <h2><Terminal size={19}/>已安装 Codex CLI？在终端运行</h2>
      <p className={styles.caution}>若提示 <code>command not found: codex</code>，请展开上方「Codex 桌面版」，改用聊天接入。</p>
      <div className={styles.commandLine}>
        <samp tabIndex={0}>{command}</samp>
        <button className={styles.primary} onClick={() => copy(command, "命令")}>
          {copied ? <Check size={16}/> : <Copy size={16}/>}{copied ? "已复制" : "复制命令"}
        </button>
      </div>
      <div role="status">{feedback.startsWith("未能复制命令") ? feedback : copied && "命令已复制，请粘贴到终端并按回车。"}</div>
      <p>在浏览器选「仅允许查询」。看到 <strong lang="en">Authentication complete</strong> 后关闭该页，回 Codex 新建聊天。</p>
      <p className={styles.caution}>已有 {service}？同名同址可直接使用，地址不同请停止添加。</p>
      {showQuestion && <div className={styles.firstQuestion}>
        <div>
          <h2>授权后，在新聊天里试问</h2>
          <p>{ask}</p>
          <span role="status">{feedback.includes("首问") && feedback}</span>
        </div>
        <button className={styles.secondary} onClick={() => copy(ask, "首问")}><Copy size={16}/>复制首问</button>
      </div>}
    </section>
  </>;
}
