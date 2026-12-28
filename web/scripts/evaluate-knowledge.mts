import {localConfig, localSearch, similarity} from "../src/lib/knowledge-local.ts";
import {searchTerms, rankSources} from "../src/lib/knowledge.ts";
import * as practice from "./knowledge-fresh.mts";
import * as blind from "./knowledge-blind.mts";
import * as transfer from "./knowledge-transfer.mts";
import * as holdout from "./knowledge-holdout.mts";
import * as scope from "./knowledge-scope.mts";
const targeted=process.argv.includes("--scope");
const second=targeted || process.argv.includes("--holdout");
const independent=second || process.argv.includes("--transfer");
const {documents,cases}=targeted ? scope : second ? holdout : independent ? transfer : process.argv.includes("--blind") ? blind : practice;
const fresh=independent || process.argv.includes("--fresh") || process.argv.includes("--blind");
const extra=process.argv.includes("--extra");
const texts=fresh ? documents.flatMap(d=>d.lines) : extra ? [
"设备借用需由周敏签字，归还时请联系杜航。",
"本次培训地点为逸夫楼 406 教室。",
"实验室共有 17 台笔记本电脑，另有 9 台工作站。",
"培训报名于周四中午十二点关闭。",
"报销需要电子发票和出差审批单。",
"冷藏箱温度设为 4 摄氏度。",
"工位预约系统每周日凌晨维护。",
"每组只需派一人参加培训。"
] : [
 "这次模型评测共采集了 128 份有效样本。",
 "提交报告的最后期限为周五晚上八点。",
 "所有原始记录保存在共享盘的归档目录。",
 "本次评测的准确率为 92%，召回率为 86%。",
 "本周组会安排在周三下午三点，地点为明德楼 302 室。",
 "数据清洗由陈小雨负责，报告撰写由刘一凡负责。",
 "每位成员需提交一份 PDF 格式的评测报告。",
 "训练集包含 800 条记录，测试集包含 200 条记录。",
];
const rows=fresh ? documents.flatMap(d=>d.lines.map((text,i)=>({
 text,task:1,round:1,title:d.title,source:d.title,location:"第 "+(i+1)+" 行"
}))) : texts.map((text,i)=>({text,task:1,round:1,title:"模拟记录",source:"材料",location:"第 "+(i+1)+" 行"}));
const questions:[string,number,RegExp,RegExp?][]=fresh ? cases : extra ? [
 ["借仪器找谁签名？",1,/周敏/],
 ["机器用完了交还给谁？",1,/杜航/],
 ["培训去哪个教室？",2,/406/],
 ["工作站有几台？",3,/9/],
 ["最迟何时能报名？",4,/周四.*十二/],
 ["要报销差旅费得准备哪些材料？",5,/电子发票.*出差审批单/],
 ["冰箱要调到几度？",6,/4/],
 ["订座平台什么时候检修？",7,/周日/],
 ["培训要持续几个小时？",0,/^$/],
 ["借用设备的押金是多少？",0,/^$/],
 ["工作站的内存容量是多大？",0,/^$/],
 ["参加培训一共有多少个组？",0,/^$/],
] : [
 ["有效样本是多少？",1,/128/],
 ["正确率有多高？",4,/92%/],
 ["谁来处理脏数据？",6,/陈小雨/],
 ["组内开会去哪个房间？",5,/302/],
 ["报告最晚什么时候交？",2,/周五.*(八|8)/],
 ["文档要用什么文件格式上交？",7,/pdf/i],
 ["原始资料放在哪儿了？",3,/共享盘/],
 ["用来测试的数据有多少条？",8,/200/],
 ["课题组的经费预算是多少？",0,/^$/],
 ["明天会下雨吗？",0,/^$/],
 ["报告要求写多少页？",0,/^$/],
 ["模型的精确率是多少？",0,/^$/],
 ["谁执笔写报告？",6,/刘一凡/],
 ["组会几点开始？",5,/三点|3点/],
 ["模型找全了多少，召回率呢？",4,/86%/],
 ["用来训练的数据量有多大？",8,/800/],
 ["评测报告的文件大小限制是多少？",0,/^$/],
 ["测试集有多少个类别？",0,/^$/],
];
const config=localConfig(process.env);
if (!config) throw Error("请配置本地知识库模型和端口");
const res=await fetch(config.base+"embed",{method:"POST",redirect:"error",
 headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(30000),
 body:JSON.stringify({model:config.embed,input:[...texts,...questions.map(q=>q[0])]})});
if(!res.ok) throw Error("向量模型不可用");
const {embeddings:e}=await res.json();
for(const [i,[q,want,pattern,proof=pattern]] of questions.entries()){
 const scores=texts.map((_,j)=>[j+1,+similarity(e[texts.length+i],e[j]).toFixed(3)]).sort((a,b)=>b[1]-a[1]);
 const exact=rankSources(rows,searchTerms(q));
 const start=Date.now();
 const r=await localSearch(q,rows,exact,new AbortController().signal);
 const source=r.answer&&r.hits[r.answer.source-1];
 const ok=r.semantic && (want ? !!source && source.text===texts[want-1] &&
   pattern.test(r.answer!.text) && source.source===rows[want-1].source && source.location===rows[want-1].location &&
   source.text.includes(r.answer!.quote) && proof.test(r.answer!.quote) : !r.answer);
 if (!ok || (want && scores[0][0]!==want)) process.exitCode=1;
 console.log(JSON.stringify({q,want,top:scores.slice(0,2),cited:source?.source,line:source?.location,keyword:exact.length,hits:r.hits.map(v=>texts.indexOf(v.text)+1),semantic:r.semantic,answer:r.answer?.text,quote:r.answer?.quote,ok,ms:Date.now()-start}));
}
