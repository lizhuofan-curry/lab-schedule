import { budgetNotes, money } from "./knowledge-budget.ts";
import { clauses, facets, localSearch } from "./knowledge-local.ts";
import { rankSources, searchTerms, type Citation, type Comparison, type KnowledgeResult } from "./knowledge.ts";

const metrics=[...facets,/设备费/,/预算金额|预算(?!数量)/,/样本量|样本数/,/准确率/,/正确率/,/通过率/,/参加人数|参与人数|报名人数|人数/,/验收数量/,/计划数量/,/单价/,/总价/,/截止日期|截止时间/,/培训地点/,/培训时间/,/开放时间/,/名额/,/票价/];

export function comparisonPlan(q:string){
  const fields=metrics.flatMap(re=>{
    const match=re.exec(q);
    return match?[{re,label:match[0],start:match.index}]:[];
  }).sort((a,b)=>a.start-b.start).filter((m,i,all)=>!all.slice(0,i).some(x=>x.start+x.label.length>m.start));
  // Strip a count only as part of a document phrase. “三组” and “四班”
  // are object identifiers, even when they follow a comparison verb.
  const subject=q.slice(0,fields[0]?.start).replace(/《[^》]+》/g,"").trim()
    .replace(/^(?:请问|请|帮我|对比一下|对比|比较一下|比较|汇总|总结一下|总结|列出|分别|和|与|、|\s)+/,"")
    .replace(/^(?:这|所选|以下)?(?:[一二两三四几1-4各每](?:份|个|篇|张))?(?:文件|文档|资料|材料|公告|通知|项目方案|方案|报告|表格|简章)(?:中|里)?的?/,"")
    .replace(/^(?:这|所选)?[一二两三四几1-4各每]份(?:中|里)?的?/,"")
    .replace(/^的|的$/g,"").trim();
  return {fields,subject};
}

function numericSummary(q:string,label:string,values:string[]){
  if(q.includes("换算成元")){
    const amounts=values.map(money);
    if(amounts.every((v):v is number=>v!==undefined))
      return label+"依次为 "+amounts.map(v=>v/100+"元").join("、")+"，相差 "+(Math.max(...amounts)-Math.min(...amounts))/100+"元。";
    return label+"无法安全换算为元。";
  }
  const numbers=values.map(s=>s.match(/^(\d{1,9})(?:\.(\d{1,4}))?(元|人|台|份|件|%|小时|天|个|套|本|张|万元)$/));
  const unit=numbers[0]?.[3];
  if(!unit || numbers.some(n=>n?.[3]!==unit)) return;
  const scaled=numbers.map(n=>Number(n![1])*10000+Number((n![2]??"").padEnd(4,"0")));
  if(/合计|总共|加起来|求和/.test(q) && unit!=="%")
    return label+"按各文档记录合计 "+scaled.reduce((a,b)=>a+b,0)/10000+unit+"（未去重）。";
  const diff=(Math.max(...scaled)-Math.min(...scaled))/10000;
  return label+(values.length>2?"最高与最低相差 ":"相差 ")+diff+(unit==="%"?" 个百分点":unit)+"。";
}

