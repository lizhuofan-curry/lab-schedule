import { nearestMembers, type MemberCheck } from "./assistant-member-match.ts";
import type { TaskForm } from "./assistant-model.ts";
import { dateKeys, instructionOf } from "./assistant-plan.ts";

type Named = { id: number; name: string };
export type TaskDirectory = {
  today: string;
  groups: (Named & { members?: Named[] })[];
  members: Named[];
  self: Named;
};

export type CreateTaskPayload = {
  title: string;
  description: string;
  delivery: "individual" | "shared";
  deadlineDate: string | null;
  deadlineTime?: string | null;
  groupIds: number[];
  directIds: number[];
  targetNames: string[];
  startsAt?: string;
  // Additional items are flat. Each keeps its own roster, README, dates and files.
  others?: CreateTaskPayload[];
  selected?: number;
  attachments?: { id: string; name: string }[];
  chat?: {
    targets: string;
    groupChoice?: { token: string; memberId: number; options: { id: number; name: string }[] };
    referenceMember?: { id: number; name: string };
    memberCheck?: MemberCheck & { groupTarget?: string };
    requirements: string;
    deadlineSet: boolean;
    incomplete: boolean;
    previous?: number;
    raw?: boolean;
    format?: "checklist" | "numbered" | "bullets";
  };
  // Only the server needs these. Older drafts don't have them.
  targetSnapshot?: Named[];
  groupSnapshot?: Named[];
  groupMemberIds?: Record<string, number[]>;
};

export class DraftClarification extends Error {
  followUps?: string[];
  memberCheck?: MemberCheck;
  constructor(message: string, followUps?: string[], memberCheck?: MemberCheck) {
    super(message);
    this.followUps = followUps;
    this.memberCheck = memberCheck;
  }
}

export function isCalendarDate(date: string) {
  const ms = Date.parse(date + "T00:00:00Z");
  return (
    /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === date
  );
}

const exactDay = /(?<!\d)(?:(\d{4})\s*[年./-]\s*)?(\d{1,2})\s*[月./-]\s*(\d{1,2})(?!\d)\s*[日号]?/;
const relativeDay = /(?:下下|下|上|本|这)?(?:周|星期|礼拜)[一二三四五六日天]|今天|今日|明天|明日|后天|昨天|昨日/;
const datePattern = new RegExp(exactDay.source + "|" + relativeDay.source, "g");
const invalidDate = "没有识别到唯一有效的截止日期，请使用完整日期，例如「2028年2月29日截止」。";

export function parseDeadline(instruction: string, today: string) {
  const matches = [...instruction.matchAll(datePattern)];
  const rest = instruction.replace(datePattern, "");
  const noDeadline = /(?:无|不限|不设|先不设)截止(?:日期|时间|日)?/g;
  if (matches.length > 1 || /大后天|大前天|\d{5,}\s*[年./-]|\d{3,}\s*[月日号]|[./-]\d{3,}/.test(instruction)
      || /[年月日号](?:初|底|末)|\d+\s*[年月日号]|下周末|明年|周末|星期末|[一二两三四五六七八九十\d]+天后/.test(rest)
      || (matches.length && noDeadline.test(rest)))
    throw new DraftClarification(invalidDate);
  if (!matches.length) {
    if (/截止|到期|最迟|限期|(?:本|下|这|上)周/.test(rest.replace(noDeadline, ""))) {
      throw new DraftClarification(invalidDate);
    }
    return { deadlineDate: null, rest };
  }

  const [raw, year, month, day] = matches[0];
  let date: string;
  if (month) {
    const md = month.padStart(2, "0") + "-" + day.padStart(2, "0");
    const thisYear = Number(today.slice(0, 4));
    // For an omitted year use the upcoming month/day, including over Dec 31.
    const y = year ?? String(thisYear + Number(md < today.slice(5)));
    date = y + "-" + md;
  } else {
    date = dateKeys(raw, today)[0];
  }
  if (!isCalendarDate(date)) throw new DraftClarification(invalidDate);
  if (date < today)
    throw new DraftClarification("截止日期已经过去，请换成今天或以后的日期。");
  if (/上午|下午|晚上|中午|早上|\d+\s*[点时]|(?:\d{1,2})\s*[:：]\s*\d{2}/.test(instruction))
    throw new DraftClarification("助手按日期设置截止时间（北京时间 23:59）。请只填写日期，或到任务页指定时分。");
  return {
    deadlineDate: date,
    rest: rest.replace(/(?:截止(?:日期|时间)?|到期|最迟|之前|以前)的?/g, " "),
  };
}

