// Run with node --conditions=react-server --import tsx scripts/evaluate-files.mts <fixtures>
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {attachmentPassages,type Passage} from "../src/lib/assistant-excerpts.ts";
import {taskPdfText} from "../src/lib/task-pdf-preview.ts";
import {localSearch} from "../src/lib/knowledge-local.ts";
import {searchTerms,rankSources,type Citation} from "../src/lib/knowledge.ts";

const batch=process.argv.includes("--batch");
const independent=process.argv.includes("--independent");
const names=batch ? ["出货复检.xlsx"] : independent ? ["巡展布置规范.pdf","青松论坛指南.docx","翠竹论坛指南.docx","入库登记表.xlsx"] : ["河口巡查指南.pdf","星湖观测手册.docx","云湖观测手册.docx","课程台账.xlsx"];
const files=await Promise.all(names.map(name=>readFile(join(process.argv[2],name))));
const cases:[string,number,string,RegExp][]=batch ? [
 ["九月第99批的质检员是谁？",0,"sheet2.xml · B100",/刘非/],
 ["十月第99批的质检员是谁？",0,"sheet3.xml · B100",/何山/],
 ["八月第41批件数是多少？",0,"sheet1.xml · C42",/123\s*件/],
 ["十一月第41批件数是多少？",0,"sheet4.xml · C42",/147\s*件/],
 ["十一月第100批的库区在哪里？",0,"sheet4.xml · D101",/东区400号库/],
 ...["一月第41批件数是多少？","七月第99批的质检员是谁？","十二月第100批的库区在哪里？","九月第101批件数是多少？","十月第41批运费是多少元？"].map((q):[string,number,string,RegExp]=>[q,-1,"",/^$/]),
] : independent ? [
 ["临时展柜钥匙归谁保管？",0,"第 3 页",/杜安/],
 ["玻璃展品包装需要哪些材料？",0,"第 11 页",/泡沫板.*防震膜/],
 ["撤展车辆从哪个门进？",0,"第 16 页",/南门/],
 ["青松论坛分会场在哪里？",1,"段落 32",/文渊厅/],
 ["翠竹论坛分会场在哪里？",2,"段落 32",/映月厅/],
 ["青松论坛注册费多少元？",1,"段落 134",/125\s*元/],
 ["翠竹论坛注册费多少元？",2,"段落 134",/178\s*元/],
 ["青松论坛发票谁开？",1,"段落 234",/王珂/],
 ["翠竹论坛发票谁开？",2,"段落 234",/叶青/],
 ["一月第15批的接收人是谁？",3,"sheet1.xml · B16",/李茗/],
 ["三月第72批存放地点在哪里？",3,"sheet3.xml · C73",/库房272室/],
 ["四月第80批有多少箱？",3,"sheet4.xml · D81",/89\s*箱/],
 ...["巡展门票多少钱？","青松论坛住宿费是多少元？","翠竹论坛交通补助多少元？","五月第80批有多少箱？"].map((q):[string,number,string,RegExp]=>[q,-1,"",/^$/]),
] : [
 ["巡查船从哪里出发？",0,"第 1 页",/白鹭码头/],
 ["岸线巡查得带什么装备？",0,"第 6 页",/雨靴.*手电筒.*记录本/],
 ["样品交接找谁？",0,"第 9 页",/唐宁/],
 ["巡查照片最晚什么时候归档？",0,"第 12 页",/周日晚上八点/],
 ["星湖观测队什么时候集合？",1,"段落 5",/周三上午九点/],
 ["云湖观测队什么时候集合？",2,"段落 5",/周五下午两点/],
 ["星湖观测要带什么？",1,"段落 87",/三脚架.*标尺.*手套/],
 ["云湖观测要带什么？",2,"段落 87",/防水袋.*罗盘.*反光背心/],
 ["星湖的设备谁负责验收？",1,"段落 153",/胡悦/],
 ["云湖的设备谁负责验收？",2,"段落 153",/方舟/],
 ["星湖每人交通补贴是多少元？",1,"段落 179",/65\s*元/],
 ["云湖每人交通补贴是多少元？",2,"段落 179",/95\s*元/],
 ["春季陶艺1班负责人是谁？",3,"sheet1.xml · B2",/张敏/],
 ["夏季摄影29班有多少人？",3,"sheet2.xml · C30",/16\s*人/],
 ["秋季木工60班的材料费是多少元？",3,"sheet3.xml · D61",/120\s*元/],
 ["秋季陶艺58班地点在哪？",3,"sheet3.xml · E59",/实训楼258室/],
 ...["星湖设备押金是多少？","云湖的志愿者平均年龄是多少岁？","巡查船的租金是多少元？","冬季木工60班材料费是多少？"].map((q):[string,number,string,RegExp]=>[q,-1,"",/^$/]),
];
for(const [q,want,location,re] of cases){
 const terms=searchTerms(q), rows:Citation[]=[];
 for(const [i,name] of names.entries()){
  const samples:Passage[]=[];
  const passages=await attachmentPassages(name,files[i],taskPdfText,terms,samples);
  for(const item of samples) if(!passages.some(p=>p.location===item.location)) passages.push(item);
  for(const p of passages)rows.push({...p,title:name,task:i+1,round:1,source:name});
 }
 const start=Date.now();
 const r=await localSearch(q,rows,rankSources(rows,terms),new AbortController().signal);
 const a=r.answer,hit=a&&r.hits[a.source-1];
 const match=(h?:Citation)=>!!h&&h.source===names[want]&&h.location===location;
 const ok=r.semantic&&(want<0?!a:!!a&&!!hit&&match(hit)&&hit.text.includes(a.quote)&&re.test(a.quote)&&re.test(a.text));
 console.log(JSON.stringify({q,want,location,top:match(r.hits[0]),found:r.hits.some(match),semantic:r.semantic,first:r.hits[0],a,ok,ms:Date.now()-start}));
 if(!ok)process.exitCode=1;
}
