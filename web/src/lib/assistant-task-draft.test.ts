import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "./assistant-plan.ts";
import { actionConfirmBodySchema, buildActionDraftFields, classifyWriteIntent, sameDraftTargets } from "./assistant-actions.ts";
import { DraftClarification, parseCreateTaskDraft } from "./assistant-task-draft.ts";

const [self, lin, a, b] = [
  { id: 1, name: "小李" }, { id: 2, name: "小林" },
  { id: 3, name: "陈晨" }, { id: 4, name: "陈晨" },
];
const directory = {
  today: "2026-12-27", self, members: [self, lin, a, b],
  groups: [
    { id: 11, name: "算法组", members: [a, lin] },
    { id: 12, name: "视觉算法组", members: [b, lin] },
    { id: 13, name: "和平组", members: [lin] },
    { id: 14, name: "空组", members: [] },
  ],
};
const parse = (q: string) => parseCreateTaskDraft(q, directory);

test("嵌套组名仅匹配完整对象，标题中的周次不参与日期判断", () => {
  const p = parse("给视觉算法组布置任务「下周汇报」");
  assert.deepEqual(p.groupIds, [12]);
  assert.deepEqual(p.targetSnapshot, [lin, b]);
  assert.equal(p.deadlineDate, null);
  assert.deepEqual(parse("给和平组布置任务「汇报」").groupIds, [13]);
});

