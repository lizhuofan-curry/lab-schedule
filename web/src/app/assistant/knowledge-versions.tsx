import { useEffect, useState } from "react";
import { ArrowRight, History, RotateCcw, Upload, X } from "lucide-react";
import type { Evidence, Revision, RevisionReport } from "@/lib/knowledge-revision-analysis";
import s from "./knowledge-library.module.css";

const path="/api/assistant/knowledge/versions";
export async function versionRequest<T>(body:object,previous?:string,signal?:AbortSignal):Promise<T> {
  const upload=body instanceof FormData;
  const response=await fetch(path+(previous?"?previous="+encodeURIComponent(previous):""),{
    method:upload?"PUT":"POST",redirect:"error",cache:"no-store",
    headers:upload?undefined:{"Content-Type":"application/json"},
    body:upload?body:JSON.stringify(body),signal:signal??AbortSignal.timeout(65000),
  });
  const json=await response.json();
  if(!response.ok) throw new Error(json.message||"操作失败，请刷新文档列表后重试。");
  return json.data;
}

function Source({file,item}:{file:string;item:Evidence}){
  const link="/api/task-files/"+file;
  const loc=item.locator;
  const url=!loc?link:
    loc.kind==="pdf-page"?link+"?preview=1&page="+loc.value
      :link+"?preview=1&kind="+loc.kind+"&value="+encodeURIComponent(loc.value);
  return <a href={url} target="_blank" rel="noopener noreferrer">{item.location}</a>;
}

// Serial reads keep OCR bounded. Leaving the upload view cancels queued work.
export function UploadSummaries({files}:{files:string[]}) {
  const [items,setItems]=useState<RevisionReport[]>([]);
  const [failed,setFailed]=useState(0);
  useEffect(()=>{
    const stop=new AbortController();
    async function processFiles(){
      for(const file of files){
        try {
          const data=await versionRequest<RevisionReport>({action:"read",file},undefined,
            AbortSignal.any([stop.signal,AbortSignal.timeout(65000)]));
          if(stop.signal.aborted) return;
          setItems(old=>[...old,data]);
        } catch {
          if(stop.signal.aborted) return;
          setFailed(n=>n+1);
        }
      }
    }
    void processFiles();
    return ()=>stop.abort();
  },[files]);
  return <>
    {items.map(d=><details className={s.auto} key={d.selected} open={files.length===1}>
      <summary>自动摘要 · {d.versions[0].name}</summary>
      <Digest report={d}/>
    </details>)}
    {items.length+failed<files.length && <small>正在提取文档要点…</small>}
    {failed>0 && <small>有 {failed} 份文档未生成摘要，请打开「摘要与版本」重试。</small>}
  </>;
}

function Digest({report}:{report:RevisionReport}){
  return <div className={s.digest}>
    {report.warnings.map(w=><small key={w}>{w}</small>)}
    {report.summary.length>0 && <ul>{report.summary.map((item,i)=><li key={i}>
      {item.text} <Source file={report.selected} item={item}/>
    </li>)}</ul>}
    {!report.summary.length && !report.warnings.length && <small>未提取到有效要点，请查看原文。</small>}
  </div>;
}

function highlight(text:string,other?:string) {
  if(!other) return text;
  const a=Array.from(text),b=Array.from(other);
  let start=0,end=0;
  while(start<a.length && a[start]===b[start]) start++;
  while(end<Math.min(a.length,b.length)-start && a.at(-end-1)===b.at(-end-1)) end++;
  if(start+end===a.length) return text;
  return <>{a.slice(0,start).join("")}<mark>{a.slice(start,a.length-end).join("")}</mark>{a.slice(a.length-end).join("")}</>;
}

function label(v:Revision) {
  return "V"+v.version+" · "+v.name;
}

type Props={
  report:RevisionReport;shared:boolean;close:()=>void;
  read:(to:string,from?:string)=>void;
  publish:(file:File|string)=>void;
};
export function Versions({report,shared,close,read,publish}:Props) {
  const versions=report.versions;
  const current=versions[0];
  const selected=versions.find(v=>v.id===report.selected)!;
  const diff=report.comparison;
  const [from,setFrom]=useState(diff?.from??versions.find(v=>v.id!==selected.id)?.id??"");
  const prior=versions.find(v=>v.id===from);
  const format=current.name.split(".").pop()!.toLowerCase();
  const when=new Date(selected.created).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false});
  return <div className={s.versions} role="region" aria-label="文档版本">
    <div className={s.line}>
      <History/><strong>{shared?"文档摘要":"摘要与版本"}</strong>
      <button className={s.end} onClick={close}><X/>返回列表</button>
    </div>
    <div className={s.line}>
      {versions.length>1?<select className={s.versionSelect} aria-label="查看版本" value={selected.id}
        onChange={e=>read(e.target.value)}>
        {versions.map(v=><option key={v.id} value={v.id}>{label(v)}{v.id===current.id?"（当前）":""}</option>)}
      </select>:<strong className={s.versionSelect}>{label(selected)}</strong>}
      <a href={"/api/task-files/"+selected.id} target="_blank" rel="noopener noreferrer">下载原文</a>
    </div>
    <small>{when} · 北京时间 · {Math.max(1,Math.ceil(selected.size/1024))} KB</small>
    {!shared && <div className={s.line}>
      {current.id!==selected.id && <button onClick={()=>publish(selected.id)}><RotateCcw/>恢复此版本</button>}
      <label className={s.upload}><Upload/>上传新版本
        <input className={s.file} type="file" accept={["md","markdown"].includes(format)?".md,.markdown":"."+format}
          onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file) publish(file);}}/>
      </label>
    </div>}
    {versions.length>1 && <div className={s.compare}>
      <div className={s.line}>
        <select className={s.versionSelect} aria-label="对比基准" value={from} onChange={e=>setFrom(e.target.value)}>
          {versions.filter(v=>v.id!==selected.id).map(v=><option key={v.id} value={v.id}>{label(v)}</option>)}
        </select>
        <ArrowRight/> V{selected.version}
        <button className={s.primary} disabled={!prior} onClick={()=>read(selected.id,from)}>对比差异</button>
      </div>
      {diff && diff.from===from && prior && <>
        <div className={s.stats}>新增 {diff.counts.added} · 删除 {diff.counts.removed} · 修改 {diff.counts.modified}</div>
        {!diff.changes.length && <small>已提取的正文相同。排版、图片等内容请核对原文。</small>}
        <ol className={s.changes}>{diff.changes.map((change,i)=><li key={i}>
          {change.before && <div className={s.before}>
            <b>− V{prior.version}</b> {highlight(change.before.text,change.after?.text)} <Source file={from} item={change.before}/>
          </div>}
          {change.after && <div className={s.after}>
            <b>+ V{selected.version}</b> {highlight(change.after.text,change.before?.text)} <Source file={selected.id} item={change.after}/>
          </div>}
        </li>)}</ol>
        {diff.more && <small>仅展示前 80 处差异，请下载原文核对其余内容。</small>}
      </>}
    </div>}
    <strong>自动摘要 · V{selected.version}{diff && diff.changes.length>0?" · 优先展示变更":""}</strong>
    <Digest report={report}/>
    <small>要点直接摘自可读取的正文。对比不含样式、图片或公式本身，OCR 文字请核对原页。</small>
  </div>;
}