const createVerb = /下发|分派|布置|分配|指派|派发|派给|派|安排|新建|创建|发起|新增|添加|发布|发/;
const recipientHint = "请按「给成员或小组名称布置任务『任务标题』」重发，多个对象用顿号分隔。";
const instructionWords = /(?:一个|一项|一条|一份|个|一下|共同交付|一起提交|共享交付|逐人提交|单独交付|独立提交|(?:的)?任务|(?:的)?作业|(?:的)?待办|不限截止时间|无截止日期|不设截止日期|先不设截止日|不设截止日)/g;

function readInstruction(q: string, today: string) {
  const head = instructionOf(q);
  const quoted = q.match(/[「『“"《]([^」』”"》]*)[」』”"》]/u);
  const colonTitle = quoted ? null : q.match(/[：:]\s*([\s\S]*)$/u);
  if (colonTitle && /截止|到期|最迟|执行人|指派给|派发给|分配给|负责/.test(colonTitle[1]))
    throw new DraftClarification("请将执行对象和截止日期放在标题前，标题用「」括起来。");
  if (quoted && /[：:]/.test(q.slice(0, quoted.index).trim().replace(/[：:]$/, "") + q.slice(quoted.index! + quoted[0].length)))
    throw new DraftClarification(recipientHint);
  if (quoted && /[「『“"《]/.test(q.slice(quoted.index! + quoted[0].length)))
    throw new DraftClarification("请一次填写一个任务标题。");
  if (/[「『“"《]/u.test(head)) throw new DraftClarification("请检查任务标题的引号是否成对。");
  if (/\d{1,2}\s*[:：]\s*\d{2}/.test(q.slice(0, quoted?.index ?? q.length)))
    throw new DraftClarification("助手仅支持按日截止，若需指定时分，请使用任务页。");

  // “明日算法组” is a name. Extract the addressee before interpreting any dates.
  const verb = head.match(createVerb) ?? head.match(/建(?:一条|一个|一项)?(?:任务|作业|待办)/);
  if (!verb || verb.index == null) throw new DraftClarification(recipientHint);
  const before = head.slice(0, verb.index).trim().replace(/^(?:请|麻烦|帮我|帮忙|替我|能否|一下|\s)+/, "");
  const after = head.slice(verb.index + verb[0].length).trim();
  // Only resolve names from the explicit target phrase, never a title or description.
  const prefix = before.match(/^(?:分配给|指派给|派发给|给|向|为|让)(.*)$/);
  const suffix = after.match(/^(?:个|一个|一条|一份|一项|任务|作业|待办|共同交付|一起提交|共享交付|[，,\s])*(?:分配给|指派给|派发给|给|向|为)(.*)$/);
  const assignee = quoted ? after.match(/负责人(?:选|为|是)\s*([^，,。]+)/) : null;
  const reversed = !prefix && !suffix ? before.match(/^(?:把|将)(.+?)(?:的)?$/) : null;
  const reversedTarget = reversed ? after.match(/^([^，,。]+)(?:[，,。]|$)/) : null;
  if (before && !prefix && !reversed) throw new DraftClarification(recipientHint);
  if (prefix && suffix) throw new DraftClarification(recipientHint);
  const target = prefix?.[1] ?? suffix?.[1]?.replace(/(?:的)?(?:任务|作业|待办)$/, "") ?? assignee?.[1] ?? reversedTarget?.[1]?.replace(/全体成员|全员/g, "");
  if (target !== undefined && !target.trim()) throw new DraftClarification(recipientHint);
  if (!suffix && !assignee && !reversed && /给|执行人|接收人|负责|指派|分配|派发|交由|交办|让|面向|分派|所有人|全体|大家/.test(after))
    throw new DraftClarification(recipientHint);

  const modifiers = suffix ? after.slice(0, after.length - suffix[1].length) :
    assignee ? after.replace(assignee[0], " ") :
    reversed ? after.slice(reversedTarget?.[0].length ?? 0) : after;
  const { deadlineDate, rest } = parseDeadline(modifiers, today);
  const freeText = suffix || assignee || reversed ? "" : rest.replace(instructionWords, " ").replace(/^[的，,\s]+|[。！！，,\s]+$/gu, "");
  if (freeText && (quoted || colonTitle)) throw new DraftClarification(recipientHint);
  const title = (quoted?.[1] ?? colonTitle?.[1] ?? reversed?.[1] ?? freeText).trim();
  if (!target && (freeText || fullTargetHint(title)))
    throw new DraftClarification(recipientHint);
  if (!title && (quoted || colonTitle)) throw new DraftClarification("请填写任务标题。");
  if (title.length > 120) throw new DraftClarification("任务标题最多 120 字，请缩短后重发。");
  return { target: target?.trim(), deadlineDate, title: title || "新建协作任务", modifiers };
}

type Candidate = Named & { group: boolean };

function fullTargetHint(title: string) {
  return /^(?:分配给|指派给|派发给|给|交由|让|安排)|执行人|接收人|负责/.test(title);
}

function choicesFor(raw: string, directory: TaskDirectory): Candidate[] {
  const marker = raw.match(/^(.*)#(组)?(\d+)$/);
  const name = marker?.[1] ?? raw;
  return [
    ...directory.groups.filter(g => g.name === name).map(g => ({ id:g.id, name:g.name, group:true })),
    ...directory.members.filter(m => m.name === name).map(m => ({ id:m.id, name:m.name, group:false })),
  ].filter(c => !marker || (c.group === !!marker[2] && c.id === Number(marker[3])))
   .sort((a, b) => a.id - b.id);
}

function label(target: Candidate) {
  return target.name + (target.group ? "#组" : "#") + target.id;
}

export function targetParts(target: string, directory: TaskDirectory) {
  // A complete registered name such as “和平组” takes precedence over separators.
  return target.split(/\s*[、,，；;]\s*/).flatMap(part =>
    choicesFor(part, directory).length ? [part] : part.split(/\s*(?:和|以及|及|与)\s*/)
  );
}

export function resolveTargets(q: string, target: string | undefined, directory: TaskDirectory) {
  const direct = new Set<number>();
  const groups = new Set<number>();
  const targetNames: string[] = [];
  const parts = targetParts(target ?? "本人", directory);
  for (const raw of new Set(parts)) {
    if (!raw) throw new DraftClarification(recipientHint);
    if (/^(?:我|自己|我自己|本人)$/.test(raw)) {
      direct.add(directory.self.id);
      targetNames.push(directory.self.name + "（本人）");
      continue;
    }
    const candidates = choicesFor(raw, directory);
    if (!candidates.length) {
      const options = nearestMembers(raw, directory.members);
      if (options.length) {
        const start = target ? q.indexOf(target) : -1;
        const followUps = start < 0 ? [] : options.map(m => {
          const corrected = parts.map(t => t === raw ? m.name + "#" + m.id : t).join("、");
          return q.slice(0, start) + corrected + q.slice(start + target!.length);
        }).filter(x => x.length <= 2000);
        throw new DraftClarification("没找到「" + raw + "」。你指的是" +
          options.map(m => "「" + m.name + "」").join("或") + "吗？", followUps, { raw, options });
      }
      throw new DraftClarification("找不到可指派的「" + raw + "」，请核对完整名称与注册状态。" + recipientHint);
    }
    if (candidates.length > 1) {
      const options = candidates.map(c => {
        const hints = c.group ? ["小组"] : directory.groups
          .filter(g => g.members?.some(m => m.id === c.id))
          .map(g => g.name);
        return label(c) + "（" + (hints.join("、") || "成员") + "）";
      });
      const start = q.indexOf(target!) + target!.indexOf(raw);
      const followUps = candidates.slice(0, 3).map(c =>
        q.slice(0, start) + label(c) + q.slice(start + raw.length)
      ).filter(x => start >= 0 && x.length <= 2000);
      throw new DraftClarification(
        "「" + raw + "」对应多个对象。请核对所属小组，使用带编号的完整名称重新发送。\n" +
        options.join("\n"),
        followUps,
      );
    }
    const [choice] = candidates;
    (choice.group ? groups : direct).add(choice.id);
    targetNames.push((raw.includes("#") ? label(choice) : raw) + (choice.group ? "（小组）" : ""));
  }
  if (direct.size > 10 || groups.size > 5)
    throw new DraftClarification("一次最多选择 10 名成员和 5 个小组，请减少执行对象后重试。");
  return { directIds: [...direct], groupIds: [...groups], targetNames };
}

// Resolve structured selections from today's eligible roster. Never accept display
// names, snapshot data or the publisher from the client.
export function fromTaskForm(form: TaskForm, options: TaskDirectory): CreateTaskPayload {
  const { deadlineDate, deadlineTime } = form;
  if (deadlineDate && (!isCalendarDate(deadlineDate) || deadlineDate < options.today))
    throw new DraftClarification("请核对截止日期，不能早于今天。");
  if (!deadlineDate && deadlineTime) throw new DraftClarification("请先选择截止日期。");
  const directIds = [...new Set(form.directIds)];
  const groupIds = [...new Set(form.groupIds)];
  const targetNames = [
    ...directIds.map(id => {
      const member = options.members.find(m => m.id === id);
      if (!member) throw new DraftClarification("成员名单有变化，请重新选择执行人。");
      return member.name + "#" + id;
    }),
    ...groupIds.map(id => {
      const group = options.groups.find(g => g.id === id);
      if (!group) throw new DraftClarification("小组名单有变化，请重新选择小组。");
      return group.name + "（小组）";
    }),
  ];
  if (!targetNames.length) throw new DraftClarification("请选择至少一名执行成员或一个小组。");
  return withRoster({ ...form, directIds, groupIds, targetNames, description: form.description || form.title }, options);
}

export function parseCreateTaskDraft(q: string, options: TaskDirectory, requireRecipient = false): CreateTaskPayload {
  let text = q.trim().replace(/^(?:请|帮我|帮忙|麻烦|替我|给我帮忙|帮我把|请你|\s)*(?:布置并发布|布置和发布)/, "布置");
  // Normalize only a standalone clock with an explicit date, never text inside a title.
  const clock = text.match(/(?:今天|明天|后天|(?:下|本|这)?周[一二三四五六日天]|\d{1,2}[月-]\d{1,2}[日号]?)\s*((?:[01]?\d|2[0-3])[:：][0-5]\d)\s*(?:前|截止)/);
  let deadlineTime: string | undefined;
  if (clock && !/[「『“"《][^」』”"》]*$/.test(text.slice(0, clock.index)) &&
      !/[「『“"《][^」』”"》]*\d[:：]\d/.test(text)) {
    deadlineTime = clock[1].replace("：", ":").padStart(5, "0");
    text = text.replace(clock[0], clock[0].replace(clock[1], "").replace(/前$/, "截止"));
  }
  text = text.replace(/^(.*?(?:任务|作业|待办))\s*[：:]\s*([^，,：:「『“"《]+)[，,]\s*((?:今天|明天|后天|(?:下|本|这)?周[一二三四五六日天])截止)[。！!]?$/, "$1「$2」$3");
  const { target, deadlineDate, title, modifiers } = readInstruction(text, options.today);
  if (requireRecipient && (!target || title === "新建协作任务"))
    throw new DraftClarification("请补充执行人和任务名称。可以点「填写任务信息」选成员或小组，核对草稿后再发布。");
  if (deadlineTime && !deadlineDate) throw new DraftClarification(invalidDate);
  const targets = resolveTargets(text, target, options);
  return withRoster({
    ...targets, title, deadlineDate, deadlineTime,
    description: "由 AI 助手草稿整理：" + title + "。请按时完成并在任务页提交成果。",
    delivery: /共同交付|一起提交|共享交付/.test(modifiers) ? "shared" : "individual",
  }, options);
}

export function withRoster(targets: CreateTaskPayload, options: TaskDirectory): CreateTaskPayload {
  const selectedGroups = options.groups.filter(g => targets.groupIds.includes(g.id));
  for (const group of selectedGroups) {
    if (group.members?.length === 0)
      throw new DraftClarification("「" + group.name + "」没有可执行的注册成员，请核对后重试。");
  }
  const recipientIds = new Set(targets.directIds);
  for (const group of selectedGroups) for (const m of group.members ?? []) recipientIds.add(m.id);
  const snapshot = (items: Named[]) => items
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.id - b.id);
  return {
    ...targets,
    targetSnapshot: snapshot(options.members.filter(m => recipientIds.has(m.id))),
    groupSnapshot: snapshot(selectedGroups),
    groupMemberIds: Object.fromEntries(selectedGroups.map(g =>
      [g.id, (g.members ?? []).map(m => m.id).sort((a, b) => a - b)]
    )),
  };
}
