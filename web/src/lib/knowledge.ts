export function knowledgeQuestion(text:string) {
  return text.trim().match(/^(?:请|帮我|请帮我)?(?:在)?(?:实验室)?知识库(?:里|中)?[：:\s]*([\s\S]*)$/)?.[1];
}

export type Citation = {
  attachment?:number;
  table?:{key:string;column:string};
  locator?:{kind:"pdf-page"|"docx-paragraph"|"xlsx-cell"|"text-line"; value:string; label:string};
  task: number|null; file?:string; title: string; round: number|null; source: string; location: string; text: string;
};
export function locatorForLocation(location: string) {
  let m = location.match(/^第 (\d+) 页/);
  if (m) return {kind:"pdf-page" as const,value:m[1],label:"PDF 第 "+m[1]+" 页"};
  m = location.match(/^段落 (\d+)/);
  if (m) return {kind:"docx-paragraph" as const,value:m[1],label:"Word 第 "+m[1]+" 段"};
  m = location.match(/^([^ ·]+) · ([A-Z]+\d+)$/);
  if (m) return {kind:"xlsx-cell" as const,value:m[1]+":"+m[2],label:"Excel "+m[1]+" "+m[2]};
  m = location.match(/^第 (\d+) 行/);
  if (m) return {kind:"text-line" as const,value:m[1],label:"第 "+m[1]+" 行"};
}
export type Comparison = {
  subject?:string;
  fields:string[];
  documents:{id:string;title:string;cells:{values:{source:number;quote:string}[]}[]}[];
  notes:string[];
};
export type KnowledgeResult = { comparison?:Comparison; hits: Citation[]; semantic?:boolean; answer?:{text:string;source:number;quote:string;parts?:{text:string;source:number;quote:string}[]}; tasks: number; files: number; skipped: number };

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
    const compact=(v:string)=>v.replace(/[的\s]/g,"");
    const key=row.table?.key.normalize("NFKC").toLowerCase();
    const column=row.table?.column.normalize("NFKC").toLowerCase();
    const tableMatch=key && column && terms.every(t=>{
      const term=compact(t);
      return term && (compact(text).includes(term) || compact(column).includes(term.replace(compact(key),"")) && term.includes(compact(key)));
    });
    const found = terms.filter(t=>text.includes(t)||tableMatch);
    if (!found.length || (!tableMatch && !terms.every(t=>text.includes(t)||context.includes(t)))) return [];
    const start = Math.max(0,text.indexOf(found[0])-55);
    const excerpt = (start ? "…" : "") + row.text.slice(start,start+190) + (row.text.length>start+190 ? "…" : "");
    // A row label and the cells it describes both match a lookup by name.
    // Prefer the value with its column and unit, keeping the label as evidence.
    const namedCell = !!(key && column && terms.length===1 && compact(terms[0])===compact(key));
    return [{score:found.length*10 + Number(text.includes(terms.join(" "))) + Number(namedCell),hit:{...row,text:excerpt}}];
  });
  return matches.sort((a,b)=>b.score-a.score).slice(0,6).map(m=>m.hit);
}

// Preserve literal excerpts. Prefer sentence breaks and overlap only when
// splitting an uninterrupted run of text, without breaking surrogate pairs.
export function* knowledgeChunks(location:string,text:string) {
  let offset=0;
  while(offset<text.length){
    let end=Math.min(text.length,offset+280);
    let overlap=0;
    if(end<text.length){
      const tail=text.slice(offset+160,end);
      const boundary=Math.max(...["。","！","？","；","\n",". "].map(c=>tail.lastIndexOf(c)));
      if(boundary>=0) end=offset+161+boundary;
      else {
        if(/[\uD800-\uDBFF]/.test(text[end-1])) end--;
        overlap=40;
      }
    }
    const part=text.slice(offset,end).trim();
    if(part) yield {location:text.length>280 ? location+" · 字符 "+(offset+1)+"–"+end : location,text:part};
    offset=end-overlap;
    if(/[\uDC00-\uDFFF]/.test(text[offset])) offset++;
  }
}
