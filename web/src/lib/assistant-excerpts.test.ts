import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { attachmentPassages, addedLines, attachmentChanges } from "./assistant-excerpts.ts";

const pdf = async () => "page1\f\fpage3\f";
const archive = (parts:Record<string,string>) => {
  const zip = new JSZip();
  for (const [path,text] of Object.entries(parts)) zip.file(path,text);
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
};

test("按物理行和 PDF 页码摘录，空内容和文件名不作为证据",async()=>{
  assert.deepEqual(await attachmentPassages("通过验收.txt",Buffer.from("\n"),pdf),[]);
  assert.deepEqual(await attachmentPassages("review.md",Buffer.from("\nprint(123)\n"),pdf),
    [{location:"第 2 行",text:"print(123)"}]);
  assert.deepEqual(await attachmentPassages("report.pdf",Buffer.from(""),pdf),
    [{location:"第 1 页",text:"page1"},{location:"第 3 页",text:"page3"}]);
  assert.deepEqual(await attachmentPassages("report.pdf",Buffer.from(""),async()=>""),[]);
  assert.equal(addedLines("a\nb","a\na\nb\n新内容"),"第 2 行 · a\n第 4 行 · 新内容");
});
test("Office 仅解析正文、共享字符串和单元格值，无外链、宏或公式执行",async()=>{
  const doc = await archive({"word/document.xml":
    "<w:document><w:p/><w:p><w:r><w:t>正文&amp;</w:t><w:t>材料</w:t></w:r></w:p></w:document>"});
  assert.deepEqual(await attachmentPassages("a.docx",doc,pdf),[{location:"段落 2",text:"正文&材料"}]);
  const book = await archive({
    "xl/sharedStrings.xml":"<sst><si><t>数量</t></si></sst>",
    "xl/worksheets/sheet2.xml":'<sheet><c r="B1" t="s"><v>0</v></c><c r="B2"><f>10*2</f><v>20</v></c></sheet>',
  });
  assert.deepEqual(await attachmentPassages("a.xlsx",book,pdf),[
    {location:"sheet2.xml · B1",text:"数量"},{location:"sheet2.xml · B2",text:"20"}]);
  for (const xml of ["<!DOCTYPE doc><doc/>","<doc>","<p>"+"x".repeat(4194304)+"</p>"]) {
    const bad = await archive({"word/document.xml":xml});
    await assert.rejects(attachmentPassages("a.docx",bad,pdf));
  }
});

test("附件按内容比对，改名重传不算新内容，同名替换能识别",()=>{
  const files = [{id:"1",name:"原始表.xlsx",sha:"a"},{id:"2",name:"新版表.xlsx",sha:"a"},
    {id:"3",name:"原始表.xlsx",sha:"b"}];
  assert.match(attachmentChanges(files,["1"],["2"]),/内容相同/);
  assert.match(attachmentChanges(files,["1"],["3"]),/同名文件内容有变化/);
  assert.match(attachmentChanges(files,["1"],["4"]),/不可用/);
});

test("知识库先匹配再截取，能定位第 12 行以后的文字和长页末尾",async()=>{
  const data = Buffer.from("不相关\n".repeat(30)+"样本量 24");
  const lines = await attachmentPassages("附件.md",data,pdf,["样本量"]);
  assert.deepEqual(lines,[{location:"第 31 行",text:"样本量 24"}]);
  const page = await attachmentPassages("报告.pdf",data,async()=>"首页\f"+"正文".repeat(400)+"样本量 24",["样本量"]);
  assert.equal(page[0].location,"第 2 页");
  assert.match(page[0].text,/样本量 24/);
});

