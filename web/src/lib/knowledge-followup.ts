// Only keep the last effective question in the open dialog. The server re-reads
// the selected documents and checks permissions on every turn.
export type Topic = { query:string; focus?:number; subject?:string; fields?:string[] };
export function followup(input:string, files:string[], prior?:Topic):Topic & {error?:string} {
  const query=input.trim();
  const fail=(error:string)=>({query,error});
  const plain=query.replace(/[？?。！!]+$/,"").replace(/^(?:那么|那|再|请|帮我|把|就|只看|看看|看)+/,"").replace(/(?:呢|吧)$/,"");
  const ordinal=/^(第[一二三四五六七八九十\d]+(?=个|篇|份|文档|文件|方案|$)|前者|后者|最后(?=个|篇|份))(?:个|篇|份)?(?:文档|文件|方案)?(?:的)?/.exec(plain);
  if(!files.length && ordinal) return {query};
  const why=/^(?:为什么|为啥|怎么).*(?:贵|便宜|差价|差这么多|差那么多)/.test(plain);
  const minus=plain.match(/^(?:去掉|扣除|减去|不算|不含)?(设备费|材料费|交通费|住宿费|餐费)(?:去掉|扣除|减去)?(?:后|以后)?(?:再算|还剩多少|是多少)?$/);
  if(why || (minus && /去掉|扣除|减去|不算|不含/.test(plain))){
    if(!prior?.query.includes("预算") || files.length<2)
      return fail("请先选择两份或更多文档，对比预算。");
    const subject=prior.subject??"";
    if(why && (files.length!==2 || /第(?!一|二|1|2)/.test(plain)))
      return fail("请只选择要比较差价的两份文档。");
    return {subject,query:subject+(why?"预算和设备费和材料费和交通费，解释差价":"预算和"+minus![1]+"，扣除分项")};
  }
  if(prior && /^(?:设备费|交通费|材料费|住宿费|负责人|预算|集合地点|集合时间|报名截止时间)$/.test(plain) && /^(?:那|再|它)|呢[？?]?$/.test(query))
    return {query:(prior.subject??"")+plain,subject:prior.subject,focus:prior.focus};
  if(ordinal || /^(?:(?:合计|总共|加起来|相差|差多少|统一换算成元|换算成元|两份合计|全部合计)(?:是多少|多少|多少钱)?$|它的|这份的)/.test(plain)){
    const token=ordinal?.[1];
    if(token && files.length!==2 && /者/.test(token))
      return fail("请按已选文档的顺序指定第几份。");
    const n=token?.slice(1)??"";
    const focus=token ? token==="最后"?files.length-1:token==="前者"?0:token==="后者"?1:
      (Number(n)||"一二三四".indexOf(n)+1)-1 : /^(?:它|这份)/.test(plain)?prior?.focus:undefined;
    if(focus!==undefined && !files[focus]) return fail("没有这份文档，请核对已选顺序。");
    if(!token && /^(?:它|这份)/.test(plain) && focus===undefined && files.length>1)
      return fail("你指的是第几份文档？");
    const rest=plain.slice(ordinal?.[0].length??0).replace(/^(它|这份)的/,"");
    if((token || /^(它|这份)的/.test(plain)) && rest)
      return {query:(prior?.subject??"")+rest,focus,subject:prior?.subject};
    if(files.length<2 && !token) return fail("请先选择至少两份文档进行对照。");
    if(!prior) return fail("请先说明要查询的指标。");
    if(!token && /，扣除分项(?:合计)?$/.test(prior.query)){
      const base=prior.query.replace(/合计$/,"");
      return {query:base+(/合计|总共|加起来/.test(rest)?"合计":""),subject:prior.subject};
    }
    const base=prior.query.split("，")[0].replace(/(?:合计|相差|换算成元)$/,"");
    if(token){
      const term=prior.fields?.length && prior.fields[0]!=="核对原文"
        ? [prior.subject,...prior.fields].filter(Boolean).join(" ") : base;
      return {query:term,focus,subject:prior.subject,fields:prior.fields};
    }
    const action=/换算/.test(rest)?"换算成元":/差/.test(rest)?"相差":"合计";
    return {query:base+action,focus,subject:prior.subject};
  }
  return {query};
}
