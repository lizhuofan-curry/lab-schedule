import { useEffect, useRef, useState } from "react";
import { followup, type Topic } from "@/lib/knowledge-followup";
import { BookOpen, Search, X } from "lucide-react";
import type { KnowledgeResult } from "@/lib/knowledge";
import { uploadAssistantFile } from "./chat-client";
import s from "./assistant.module.css";

type DocumentItem={id:string;name:string;owner?:string;audience?:string|null;group?:number|null};
const sharePath="/api/assistant/knowledge/shares";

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
  const [filter,setFilter]=useState("");
  const [kind,setKind]=useState("");
  const [offset,setOffset]=useState(0);
  const [status,setStatus]=useState<Record<string,string>>({});
  const [open,setOpen]=useState(false);
  const [docs,setDocs] = useState<DocumentItem[]>([]);
  const [shared,setShared]=useState(false);
  const [groups,setGroups]=useState<{id:number;name:string}[]>([]);
  const [local,setLocal] = useState(false);
  const controller = useRef<AbortController|null>(null);
  function citationHref(hit: {file?:string; task:number|null; locator?:{kind:string;value:string}}) {
    if (!hit.file) return "/tasks/" + hit.task;
    if (!hit.locator || hit.locator.kind === "text-line") return "/api/task-files/" + hit.file;
    if (hit.locator.kind === "pdf-page") return "/api/task-files/" + hit.file + "?preview=1&page=" + encodeURIComponent(hit.locator.value);
    return "/api/task-files/" + hit.file + "?preview=1&kind=" + encodeURIComponent(hit.locator.kind) + "&value=" + encodeURIComponent(hit.locator.value);
  }

  async function documents(upload?:File[],more=false,incoming=false) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setResult(undefined);
    try {
      setOpen(true);
      if(!more){
        setTopic(undefined);setChosen([]);setOffset(0);setShared(incoming);
        if(!upload || shared) setDocs([]);
        if(incoming!==shared) setQuestion("");
      }
      setFilter("");setKind("");
      if (upload) {
        if(upload.length>4) throw new Error("每批最多上传 4 份文档。");
        const info=await fetch(sharePath,{cache:"no-store",redirect:"error"});
        setGroups(info.ok?(await info.json()).data.groups:[]);
        const ids:string[]=[];
        for(const item of upload){
          if(!/\.(pdf|docx|xlsx|md|markdown|csv|txt)$/i.test(item.name)) throw new Error("不支持 "+item.name);
          const doc=await uploadAssistantFile(item);
          ids.push(doc.id);
          setDocs(list=>[doc,...list]);
          setTopic(undefined);setChosen([...ids]);
        }
      } else {
        const start=more?offset:0;
        const res = await fetch(sharePath+"?scope="+(incoming?"shared":"mine")+"&offset="+start,{cache:"no-store",redirect:"error"});
        if (!res.ok) throw new Error("无法读取文档，请重新登录。");
        const {data} = await res.json();
        const page:DocumentItem[]=data.files;
        setGroups(data.groups);
        setDocs(list=>more?[...list,...page.filter(d=>!list.some(x=>x.id===d.id))]:page);
        setOffset(data.hasMore?start+50:0);
        if(!more) setChosen(page.length?[page[0].id]:[]);
        if (!page.length) setMessage(incoming?"暂无共享给你的文档。":"暂无可检索的个人文档。");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "读取失败，请重试。");
    } finally { setBusy(false); }
  }

  async function share(doc:DocumentItem,target:string,label:string){
    const audience=target==="private" || target==="lab" ? target : "group";
    const group=audience==="group"?Number(target):undefined;
    const message=audience==="private"?"撤销共享后，已下载的副本仍会保留。":
      "「"+label+"」的成员可检索并下载完整原文，包括之后加入的成员。";
    if(!window.confirm("将「"+doc.name+"」设为「"+label+"」？"+message)) return;
    setBusy(true);setMessage("");
    try{
      const response=await fetch(sharePath,{method:"POST",redirect:"error",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({file:doc.id,audience,group})});
      if(!response.ok) throw new Error((await response.json()).message||"共享设置失败");
      setDocs(items=>items.map(d=>d.id===doc.id?{...d,audience,group}:d));
      setMessage(doc.name+" · "+label);
    }catch(e){setMessage(e instanceof Error?e.message:"操作失败，请刷新文档列表。");}
    finally{setBusy(false);}
  }

  async function manage(id:string,action:"inspect"|"rebuild"|"delete"){
    if(action==="delete" && !window.confirm("永久删除「"+docs.find(d=>d.id===id)?.name+"」？此操作无法撤销。")) return;
    setBusy(true);setResult(undefined);setMessage("");
    try{
      const deleting=action==="delete";
      const response=await fetch(deleting?"/api/task-files/"+id:"/api/assistant/knowledge",{
        method:deleting?"DELETE":"POST",headers:{"Content-Type":"application/json"},redirect:"error",
        body:JSON.stringify(deleting?{confirm:true}:{file:id,local:true,index:action,question:"索引"}),
      });
      if(!response.ok) throw new Error((await response.json()).message||"操作失败");
      if(deleting){
        setDocs(list=>list.filter(d=>d.id!==id));
        setTopic(undefined);setChosen(ids=>ids.filter(x=>x!==id));
      }else{
        const {indexed,total}=await response.json();
        setStatus(prev=>({...prev,[id]:indexed+"/"+total+" 个预览片段已索引"}));
      }
    }catch(e){setMessage(e instanceof Error?e.message:"操作失败");}
    finally{setBusy(false);}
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
          setTopic(undefined);setChosen([]);setDocs([]);setOpen(false);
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
    <div className={s.libraryTools}>
      <button disabled={busy} aria-pressed={open && !shared} onClick={()=>void documents()}>我的文档</button>
      <button disabled={busy} aria-pressed={open && shared} onClick={()=>void documents(undefined,false,true)}>共享给我</button>
      <label>上传文档<input multiple hidden disabled={busy} type="file" accept=".md,.markdown,.txt,.csv,.pdf,.xlsx,.docx" onChange={e=>{
        const doc = Array.from(e.target.files??[]);
        e.target.value="";
        if (doc.length) void documents(doc);
      }}/></label>
    </div>
    <small>{shared?"共享文档可检索和下载。成员退出小组或共享撤销后，访问权限会重新核对。":"上传默认仅自己可见，占用本人附件额度。关联任务后停止知识库共享。"}</small>
    {open && <div className={s.library}>
      <div className={s.docFilters}>
        <input aria-label="筛选文件名" placeholder="搜索已加载的文档" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <select aria-label="文件类型" value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="">全部类型</option>
          {["PDF","DOCX","XLSX","CSV","TXT","MD"].map(v=><option key={v}>{v}</option>)}
        </select>
      </div>
      <div className={s.docList} role="group" aria-label="检索范围">
        {docs.filter(d=>chosen.includes(d.id) || (d.name.toLowerCase().includes(filter.toLowerCase()) &&
          (!kind || d.name.toUpperCase().replace(/\.MARKDOWN$/,".MD").endsWith("."+kind)))).map(d=>
          <div key={d.id}>
            <label><input type="checkbox" checked={chosen.includes(d.id)} disabled={busy || (chosen.length===4 && !chosen.includes(d.id))}
              onChange={e=>{setTopic(undefined);setChosen(e.target.checked?[...chosen,d.id]:chosen.filter(x=>x!==d.id));setResult(undefined);setMessage("");}}/> {chosen.includes(d.id) && <small>第 {chosen.indexOf(d.id)+1} 份 · </small>}{d.name}</label>
            <div><a href={"/api/task-files/"+d.id} target="_blank" rel="noopener noreferrer">原文</a>
            {shared ? <small>{d.owner} · {d.audience==="lab"?"全实验室":groups.find(g=>g.id===d.group)?.name??"项目小组"}</small> : <>
            <select disabled={busy} aria-label={"共享范围 "+d.name}
              value={d.group??d.audience??"private"}
              onChange={e=>void share(d,e.target.value,e.target.selectedOptions[0].text)}>
              <option value="private">仅自己</option>
              {groups.map(g=><option key={g.id} value={g.id}>小组 · {g.name}</option>)}
              {d.group && !groups.some(g=>g.id===d.group) && <option value={d.group} disabled>原小组（已退出）</option>}
              <option value="lab">全实验室</option>
            </select>
            {localAvailable && local && <>
              <button disabled={busy} onClick={()=>void manage(d.id,"inspect")}>查索引</button>
              <button disabled={busy} onClick={()=>void manage(d.id,"rebuild")}>重建索引</button>
            </>}
            <button disabled={busy} onClick={()=>void manage(d.id,"delete")} aria-label={"删除 "+d.name}>删除</button></>}</div>
            {status[d.id] && <small>{status[d.id]}</small>}
          </div>)}
      </div>
      {offset>0 && <button disabled={busy} onClick={()=>void documents(undefined,true,shared)}>加载更多</button>}
      {local && !shared && <small>索引检查和重建针对每份文档前 12 个候选位置。其他片段按问题检索时计算。</small>}
      <div className={s.scopeBar}><strong>{file?"已选 "+chosen.length+" / 4 份":"当前查任务"}</strong>
        {file && <button disabled={busy} onClick={()=>{setTopic(undefined);setChosen([]);setResult(undefined);setMessage("");}}>清空选择，查任务</button>}</div>
    </div>}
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
  </dialog>;
}