test("语义候选保留后段正文与较晚页码，普通摘录仍保持原范围",async()=>{
  const pages=async()=>("封面\f".repeat(10)+"例会安排。\n本周集合地点为中庭。");
  const samples:{location:string;text:string}[]=[];
  await attachmentPassages("记录.pdf",Buffer.alloc(0),pages,["集合地点在哪里"],samples);
  assert.deepEqual(samples[0],{location:"第 11 页",text:"本周集合地点为中庭。"});
  assert.equal((await attachmentPassages("记录.pdf",Buffer.alloc(0),pages)).length,8);
  const doc=await archive({"word/document.xml":"<document>"+"<p><t>日常登记</t></p>".repeat(120)+"<p><t>物资复核人</t></p></document>"});
  samples.length=0;
  await attachmentPassages("记录.docx",doc,pdf,["物资复核人是谁"],samples);
  assert.equal(samples.length,12);
  assert.equal(samples[0].location,"段落 121");
});

test("表格单元格绑定同一行的键和同一列的单位，空行名不能沿用上一行",async()=>{
  const book=await archive({"xl/worksheets/sheet1.xml":'<sheet><c r="A1"><v>场地</v></c><c r="B1"><v>面积（平方米）</v></c><c r="A2"><v>天台</v></c><c r="B2"><v>64</v></c><c r="B3"><v>20</v></c></sheet>'});
  const samples:{location:string;text:string}[]=[];
  await attachmentPassages("记录.xlsx",book,pdf,["天台面积"],samples);
  assert.equal(samples[0].location,"sheet1.xml · B2");
  assert.equal(samples[0].text,"天台的面积为 64 平方米");
  assert.equal(samples.find(p=>p.location.endsWith("B3"))?.text,"20");
});

test("仅语义检索启用 OCR 标识，并保留物理页码",async()=>{
  const scan=async (_:Buffer,limit?:number,set?:Set<number>)=>{
    set?.add(2);
    return "首页\f"+(set ? "复核人李宁" : "");
  };
  const samples:{location:string;text:string}[]=[];
  await attachmentPassages("文档.pdf",Buffer.alloc(0),scan,["复核人"],samples);
  assert.equal(samples[0].location,"第 2 页 · OCR");
  assert.equal((await attachmentPassages("文档.pdf",Buffer.alloc(0),scan)).length,1);
});

test("双层表头与跨行分类绑定实际值，超大合并区域拒绝展开",async()=>{
  const book=(range:string)=>archive({"xl/worksheets/sheet1.xml":`<sheet>
    <c r="A1"><v>部门</v></c><c r="B1"><v>项目</v></c><c r="C1"><v>上期</v></c>
    <c r="C2"><v>预算（元）</v></c><c r="D2"><v>支出（元）</v></c>
    <c r="A3"><v>物流</v></c><c r="B4"><v>快递</v></c><c r="D4"><v>72</v></c>
    <mergeCell ref="C1:D1"/><mergeCell ref="${range}"/></sheet>`});
  const samples:{location:string;text:string}[]=[];
  await attachmentPassages("资料.xlsx",await book("A3:A4"),pdf,["物流快递上期支出"],samples);
  assert.equal(samples[0].text,"物流快递的上期支出为 72 元");
  assert.equal(samples[0].location,"sheet1.xml · D4");
  await assert.rejects(attachmentPassages("资料.xlsx",await book("A3:XFD900000"),pdf,["支出"],[]),/oversized merge/);
});

test("定位可越过前十二条并完整读取长段和第二张表",async()=>{
  const long="段".repeat(600)+"终点";
  const paragraphs=Array.from({length:25},(_,i)=>"<p><t>"+(i===24?long:i)+"</t></p>");
  const word=await archive({"word/document.xml":"<doc>"+paragraphs.join("")+"</doc>"});
  assert.equal((await attachmentPassages("a.docx",word,pdf,undefined,[],"段落 25"))[0].text,long);
  const sheet="<s>"+Array.from({length:28},(_,i)=>'<c r="A'+(i+1)+'"><v>'+i+'</v></c>').join("")+"</s>";
  const excel=await archive({"xl/worksheets/sheet1.xml":sheet,"xl/worksheets/sheet2.xml":sheet});
  assert.equal((await attachmentPassages("a.xlsx",excel,pdf,undefined,[],"sheet2.xml · A28"))[0].text,"27");
});
