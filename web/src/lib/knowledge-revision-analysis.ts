import { attachmentPassages, type Passage } from "./assistant-excerpts.ts";
import { locatorForLocation } from "./knowledge.ts";

export type Evidence = {location:string; text:string; locator?:ReturnType<typeof locatorForLocation>};
export type Revision = {id:string; name:string; version:number; size:number; created:string};
export type Change = {before?:Evidence; after?:Evidence};
export type RevisionReport = {
  versions:Revision[]; selected:string; summary:Evidence[]; warnings:string[];
  comparison?:ReturnType<typeof compareRevisions> & {from:string;to:string};
};
const maxBlocks=1200;
const maxChars=160000;

export async function revisionPassages(name:string, bytes:Buffer, pdf:Parameters<typeof attachmentPassages>[2]) {
  const blocks:Passage[]=[];
  let partial=false, length=0;
  await attachmentPassages(name,bytes,pdf,[],[],undefined,{
    incomplete(){partial=true;},
    add(p){
      const text=p.text.trim();
      if (!text) return;
      if(blocks.length>=maxBlocks || length>=maxChars){partial=true;return;}
      const parts=p.table?[text]:text.split(/(?<=[。！？!?])|(?<=\.)\s+(?=[A-Z])|\r?\n/u);
      for(const part of parts){
        const sentence=part.trim();
        for(let i=0;i<sentence.length;i+=420){
          if(blocks.length>=maxBlocks || length>=maxChars){partial=true;return;}
          const piece=sentence.slice(i,i+Math.min(420,maxChars-length));
          if(piece.length<420 && i+piece.length<sentence.length) partial=true;
          length+=piece.length;
          blocks.push({...p,text:piece});
        }
      }
    }
  });
  return {blocks,partial};
}

function cite(p:Passage):Evidence {
  return {location:p.location,text:p.text,locator:locatorForLocation(p.location)};
}

// Suppress numbered boilerplate in summaries without changing the quoted text
// or merging quantities, dates or measurements used in the comparison.
function serialPattern(p:Passage) {
  if(p.table) return p.text;
  return p.text
    .replace(/第\s*\d+\s*(?=批|页|次|组|条|项|号|册|卷)/gu,"第#")
    .replace(/((?:序号|编号|流水号|记录号|档号|工单号)\s*[：:]?\s*[A-Za-z-]*)\d+/gu,"$1#");
}

