import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceTask, taskItems } from "./assistant-task-chat.ts";
import { clients } from "./ai-connect-clients.ts";
import { connectionCard } from "./ai-connect-help.ts";
import { isAssistantCard } from "./assistant-card-types.ts";
import type { CreateTaskPayload } from "./assistant-task-draft.ts";

const self = {id:1, name:"甲方"};
const members = [self,{id:2,name:"小林"},{id:3,name:"小林"},{id:4,name:"小陈"}];
const directory = {today:"2026-12-28", self, members, groups:[
  {id:1,name:"视觉组",members:[self,members[3]]}, {id:2,name:"算法组",members:[members[1]]},
]};
const ask = (question:string,old?:CreateTaskPayload,attachment?:string) =>
  advanceTask(question,directory,old,attachment ? {id:attachment,name:attachment+".txt"} : undefined,
    Date.parse("2026-12-28T10:00:00+08:00"));

test("逐轮补齐、日期跨年、重名消歧、修改时分且不重复分配",()=>{
  const initial = ask("帮我给视觉组布置个任务，每人交一份模型评测报告，附上原始统计表。").payload;
  assert.equal(initial.title,"模型评测报告");
  assert.equal(initial.chat?.incomplete,true);
  const extra = ask("1 月 8 日下午六点。再加上小林。",initial);
  assert.equal(extra.payload.deadlineDate,"2027-01-08");
  assert.equal(extra.payload.deadlineTime,"18:00");
  assert.equal(extra.payload.chat?.incomplete,true);
  assert.deepEqual(extra.followUps,["执行人改为视觉组、小林#2","执行人改为视觉组、小林#3"]);
  const chosen = ask(extra.followUps![0],extra.payload).payload;
  const amended = ask("改到晚上八点，其他不变。",chosen).payload;
  assert.equal(amended.deadlineTime,"20:00");
  assert.equal(amended.chat?.incomplete,false);
  assert.deepEqual(amended.targetSnapshot?.map(m=>m.id),[1,2,4]);
  assert.equal(amended.description,initial.description);
  assert.equal(ask("再加上小陈",amended).payload.targetSnapshot?.length,3);
  assert.equal(initial.deadlineDate,null);
});

test("按项添加、切换、修改 README、移除附件、删除，原草稿不变",()=>{
  const original = ask("给视觉组布置一个任务，下周五前提交模型评测报告。").payload;
  const withFile = ask("添加任务附件",original,"first").payload;
  let p = ask("再加个任务：整理代码",withFile).payload;
  assert.equal(p.selected,1);
  assert.equal(taskItems(p)[1].attachments,undefined);
  p = ask("添加任务附件",p,"second").payload;
  p = ask("README 补充：请附测试步骤",p).payload;
  p = ask("把README中的测试步骤改为运行说明",p).payload;
  p = ask("把 README 改成清单",p).payload;
  assert.match(taskItems(p)[1].description,/- \[ \] 整理代码\n- \[ \] 请附运行说明/);
  assert.equal(p.description,original.description);
  p = ask("删除README第二条",p).payload;
  assert.doesNotMatch(taskItems(p)[1].description,/运行说明/);
  p = ask("给第一项补个附件",p).payload;
  assert.equal(p.selected,0);
  p = ask("添加任务附件",p,"third").payload;
  p = ask("移除附件 1",p).payload;
  p = ask("删掉第二个任务",p).payload;
  assert.equal(p.others,undefined);
  assert.deepEqual(p.attachments?.map(f=>f.id),["third"]);
  assert.equal(withFile.attachments?.[0].name,"first.txt");
  assert.throws(()=>ask("删除第一项",p),/取消/);
  assert.throws(()=>ask("删掉第3个任务",p),/序号/);
  assert.throws(()=>ask("确认发布",p),/没有执行/);
  assert.throws(()=>ask("直接发吧",p),/没有执行/);
});

test("开始和结束时间、在标题和 Markdown 中包含日期、非法时间和缺项",()=>{
  const p = ask("给本人发布任务「明天算法组」，明天上午九点开始，下周五 18:30 截止").payload;
  assert.equal(p.startsAt,"2026-12-29T09:00:00+08:00");
  assert.equal(p.deadlineDate,"2027-01-08");
  assert.equal(p.deadlineTime,"18:30");
  assert.deepEqual(p.directIds,[1]);
  const next = ask("README：# 结果\n\n请在明天提交 **代码**",p).payload;
  assert.equal(next.description,"# 结果\n\n请在明天提交 **代码**");
  assert.equal(next.deadlineDate,p.deadlineDate);
  assert.equal(ask("后天上午九点开始，明天截止",p).payload.chat?.incomplete,true);
  assert.throws(()=>ask("下周五25:00截止",p));
  assert.throws(()=>ask("2027年2月29日截止",p));
  assert.equal(ask("不设截止时间",p).payload.deadlineDate,null);
  assert.equal(ask("立即开始",p).payload.startsAt,undefined);
  const verbatim = "## 今日安排\n\n- 更新 README 文件。\n- 说明数据来源。";
  assert.equal(ask("把 README 改为 "+verbatim,p).payload.description,verbatim);
  assert.equal(ask("给小陈发个任务，明天提交汇报").payload.targetSnapshot?.[0].id,4);
  const separate = ask("布置任务：提交报告").payload;
  assert.equal(separate.chat?.incomplete,true);
  assert.equal(ask("小陈，明天截止",separate).payload.chat?.incomplete,false);
});

test("客户端指南逐项提供配置、授权、验证、排错，关闭和试用环境都有明确说明",()=>{
  for(const name of clients) {
    const card = connectionCard(name+" 怎么接入",true,false);
    assert.ok(isAssistantCard(card));
    assert.equal(card.selected,name);
    const guide = card.options.find(v=>v.name===name)!;
    assert.ok([guide.auth,guide.setup,guide.verify,guide.problem].every(Boolean));
  }
  assert.match(connectionCard("DeepSeek",false,false).subtitle,/未开放/);
  assert.match(connectionCard("Kimi",true,true).subtitle,/模拟账号/);
});
