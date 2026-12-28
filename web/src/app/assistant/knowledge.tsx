import { useEffect, useRef, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import type { KnowledgeResult } from "@/lib/knowledge";
import { uploadAssistantFile } from "./chat-client";
import s from "./assistant.module.css";

export function Knowledge({initial,close,localAvailable}:{localAvailable:boolean;initial:string;close:()=>void}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [question,setQuestion] = useState(initial);
  const [task,setTask] = useState("");
  const [result,setResult] = useState<KnowledgeResult>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [file,setFile] = useState("");
  const [docs,setDocs] = useState<{id:string;name:string}[]>([]);
  const [local,setLocal] = useState(false);
  const controller = useRef<AbortController|null>(null);

  async function documents(upload?:File) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setResult(undefined);
    try {
      if (upload) {
        const doc = await uploadAssistantFile(upload);
        setDocs(list=>[doc,...list]);
        setFile(doc.id);
      } else {
        const res = await fetch("/api/task-files",{cache:"no-store",redirect:"error"});
        if (!res.ok) throw new Error("无法读取个人文档，请重新登录。");
        const {data} = await res.json();
        const personal = data.files.filter((f:{name:string;deleting:boolean})=>
          !f.deleting && /\.(pdf|docx|xlsx|md|markdown|csv|txt)$/i.test(f.name));
        setDocs(personal);
        setFile(personal[0]?.id ?? "");
        if (!personal.length) setMessage("最近 50 个未关联文件中没有可检索的文档。");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "读取失败，请重试。");
    } finally { setBusy(false); }
  }

  async function search(q:string, id:string, chosen="", useLocal=false) {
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
        body:JSON.stringify({question:q,task:!chosen && id ? Number(id) : undefined,file:chosen||undefined,local:useLocal}),
      });
      const data = await response.json();
      if (request.signal.aborted) return;
      if (response.ok) setResult(data);
      else setMessage(data.message || "检索失败，请重试。");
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
    <p>查询本人任务或单份个人文档。问题和摘录不进入对话历史。</p>
    <div className={s.libraryTools}>
      <button disabled={busy} onClick={()=>void documents()}>我的文档</button>
      <label>上传文档<input hidden disabled={busy} type="file" accept=".md,.txt,.csv,.pdf,.xlsx,.docx" onChange={e=>{
        const doc = e.target.files?.[0];
        e.target.value="";
        if (doc) void documents(doc);
      }}/></label>
    </div>
    <small>上传后保存在本人未关联附件中，占用附件额度。可在任务页清理。</small>
    {!!docs.length && <select aria-label="检索范围" disabled={busy} value={file}
      onChange={e=>{setFile(e.target.value);setMessage("");setResult(undefined);}}>
      <option value="">我发布或参与的任务</option>
      {docs.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
    </select>}
    {localAvailable && <label><input type="checkbox" disabled={busy} checked={local}
      onChange={e=>{setLocal(e.target.checked);setResult(undefined);}}/> 让站内模型读取问题和可见原文，进行语义检索和回答</label>}
    {local && <small>PDF 最多检查前 32 页，其中最多识别 4 页无文字层的扫描页。多项问题可分别列出同一文档中的依据。</small>}
    <form onSubmit={e=>{e.preventDefault();void search(question,task,file,local);}}>
      <input autoFocus required maxLength={120} aria-label="知识库问题" placeholder="例如，样本量是多少？"
        value={question} disabled={busy} onChange={e=>{setQuestion(e.target.value);setResult(undefined);}}/>
      <button disabled={busy || !question.trim()}><Search/>{busy?"检索中":"查找"}</button>
      {!file && <input type="number" min="1" aria-label="任务编号" placeholder="任务编号（可选）" disabled={busy}
        value={task} onChange={e=>{setTask(e.target.value);setResult(undefined);}}/>}
    </form>
    {!file && <small>默认查最近更新的 8 项任务，每项最多 8 份最新成果。最多检索 4 个附件的部分原文，可指定任务编号缩小范围。</small>}
    <div role="status">{message || (result && (result.hits.length
      ? (file ? "已查个人文档" : "已查 "+result.tasks+" 项任务")+"，匹配 "+result.hits.length+" 条原文" : "可见范围内没有匹配原文，请换个关键词。"))}</div>
    {local && result && !result.semantic && <small>语义检索不可用，已回退到关键词匹配。</small>}
    {result?.hits.some(h=>h.location.endsWith(" · OCR")) && <small>扫描页由本机识别，姓名、数字请核对原图。</small>}
    {result?.answer && <section><strong>{result.answer.parts ? "分项原文摘录" : "站内模型回答"} · 请核对原文</strong>
      {result.answer.parts?.length ? result.answer.parts.map((part,i)=>
        <p key={i}>{part.text} [{part.source}]</p>) : <p>{result.answer.text} [{result.answer.source}]</p>}
      {result.hits[result.answer.source-1]?.table && <small>表格内容按行名、列名和单元格值整理，单位取自表头。</small>}
      {!result.answer.parts && <blockquote>{result.answer.quote}</blockquote>}</section>}
    {result?.semantic && !result.answer && <small>未生成可核对的回答，仅展示检索结果。</small>}
    {!!result?.skipped && <p>有 {result.skipped} 个附件未检索，请打开原文件核对。</p>}
    {result?.hits.map((hit,i)=><section key={i}>
      {i===0 && <strong>{hit.table ? "最相关的表格记录" : "最相关的原文"}</strong>}
      <a href={hit.file ? "/api/task-files/"+hit.file : "/tasks/"+hit.task} target="_blank" rel="noopener noreferrer">[{i+1}] {hit.title} ↗</a>
      <small>{!hit.file && <>任务 #{hit.task} · 第 {hit.round} 轮 · </>}{hit.source} · {hit.location}</small>
      <blockquote>{hit.text}</blockquote>
    </section>)}
  </dialog>;
}
