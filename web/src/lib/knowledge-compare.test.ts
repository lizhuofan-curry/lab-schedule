import test from "node:test";
import assert from "node:assert/strict";
import { compareDocuments } from "./knowledge-compare.ts";

function compare(q:string,...texts:string[]){
  const docs=texts.map((_,i)=>({id:String(i),title:"同名文件.md"}));
  const rows=texts.map((text,i)=>({file:docs[i].id,title:docs[i].title,source:"个人文档",task:null,round:null,text,location:"第 1 行"}));
  return compareDocuments(q,docs,rows,new AbortController().signal);
}

test("同名文档按 ID 对齐，按问题顺序对照多项引文",async()=>{
  const {hits,comparison:c}=await compare("请对比这两份文档的负责人和材料费","材料费为12元。负责人为小林","负责人为小林，材料费为16元");
  assert.deepEqual(c.fields,["负责人","材料费"]);
  assert.match(c.notes[0],/一致/);
  assert.match(c.notes[1],/相差 4元/);
  for(const d of c.documents) for(const cell of d.cells) for(const {source,quote} of cell.values){
    assert.equal(hits[source-1].file,d.id);
    assert.ok(hits[source-1].text.includes(quote));
  }
});

test("指定对象、缺项、同文档冲突与不同单位不能直接相加",async()=>{
  for(const other of ["乙班材料费为15元","甲班材料费待定","甲班材料费为15元。甲班材料费为16元","甲班材料费为1万元",""]){
    const {comparison:c}=await compare("甲班材料费合计多少","甲班材料费为7元",other);
    assert.doesNotMatch(c.notes.join(""),/合计|相差|一致/);
  }
});

test("金额按小数精确合计，比率比较用百分点",async()=>{
  const {comparison:c}=await compare("汇总材料费合计","材料费为0.1元","材料费为0.2元","材料费为1元");
  assert.match(c.notes.join(""),/合计 1.3元/);
  const rate=await compare("对比准确率","准确率为80%","准确率为82.5%");
  assert.match(rate.comparison.notes[0],/2.5 个百分点/);
});

test("不支持的字段回退逐份原文，不代填其他文档",async()=>{
  const {hits,comparison:c}=await compare("花卉","花卉有三种","其他记录");
  assert.deepEqual(c.fields,[]);
  assert.equal(hits.length,1);
  assert.equal(hits[0].file,"0");
});

test("文档数量可省略，成员组别和班级数字必须保留",async()=>{
  const rows=["一组准确率为81%。二组准确率为92%","二组准确率为72%"];
  const missing=await compare("对比三组准确率",...rows);
  assert.equal(missing.hits.length,0);
  const found=await compare("比较两份公告的二组准确率",...rows);
  assert.match(found.comparison.notes[0],/相差 20 个百分点/);
  const absent=await compare("对比四班的名额","六班名额为10人","一班名额为8人");
  assert.equal(absent.hits.length,0);
});

import { followup } from "./knowledge-followup.ts";
test("追问按已选顺序，缺上下文或顺序不明不猜测",()=>{
  const ids=["b","a"], topic={query:"对比甲组预算",fields:["预算"],subject:"甲组"};
  const second=followup("第二份呢？",ids,topic);
  assert.equal(second.focus,1);
  assert.equal(second.query,"甲组 预算");
  assert.equal(followup("它的设备费呢",ids,second).query,"甲组设备费");
  assert.ok(followup("第三份呢",ids,topic).error);
  assert.ok(followup("扣除设备费",ids).error);
  assert.equal(followup("负责人是谁",ids,topic).query,"负责人是谁");
});

test("差价与扣减核对每份文档的证据，冲突或缺项不计算",async()=>{
  const docs=["预算为0.5万元。设备费为200元","预算为8000元。设备费为1200元"];
  const why=followup("为什么第二个贵这么多？",docs,{query:"对比预算"});
  assert.match((await compare(why.query,...docs)).comparison.notes.join(""),/多1000元/);
  const cut=followup("那把设备费去掉呢？",docs,why).query;
  const {comparison,hits}=await compare(cut,...docs);
  assert.match(comparison.notes[0],/相差 2000元/);
  const total=followup("那合计多少？",docs,{query:cut});
  assert.match((await compare(total.query,...docs)).comparison.notes[0],/合计 11600元/);
  assert.equal(followup("第二组预算",docs,why).query,"第二组预算");
  for(const d of comparison.documents) for(const c of d.cells) for(const v of c.values){
    assert.equal(hits[v.source-1].file,d.id);
    assert.ok(hits[v.source-1].text.includes(v.quote));
  }
  for(const bad of ["预算为8000元","预算为100元。设备费为200元",docs[1]+"。设备费为240元","设备费预算为200元。设备费为100元"]){
    assert.match((await compare(cut,docs[0],bad)).comparison.notes[0],/未扣减/);
  }
  assert.match((await compare("对比预算换算成元",...docs)).comparison.notes[0],/相差 3000元/);
});
