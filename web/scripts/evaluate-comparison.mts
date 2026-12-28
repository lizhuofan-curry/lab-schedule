// Run with --conditions=react-server --import tsx and an isolated fixture directory.
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { knowledgePassages } from "../src/lib/assistant-excerpts.ts";
import { taskPdfText } from "../src/lib/task-pdf-preview.ts";
import { compareDocuments, comparisonPlan } from "../src/lib/knowledge-compare.ts";
import { searchTerms, type Citation } from "../src/lib/knowledge.ts";

type Expected=[location:string,fragment:string][][];
type Entry={q:string;files:string[];expected:Expected[];note?:string};
const dir=process.argv[2];
const cases:Entry[]=JSON.parse(await readFile(join(dir,"cases.json"),"utf8"));
const useModel=!process.argv.includes("--keywords");
const cache=new Map<string,{bytes:Buffer;text:string;pages:Set<number>}>();
for(const name of new Set(cases.flatMap(t=>t.files))){
  if(basename(name)!==name) throw Error("Invalid fixture name");
  const bytes=await readFile(join(dir,name)),pages=new Set<number>();
  const text=name.endsWith(".pdf")?await taskPdfText(bytes,32,pages):"";
  cache.set(name,{bytes,text,pages});
}
for(const {q,files,expected,note} of cases){
  const rows:Citation[]=[];
  const docs=files.map(title=>({id:title,title}));
  const {fields}=comparisonPlan(q);
  const terms=fields.length?fields.map(f=>f.label):searchTerms(q);
  for(const {id,title} of docs){
    const {bytes,text,pages}=cache.get(title)!;
    const passages=await knowledgePassages(title,bytes,async(_,__,set)=>{
      pages.forEach(n=>set?.add(n));return text;
    },terms);
    for(const p of passages) rows.push({...p,file:id,title,source:"个人文档",task:null,round:null});
  }
  const result=await compareDocuments(q,docs,rows,new AbortController().signal,useModel?"comparison-test":undefined);
  const {comparison,hits,semantic}=result;
  const correct=files.length===expected.length && expected.every((doc,i)=>{
    const cells=comparison.documents[i].cells;
    return cells.length===doc.length && doc.every((cell,j)=>{
      const {values}=cells[j];
      return values.length===cell.length && cell.every(([location,fragment])=>values.some(({source,quote})=>{
        const row=hits[source-1];
        return row?.file===files[i] && row.location===location && row.text.includes(quote) &&
          quote.replace(/\s/g,"").includes(fragment);
      }));
    });
  });
  const ok=(!useModel || semantic) && correct && (!note || comparison.notes.some(n=>n.includes(note)));
  console.log(JSON.stringify({q,ok,correct,expected,note,...result}));
  if(!ok) process.exitCode=1;
}
