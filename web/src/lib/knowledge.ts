export function knowledgeQuestion(text:string) {
  return text.trim().match(/^(?:请|帮我|请帮我)?(?:在)?(?:实验室)?知识库(?:里|中)?[：:\s]*([\s\S]*)$/)?.[1];
}

export type Citation = {
  attachment?:number;
  table?:{key:string;column:string}; task: number|null; file?:string; title: string; round: number|null; source: string; location: string; text: string;
};
export type KnowledgeResult = { hits: Citation[]; semantic?:boolean; answer?:{text:string;source:number;quote:string;parts?:{text:string;source:number;quote:string}[]}; tasks: number; files: number; skipped: number };

export function searchTerms(question: string) {
  const plain = (knowledgeQuestion(question) ?? question).normalize("NFKC").toLowerCase()
    .replace(/^(?:请|帮我|请帮我)?(?:查找|搜索|查一下|查查|查询|找一下|找找|关于)\s*/, "")
    .replace(/(?:是多少|是什么|有哪些|怎么写的|怎么规定的|的要求是什么|的要求|有什么要求|在哪里|[?。！!？])+$/g,"");
  return [...new Set(plain.split(/[\s,，、；;「」“”"《》]+/).filter(Boolean))].slice(0,8);
}

export function rankSources(rows: Citation[], terms: string[]) {
  if (!terms.length) return [];
  const matches = rows.flatMap(row=>{
    const text = row.text.normalize("NFKC").toLowerCase();
    const context = (row.title+" "+row.source).normalize("NFKC").toLowerCase();
    const found = terms.filter(t=>text.includes(t));
    if (!found.length || !terms.every(t=>text.includes(t)||context.includes(t))) return [];
    const start = Math.max(0,text.indexOf(found[0])-55);
    const excerpt = (start ? "…" : "") + row.text.slice(start,start+190) + (row.text.length>start+190 ? "…" : "");
    return [{score:found.length*10 + Number(text.includes(terms.join(" "))),hit:{...row,text:excerpt}}];
  });
  return matches.sort((a,b)=>b.score-a.score).slice(0,6).map(m=>m.hit);
}
