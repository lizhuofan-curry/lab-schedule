import { knowledgeChunks } from "./knowledge.ts";
import JSZip from "jszip";
import { SaxesParser } from "saxes";

export type Passage = { location: string; text: string; table?:{key:string;column:string};
  };
const decode = (bytes: Buffer) => new TextDecoder("utf-8", {fatal:true}).decode(bytes);

// Read only specific document parts, never macros, links, styles, or formulas.
// Bound actual expanded bytes as well as input size. No files are unpacked to disk.
async function readPart(zip: JSZip, path: string, budget: { remaining: number }) {
  const file = zip.file(path);
  if (!file) throw new Error("missing part");
  const stream = file.nodeStream();
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve,reject) => {
    stream.on("data",(chunk: Buffer) => {
      budget.remaining -= chunk.length;
      if (budget.remaining < 0) {
        stream.pause();
        reject(new Error("oversized document"));
      } else chunks.push(chunk);
    });
    stream.on("error",reject);
    stream.on("end",resolve);
  });
  return decode(Buffer.concat(chunks));
}

type RecordText = (text: string, cell: string, type: string) => void;
function readXml(xml: string, kind: "p" | "si" | "c", emit: RecordText, merges?:string[]) {
  const parser = new SaxesParser();
  let value = "", cell = "", type = "", collecting = false, inside = false;
  let depth = 0;
  const local = (name:string) => name.split(":").at(-1);
  parser.on("doctype", () => { throw new Error("unsupported document"); });
  parser.on("opentag", tag => {
    if (++depth > 80) throw new Error("nested document");
    const name = local(tag.name);
    if (merges && name==="mergeCell") {
      if (merges.length>=2048) throw new Error("too many merges");
      merges.push(tag.attributes.ref);
    }
    if (name === kind) {
      inside = true;
      value = "";
      cell = tag.attributes.r ?? "";
      type = tag.attributes.t ?? "";
    }
    collecting = inside && (name === "t" || name === "v");
  });
  parser.on("text", text => { if (collecting) value += text; });
  parser.on("closetag", tag => {
    depth--;
    collecting = false;
    if (local(tag.name) === kind) {
      emit(value, cell, type);
      inside = false;
    }
  });
  parser.write(xml).close();
}

