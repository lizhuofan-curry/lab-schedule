import { useState } from "react";
import { Folder, FolderPlus, ListChecks, Pencil, Plus, Search, Star, Tags, Trash2, Upload, X } from "lucide-react";
import type { LibraryDocument, OrganizationCommand, PersonalLabel } from "@/lib/knowledge-organization";
import type { RevisionReport } from "@/lib/knowledge-revision-analysis";
import { UploadSummaries, Versions, versionRequest } from "./knowledge-versions";
import { uploadAssistantFile } from "./chat-client";
import s from "./knowledge-library.module.css";

const sharePath = "/api/assistant/knowledge/shares";
const organizePath = "/api/assistant/knowledge/organization";
const emptyFilters = {folder:"", tag:"", type:"", q:"", favorite:""};
type Filters = typeof emptyFilters;
type Page = {
  labels: PersonalLabel[];
  files: LibraryDocument[];
  pinned: LibraryDocument[];
  groups: {id:number; name:string}[];
  hasMore: boolean;
};
type Props = {
  report?:RevisionReport; setReport:(report?:RevisionReport)=>void;
  busy:boolean; setBusy:(v:boolean)=>void; local:boolean; chosen:string[]; shared:boolean;
  organizing:boolean; setOrganizing:(v:boolean)=>void;
  onSelect:(files:string[],shared:boolean)=>void;
};

async function send(path:string, body:object) {
  const response = await fetch(path,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body)});
  const json = await response.json();
  if (!response.ok) throw new Error(json.message || "操作失败，请刷新文档列表后重试。");
  return json;
}

type Apply = (cmd:OrganizationCommand, notice:string)=>Promise<boolean>;
function Categories({labels,apply,close}:{labels:PersonalLabel[];apply:Apply;close:()=>void}) {
  const [kind,setKind] = useState<PersonalLabel["kind"]>("folder");
  const [editing,setEditing] = useState<number>();
  const [name,setName] = useState("");
  const title = kind==="folder" ? "文件夹" : "标签";
  const current = labels.filter(l=>l.kind===kind);
  function edit(label?:PersonalLabel) {
    setName(label?.name ?? "");
    setEditing(label?.id);
  }
  async function save() {
    if (!name.trim()) return;
    const ok=await apply(editing ? {action:"rename",kind,id:editing,name} : {action:"create",kind,name},
      title+(editing ? "已重命名" : "已创建"));
    if (ok) edit();
  }
  return <div className={s.panel}>
    <div className={s.line}>
      <button aria-pressed={kind==="folder"} onClick={()=>{setKind("folder");edit();}}><Folder/>文件夹</button>
      <button aria-pressed={kind==="tag"} onClick={()=>{setKind("tag");edit();}}><Tags/>标签</button>
      <button className={s.end} aria-label="关闭分类管理" onClick={close}><X/></button>
    </div>
    <form className={s.line} onSubmit={e=>{e.preventDefault();void save();}}>
      <input aria-label={title+"名称"} placeholder={"输入"+title+"名称"} maxLength={32} value={name}
        onChange={e=>setName(e.target.value)} />
      <button type="submit" className={s.primary} disabled={!name.trim()}>{!editing && <Plus/>}{editing?"保存名称":"新建"+title}</button>
      {editing && <button type="button" onClick={()=>edit()}>取消</button>}
    </form>
    {current.length>0 && <div className={s.names}>
      {current.map(l=><div key={l.id} className={s.line}>
        <span>{l.name}</span>
        <button aria-label={"重命名"+title+" "+l.name} onClick={()=>edit(l)}><Pencil/></button>
        <button aria-label={"删除"+title+" "+l.name} onClick={async()=>{
          if(!window.confirm("删除"+title+"「"+l.name+"」？文档将保留，其他成员不受影响。")) return;
          if(await apply({action:"remove",kind,id:l.id},title+"已删除，文档已保留")) edit();
        }}><Trash2/></button>
      </div>)}
    </div>}
    <small>分类和收藏仅自己可见。每份文档可放进一个文件夹，添加多个标签。</small>
  </div>;
}

