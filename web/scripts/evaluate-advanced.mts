import {readFile,readdir} from "node:fs/promises";
import {join} from "node:path";
import {attachmentPassages,type Passage} from "../src/lib/assistant-excerpts.ts";
import {taskPdfText} from "../src/lib/task-pdf-preview.ts";
import {localSearch} from "../src/lib/knowledge-local.ts";
import {searchTerms,rankSources,type Citation,type KnowledgeResult} from "../src/lib/knowledge.ts";

const folder=process.argv[2];
const files = await Promise.all((await readdir(folder)).filter(n=>/\.(pdf|xlsx|docx)$/.test(n)).map(async name=>{
  const bytes=await readFile(join(folder,name));
  const pages=new Set<number>();
  const text=name.endsWith(".pdf")?await taskPdfText(bytes,32,pages):"";
  if (pages.size) console.error({name,pages,text});
  return {name,bytes,pages,text};
}));
const cases:[string,string,string[][]][]=JSON.parse(await readFile(join(folder,"cases.json"),"utf8"));
for(const [q,file,expected] of cases){
  const terms=searchTerms(q), rows:Citation[]=[];
  for(const [i,{name,bytes,pages,text}] of files.entries()){
    const samples:Passage[]=[];
    const passages=await attachmentPassages(name,bytes,async(_,__,set)=>{pages.forEach(p=>set?.add(p));return text},terms,samples);
    for(const item of samples) if(!passages.some(p=>p.location===item.location)) passages.push(item);
    for(const p of passages)rows.push({...p,title:name,task:i+1,round:1,source:name});
  }
  const r:Partial<KnowledgeResult>=await localSearch(q,rows,rankSources(rows,terms),new AbortController().signal);
  const a=r.answer;
  const proofs=a ? ("parts" in a ? a.parts as {source:number;quote:string;text:string}[] : [a]) : [];
  const contains=(s:string,t:string)=>s.replace(/\s/g,"").includes(t);
  const match=(h:Citation|undefined,loc:string)=>h?.source===file && h.location===loc;
  const found=expected.every(([loc])=>r.hits?.some(h=>match(h,loc)));
  const ok=r.semantic && proofs.length===expected.length && expected.every(([loc,...values])=>proofs.some(p=>{
    const h=r.hits?.[p.source-1];
    return match(h,loc)&&h?.text.includes(p.quote)&&values.every(v=>contains(p.quote,v)&&contains(p.text,v));
  }));
  console.log(JSON.stringify({q,file,expected,found,ok,a,hits:r.hits}));
  if(!ok)process.exitCode=1;
}