// Expand only explicit merged ranges, never fill arbitrary blank cells.
function sheetContext(values:Map<string,string>, merges:string[]) {
  const number=(letters:string)=>Array.from(letters).reduce((v,c)=>v*26+c.charCodeAt(0)-64,0);
  const letters=(n:number):string=>n ? letters(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26) : "";
  const owners=new Map<string,string>();
  let headerRows=1, keyColumns=1;
  const ranges=merges.map(ref=>{
    const m=/^([A-Z]{1,3})([1-9]\d{0,6}):([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
    if (!m) throw new Error("invalid merge");
    const left=number(m[1]), right=number(m[3]), top=Number(m[2]), bottom=Number(m[4]);
    if (left>right || top>bottom || owners.size+(right-left+1)*(bottom-top+1)>20000)
      throw new Error("oversized merge");
    for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++){
      const address=letters(x)+y;
      if (owners.has(address)) throw new Error("overlapping merge");
      owners.set(address,m[1]+m[2]);
    }
    return {left,right,top,bottom};
  });
  // A top title spanning the sheet is not itself a column heading.
  const title=ranges.some(r=>r.left===1 && r.top===1 && r.right>1 && r.bottom===1);
  const first=title?2:1;
  headerRows=first;
  for(const r of ranges){
    if (r.top===first && r.left===1) headerRows=Math.max(headerRows,r.bottom);
    if (r.top===first && r.left>1 && r.right>r.left) headerRows=Math.max(headerRows,first+1);
  }
  if (headerRows>8) throw new Error("too many header rows");
  if (ranges.some(r=>r.left===1 && r.top>headerRows && r.bottom>r.top)) keyColumns=2;
  const read=(address:string)=>values.get(owners.get(address)??address)?.trim()??"";
  return (column:string,row:number)=>{
    const keys:string[]=[], headers:string[]=[];
    if (row>headerRows && number(column)>keyColumns) {
      for(let i=1;i<=keyColumns;i++) keys.push(read(letters(i)+row).slice(0,60));
      for(let i=first;i<=headerRows;i++) headers.push(read(column+i).slice(0,60));
    }
    return {rowKey:keys.every(Boolean)?keys.join(""):"",header:[...new Set(headers)].join("")};
  };
}

// Full evidence stream for version analysis. The regular retrieval shortlist
// stays independent of this bounded consumer.
export type PassageSink = { add:(passage:Passage)=>void; incomplete:()=>void };
export async function attachmentPassages(name: string, bytes: Buffer, pdfText: (data:Buffer,pages?:8|32,recognized?:Set<number>)=>Promise<string>, terms?:string[], samples?:Passage[], target?:string, sink?:PassageSink) {
  const passages: Passage[] = [];

  // Keep a bounded shortlist across the document rather than the first lines.
  const query = terms?.join("").normalize("NFKC").toLowerCase() ?? "";
  const cues = [...new Set(Array.from(query.matchAll(/(?=([\p{L}\d]{2}))/gu),m=>m[1]))].slice(0,64);
  if (/携带|需带|要带/.test(query)) cues.push("携带","需带","要带");
  const scores = new Map<string,number>();
  const collect = (location:string, text:string, table?:Passage["table"]) => {
    if ((!samples && passages.length>=12) || !text.trim()) return;
    let line = text.trim();
    if (samples) {
      const normalized = line.normalize("NFKC").toLowerCase();
      const matches = cues.filter(c=>normalized.includes(c));
      const score = (table && query.includes(table.key.toLowerCase()) ? 50 : 0) + matches.length + (query && normalized.includes(query) ? 100 : 0);
      const previous = scores.get(location);
      if (previous===undefined || previous<score) {
        if (previous===undefined && samples.length>=12) {
          const last = samples[samples.length-1];
          if (score>=(scores.get(last.location)??0)+1) {
            scores.delete(last.location);
            samples.pop();
          }
        }
        if (previous!==undefined || samples.length<12) {
          if (previous!==undefined) samples.splice(samples.findIndex(p=>p.location===location),1);

          scores.set(location,score);
          samples.push({location,text:line.slice(0,280),...(table && {table})});
          samples.sort((a,b)=>scores.get(b.location)!-scores.get(a.location)!);
        }
      }
    }
    if (passages.length>=12) return;
    if (terms) {
      const content = line.normalize("NFKC").toLowerCase();
      const index = terms.map(term=>content.indexOf(term)).find(i=>i>=0);
      if (index === undefined) return;
      if (index>45) line = "…" + line.slice(index-45);
    }
    passages.push({location, text:line.length > 180 ? line.slice(0,180)+"…" : line,...(table && {table})});
  };
  const push=(location:string,text:string,table?:Passage["table"])=>{
    if(sink) return sink.add({location,text,...(table && {table})});
    if(target){
      if(location===target && text.trim()) passages.push({location,text});
      else if(samples && target.startsWith(location+" · 字符 ") && !table)
        for(const part of knowledgeChunks(location,text)) if(part.location===target) passages.push(part);
      return;
    }
    if(!samples || table || text.length<=280) return collect(location,text,table);
    for(const part of knowledgeChunks(location,text)) collect(part.location,part.text);
  };
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") {
    const limit = samples ? 32 : 8;
    const recognized = new Set<number>();
    const pages=(await pdfText(bytes,limit,samples ? recognized : undefined)).split("\f");
    if (pages.at(-1)==="") pages.pop();
    if(pages.length>=limit || pages.some(p=>!p.trim())) sink?.incomplete();
    pages.slice(0,limit).forEach((page,i)=>{
      const chunks = samples ? page.split(recognized.has(i+1) ? /\n/ : /\r?\n\s*\r?\n|(?<=。)/u) : [page];
      for (const chunk of chunks) push("第 "+(i+1)+" 页"+(recognized.has(i+1) ? " · OCR" : ""),samples ? chunk.replace(/\r?\n/g,"") : chunk);
    });
  } else if (ext === "docx" || ext === "xlsx") {
    if (bytes.length > 4 * 1024 * 1024) throw new Error("large archive");
    const zip = await JSZip.loadAsync(bytes);
    if (Object.keys(zip.files).length > 1024) throw new Error("many parts");
    const budget = { remaining: 4 * 1024 * 1024 };
    if (ext === "docx") {
      let paragraph = 0;
      readXml(await readPart(zip,"word/document.xml",budget),"p",text=>push("段落 "+(++paragraph),text));
    } else {
      const strings: string[] = [];
      if (zip.file("xl/sharedStrings.xml")) {
        readXml(await readPart(zip,"xl/sharedStrings.xml",budget),"si",text=>strings.push(text));
      }
      const sheets = Object.keys(zip.files).filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k));
      if(sheets.length>4) sink?.incomplete();
      for (const path of sheets.slice(0,4)) {
        if (!samples && passages.length >= 12) break;
        const values=new Map<string,string>(), merges:string[]=[];
        readXml(await readPart(zip,path,budget),"c",(value,cell,type)=>{
          if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(cell)) return;
          if (values.size>=50000) throw new Error("too many cells");
          const raw=type==="s" ? strings[Number(value)]??"" : value;
          if (raw.trim()) values.set(cell,raw);
        },samples ? merges : undefined);
        const context=sheetContext(values,merges);
        for (const [cell,raw] of values) {
          const column = cell.match(/^[A-Z]+/)![0];
          const {rowKey,header}=context(column,Number(cell.slice(column.length)));
          let text = raw;
          let table:Passage["table"];
          if (samples && rowKey && header) {
            // Represent the cell with its row key and column unit, keeping its address.
            const unit = header.match(/[（(]([^()（）]{1,8})[）)]$/u);
            const numeric = unit && /^-?\d+(?:\.\d+)?$/.test(raw);
            const label = numeric ? header.slice(0,unit.index) : header;
            table={key:rowKey,column:label};
            text = rowKey+"的"+label+"为 "+raw+(numeric ? " "+unit[1] : "");
          }
          push(path.split("/").pop()+" · "+cell,text,table);
        }
      }
    }
  } else if (ext && ["md","txt","markdown","csv"].includes(ext)) {
    if(bytes.length>256*1024) sink?.incomplete();
    new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,256*1024),{stream:bytes.length>256*1024})
      .split(/\r?\n/).forEach((line,i)=>push("第 "+(i+1)+" 行",line));
  }
  return passages;
}