// Rank extractive highlights and keep source order. No generated facts, no remote model.
export function summarizeRevision(blocks:Passage[],changes:Change[]=[]) {
  const identity=(item:Evidence)=>item.location+"\0"+item.text;
  const revised=new Set(changes.flatMap(c=>c.after?[identity(c.after)]:[]));
  const patterns=blocks.map(serialPattern);
  const frequency=new Map<string,number>();
  for(const key of patterns) frequency.set(key,(frequency.get(key)??0)+1);
  const seen=new Set<string>();
  const candidates=blocks.flatMap((p,i)=>{
    const line=p.text;
    const pattern=patterns[i];
    const recurring=pattern!==line && frequency.get(pattern)!>=3;
    const key=recurring?pattern:line;
    if (seen.has(key) || /^[\s\p{P}\p{S}]+$/u.test(line)) return [];
    seen.add(key);
    let score=(i===0?3:0)+(p.table?5:0)+(line.length>=8 && line.length<=130?3:0);
    if (/结论|建议|风险|目标|结果|决定|摘要|要求|注意|负责人|截止|预算|合计|交付|summary|deadline|conclusion|total/i.test(line)) score+=5;
    if (/严禁|禁止|不得|不允许|不可|务必|必须|切勿|仅限|must not|prohibited/i.test(line)) score+=7;
    if (revised.has(identity(p))) score+=7;
    // A time written in words is as actionable as a numeric timestamp.
    if (/(?:[零〇一二两三四五六七八九十百0-9]+(?:点(?:钟|半|整|[一三13]刻|[零一二三四五六七八九十0-9]+分)|时|月|日|天|周|小时|分钟)|\d{1,2}[:：]\d{2})/.test(line)) score+=4;
    else if (/\d/.test(line)) score+=2;
    if (line.length>230) score-=3;
    if (recurring) score-=6;
    if(!p.table && locatorForLocation(p.location)?.kind==="xlsx-cell") score-=4;
    if (/^#{1,3}\s/.test(line)) score+=2;
    const sheet=p.table?p.location.split(" · ")[0]+"\0":"";
    return [{p,i,score,key:p.table?sheet+p.table.key:p.location,column:p.table?sheet+p.table.column:undefined}];
  }).sort((a,b)=>b.score-a.score || a.i-b.i);
  const selected:typeof candidates=[];
  // Encourage multiple sections without displacing important changes from
  // the same row/page in favor of an unrelated heading.
  const keys=new Set<string>(),columns=new Set<string>();
  // Break ties across fields too. With row-major input, a row-only penalty
  // otherwise spends the entire summary on the first column of a tall table.
  const weight=(c:typeof candidates[number])=>c.score-(keys.has(c.key)?3:0)
    -(c.column && columns.has(c.column)?1:0);
  while(selected.length<5 && candidates.length) {
    let best=0;
    for(let i=1;i<candidates.length;i++)
      if(weight(candidates[i])>weight(candidates[best])) best=i;
    const [item]=candidates.splice(best,1);
    selected.push(item);
    keys.add(item.key);
    if(item.column) columns.add(item.column);
  }
  return selected.sort((a,b)=>a.i-b.i).map(c=>cite(c.p));
}

function alignKey(p:Passage) {
  // Preserve worksheet identity. An inserted row should not change every following value.
  return p.table ? JSON.stringify([p.location.split(" · ")[0],p.table.key,p.table.column]) : p.text;
}
function related(a:Passage,b:Passage) {
  if(a.table || b.table) return false;
  const x=a.text,y=b.text;
  const n=Math.min(4,Math.max(1,Math.floor(Math.min(x.length,y.length)/3)));
  return x.slice(0,n)===y.slice(0,n) || (n>=2 && x.slice(-n)===y.slice(-n))
    || x.replace(/[\d.]+/g,"#")===y.replace(/[\d.]+/g,"#");
}

export function compareRevisions(old:Passage[],next:Passage[]) {
  // Bounded LCS, at most 1201 x 1201 16-bit cells. An ID per distinct
  // key avoids repeatedly comparing long strings and retains duplicate counts.
  if(old.length>maxBlocks || next.length>maxBlocks) throw new Error("too many passages");
  const keys=new Map<string,number>();
  function key(p:Passage){
    const s=alignKey(p);
    if(!keys.has(s)) keys.set(s,keys.size);
    return keys.get(s)!;
  }
  const a=old.map(key), b=next.map(key);
  const dp=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)
    for(let j=b.length-1;j>=0;j--)
      dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const changes:Change[]=[];
  const counts={added:0,removed:0,modified:0};
  function emit(before?:Passage,after?:Passage){
    counts[before && after?"modified":before?"removed":"added"]++;
    if(changes.length<80) changes.push({before:before && cite(before),after:after && cite(after)});
  }
  let i=0,j=0;
  while(i<a.length || j<b.length){
    if(i<a.length && j<b.length && a[i]===b[j]){
      if(old[i].text!==next[j].text) emit(old[i],next[j]);
      i++; j++;
      continue;
    }
    const left=i,right=j;
    while((i<a.length || j<b.length) && a[i]!==b[j]){
      if(j===b.length || (i<a.length && dp[i+1][j]>=dp[i][j+1])) i++;
      else j++;
    }
    let k=left,l=right;
    while(k<i && l<j) {
      if(related(old[k],next[l])) emit(old[k++],next[l++]);
      else if(i-k>j-l) emit(old[k++]);
      else emit(undefined,next[l++]);
    }
    while(k<i) emit(old[k++]);
    while(l<j) emit(undefined,next[l++]);
  }
  return {counts,changes,more:counts.added+counts.removed+counts.modified>changes.length};
}
