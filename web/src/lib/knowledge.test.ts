import test from "node:test";
import assert from "node:assert/strict";
import { rankSources, searchTerms } from "./knowledge.ts";

test("精确查表格行名时先给出带列名的值，保留行名且不提升相似对象",()=>{
  const label = {task:null,round:null,title:"库存.xlsx",source:"共享文档",location:"sheet2.xml · A15",text:"绘图册"};
  const value = {...label,location:"sheet2.xml · D15",text:"绘图册的余量为 79 本",table:{key:"绘图册",column:"余量"}};
  const other = {...value,location:"sheet2.xml · D16",text:"绘图册套装的余量为 6 本",table:{key:"绘图册套装",column:"余量"}};
  assert.deepEqual(rankSources([label,other,value],searchTerms("绘图册")),[value,label,other]);
  assert.deepEqual(rankSources([label,other,value],searchTerms("绘图册套装")),[other]);
});

test("知识库问句、全角字符、任务范围与原文定位",()=>{
  const row = {task:1,round:1,title:"评测报告",source:"文件",location:"第 2 页",text:"样本量为 24"};
  assert.deepEqual(searchTerms("知识库：样本量是多少？"),["样本量"]);
  assert.deepEqual(rankSources([row],searchTerms("评测报告 ２４")),[row]);
  assert.deepEqual(rankSources([row],searchTerms("分组 24")),[]);
  assert.deepEqual(rankSources([row],[]),[]);
});

import {numericCell, compoundEvidence, localConfig, localSearch, similarity, supportedAnswer, titleScope} from "./knowledge-local.ts";
const hit = {task:1,round:1,title:"记录",source:"文档",location:"第 2 行",text:"样本量为 24 条"};
test("向量有效性、引文编号、原文和数值约束",()=>{
  assert.equal(similarity([1,0],[1,0]),1);
  assert.equal(similarity([1,0],[0,0]),-1);
  assert.equal(similarity([1,0],[1]),-1);
  for (const [source,quote,answer] of [[2,hit.text,"24"],[1,"不存在","说明"],[1,hit.text,"124"]])
    assert.equal(supportedAnswer(JSON.stringify({source,quote,answer}),[hit]),undefined);
  assert.equal(localConfig({KNOWLEDGE_OLLAMA_PORT:"11434",KNOWLEDGE_CHAT_MODEL:"x:cloud",KNOWLEDGE_EMBED_MODEL:"e"}),undefined);
});

