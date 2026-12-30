import test from "node:test";
import assert from "node:assert/strict";
import { compareRevisions, revisionPassages, summarizeRevision } from "./knowledge-revision-analysis.ts";

const read=async (text:string)=>revisionPassages("note.md",Buffer.from(text),async()=>"");
test("按原文摘录，保留位置、否定词及末尾结论，排除重复并标记不完整正文",async()=>{
  const {blocks,partial}=await read("目录\n"+"普通说明文本\n".repeat(82)+"不允许超出预算 320 元。\n结论：保持原定计划。");
  assert.equal(partial,false);
  const summary=summarizeRevision(blocks);
  assert.ok(summary.every(s=>blocks.some(p=>p.text===s.text && p.location===s.location)));
  assert.equal(summary.filter(s=>s.text==="普通说明文本").length,1);
  assert.equal(summary.find(s=>s.text.includes("不允许"))?.locator?.value,"84");
  assert.equal((await read("报告\n".repeat(1201))).partial,true);
  assert.deepEqual(summarizeRevision([]),[]);
});

test("差异按段落对齐，支持插入、删除、修改和重复行", async()=>{
  const a=await read("旧页眉\n固定行\n材料费为 12 元\n重复\n重复\n结尾");
  const b=await read("固定行\n材料费为 13 元\n重复\n结尾\n新段落");
  const diff=compareRevisions(a.blocks,b.blocks);
  assert.deepEqual(diff.counts,{added:1,removed:2,modified:1});
  assert.equal(diff.changes[1].after?.location,"第 2 行");
  assert.equal(diff.changes[1].before?.text,"材料费为 12 元");
  assert.equal(compareRevisions(a.blocks,a.blocks).changes.length,0);
  const long=compareRevisions([],Array(90).fill(a.blocks[0]));
  assert.ok(long.more && long.changes.length===80 && long.counts.added===90);
});

test("PDF 页码和 OCR，工作表按行键和列名对齐", async()=>{
  const {blocks,partial}=await revisionPassages("a.pdf",Buffer.alloc(0),async(_,n,ocr)=>{
    assert.equal(n,32);ocr?.add(2);return "首页。\f第二页内容。\f";
  });
  assert.equal(partial,false);
  assert.equal(blocks[1].location,"第 2 页 · OCR");
  const cell={location:"sheet1.xml · B2",text:"甲的总数为 4",table:{key:"甲",column:"总数"}};
  const row={...cell,location:"sheet1.xml · B3",text:"甲的总数为 8"};
  const d=compareRevisions([cell],[row]);
  assert.equal(d.counts.modified,1);
  assert.equal(d.changes[0].after?.locator?.value,"sheet1.xml:B3");
});

test("摘要压缩重复编号的模板，保留不同测量值，差异仍按原行比较",async()=>{
  const parts=Array.from({length:30},(_,i)=>"记录编号 R"+i+"，已完成扫描。");
  const text=[...parts,"负载为 12 千克。","负载为 16 千克。","说明：只保留复核通过的记录。"].join("\n");
  const {blocks}=await read(text);
  const summary=summarizeRevision(blocks);
  assert.equal(summary.filter(s=>s.text.startsWith("记录编号")).length,1);
  assert.equal(summary.filter(s=>s.text.startsWith("负载")).length,2);
  assert.ok(summary.some(s=>s.text.includes("复核通过")));
  assert.equal(compareRevisions(blocks,(await read(text.replace("R21","R90"))).blocks).counts.modified,1);
});

test("中文时间和数字时间在同一页内均能优先于普通叙述",async()=>{
  for(const time of ["八点整","十一点半","九点一刻","下午两点三刻","08:45"]){
    const {blocks}=await revisionPassages("时间.pdf",Buffer.alloc(0),async()=>
      "使用前阅读说明。检查耗材库存。\f样品留存备查。工具请放回原处。\f按登记表核对件数。换班安排在"+time+"。\f注意防潮。\f");
    assert.ok(summarizeRevision(blocks).some(p=>p.text.includes(time)));
  }
});

test("表格摘要同等权重时兼顾不同的行和列，保持单元格原始定位",()=>{
  const rows=Array.from({length:10},(_,i)=>["采购","出售","库存"].map((column,j)=>({
    location:"sheet1.xml · "+"BCD"[j]+(i+2),
    text:"商品"+i+"的"+column+"为 "+(60+j+i)+" 件",
    table:{key:"商品"+i,column}
  }))).flat();
  const summary=summarizeRevision(rows);
  assert.equal(summary.length,5);
  const cells=summary.map(p=>p.location.split(" · ")[1]);
  assert.equal(new Set(cells.map(cell=>cell[0])).size,3);
  assert.equal(new Set(cells.map(cell=>cell.slice(1))).size,5);
  for(const p of summary) assert.equal(p.locator?.value,p.location.replace(" · ",":"));
});

test("版本摘要保留限制条款和同一行变动的多个字段",()=>{
  const rows=Array.from({length:12},(_,i)=>({
    location:"sheet1.xml · B"+(i+2),text:"材料"+i+"数量 "+i,table:{key:"材料"+i,column:"数量"}
  }));
  const latest=[rows[11],{...rows[11],location:"sheet1.xml · C13",text:"单价 20",table:{key:"材料11",column:"单价"}}];
  const result=summarizeRevision([...rows,latest[1]],latest.map(after=>({after})));
  assert.ok(latest.every(p=>result.some(x=>x.location===p.location)));
  const notes=Array.from({length:9},(_,i)=>({location:"段落 "+i,text:"请在文件中填写第"+i+"栏。"}));
  assert.ok(summarizeRevision([...notes,{location:"段落 10",text:"严禁转交。"}]).some(e=>e.text==="严禁转交。"));
});
