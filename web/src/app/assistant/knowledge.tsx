import { useEffect, useRef, useState } from "react";
import { followup, type Topic } from "@/lib/knowledge-followup";
import { BookOpen, Search, X } from "lucide-react";
import type { KnowledgeResult } from "@/lib/knowledge";
import type { RevisionReport } from "@/lib/knowledge-revision-analysis";
import { KnowledgeLibrary } from "./knowledge-library";
import s from "./assistant.module.css";

export function Knowledge({initial,close,localAvailable}:{localAvailable:boolean;initial:string;close:()=>void}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [question,setQuestion] = useState(initial);
  const [task,setTask] = useState("");
  const [result,setResult] = useState<KnowledgeResult>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [chosen,setChosen] = useState<string[]>([]);
  const [topic,setTopic]=useState<Topic>();
  const file=chosen[0];
  const [report,setReport]=useState<RevisionReport>();
  const [libraryKey,setLibraryKey]=useState(0);
  const [shared,setShared]=useState(false);
  const [organizing,setOrganizing]=useState(false);
  const [local,setLocal] = useState(false);
  const controller = useRef<AbortController|null>(null);
  function citationHref(hit: {file?:string; task:number|null; locator?:{kind:string;value:string}}) {
    if (!hit.file) return "/tasks/" + hit.task;
    if (!hit.locator || hit.locator.kind === "text-line") return "/api/task-files/" + hit.file;
    if (hit.locator.kind === "pdf-page") return "/api/task-files/" + hit.file + "?preview=1&page=" + encodeURIComponent(hit.locator.value);
    return "/api/task-files/" + hit.file + "?preview=1&kind=" + encodeURIComponent(hit.locator.kind) + "&value=" + encodeURIComponent(hit.locator.value);
  }

  async function search(q:string, id:string, selected:string[]=[], useLocal=false, previous?:Topic) {
    const next=followup(q,selected,previous);
    if(next.error || next.query.length>120){
      setMessage(next.error || "追问过长，请缩短问题。");
      return;
    }
    if(next.focus!==undefined) selected=[selected[next.focus]];
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setMessage("");
    setResult(undefined);
    try {
      const response = await fetch("/api/assistant/knowledge",{
        method:"POST",signal:request.signal,redirect:"error",cache:"no-store",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({question:next.query,task:!selected.length && id ? Number(id) : undefined,files:selected.length?selected:undefined,local:useLocal}),
      });
      const data = await response.json();
      if (request.signal.aborted) return;
      if (response.ok) {
        setResult(data);
        setTopic({...next,subject:data.comparison?.subject??next.subject,fields:data.comparison?.fields??next.fields});
        if(selected.length>1 || previous) setQuestion("");
      }
      else {
        if(response.status===404 || response.status===409){
          setTopic(undefined);setChosen([]);setLibraryKey(k=>k+1);setShared(false);
        }
        setMessage(data.message || "检索失败，请重试。");
      }
    } catch {
      if (!request.signal.aborted) setMessage("无法读取知识库，请检查网络后重试。");
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  useEffect(()=>{
    modal.current?.showModal();
    const timer = initial ? window.setTimeout(()=>void search(initial,""),0) : undefined;
    return ()=>{
      window.clearTimeout(timer);
      controller.current?.abort();
    };
  },[initial]);

  return <dialog ref={modal} aria-label="实验室知识库" className={s.knowledge}
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><BookOpen/>实验室知识库<button type="button" aria-label="关闭知识库" onClick={close}><X/></button></header>
    <p>知识库管理中心 · 查任务，或选 1–4 份文档联查。问题和摘录不进入对话历史。</p>
    <KnowledgeLibrary key={libraryKey} report={report} setReport={setReport} busy={busy} setBusy={setBusy} local={localAvailable && local}
      chosen={chosen} shared={shared} organizing={organizing} setOrganizing={setOrganizing}
      onSelect={(ids,incoming)=>{
        if(incoming!==shared) setQuestion("");
        setShared(incoming);setChosen(ids);setTopic(undefined);setResult(undefined);setMessage("");
      }}/>
    {!organizing && !report && <>
    {localAvailable && <label><input type="checkbox" disabled={busy} checked={local}
      onChange={e=>{setTopic(undefined);setLocal(e.target.checked);setResult(undefined);}}/> 让站内模型读取问题和可见原文，进行语义检索和回答</label>}
    <small>关键词检索支持合并表头和扫描页识别。PDF 最多检查前 32 页，其中最多识别 4 页无文字层的扫描页。</small>
    {topic && <div className={s.scopeBar}>
      <small>接着问 · {topic.focus!==undefined?"第 "+(topic.focus+1)+" 份 · ":""}{topic.query.replace(/预算和(.+)，扣除分项(合计)?$/, "预算扣除$1后$2").replace("预算和设备费和材料费和交通费，解释差价","预算与分项差额")}</small>
      <button type="button" disabled={busy} onClick={()=>{setTopic(undefined);setResult(undefined);setMessage("");setQuestion("");}}>新问题</button>
    </div>}
    <form onSubmit={e=>{e.preventDefault();void search(question,task,chosen,local,topic);}}>
      <input autoFocus required maxLength={120} aria-label="知识库问题" placeholder={topic && chosen.length>1?"例如，第二份呢？合计多少？":chosen.length>1?"例如，对比负责人和材料费":"例如，样本量是多少？"}
        value={question} disabled={busy} onChange={e=>{setQuestion(e.target.value);setResult(undefined);}}/>
      <button disabled={busy || !question.trim()}><Search/>{busy?"检索中":"查找"}</button>
      {!file && <input type="number" min="1" aria-label="任务编号" placeholder="任务编号（可选）" disabled={busy}
        value={task} onChange={e=>{setTopic(undefined);setTask(e.target.value);setResult(undefined);}}/>}
    </form>
    {!file && <small>默认查最近更新的 8 项任务，每项最多 8 份最新成果。最多检索 4 个附件的部分原文，可指定任务编号缩小范围。</small>}
    <div role="status">{message || (result && (result.hits.length
      ? (file ? shared?"已查共享文档":"已查个人文档" : "已查 "+result.tasks+" 项任务")+"，匹配 "+result.hits.length+" 条原文" : "可见范围内没有匹配原文，请换个关键词。"))}</div>
    {local && result && !result.semantic && <small>部分或全部语义检索未完成，请核对原文。</small>}
    {result?.hits.some(h=>h.location.includes(" · OCR")) && <small>扫描页由本机识别，姓名、数字请核对原图。</small>}
    {result?.comparison && <section>
      <strong>跨文档对照 · 仅基于检索到的片段</strong>
      {result.comparison.notes.map(note=><p key={note}>{note}</p>)}
      {!!result.comparison.fields.length && result.comparison.documents.map((d,n)=><div className={s.docCard} key={d.id}>
        <strong>{n+1}. {d.title}</strong>
        {d.cells.map((cell,i)=><p key={i}>{result.comparison!.fields[i]} · {cell.values.length?cell.values.map(v=>v.quote+" ["+v.source+"]").join("；"):"未找到明确记录"}</p>)}
      </div>)}
    </section>}
    {result?.answer && <section><strong>{result.answer.parts ? "分项原文摘录" : "站内模型回答"} · 请核对原文</strong>
      {result.answer.parts?.length ? result.answer.parts.map((part,i)=>
        <p key={i}>{part.text} [{part.source}]</p>) : <p>{result.answer.text} [{result.answer.source}]</p>}
      {result.hits[result.answer.source-1]?.table && <small>表格内容按行名、列名和单元格值整理，单位取自表头。</small>}
      {!result.answer.parts && <blockquote>{result.answer.quote}</blockquote>}</section>}
    {result?.semantic && !result.comparison && !result.answer && <small>未生成可核对的回答，仅展示检索结果。</small>}
    {!!result?.skipped && <p>有 {result.skipped} 个附件未检索，请打开原文件核对。</p>}
    {result?.hits.map((hit,i)=><section key={i}>
      {i===0 && !result.comparison && <strong>{hit.table ? "最相关的表格记录" : "最相关的原文"}</strong>}
      <a href={citationHref(hit)} target="_blank" rel="noopener noreferrer">[{i+1}] {hit.title} ↗</a>
      <small>{hit.locator ? <>{hit.locator.label} · </> : null}{hit.task!==null && <>任务 #{hit.task} · 第 {hit.round} 轮 · </>}{hit.source} · {hit.location}</small>
      <blockquote>{hit.text}</blockquote>
    </section>)}
    </>}
  </dialog>;
}