test("模拟本地模型可召回不同措辞并引用原文，模型失败保留关键词结果",async t=>{
  const old = process.env;
  process.env = {...old,KNOWLEDGE_OLLAMA_PORT:"11434",KNOWLEDGE_CHAT_MODEL:"test",KNOWLEDGE_EMBED_MODEL:"test"};
  t.after(()=>{process.env=old;});
  const fake = t.mock.method(globalThis,"fetch",async (url:string)=>{
    assert.match(url,/^http:\/\/127\.0\.0\.1:11434\/api\//);
    if (url.endsWith("/show")) return Response.json({details:{family:"fake"}});
    if (url.endsWith("/embed")) return Response.json({embeddings:[[1,0],[0,1],[1,0]]});
    return Response.json({response:JSON.stringify({answer:"24",quote:hit.text,source:1})});
  });
  const signal = new AbortController().signal;
  const result = await localSearch("有多少条数据",[{...hit,text:"日期"},hit],[],signal);
  assert.equal(result.answer?.source,1);
  assert.equal(result.hits[0].text,hit.text);
  fake.mock.mockImplementation(async()=>{throw Error("离线");});
  assert.deepEqual(await localSearch("样本量",[hit],[hit],signal),{hits:[hit],semantic:false});
});

test("不同指标、单位和并列数值不能相互代替",()=>{
  const check=(question:string,text:string,quote:string,answer:string)=>
    supportedAnswer(JSON.stringify({source:1,quote,answer}),[{...hit,text}],question);
  const text="甲区有 19 人，乙区有 31 人。";
  assert.equal(check("乙区多少人？",text,"甲区有 19 人","19"),undefined);
  assert.equal(check("乙区多少人？",text,"乙区有 31 人","31")?.text,"31 人");
  assert.equal(check("查准率？","正确率 80%","正确率 80%","80%"),undefined);
  assert.equal(check("多少页？","提交一份","一份","一份"),undefined);
  assert.equal(check("有多少组？","教室 302","教室 302","302"),undefined);
  assert.equal(check("何时结束？","周日八点","周日八点","八点")?.text,"周日八点");
  assert.equal(check("什么格式？","保存至共享盘","共享盘","PDF"),undefined);
});

test("模型复述问题时只从指定来源唯一匹配的分句提取原文",()=>{
  const question="借仪器找谁签名？";
  const check=(text:string,answer:string,quote=question,source=1)=>
    supportedAnswer(JSON.stringify({source,answer,quote}),[{...hit,text}],question);
  const text="设备借用需由周敏签字，归还时请联系杜航。";
  assert.deepEqual(check(text,"周敏"),{source:1,text:"周敏",quote:"设备借用需由周敏签字"});
  assert.equal(check(text,"杜航"),undefined);
  assert.equal(check(text,"李明"),undefined);
  assert.equal(check(text,"周敏","伪造引文"),undefined);
  assert.equal(check(text,"周敏",question,2),undefined);
  assert.equal(check(text+"周敏也负责盘点。","周敏"),undefined);
  assert.equal(check(text+"借用另需王明签字。","周敏"),undefined);
});

test("地点、文件类型与引用分句一致，不能拿相邻对象的值作答",()=>{
  const check=(question:string,text:string,answer:string,quote=text)=>
    supportedAnswer(JSON.stringify({source:1,quote,answer}),[{...hit,text}],question);
  const sites="东区有 25 间教室，西区有 16 间教室。";
  assert.equal(check("南区有几间教室？",sites,"25"),undefined);
  assert.equal(check("西区有几间教室？",sites,"25","东区有 25 间教室"),undefined);
  assert.equal(check("西区有几间教室？",sites,"16","16")?.quote,"西区有 16 间教室");
  const formats="录像用 MP4 保存，讲稿用 PDF 保存。";
  assert.equal(check("讲稿用什么格式？",formats,"MP4"),undefined);
  assert.equal(check("讲稿用什么格式？",formats,"PDF","PDF")?.quote,"讲稿用 PDF 保存");
  assert.equal(check("「白云」谁负责？","蓝天由林青负责","林青"),undefined);
  assert.equal(check("多少天？","试用 7 天，正式 7 天","7 天","7 天"),undefined);
});

test("电话不能用联系人姓名代替，短引文补齐日期与上下文",()=>{
  const check=(question:string,text:string,answer:string,quote:string)=>
    supportedAnswer(JSON.stringify({source:1,quote,answer}),[{...hit,text}],question);
  assert.equal(check("服务电话是多少？","联系电话见公告，联系人何川","何川","联系人何川"),undefined);
  assert.equal(check("哪天几点登记？","登记时间为 6月2日上午九点。","上午九点","上午九点")?.text,"登记时间为 6月2日上午九点");
  assert.equal(check("换证多少钱？","换证请带证件","请带证件","换证请带证件"),undefined);
  assert.equal(check("租期多久？","每月缴费","每月","每月缴费"),undefined);
  assert.equal(check("证件有效期几天？","有效期为 8 天。","8 天","8 天")?.quote,"有效期为 8 天");
});

test("属性和单位必须对应同一数值，清单只补全引文里的内容",()=>{
  const check=(question:string,text:string,answer:string,quote=answer)=>
    supportedAnswer(JSON.stringify({source:1,quote,answer}),[{...hit,text}],question);
  assert.equal(check("有多少名学生？","有 19 名学生","19")?.text,"19 名");
  assert.equal(check("年龄是多少岁？","有 19 名学生","19"),undefined);
  assert.equal(check("几个月？","周一下午四点","四点"),undefined);
  assert.equal(check("平均年龄是多少岁？","最大年龄 30 岁","30"),undefined);
  assert.equal(check("多少件？","共 12 件分为 2 箱","2","共 12 件分为 2 箱"),undefined);
  assert.equal(check("报名需要带什么？","需带证件、照片和收据。","照片")?.text,"需带证件、照片和收据");
  assert.equal(check("报名需要带什么？","需带证件和照片。","发票"),undefined);
});

test("指定标题先限定检索，模型只能引用实际送入的第一段",async t=>{
  const old = process.env;
  process.env = {...old,KNOWLEDGE_OLLAMA_PORT:"11434",KNOWLEDGE_CHAT_MODEL:"test",KNOWLEDGE_EMBED_MODEL:"test"};
  t.after(()=>{process.env=old;});
  const rows = [{...hit,title:"甲地安排",text:"开会时间为周四"}, {...hit,title:"乙地安排",task:2,text:"开会时间为周二"}];
  const embeddingInputs:string[][]=[];
  t.mock.method(globalThis,"fetch",async (url:string,opts:RequestInit)=>{
    const body=JSON.parse(String(opts.body));
    if(url.endsWith("/show")) return Response.json({details:{family:"fake"}});
    if(url.endsWith("/embed")) {
      embeddingInputs.push(body.input);
      return Response.json({embeddings:body.input.map(()=>[1,0])});
    }
    return Response.json({response:JSON.stringify({source:2,answer:"周二",quote:rows[1].text})});
  });
  const signal=new AbortController().signal;
  const both=await localSearch("何时开会？",rows,[],signal);
  assert.equal(both.hits.length,2);
  assert.equal(both.answer,undefined);
  const one=await localSearch("《甲地安排》何时开会？",rows,rows,signal);
  assert.deepEqual(one.hits,[rows[0]]);
  assert.deepEqual(embeddingInputs[1],["何时开会？",rows[0].text]);
  assert.equal(one.semantic,true);
});

test("费用类别不能互相替代，较长原文引用仍须核对答案所在分句",()=>{
  const check=(question:string,text:string,answer:string)=>
    supportedAnswer(JSON.stringify({source:1,quote:text,answer}),[{...hit,text}],question);
  assert.equal(check("交通补助多少钱？","材料费 20 元","20 元"),undefined);
  assert.equal(check("交通补助多少钱？","伙食补助 20 元","20 元"),undefined);
  assert.equal(check("租金是多少？","租赁费为 12 元","12 元")?.text,"12 元");
  const text="窗户高 3 米，窗户宽 2 米。";
  assert.equal(check("窗户宽几米？",text,"3 米"),undefined);
  assert.equal(check("窗户宽几米？",text,"2 米")?.quote,"窗户宽 2 米");
});

test("文档简称必须同时命中标题和正文，不能用共用标题词限定范围",()=>{
  const rows=[{...hit,title:"春季露营指南",text:"露营请带帐篷"},{...hit,title:"春季垂钓指南",text:"垂钓请带鱼竿"}];
  assert.deepEqual(titleScope("露营押金多少？",rows),["春季露营指南"]);
  assert.deepEqual(titleScope("春季去哪？",rows),[]);
  assert.deepEqual(titleScope("垂钓和露营呢？",rows).sort(),rows.map(r=>r.title).sort());
  assert.deepEqual(titleScope("露营费用", [...rows,{...hit,title:"补充",text:"露营费用另计"}]),[]);
});

test("同句中的时间片段可补全明确地点，不能跨句找答案",()=>{
  const check=(text:string)=>supportedAnswer(JSON.stringify({source:1,answer:"大厅",quote:"周三九点"}),[{...hit,text}],"在哪儿集合？");
  assert.equal(check("周三九点在大厅集合。")?.quote,"周三九点在大厅集合");
  assert.equal(check("周三九点在后门集合。大厅有展览。"),undefined);
  assert.equal(check("周三九点离开大厅"),undefined);
  const wrongSeason=supportedAnswer(JSON.stringify({source:1,answer:"24",quote:"秋季材料费为24元"}),[{...hit,text:"秋季材料费为24元"}],"冬季材料费是多少元？");
  assert.equal(wrongSeason,undefined);
});

test("同一批号跨月重复时必须同时核对月份与完整批号",()=>{
  const text="十一月第18批的箱数为 25 箱";
  const check=(q:string)=>supportedAnswer(JSON.stringify({source:1,answer:"25 箱",quote:text}),[{...hit,text}],q);
  assert.equal(check("一月第18批有多少箱？"),undefined);
  assert.equal(check("十一月第8批有多少箱？"),undefined);
  assert.equal(check("十一月第18批有多少箱？")?.text,"25 箱");
});

test("多项问题逐段给出处，不跨同名附件拼接，也不补猜缺失或冲突的值",()=>{
  const one={...hit,attachment:1,text:"露营的负责人是李宁。"};
  const two={...one,location:"段落 7",text:"露营的集合地点为东门。"};
  const q="露营的负责人和集合地点是什么？";
  assert.deepEqual(compoundEvidence(q,[one,two])?.answer.parts.map(p=>p.source),[1,2]);
  assert.equal(compoundEvidence(q,[one]),null);
  assert.equal(compoundEvidence(q,[one,{...two,attachment:2}]),null);
  assert.equal(compoundEvidence(q,[one,two,{...two,text:"露营的集合地点为南门。"}]),null);
  assert.equal(compoundEvidence("露营的负责人和住宿费是多少？",[one,two]),null);
});

test("预算数量允许计件，不能借用别的期次或把金额当数量",()=>{
  const quote="首期设备的预算数量为 19 件";
  const check=(q:string)=>supportedAnswer(JSON.stringify({source:1,answer:"19 件",quote}),[{...hit,text:quote}],q);
  assert.equal(check("首期设备预算数量是多少件？")?.text,"19 件");
  assert.equal(check("第二期设备预算数量是多少件？"),undefined);
  assert.equal(check("首期设备预算金额是多少？"),undefined);
});

test("由某人负责可以回答负责人问题，疑问句或未确定的安排不能当作事实",()=>{
  const q="巡查队由谁负责，需带什么？";
  const check=(text:string)=>compoundEvidence(q,[{...hit,text},{...hit,location:"段落 8",text:"巡查队需带雨伞。"}]);
  assert.equal(check("巡查队由林平负责。")?.answer.parts[0].quote,"巡查队由林平负责");
  assert.equal(check("巡查队由谁负责？"),null);
  assert.equal(check("巡查队由待定人员负责。"),null);
});

test("数值直取要求行列和单位均一致",()=>{
  const cell={...hit,table:{key:"仓库",column:"剩余数量"},text:"仓库的剩余数量为 34 箱"};
  assert.equal(numericCell("仓库剩余数量是多少箱？",cell)?.text,"34 箱");
  assert.equal(numericCell("仓库剩余数量是多少件？",cell),undefined);
  assert.equal(numericCell("总仓库剩余数量是多少箱？",cell),undefined);
});

test("金额回答只给单位时，限同一引文中的唯一明确金额",()=>{
  const parse=(quote:string)=>supportedAnswer(JSON.stringify({source:1,quote,answer:"元"}),[{...hit,text:quote}],"材料费");
  assert.equal(parse("材料费为250元")?.text,"250元");
  assert.equal(parse("材料费为250元或350元"),undefined);
  assert.equal(parse("材料费待定，设备费为200元"),undefined);
});
