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
