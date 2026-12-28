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

const roster = {...directory, members:[...members,{id:5,name:"林嘉鹏"},{id:6,name:"林嘉文"}]};
test("只给出最接近的成员，口头选人不等于发布，继续追问任务名",()=>{
  const reply = advanceTask("布置任务给林嘉棚",roster);
  assert.match(reply.lead!,/你指的是「林嘉鹏」吗/);
  assert.deepEqual(reply.followUps,["选林嘉鹏","不是"]);
  assert.deepEqual(reply.payload.directIds,[]);
  assert.equal(reply.payload.chat?.incomplete,true);
  for (const answer of ["是", "是的", "对", "就是他", reply.followUps![0]]) {
    const result = advanceTask(answer,roster,reply.payload);
    assert.deepEqual(result.payload.directIds,[5]);
    assert.equal(result.payload.title,"");
    assert.match(result.text,/任务名称/);
    assert.equal(result.payload.chat?.incomplete,true);
    assert.equal(result.payload.chat?.memberCheck,undefined);
  }
  assert.throws(()=>advanceTask("确认发布",roster,reply.payload),/没有执行/);
});

test("漏字、错序、同音和多处同音只推荐，明确编号和无关联输入不猜",()=>{
  for (const typo of ["林鹏","林鹏嘉","林嘉朋","林家朋","林嘉嘉鹏","林佳鹏"]) {
    const reply = advanceTask("给"+typo+"布置任务「汇报」，不设截止时间",roster);
    assert.match(reply.lead!,/林嘉鹏/,typo);
    assert.equal(reply.payload.chat?.incomplete,true);
  }
  for (const raw of ["林嘉鹏#99","天空","林","大家","视觉二组"]) {
    const reply = advanceTask("布置任务给"+raw,roster);
    assert.equal(reply.lead,undefined);
    assert.deepEqual(reply.payload.directIds,[]);
  }
  assert.deepEqual(advanceTask("布置任务给林嘉文",roster).payload.directIds,[6]);
  assert.deepEqual(advanceTask("布置任务给视觉组",roster).payload.groupIds,[1]);
});