function Batch({labels,docs,selected,setSelected,apply,shared}:{
  labels:PersonalLabel[];docs:LibraryDocument[];selected:string[];setSelected:(v:string[])=>void;apply:Apply;shared:boolean;
}) {
  const [action,setAction] = useState("move");
  const [target,setTarget] = useState("");
  const moving = action==="move";
  const adding = action==="add";
  const needLabel = moving || adding || action==="untag";
  const all = docs.length>0 && selected.length===docs.length;
  const options = labels.filter(l=>l.kind===(moving?"folder":"tag"));
  async function submit() {
    const count=selected.length;
    if (!count || (needLabel && !target)) return;
    if (action==="delete") {
      const names=docs.filter(d=>selected.includes(d.id)).map(d=>d.name);
      if(!window.confirm("永久删除选中的 "+count+" 份原文？共享访问也会失效，无法撤销。若有历史版本，将保留并显示上一版。\n"+names.join("\n"))) return;
      await apply({action:"delete",confirm:true,files:selected},"已删除 "+count+" 份文档");
    } else if (moving) {
      await apply({action:"move",folder:target==="none"?null:Number(target),files:selected},"已移动 "+count+" 份文档");
    } else if (needLabel) {
      await apply({action:"tag",tag:Number(target),value:adding,files:selected},
        count+" 份文档已"+(adding?"添加标签":"移除标签"));
    } else {
      await apply({action:"favorite",value:action==="star",files:selected},
        count+" 份文档已"+(action==="star"?"收藏":"取消收藏"));
    }
  }
  return <div className={s.panel}>
    <div className={s.line}>
      <label><input type="checkbox" checked={all} disabled={!docs.length}
        onChange={()=>setSelected(all?[]:docs.map(d=>d.id))}/> 全选本页</label>
      <strong>已选 {selected.length} / {docs.length} 份</strong>
      <button className={s.end} disabled={!selected.length} onClick={()=>setSelected([])}>清空</button>
    </div>
    <div className={s.line}>
      <select aria-label="批量操作" value={action} onChange={e=>{setAction(e.target.value);setTarget("");}}>
        <option value="move">移动到</option><option value="add">添加标签</option>
        <option value="untag">移除标签</option><option value="star">收藏</option><option value="unstar">取消收藏</option>
        {!shared && <option value="delete">删除原文</option>}
      </select>
      {needLabel && <select aria-label={moving?"目标文件夹":"目标标签"} value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">选择{moving?"文件夹":"标签"}</option>
        {moving && <option value="none">未分类</option>}
        {options.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
      </select>}
      <button className={action==="delete"?s.danger:s.primary} onClick={()=>void submit()}
        disabled={!selected.length || (needLabel && !target)}>{action==="delete"?"删除所选":"应用"}</button>
    </div>
    {needLabel && !options.length && <small>可在「管理分类」中新建{moving?"文件夹":"标签"}。</small>}
  </div>;
}

async function readPage(shared:boolean,filters:Filters,offset:number,pin:string[]):Promise<Page> {
  const query=new URLSearchParams({scope:shared?"shared":"mine",offset:String(offset)});
  if(pin.length) query.set("pin",pin.join(","));
  for(const [key,value] of Object.entries(filters)) if(value) query.set(key,value);
  const response=await fetch(sharePath+"?"+query,{cache:"no-store",redirect:"error"});
  if (!response.ok) throw new Error("无法读取文档，请刷新后重试。");
  return (await response.json()).data;
}

export function KnowledgeLibrary({report,setReport,busy,setBusy,local,chosen,shared,organizing,setOrganizing,onSelect}:Props) {
  const [uploaded,setUploaded]=useState<string[]>([]);
  const [page,setPage]=useState<Page>();
  const [offset,setOffset]=useState(0);
  const [filters,setFilters]=useState(emptyFilters);
  const [query,setQuery]=useState("");
  const [categories,setCategories]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [notice,setNotice]=useState("");
  const [status,setStatus]=useState<Record<string,string>>({});
  const labels=page?.labels??[];
  const names=new Map(labels.map(l=>[l.id,l.name]));
  const filtered=Object.values(filters).some(Boolean);
  const docs=page?.files??[];
  const checked=organizing?selected:chosen;

  async function run(work:()=>Promise<void>) {
    if(busy) return false;
    setBusy(true);setNotice("");
    try { await work(); return true; }
    catch(error) { setNotice(error instanceof Error?error.message:"操作失败，请重试。"); return false; }
    finally { setBusy(false); }
  }

  async function load(incoming:boolean,next:Filters,start:number,selection:"first"|"turn"|"refresh"|string[]) {
    setReport(undefined);setUploaded([]);
    const pin=Array.isArray(selection) ? selection : organizing || selection==="first" ? [] : chosen;
    let result=await readPage(incoming,next,start,pin);
    if(start && !result.files.length) {
      start=0;
      result=await readPage(incoming,next,start,pin);
    }
    const visible=new Set(result.files.map(d=>d.id));
    // Only the four-document question scope can span pages. Edits always use visible rows.
    for(const doc of result.pinned) visible.add(doc.id);
    const ids=selection==="first"?result.files.slice(0,1).map(d=>d.id):pin;
    const scope=ids.filter(id=>visible.has(id));
    if(shared!==incoming || selection!=="refresh" || chosen.length!==scope.length) onSelect(scope,incoming);
    setSelected(selection==="refresh"?selected.filter(id=>visible.has(id)):[]);
    setOffset(start);setPage(result);setFilters(next);
    if(selection!=="refresh") setQuery(next.q);
  }

  function open(incoming:boolean) {
    void run(async()=>{
      await load(incoming,emptyFilters,0,"first");
      setCategories(false);setOrganizing(false);
    });
  }
  function filter(next:Partial<Filters>) {
    void run(()=>load(shared,{...filters,q:query.trim(),...next},0,[]));
  }
  function manage(ids:string[]|null) {
    setUploaded([]);setSelected(ids??[]);setOrganizing(ids!==null);setNotice("");
    if(ids && chosen.length) onSelect([],shared);
  }
  async function upload(files:File[]) {
    if(files.length>4) throw new Error("每批最多上传 4 份文档。");
    const unsupported=files.find(f=>!/[.](pdf|docx|xlsx|md|markdown|csv|txt)$/i.test(f.name));
    if(unsupported) throw new Error("不支持 "+unsupported.name);
    const ids:string[]=[];
    try {
      for(const file of files) ids.push((await uploadAssistantFile(file)).id);
    } finally {
      if(ids.length) {
        await load(false,emptyFilters,0,ids);
        setOrganizing(false);setCategories(false);
        setUploaded(ids);
      }
    }
  }

  const apply:Apply=(cmd,message)=>run(async()=>{
    const next={...filters};
    if(cmd.action==="remove" && next[cmd.kind]===String(cmd.id)) next[cmd.kind]="";
    try { await send(organizePath,cmd); }
    catch(error) {
      setSelected([]);
      if("files" in cmd) await load(shared,filters,offset,[]);
      throw error;
    }
    try { await load(shared,next,offset,"refresh"); }
    catch {
      setPage(undefined);setSelected([]);setOrganizing(false);onSelect([],shared);
      setNotice(message+"，请重新打开文档列表查看。");
      return;
    }
    setNotice(message);
  });
  function share(doc:LibraryDocument,target:string,label:string) {
    const audience=target==="private" || target==="lab"?target:"group";
    const group=audience==="group"?Number(target):undefined;
    const message=audience==="private"?"撤销共享后，已下载的副本仍会保留。":
      "「"+label+"」的成员可检索并下载完整原文，包括之后加入的成员。";
    if(!window.confirm("将「"+doc.name+"」设为「"+label+"」？"+message)) return;
    void run(async()=>{
      await send(sharePath,{file:doc.id,audience,group});
      const update=(item:LibraryDocument)=>item.id===doc.id?{...item,audience,group:group??null}:item;
      setPage(prev=>prev && {...prev,files:prev.files.map(update),pinned:prev.pinned.map(update)});
      setNotice(doc.name+" · "+label);
    });
  }
  function index(file:string,action:"inspect"|"rebuild") {
    void run(async()=>{
      const {indexed,total}=await send("/api/assistant/knowledge",{file,local:true,index:action,question:"索引"});
      setStatus({...status,[file]:indexed+"/"+total+" 个预览片段已索引"});
    });
  }
  function inspect(file:string,to?:string,from?:string) {
    void run(async()=>{
      setCategories(false);setUploaded([]);
      try {
        setReport(await versionRequest<RevisionReport>({action:"read",file,to,from}));
      } catch(error) {
        setReport(undefined);
        throw error;
      }
    });
  }

  function publish(source:File|string) {
    if (!report) return;
    const current=report.versions[0];
    const restore=typeof source==="string";
    const title=restore?"恢复选中的历史版本":"将「"+source.name+"」作为「"+current.name+"」的新版";
    if(!window.confirm(title+"？将生成新的当前版本，保留历史并占用附件额度。原共享会撤销，新版仅自己可见。")) return;
    void run(async()=>{
      const form=new FormData();
      if (!restore) form.append("file",source);
      const {id}=restore
        ? await versionRequest<{id:string}>({action:"restore",file:current.id,source,confirm:true})
        : await versionRequest<{id:string}>(form,current.id);
      onSelect([],false);
      try {
        await load(false,emptyFilters,0,[id]);
        const data=await versionRequest<RevisionReport>({action:"read",file:id,from:current.id});
        setReport(data);
        setNotice("新版已保存，仅自己可见。");
      } catch {
        setNotice("新版已保存。请重新打开「我的文档」查看摘要和差异。");
      }
    });
  }
  function row(d:LibraryDocument) {
    const position=checked.indexOf(d.id);
    return <div key={d.id} className={s.row}>
      <div className={s.line}>
        <label className={s.doc}>
          <input type="checkbox" checked={position!==-1} disabled={!organizing && position===-1 && chosen.length===4}
            onChange={e=>{
              const ids=e.target.checked?[...checked,d.id]:checked.filter(id=>id!==d.id);
              if(organizing) setSelected(ids);
              else onSelect(ids,shared);
            }}/>
          <span>{!organizing && position!==-1 && "第 "+(position+1)+" 份 · "}{d.name}</span>
        </label>
        <button className={s.star} aria-label={(d.favorite?"取消收藏 ":"收藏 ")+d.name} aria-pressed={d.favorite}
          onClick={()=>void apply({action:"favorite",value:!d.favorite,files:[d.id]},d.favorite?"已取消收藏":"已收藏")}><Star/></button>
        {!organizing && <button aria-label={"整理 "+d.name} onClick={()=>manage([d.id])}>整理</button>}
      </div>
      {(d.folder || d.tags.length>0) && <div className={s.chips}>
        {d.folder && <span><Folder/>{names.get(d.folder)}</span>}
        {d.tags.map(id=><span key={id}>#{names.get(id)}</span>)}
      </div>}
      {!organizing && <div className={s.actions}>
        <a href={"/api/task-files/"+d.id} target="_blank" rel="noopener noreferrer">原文</a>
        <button aria-label={(shared?"摘要 ":"摘要与版本 ")+d.name} onClick={()=>inspect(d.id)}>
          {shared?"摘要":"摘要与版本"}{d.version>1?" · V"+d.version:""}
        </button>
        {shared?<small>{d.owner} · {d.audience==="lab"?"全实验室":page?.groups.find(g=>g.id===d.group)?.name??"项目小组"}</small>:<>
          <select aria-label={"共享范围 "+d.name} value={d.group??d.audience??"private"}
            onChange={e=>share(d,e.target.value,e.target.selectedOptions[0].text)}>
            <option value="private">仅自己</option>
            {page?.groups.map(g=><option key={g.id} value={g.id}>小组 · {g.name}</option>)}
            {d.group && !page?.groups.some(g=>g.id===d.group) && <option value={d.group} disabled>原小组（已退出）</option>}
            <option value="lab">全实验室</option>
          </select>
          {local && <>
            <button onClick={()=>index(d.id,"inspect")}>查索引</button>
            <button onClick={()=>index(d.id,"rebuild")}>重建索引</button>
          </>}
          <button className={s.end} aria-label={"删除 "+d.name} onClick={()=>{
            if(window.confirm("永久删除「"+d.name+"」？共享访问也会失效，无法撤销。若有历史版本，将保留并显示上一版。"))
              void apply({action:"delete",confirm:true,files:[d.id]},"文档已删除");
          }}><Trash2/></button>
        </>}
      </div>}
      {local && status[d.id] && <small>{status[d.id]}</small>}
    </div>;
  }

  return <fieldset className={s.library} disabled={busy} aria-label="文档管理">
    <div className={s.line}>
      <button aria-pressed={!!page && !shared} onClick={()=>open(false)}>我的文档</button>
      <button aria-pressed={!!page && shared} onClick={()=>open(true)}>共享给我</button>
      <label className={s.upload}><Upload/>上传文档<input className={s.file} multiple type="file"
        accept=".md,.markdown,.txt,.csv,.pdf,.xlsx,.docx" onChange={e=>{
          const files=Array.from(e.target.files??[]);
          e.target.value="";
          if(files.length) void run(()=>upload(files));
        }}/></label>
    </div>
    <small>{shared?"可检索和下载共享文档。整理结果仅自己可见，访问权限随共享状态更新。":"上传默认仅自己可见，占用本人附件额度。关联任务后停止知识库共享。"}</small>
    {page && !report && <>
      <div className={s.line}>
        <button aria-expanded={categories} onClick={()=>setCategories(!categories)}><FolderPlus/>管理分类</button>
        {filtered && <button className={s.reset} onClick={()=>filter(emptyFilters)}>清除筛选</button>}
        <button className={s.end} aria-pressed={organizing} onClick={()=>manage(organizing?null:[])}>
          <ListChecks/>{organizing?"完成管理":"批量管理"}
        </button>
      </div>
      {categories && <Categories labels={labels} apply={apply} close={()=>setCategories(false)}/>}
      <form className={s.line} onSubmit={e=>{e.preventDefault();filter({q:query.trim()});}}>
        <input type="search" aria-label="筛选文件名" placeholder="搜索文件名" maxLength={255} value={query}
          onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" aria-label="搜索文档"><Search/></button>
        <select aria-label="文件类型" value={filters.type} onChange={e=>filter({type:e.target.value})}>
          <option value="">全部类型</option>
          {["PDF","DOCX","XLSX","CSV","TXT","MD"].map(v=><option key={v}>{v}</option>)}
        </select>
      </form>
      <div className={s.filters}>
        <select aria-label="筛选文件夹" value={filters.folder} onChange={e=>filter({folder:e.target.value})}>
          <option value="">全部文件夹</option><option value="none">未分类</option>
          {labels.filter(l=>l.kind==="folder").map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select aria-label="筛选标签" value={filters.tag} onChange={e=>filter({tag:e.target.value})}>
          <option value="">全部标签</option>
          {labels.filter(l=>l.kind==="tag").map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <button aria-pressed={!!filters.favorite} onClick={()=>filter({favorite:filters.favorite?"":"1"})}><Star/>只看收藏</button>
      </div>
      {organizing && <Batch key={labels.map(l=>l.id).join()} labels={labels} docs={docs} shared={shared}
        selected={selected} setSelected={setSelected} apply={apply}/>}
    </>}
    <small aria-live="polite" className={s.notice}>{notice}</small>
    {report && <Versions key={report.selected} report={report} shared={shared} close={()=>setReport(undefined)}
      read={(to,from)=>inspect(report.versions[0].id,to,from)} publish={publish}/>}
    {page && !report && <>
      <div key={offset} className={s.list} role="group" aria-label={organizing?"管理范围":"检索范围"}>
        {!organizing && page.pinned.filter(d=>chosen.includes(d.id)).map(row)}
        {docs.map(row)}
        {!docs.length && <p>{filtered?"没有符合筛选条件的文档。":shared?"暂无共享给你的文档。":"暂无可检索的个人文档。"}</p>}
      </div>
      {uploaded.length>0 && <UploadSummaries key={uploaded.join()} files={uploaded}/>}
      {(offset>0 || page.hasMore) && <div className={s.line}>
        <button disabled={!offset} onClick={()=>void run(()=>load(shared,filters,offset-50,"turn"))}>上一页</button>
        第 {1+offset/50} 页
        <button disabled={!page.hasMore} onClick={()=>void run(()=>load(shared,filters,offset+50,"turn"))}>下一页</button>
      </div>}
      {!organizing && <>
        {local && !shared && <small>索引检查和重建针对每份文档前 12 个候选位置。其他片段按问题检索时计算。</small>}
        <div className={s.line}><strong>{chosen.length?"已选 "+chosen.length+" / 4 份":"当前查任务"}</strong>
          {!!chosen.length && <button className={s.end} onClick={()=>onSelect([],shared)}>清空选择，查任务</button>}
        </div>
      </>}
    </>}
  </fieldset>;
}
