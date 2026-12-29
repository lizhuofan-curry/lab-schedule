import type { Comparison } from "./knowledge.ts";

// Parse only unqualified, exact amounts. Keep intermediate arithmetic in fen.
export function money(value:string) {
  const m=/^(\d{1,9})(?:\.(\d{1,6}))?(万元|元)$/.exec(value.replace(/\s/g,""));
  if(!m) return;
  const digits=m[3]==="元"?2:6;
  const fraction=m[2]??"";
  if(fraction.length>digits) return;
  return Number(m[1]+fraction.padEnd(digits,"0"));
}
const yuan=(fen:number)=>String(fen/100)+"元";

export function budgetNotes(q:string,fields:{label:string;re:RegExp}[],docs:Comparison["documents"]) {
  const subtract=/，扣除分项(?:合计)?$/.test(q);
  if(!subtract && !q.endsWith("，解释差价")) return [];
  if(!fields[0]?.label.startsWith("预算") || fields.slice(1).some(f=>!f.label.endsWith("费")) || (subtract?fields.length!==2:docs.length!==2))
    return ["请明确要比较的预算和费用。"];
  const amounts=docs.map(d=>d.cells.map(({values},i)=>{
    if(values.length!==1) return;
    const {quote,source}=values[0];
    const text=quote.split(fields[i].re).at(-1)!.replace(/^[为是共：:\s]+/,"");
    const value=money(text);
    if(value!==undefined) return {value,source};
  }));
  if(subtract){
    const lines:string[]=[], totals:number[]=[];
    for(const [i,[total,item]] of amounts.entries()){
      if(!total || !item || total.value<item.value)
        return ["预算或分项金额缺失、冲突或不合理，未扣减。"];
      const net=total.value-item.value;
      totals.push(net);
      lines.push("第"+(i+1)+"份："+yuan(total.value)+" ["+total.source+"] − "+yuan(item.value)+" ["+item.source+"] = "+yuan(net));
    }
    const summary=q.endsWith("合计")?"合计 "+yuan(totals.reduce((a,b)=>a+b,0))+"（未去重）"
      :"最高与最低相差 "+yuan(Math.max(...totals)-Math.min(...totals));
    return ["假设预算已包含该分项，扣除后"+summary+"。",...lines];
  }
  const notes:string[]=[];
  for(const [i,first] of amounts[0].entries()){
    const second=amounts[1][i];
    if(!first || !second) continue;
    const diff=second.value-first.value;
    notes.push((i===0?"预算":fields[i].label)+" ["+first.source+"]["+second.source+"]：第二份"+(diff?"比第一份"+(diff>0?"多":"少")+yuan(Math.abs(diff)):"与第一份相同")+"。");
  }
  notes.push("仅列可核实的金额差异，不能据此确定差价成因。");
  return notes;
}