test("重名或同分时不接受笼统肯定，拒绝推荐保留同行人、README 和附件",()=>{
  const q = advanceTask("给视觉组和小霖布置任务「提交周报」，不设截止时间",roster);
  assert.match(q.lead!,/小林#2.*算法组.*小林#3/);
  assert.deepEqual(advanceTask("是的",roster,q.payload).payload.directIds,[]);
  const selected = advanceTask(q.followUps![1],roster,q.payload);
  assert.deepEqual(selected.payload.directIds,[3]);
  assert.deepEqual(selected.payload.groupIds,[1]);
  const f = advanceTask("添加任务附件",roster,q.payload,{id:"a",name:"note.md"});
  const declined = advanceTask("都不是",roster,f.payload);
  assert.deepEqual(declined.followUps,[]);
  assert.equal(declined.payload.chat?.incomplete,true);
  const corrected = advanceTask("林嘉文",roster,declined.payload).payload;
  assert.deepEqual(corrected.groupIds,[1]);
  assert.deepEqual(corrected.directIds,[6]);
  assert.equal(corrected.chat?.incomplete,false);
  assert.deepEqual(corrected.attachments,f.payload.attachments);
  assert.equal(corrected.description,q.payload.description);
  const tied = advanceTask("布置任务给林嘉东",roster);
  assert.deepEqual(tied.followUps,["选林嘉鹏","选林嘉文","都不是"]);
  assert.deepEqual(advanceTask("对",roster,tied.payload).payload.directIds,[]);
});

test("仅替换当前项的错名，选择时重新检查原成员身份",()=>{
  const original = advanceTask("给小陈布置任务「实验」，不设截止时间",roster);
  const extra = advanceTask("再加一个任务：给林嘉棚布置任务「核对」",roster,original.payload);
  assert.throws(()=>advanceTask("是", {...roster,members:[...members,{id:7,name:"林嘉鹏"}]},extra.payload),/已变化/);
  const fixed = advanceTask("是",roster,extra.payload);
  assert.deepEqual(taskItems(fixed.payload).map(t=>t.directIds),[[4],[5]]);
  assert.equal(fixed.payload.others?.[0].title,"核对");
});

test("先写任务再补人名，否认后能改名或再核对，不把姓名写进标题",()=>{
  const draft = advanceTask("布置任务「整理报告」，不设截止时间", roster);
  const first = advanceTask("林嘉棚", roster, draft.payload);
  assert.match(first.lead!, /林嘉鹏/);
  const retry = advanceTask("不是，是林嘉雯", roster, first.payload);
  assert.match(retry.lead!, /林嘉文/);
  const selected = advanceTask("是，林嘉文", roster, retry.payload);
  assert.deepEqual(selected.payload.directIds, [6]);
  assert.equal(selected.payload.title, "整理报告");
  assert.equal(selected.payload.chat?.incomplete, false);
  const disabled = advanceTask("补充要求：数据表", directory, first.payload);
  assert.doesNotMatch(JSON.stringify(disabled), /林嘉鹏/);
  assert.equal(disabled.payload.chat?.incomplete, true);
  assert.deepEqual(advanceTask("给小陈", roster, first.payload).payload.directIds, [4]);
});

const teamDirectory = {...roster, groups:[
  ...directory.groups, {id:3,name:"模型组",members:[self,roster.members[4]]},
]};
test("通过错名找组，核对姓名后仍选择整个小组，保留原任务和附件",()=>{
  const old = ask("",ask("给小陈布置任务「汇报」，不设截止时间，要求：提交图表").payload,"file").payload;
  for (const q of ["选择林嘉棚所在的小组","我的意思是执行人位林嘉棚所在的小组","我是说，执行人是林嘉棚所属项目组"]) {
    const pending = advanceTask(q,teamDirectory,old);
    assert.match(pending.lead!,/林嘉鹏.*所在的小组/);
    assert.equal(pending.payload.chat?.incomplete,true);
    assert.deepEqual(pending.payload.directIds,[]);
    const next = advanceTask("是的",teamDirectory,pending.payload).payload;
    assert.deepEqual(next.groupIds,[3]);
    assert.deepEqual(next.directIds,[]);
    assert.deepEqual(next.targetSnapshot?.map(m=>m.id),[1,5]);
    assert.equal(next.description,old.description);
    assert.equal(next.title,old.title);
    assert.deepEqual(next.attachments,old.attachments);
  }
});
test("选组不写入任务标题或要求，旧草稿纠正后继续补标题",()=>{
  const q="选择林嘉棚所在的小组";
  const first=advanceTask(q,teamDirectory);
  assert.equal(first.payload.title,"");
  assert.equal(first.payload.description,"");
  const legacy=ask("不设截止时间").payload;
  legacy.title=legacy.chat!.requirements=q;
  const repaired=advanceTask("我的意思是执行人位林嘉棚所在的小组",teamDirectory,legacy);
  const next=advanceTask("选林嘉鹏",teamDirectory,repaired.payload);
  assert.equal(next.payload.description,"");
  assert.match(next.text,/任务名称/);
  assert.deepEqual(next.payload.groupIds,[3]);
  assert.equal(ask("README："+q,legacy).payload.description,q);
});
test("成员重名、多组与无组都不能猜测执行人",()=>{
  const multi={...teamDirectory,groups:[...teamDirectory.groups,{id:4,name:"实验组",members:[roster.members[4]]}]};
  const choices=advanceTask("给林嘉鹏所在的小组布置任务「汇报」，不设截止时间",multi);
  assert.match(choices.text,/模型组.*实验组/);
  assert.equal(choices.payload.chat?.incomplete,true);
  assert.deepEqual(choices.payload.directIds,[]);
  assert.deepEqual(advanceTask(choices.followUps![1],multi,choices.payload).payload.groupIds,[4]);
  assert.deepEqual(advanceTask("选实验组",multi,choices.payload).payload.groupIds,[4]);
  const same=ask("选择小林所在的小组");
  assert.deepEqual(ask("选小林#2",same.payload).payload.groupIds,[2]);
  assert.match(ask("选小林#3",same.payload).text,/没有可指派的小组/);
  assert.deepEqual(ask("给我所在的组布置任务「汇报」").payload.groupIds,[1]);
});

test("按当前任务理解人称和相对截止日期，保留正文与时刻",()=>{
  const first=ask("给小陈布置任务「汇报」，明天18:30截止").payload;
  const group=ask("还是给他所在的组吧，其他不变",first).payload;
  assert.deepEqual(group.groupIds,[1]);
  const shifted=ask("再推迟两天，其他不变",group).payload;
  assert.equal(shifted.deadlineDate,"2026-12-31");
  assert.equal(shifted.deadlineTime,"18:30");
  assert.equal(shifted.description,first.description);
  assert.deepEqual(ask("只给他本人",shifted).payload.directIds,[4]);
  assert.equal(ask("README：再推迟两天",shifted).payload.description,"再推迟两天");
  assert.throws(()=>ask("给他所在的组",ask("给视觉组布置任务「测试」").payload),/哪位成员/);
});
test("候选组按展示时的顺序选择，成员退出后拒绝沿用",()=>{
  const multi={...teamDirectory,groups:[...teamDirectory.groups,{id:4,name:"实验组",members:[roster.members[4]]}]};
  const first=advanceTask("给林嘉棚布置任务「汇报」，不设截止时间",multi);
  const pending=advanceTask("对，就是他所在的组",multi,first.payload);
  const reversed={...multi,groups:[...multi.groups].reverse()};
  for(const q of ["第二个","就选第二个，其他不变","就第二个"]) {
    const chosen=advanceTask(q,reversed,pending.payload).payload;
    assert.deepEqual(chosen.groupIds,[4]);
    assert.equal(chosen.title,"汇报");
    assert.deepEqual(advanceTask("只给他本人",multi,chosen).payload.directIds,[5]);
    assert.equal(chosen.chat?.incomplete,false);
  }
  assert.throws(()=>advanceTask("第二个",teamDirectory,pending.payload),/已变化/);
});
