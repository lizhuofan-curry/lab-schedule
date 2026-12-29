import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { knowledgeChunks, locatorForLocation, rankSources } from "./knowledge.ts";
import { indexedVectors } from "./knowledge-index.ts";
import { knowledgePassages } from "./assistant-excerpts.ts";
import { localSearch } from "./knowledge-local.ts";

const row={task:1,round:1,title:"文档",source:"正文",location:"第 1 行",text:"甲班的秋季材料费为 20 元"};

test("长文按句切分，超长句保留交叠、位置及完整字符",()=>{
  const input="文".repeat(180)+"。"+"甲".repeat(279)+"😀"+"乙".repeat(300);
  const chunks=[...knowledgeChunks("段落 1",input)];
  assert.equal(chunks[0].text,input.slice(0,181));
  assert.ok(chunks.every(c=>c.text.length<=280 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(c.text)));
  assert.ok(chunks[2].text.includes("😀"));
  assert.ok(chunks[2].location.includes("字符"));
  assert.ok(chunks[2].text.startsWith(chunks[1].text.slice(-40)));
});

test("引用位置转换为安全的 PDF、Word、Excel 和文本定位信息",()=>{
  assert.deepEqual(locatorForLocation("第 8 页 · OCR"),{kind:"pdf-page",value:"8",label:"PDF 第 8 页"});
  assert.deepEqual(locatorForLocation("段落 12"),{kind:"docx-paragraph",value:"12",label:"Word 第 12 段"});
  assert.deepEqual(locatorForLocation("sheet2.xml · C7"),{kind:"xlsx-cell",value:"sheet2.xml:C7",label:"Excel sheet2.xml C7"});
  assert.deepEqual(locatorForLocation("第 3 行"),{kind:"text-line",value:"3",label:"第 3 行"});
});

test("关键词路径保留 OCR 页码与表头行键",async()=>{
  const passages=await knowledgePassages("签到.pdf",Buffer.alloc(0),async(_,limit,pages)=>{
    assert.equal(limit,32);
    pages?.add(2);
    return "封面\f科技馆南厅";
  },["科技馆"]);
  assert.equal(passages[0].location,"第 2 页 · OCR");
  const cells=[{...row,table:{key:"甲班",column:"秋季材料费"}}];
  assert.deepEqual(rankSources(cells,["秋季甲班材料费"]),cells);
  assert.deepEqual(rankSources(cells,["秋季乙班材料费"]),[]);
});

test("向量跨查询复用，成员、模型、内容变化分别失效，不持久化明文",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"kb-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const batches:string[][]=[];
  const embed=async(input:string[])=>{batches.push(input);return input.map(s=>[1,s.length]);};
  const run=(actor:string,model="a",body="私有原文")=>indexedVectors("新问题",[body,body],model,embed,actor,dir);
  assert.deepEqual(await run("1"),await run("1"));
  await run("2");await run("2","b");await run("2","b","新原文");await run("");
  assert.deepEqual(batches.map(b=>b.length),[2,1,2,2,2,3]);
  const bytes=readFileSync(join(dir,"vectors.sqlite"));
  for(const text of ["私有原文","新原文","新问题"]) assert.equal(bytes.includes(text),false);
});

test("语义同分时优先精确命中，并让第 65 条命中进入候选",async t=>{
  const env={KNOWLEDGE_OLLAMA_PORT:"1234",KNOWLEDGE_EMBED_MODEL:"embed",KNOWLEDGE_CHAT_MODEL:"chat"};
  for(const [key,value] of Object.entries(env)){
    const old=process.env[key];
    t.after(()=>{if(old===undefined) delete process.env[key];else process.env[key]=old;});
    process.env[key]=value;
  }
  t.mock.method(globalThis,"fetch",async(_url:string,init:RequestInit)=>{
    const {input}=JSON.parse(String(init.body));
    return Response.json({details:{family:"test"},embeddings:input?.map(()=>[1,0]),response:"{}"});
  });
  const rows=Array.from({length:64},(_,i)=>({...row,location:String(i),text:"其他资料"}));
  const r=await localSearch("材料费",[...rows,row],[row],new AbortController().signal);
  assert.equal(r.semantic,true);
  assert.deepEqual(r.hits[0],row);
});

test("索引不可用时直接计算，缓存维度不一致时不混用旧向量",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"kb-compat-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const embed=async(input:string[])=>input.map(()=>[1,2]);
  const run=(path:string)=>indexedVectors("问题",["文档"],"model",embed,"scope",path);
  await indexedVectors("问题",["文档"],"model",async input=>input.map(()=>[1]),"scope",dir);
  assert.deepEqual(await run(dir),[[1,2],[1,2]]);
  assert.deepEqual(await run(join(dir,"vectors.sqlite")),[[1,2],[1,2]]);
});

test("增量索引只补新段落，同名模型维度改变后下一轮直接复用",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"kb-inc-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const batches:string[][]=[];
  let size=2;
  const run=(texts:string[])=>indexedVectors("问",texts,"m",async xs=>{
    batches.push([...xs]);
    return xs.map(()=>Array(size).fill(1));
  },"user",dir);
  await run(["甲","甲","乙"]);
  await run(["甲","丙"]);
  size=3;
  await run(["甲","丙"]);
  await run(["甲","丙"]);
  assert.deepEqual(batches,[["问","甲","乙"],["问","丙"],["问"],["甲","丙"],["问"]]);
});

test("具体问句优先同一文件内唯一匹配的正文，标题和其他文件不能替代引文", async t => {
  const env = {KNOWLEDGE_OLLAMA_PORT:"1234",KNOWLEDGE_EMBED_MODEL:"embed",KNOWLEDGE_CHAT_MODEL:"chat"};
  const previous = process.env;
  process.env = {...previous,...env};
  t.after(() => { process.env = previous; });
  const title = {...row, file:"a", text:"入场须知"};
  const body = {...title, location:"第 2 行", text:"进场需要携带蓝色通行证。"};
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit) => {
    const {input}=JSON.parse(String(init.body));
    return Response.json({details:{family:"test"}, embeddings:input?.map((v:string) =>
      v===body.text ? [0.7,0.7] : [1,0]), response:JSON.stringify({source:1,quote:body.text,answer:"蓝色通行证"})});
  });
  const ask = (rows:typeof title[]) => localSearch("进场需要携带什么？",rows,[],new AbortController().signal);
  const result = await ask([title,body]);
  assert.equal(result.hits[0].location,body.location);
  assert.equal(result.answer?.text,"蓝色通行证");
  const other = await ask([title,{...body,file:"b"}]);
  assert.equal(other.hits[0].text,title.text);
  assert.equal(other.answer,undefined);
});