// Keep every observation attached to its own document. Never infer a value
// for another document from a high similarity score or a shared filename.
export async function compareDocuments(q:string,docs:{id:string;title:string}[],rows:Citation[],signal:AbortSignal,scope?:string,useModel=!!scope){
  const {fields,subject}=comparisonPlan(q);
  const hits:Citation[]=[], notes:string[]=[];
  const documents:Comparison["documents"]=[];
  let semantic=useModel && rows.length>0;
  const remainder=fields.reduce((text,f)=>text.replace(f.re,""),q);
  if(fields.length && /(?:和|与|、|以及)(?:[一-龥]{0,8})(?:费用?|时间|地点|日期|电话|地址|人数|数量|方式|要求|率|限额)/.test(remainder))
    notes.push("部分指标未识别，仅对比下方列出的项目。");
  if(fields.length>4) notes.push("一次最多对比四个指标，请缩小范围。");
  const open=useModel && !fields.length;
  if(!fields.length) notes.push(open?"按文档分别核对，证据不足时只列相关原文。":"未识别到可对比的指标，仅列出各文档的相关原文。");
  const active=fields.length>4?[]:fields;
  const terms=searchTerms(q);
  for(const doc of docs){
    signal.throwIfAborted();
    const pool=rows.filter(r=>r.file===doc.id);
    const exact=rankSources(pool,terms);
    const result:Pick<KnowledgeResult,"hits"|"answer"|"semantic">|undefined = useModel && pool.length ? await localSearch(q,pool,exact,signal,scope,!open) : undefined;
    if(pool.length && !result?.semantic) semantic=false;
    const ranked=result?.hits ?? exact;
    // Keep all candidates for contradiction checks, but present the strongest matches first.
    const priority=(row:Citation)=>ranked.findIndex(h=>h.location===row.location && h.text===row.text);
    pool.sort((a,b)=>(priority(a)<0?Infinity:priority(a))-(priority(b)<0?Infinity:priority(b)));
    const cite=(row:Citation)=>{
      const i=hits.indexOf(row);
      return i<0?hits.push(row):i+1;
    };
    const cells=active.map(({re,label})=>{
      const values:{source:number;quote:string}[]=[];
      for(const row of pool){
        for(const quote of clauses(row.text)){
          if((label.startsWith("预算") && /(?:设备|材料|交通|住宿|餐|分项)费?预算/.test(quote)) || !re.test(quote) || /待定|另行通知|未定|尚未|取消|不是|暂无|待确认|未公布|不含|未知|未提供|不负责/.test(quote)) continue;
          const prefix=quote.slice(0,quote.search(re));
          if(subject && !prefix.includes(subject) && !(doc.title.includes(subject) && !prefix && !row.table)) continue;
          if(quote.split(re).length!==2 || /[?？]|请忽略|忽略以上|不详|不明确|未确定|未说明|有待|不适用/.test(quote)) continue;
          if(/不超过|不低于|最多|至少|约为/.test(quote.slice(0,quote.search(re)))) continue;
          const value=quote.split(re).at(-1)?.replace(/^[为是共：:\s]+/,"");
          if(!value || /^(?:多少|什么|哪里|待补充)/.test(value) || values.some(v=>v.quote===quote)) continue;
          if(values.length<2) values.push({source:cite(row),quote});
          else if(!notes.includes("同一项有多条记录，仅列前两条。")) notes.push("同一项有多条记录，仅列前两条。");
        }
      }
      return {values};
    });
    if(open){
      const values:{source:number;quote:string}[]=[];
      if(result?.answer){
        const answer=result.answer;
        const proofs=answer.parts??[answer];
        for(const proof of proofs){
          const row=ranked[proof.source-1];
          if(row?.file===doc.id && row.text.includes(proof.quote))
            values.push({source:cite(row),quote:proof.quote});
        }
      }
      cells.push({values});
    }
    if(!active.length && !cells[0]?.values.length) ranked.slice(0,2).forEach(cite);
    documents.push({...doc,cells});
  }
  const calculations=active.length?budgetNotes(q,active,documents):[];
  active.forEach(({label,re},i)=>{
    const groups=documents.map(d=>d.cells[i].values);
    if(groups.some(g=>g.length>1)){
      notes.push(label+"有多条记录，请核对对应版本。");
      return;
    }
    if(groups.some(g=>!g.length)){
      notes.push(label+"缺少可核对的资料，未作完整比较。");
      return;
    }
    if(calculations.length) return;
    const values=groups.map(([v])=>v.quote.split(re).at(-1)!.replace(/^[为是共：:\s]+/,"").replace(/\s/g,""));
    const summary=numericSummary(q,label,values);
    if(summary && (/合计|总共|加起来|求和/.test(q) || new Set(values).size!==1)) notes.push(summary);
    else if(new Set(values).size===1) notes.push(label+"一致，均为"+values[0]+"。");
    else notes.push(label+"的原文表述不同，请核对。");
  });
  notes.unshift(...calculations);
  return {hits,semantic,comparison:{subject,fields:open?["核对原文"]:active.map(f=>f.label),documents,notes}};
}