// Compare occurrence counts so repeated lines are not silently discarded.
export function addedLines(before: string, after: string) {
  const counts = new Map<string, number>();
  for (const line of before.split(/\r?\n/)) counts.set(line,(counts.get(line) ?? 0)+1);
  return after.split(/\r?\n/).flatMap((line,i) => {
    const n = counts.get(line) ?? 0;
    if (n) counts.set(line,n-1);
    return n || !line.trim() ? [] : ["第 "+(i+1)+" 行 · "+line];
  }).slice(0,4).join("\n");
}

// Match equal content once even when the new upload has a different ID/name.
export function attachmentChanges(files: {id:string; name:string; sha:string}[], before:string[], after:string[]) {
  const remaining = files.filter(f=>before.includes(f.id));
  if (remaining.length !== before.length || after.some(id=>!files.some(f=>f.id===id)))
    return "有附件不可用，请在任务详情核对。";
  const result: string[] = [];
  for (const id of after) {
    const file = files.find(f=>f.id===id)!;
    const same = remaining.findIndex(f=>f.sha===file.sha);
    if (same >= 0) {
      const [prior] = remaining.splice(same,1);
      result.push(file.name+" · 内容相同"+(prior.name===file.name ? "" : "（原名 "+prior.name+"）"));
    } else {
      result.push(file.name+(before.some(old=>files.some(f=>f.id===old && f.name===file.name))
        ? " · 同名文件内容有变化" : " · 新增内容"));
    }
  }
  return [...result,...remaining.map(f=>f.name+" · 旧内容未保留")].join("\n");
}

// Both keyword and local-model searches need OCR and structured cells.
// Other callers still use the lightweight attachment preview.
export async function knowledgePassages(name:string, bytes:Buffer, pdf:Parameters<typeof attachmentPassages>[2], terms:string[]) {
  const samples:Passage[]=[];
  const passages=await attachmentPassages(name,bytes,pdf,terms,samples);
  for(const item of samples){
    const i=passages.findIndex(p=>p.location===item.location);
    if(i<0) passages.push(item);
    else if(item.text.includes(passages[i].text.replace(/^…|…$/g,""))) passages[i]=item;
  }
  return passages;
}