test("指派多组和个人时去重，展示实际人数并可区分同名成员", () => {
  const p = parse("给算法组、视觉算法组和小林布置共同交付任务「汇报」");
  assert.deepEqual(p.groupIds, [11, 12]);
  assert.deepEqual(p.directIds, [2]);
  assert.deepEqual(p.targetSnapshot, [lin, a, b]);
  assert.equal(p.delivery, "shared");
  assert.match(buildActionDraftFields("create_task", p).map(x => x.value).join(" "), /3 人.*陈晨#3.*陈晨#4/);
  assert.equal(sameDraftTargets([a, lin], [lin, a]), true);
  assert.equal(sameDraftTargets([a, lin], [lin, b]), false);
  assert.equal(sameDraftTargets(undefined, [lin]), false);
});

test("同名成员先澄清，使用选中的候选人时保留标题和其余对象", () => {
  assert.throws(() => parse("给陈晨布置任务「整理周报」"), (e: unknown) => {
    assert.ok(e instanceof DraftClarification);
    assert.match(e.message, /算法组.*\n.*视觉算法组/);
    assert.deepEqual(e.followUps?.map(q => parse(q).directIds), [[3], [4]]);
    assert.ok(e.followUps?.every(q => parse(q).title === "整理周报"));
    return true;
  });
  assert.deepEqual(parse("给小林和陈晨#4布置任务「陈晨」").directIds, [2, 4]);
});

test("未知、空组、含混或部分无效的对象不能回退给自己", () => {
  for (const q of ["给小王布置任务「完成报告」", "给空组布置任务", "给小林和小王布置任务",
    "布置任务给小王", "布置任务「整理」由小王负责", "给陈晨#9布置任务", "给小林布置任务给小李",
    "新建任务：交由小王负责", "布置小王的任务", "新建任务「甲」「乙」"]) {
    assert.throws(() => parse(q), DraftClarification, q);
  }
  assert.match(parse("新建任务：整理材料").targetNames[0], /本人/);
  assert.deepEqual(parse("给自己布置任务「演练」").directIds, [self.id]);
});

test("超过对象上限不截断，不接收空标题或超长标题", () => {
  const members = Array.from({ length: 11 }, (_, i) => ({id: 100+i, name: "成员" + i}));
  assert.throws(() => parseCreateTaskDraft("给" + members.map(m => m.name).join("、") + "布置任务「整理」", { ...directory, members }), /最多/);
  assert.throws(() => parse("给小林布置任务「」"), /标题/);
  assert.throws(() => parse("给小林布置任务「" + "测".repeat(121) + "」"), /标题/);
});

test("标题中的人名、日期、否定词不污染指派和意图", () => {
  for (const title of ["整理陈晨的笔记", "不要在周一提交", "2月30日资料核对", "提交报告"]) {
    const q = "给小林布置一个明天截止的任务「" + title + "」";
    assert.equal(classifyWriteIntent(q), "create_task");
    const p = parse(q);
    assert.deepEqual(p.directIds, [lin.id]);
    assert.equal(p.deadlineDate, "2026-12-28");
    assert.equal(p.title, title);
  }
});

test("非法日期、过去日期、多个日期及不能表达的时分需追问，编辑同样校验日历日期", () => {
  for (const when of ["2 月 30 日", "2027-02-29", "昨天", "明天或后天", "下周末", "明天24:30", "下个月", "大后天"]) {
    assert.throws(() => parse("给小林布置一个 " + when + " 截止的任务"), DraftClarification, when);
  }
  for (const deadlineDate of ["2027-02-29", "2028-04-31", "0000-01-01", ""]) {
    assert.equal(actionConfirmBodySchema.safeParse({ edits: { deadlineDate } }).success, false);
  }
});

test("明确的北京时间可以在标题和截止语之间识别，不把无效时分静默改为全天", () => {
  for (const q of ["给小林布置任务「整理材料」，明天14:30截止", "帮我给小林发布任务：整理材料，明天14:30截止"]) {
    const result = parse(q);
    assert.equal(result.deadlineTime,"14:30");
    assert.equal(result.deadlineDate,"2026-12-28");
    assert.equal(result.title,"整理材料");
  }
  assert.throws(() => parse("给小林布置明天14:60截止的任务"),DraftClarification);
});

test("合法跨年、闰日和周次均保留北京时间日期", () => {
  for (const [when, date] of [["1月1日","2027-01-01"],["2028年2月29日","2028-02-29"],["下周一","2026-12-28"]]) {
    assert.equal(parse("给小林布置" + when + "截止的任务「核对」").deadlineDate, date);
  }
  assert.equal(actionConfirmBodySchema.safeParse({ edits: { deadlineDate: null } }).success, true);
});

test("先分离对象与日期，保留换行和冒号后的限制，不截取损坏日期", () => {
  const group = { id: 99, name: "明日算法组", members: [self] };
  const opts = { ...directory, groups: [...directory.groups, group] };
  for (const q of ["给明日算法组布置任务「整理报告」", "布置任务给明日算法组「整理报告」"]) {
    const p = parseCreateTaskDraft(q, opts);
    assert.deepEqual(p.groupIds, [99]);
    assert.equal(p.deadlineDate, null);
  }
  assert.equal(plan("把未读通知全部标为已读：先不要执行", []).kind, "clarify");
  for (const q of ["布置任务\n给小王", "给小林布置任务：整理报告，2月30日截止",
    "给小林布置一个2027-10-100截止的任务"]) {
    assert.throws(() => parse(q), DraftClarification, q);
  }
});

test("问待交任务走查询，追问也不能复用之前的操作意图", () => {
  assert.equal(plan("这周有哪些任务要提交？", []).kind, "tasks");
  assert.equal(plan("我发布的任务有哪些", []).kind, "tasks");
  assert.notEqual(plan("截止时间呢", [{q: "给小林布置任务"}]).kind, "write");
});

test("否定与单条状态查询不会扩展为批量已读", () => {
  for (const q of ["先别把未读通知全部标为已读", "别给小林布置任务", "不要记录个人工作", "这条通知标记为已读了吗？", "把这条通知标为已读"]) {
    assert.notEqual(plan(q, []).kind, "write", q);
    assert.equal(classifyWriteIntent(q), "unsupported");
  }
  assert.equal(plan("这条通知标记为已读了吗？", []).kind, "notifications");
  assert.equal(classifyWriteIntent("把我的未读通知全部标为已读"), "mark_notifications_read");
});

test("不能省略通知限制条件，也不能把指向别人的含混请求改成本人记录", () => {
  for (const q of ["把未读通知全部标为已读：只选第一条", "把消息标为已读「仅上周」",
    "不要标记通知为已读", "把通知标为已读，除了这条"]) {
    assert.equal(plan(q, []).kind, "clarify");
    assert.equal(classifyWriteIntent(q), "unsupported");
  }
  assert.throws(() => parse("新建任务，安排陈晨整理"), DraftClarification);
  assert.equal(classifyWriteIntent("给小林记录一条个人工作进展：已完成"), "unsupported");
  assert.equal(classifyWriteIntent("记录我的工作进展：完成接口验收"), "create_work");
});
