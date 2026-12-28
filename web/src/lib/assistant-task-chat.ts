import { memberLabel, nearestMembers, type MemberCheck } from "./assistant-member-match.ts";
import {
  DraftClarification, parseDeadline, resolveTargets, targetParts, withRoster,
  type CreateTaskPayload, type TaskDirectory,
} from "./assistant-task-draft.ts";

type Chat = NonNullable<CreateTaskPayload["chat"]>;
const clean = (s: string) => s.trim().replace(/^[，,、：:\s。；;]+|[，,。；;\s]+$/g, "");
const date = /(?:(?:\d{4}\s*[年./-]\s*)?\d{1,2}\s*[月./-]\s*\d{1,2}\s*[日号]?|(?:下下|下|上|本|这)?(?:周|星期|礼拜)[一二三四五六日天]|今天|今日|明天|明日|后天|昨天|昨日)/;
const clock = /(?:凌晨|早上|上午|中午|下午|傍晚|晚上|晚)?\s*(?:\d{1,2}\s*[:：]\s*\d{2}|[零一二两三四五六七八九十\d]{1,3}\s*[点时](?:半|[零一二两三四五六七八九十\d]{1,3}分?)?)/;
const when = new RegExp(
  /(开始|起始|截止|结束)?(?:时间|日期)?(?:改到|调整到|改成|改为|设为|定在|是|为|从|到|至|[：:])?\s*/.source +
  "(?:(" + date.source + ")\\s*(" + clock.source + ")?|(" + clock.source + "))" +
  /\s*(开始|起|截止|结束|前|到期)?/.source, "g",
);
function numberOf(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  const d = (c: string) => "零一二三四五六七八九".indexOf(c.replace("两", "二"));
  const parts = s.split("十");
  if (parts.length === 2) return (parts[0] ? d(parts[0]) : 1) * 10 + (parts[1] ? d(parts[1]) : 0);
  return s.length === 1 ? d(s) : NaN;
}
function readClock(raw: string) {
  const [h, m] = raw.replace(/[\s分]|凌晨|早上|上午|中午|下午|傍晚|晚上|晚/g, "").split(/[：:点时]/);
  let hour = numberOf(h);
  const minute = m === "半" ? 30 : m ? numberOf(m) : 0;
  if (/下午|傍晚|晚/.test(raw) && hour < 12) hour += 12;
  if (/中午/.test(raw) && hour < 6) hour += 12;
  if (/凌晨/.test(raw) && hour === 12) hour = 0;
  if (!(hour >= 0 && hour < 24 && minute >= 0 && minute < 60))
    throw new DraftClarification("时间无效，请按 24 小时制填写，例如 18:30。");
  return [hour, minute].map(n => String(n).padStart(2, "0")).join(":");
}

function schedule(s: string, p: CreateTaskPayload, chat: Chat, today: string) {
  const noEnd = /(?:取消|无|不限|不设|不设置)截止(?:日期|时间|日)?/;
  const immediate = /(?:立即|马上|现在|发布后)开始/;
  let start = immediate.test(s), end = noEnd.test(s);
  if (start) delete p.startsAt;
  if (end) {
    p.deadlineDate = p.deadlineTime = null;
    chat.deadlineSet = true;
  }
  s = s.replace(immediate, "").replace(noEnd, "");
  if (/大后天|大前天|明年|上个月|下个月|\d{5,}[年-]|\d{3,}[月日号]|周末|天后/.test(s))
    throw new DraftClarification("请写明具体日期和时间，例如「2028年1月8日 18:00 截止」。");
  const matches = Array.from(s.matchAll(when));
  let index = 0;
  const rest = s.replace(when, (_, prefix, day, time, onlyTime, suffix) => {
    const isStart = /开始|起/.test((prefix || "") + (suffix || "")) ||
      (!prefix && !suffix && matches.length === 2 && index === 0 && /到|至/.test(matches[1][0]));
    index++;
    if (isStart ? start : end) throw new DraftClarification("请分别注明一个开始时间和一个截止时间。");
    const key = day ? parseDeadline(day, today).deadlineDate :
      isStart ? p.startsAt?.slice(0, 10) : p.deadlineDate;
    if (!key) throw new DraftClarification("请同时提供日期，例如「明天下午六点截止」。");
    const hm = time || onlyTime ? readClock(time || onlyTime) : null;
    if (isStart) {
      start = true;
      p.startsAt = key + "T" + (hm ?? "00:00") + ":00+08:00";
    } else {
      end = chat.deadlineSet = true;
      p.deadlineDate = key;
      p.deadlineTime = hm;
    }
    return " ";
  });
  if (/截止|[0-9]+[点时]|[0-9]+[:：]\d+|(?:开始|结束)时间/.test(rest))
    throw new DraftClarification("请核对开始和截止时间，或说「立即开始，不设截止时间」。");
  return clean(rest);
}

function render(p: CreateTaskPayload, chat: Chat) {
  if (chat.raw) return chat.requirements;
  if (!p.title && !chat.requirements) return "";
  const lines = (chat.requirements || p.title).split(/[；;\n]+/).map(clean).filter(Boolean);
  const body = lines.map((s, i) => {
    const marker = chat.format === "numbered" ? (i + 1) + ". " : chat.format === "checklist" ? "- [ ] " : "- ";
    return marker + s;
  });
  return ["## 任务要求", "", ...body, "", "## 交付方式", "",
    p.delivery === "shared" ? "协作完成，共同提交一份成果。" : "每位执行成员分别提交自己的成果。"].join("\n");
}

// Resolve the person first. A correction must never turn a group request into a direct assignment.
const groupReference = /^([^，,、。；;\s]+?)(?:所在|所属)(?:的)?(?:项目小组|项目组|小组|组)$/;
function groupTargets(chat: Chat, directory: TaskDirectory) {
  delete chat.groupChoice;
  if (!/所在|所属/.test(chat.targets)) return;
  const parts = targetParts(chat.targets, directory);
  for (const [index, token] of parts.entries()) {
    const name = token.match(groupReference)?.[1];
    if (!name || directory.groups.some(g => g.name === token)) continue;
    const matches = /^(我|本人|自己)$/.test(name) ? [directory.self] :
      directory.members.filter(m => m.name === name || m.name + "#" + m.id === name);
    if (matches.length !== 1) {
      const options = matches.length ? matches.map(({ id, name }) => ({ id, name })) : nearestMembers(name, directory.members);
      chat.memberCheck = { raw: name, groupTarget: token, options: options.slice(0, 3) };
      return;
    }
    const person = matches[0];
    if (parts.length === 1) chat.referenceMember = { id: person.id, name: person.name };
    const groups = directory.groups.filter(g => g.members?.some(m => m.id === person.id));
    if (!groups.length)
      throw new DraftClarification("「" + person.name + "」目前没有可指派的小组。请指定其他小组或执行人。");
    const key = (g: {name:string; id:number}) => g.name + "#组" + g.id;
    if (groups.length > 1) {
      chat.groupChoice = { token, memberId: person.id, options: groups.map(({id,name}) => ({id,name})) };
      const choices = groups.map(g => parts.map((part,i) => i === index ? key(g) : part).join("、"));
      throw new DraftClarification("「" + person.name + "」属于多个小组，请选择要指派的一个：" +
        groups.map((g,i) => (i+1) + ". " + g.name).join("、") + "。", choices.slice(0, 4));
    }
    parts[index] = key(groups[0]);
  }
  // Pin the resolved group for later edits, even if the member changes groups.
  chat.targets = parts.join("、");
}

function memberPrompt({ raw, options }: MemberCheck, directory: TaskDirectory) {
  if (!options.length) return { lead: "请直接告诉我「" + raw + "」应改成谁的完整姓名。", followUps: [] };
  const labels = options.map(m => memberLabel(m, options));
  const followUps = labels.map(label => "选" + label);
  if (options.length < 3) followUps.push(options.length === 1 ? "不是" : "都不是");
  const names = options.map((m,i) => {
    const groups = directory.groups.filter(g => g.members?.some(v => v.id === m.id)).map(g => g.name);
    return "「" + labels[i] + "」" + (groups.length && options.length > 1 ? "（" + groups.slice(0,2).join("、") + "）" : "");
  });
  const lead = "没找到「" + raw + "」。" + (names.length === 1
    ? "你指的是" + names[0] + "吗？"
    : "你指的是哪位成员？" + names.join("、"));
  return { lead, followUps };
}

// A reply chooses one token of the current draft, never an entire new roster or a publication.
function answerMember(s: string, chat: Chat, directory: TaskDirectory) {
  const check = chat.memberCheck;
  if (!check) return false;
  const value = s.replace(/[！!。]+$/, "");
  if (/^(?:都不是|不是|不对|不是[他她]|换个人)$/.test(value)) {
    check.options = [];
    return true;
  }
  const yes = /^(?:是|是的|对|对的|没错|就是[他她]|是[他她]|对，就是[他她])$/.test(value);
  if (yes && check.options.length !== 1) return true;
  const typed = clean(value.replace(/^(?:不是[，,]\s*)?(?:是的|是|选择|选|就是|改成|改为)/, ""));
  const selected = yes ? check.options[0] : check.options.find(m => memberLabel(m, check.options) === typed);
  const exact = directory.members.filter(m => m.name === typed || m.name + "#" + m.id === typed);
  if (!selected && !exact.length && (/^(?:给|让|加上|再加|标题|要求|执行人|附件|删除|取消|确认)/.test(typed) ||
    directory.groups.some(g => g.name === typed) || !nearestMembers(typed, directory.members).length)) return false;
  if (selected && !directory.members.some(m => m.id === selected.id && m.name === selected.name))
    throw new DraftClarification("这位成员的名字或注册状态已变化，请重新指定执行人。");
  const member = selected ?? (exact.length === 1 ? exact[0] : undefined);
  const replacement = member ? member.name + "#" + member.id : typed;
  const parts = targetParts(chat.targets, directory);
  const token = check.groupTarget ?? check.raw;
  if (!parts.includes(token)) throw new DraftClarification("执行人列表已变化，请重新指定执行人。");
  chat.targets = parts.map(t => t === token ? replacement + (check.groupTarget ? "所在的小组" : "") : t).join("、");
  delete chat.memberCheck;
  return true;
}

// Interpret short replies only against the active task, before parsing task numbers.
function contextualReply(input: string, task: CreateTaskPayload, directory: TaskDirectory) {
  const chat = task.chat!;
  const value = clean(input).replace(/^(?:我的意思是|我是说|其实|那就|那)[，,\s]*/, "")
    .replace(/[，,\s]*(?:其他|其它|其余|别的)(?:都)?(?:不变|照旧|保持不变)$/, "").replace(/[吧啊！!]+$/, "");
  const ordinal = value.match(/^(?:就)?(?:选择|选|要|用|是)?第([一二两三四五六七八九十\d]+)(?:个|组|个组|个小组)?$/);
  const choice = chat.groupChoice;
  if (choice) {
    const named = choice.options.filter(g => g.name === value.replace(/^(?:就)?(?:选择|选|要|用)/, ""));
    if (ordinal || named.length) {
      const option = ordinal ? choice.options[numberOf(ordinal[1])-1] : named.length === 1 ? named[0] : undefined;
      if (!option) throw new DraftClarification("请按上次列出的小组序号选择。");
      const group = directory.groups.find(g => g.id === option.id && g.name === option.name);
      if (!group?.members?.some(m => m.id === choice.memberId))
        throw new DraftClarification("小组成员已变化，请重新指定执行人。");
      const parts = targetParts(chat.targets, directory);
      return "执行人改为" + parts.map(t => t === choice.token ? group.name + "#组" + group.id : t).join("、");
    }
  }
  if (ordinal && chat.memberCheck?.options.length) {
    const member = chat.memberCheck.options[numberOf(ordinal[1])-1];
    if (!member) throw new DraftClarification("请按候选成员的序号选择。");
    return "选" + memberLabel(member, chat.memberCheck.options);
  }
  const ref = value.match(/^(?:(对|是的|没错)[，,\s]*)?(?:还是|就|只|改|换|改成|换成|执行人改为|执行人是|执行人为)?(?:给|选|让|交给|发给|指派给|就是)?[他她](本人|一个人|们组|那组|(?:所在|所属)?的?(?:项目组|小组|组))(?:负责|来做)?$/);
  if (ref) {
    const group = !/本人|一个人/.test(ref[2]);
    if (chat.memberCheck) {
      if (!ref[1] || chat.memberCheck.options.length !== 1 || !group)
        throw new DraftClarification("请先确认成员姓名，再指定本人或所在小组。");
      if (chat.memberCheck.groupTarget) return "是的";
      const check = chat.memberCheck.options[0];
      if (!directory.members.some(m => m.id === check.id && m.name === check.name))
        throw new DraftClarification("成员信息已变化，请重新指定。");
      return "执行人改为" + targetParts(chat.targets,directory).map(t =>
        t === chat.memberCheck!.raw ? check.name + "#" + check.id + "所在的小组" : t).join("、");
    }
    const member = task.directIds.length === 1 && !task.groupIds.length ?
      task.targetSnapshot?.find(m => m.id === task.directIds[0]) : chat.referenceMember;
    if (!member || !directory.members.some(m => m.id === member.id && m.name === member.name))
      throw new DraftClarification("你指的是哪位成员？请告诉我完整姓名。");
    return "执行人改为" + member.name + "#" + member.id + (group ? "所在的小组" : "");
  }
  const shift = value.match(/^(?:把)?(?:截止(?:时间|日期|日)?)?(?:再)?(推迟|延后|往后推|顺延|提前)([一二两三四五六七八九十\d]+)天$/);
  if (shift) {
    const days = numberOf(shift[2]);
    if (!task.deadlineDate || !(days >= 1 && days <= 365))
      throw new DraftClarification("请指定明确的截止日期和时间。");
    const date = new Date(task.deadlineDate + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + (shift[1] === "提前" ? -days : days));
    return "截止时间改为" + date.toISOString().slice(0,10) + (task.deadlineTime ?? "");
  }
  return input;
}

function reviseTask(question: string, directory: TaskDirectory, old?: CreateTaskPayload,
  file?: { id: string; name: string }, now = Date.now()) {
  const p: CreateTaskPayload = old ? structuredClone(old) : {
    title: "", description: "", delivery: "individual", deadlineDate: null,
    groupIds: [], directIds: [], targetNames: [],
  };
  const chat = p.chat ??= { targets: "", requirements: "", deadlineSet: false, incomplete: true };
  let s = clean(question).replace(/^(?:请|帮我|帮忙|麻烦|替我|一下|\s)+/, "");
  const answered = !file && answerMember(s, chat, directory);
  if (!answered && /^(?:是|对|不是|都不是)[！!。]*$/.test(s))
    throw new DraftClarification("没有匹配的待确认姓名。请说「执行人改为…」并填写完整姓名。");
  if (!answered && /^(?:好的?|确认(?:发布|执行)?|发布吧?|(?:直接)?发吧|可以|是的|取消|算了|不要发布|先不发|继续|重试)[！!。]*$/.test(s))
    throw new DraftClarification("没有执行操作。请在最新草稿上点击「确认发布」或「取消」。");
  const verbatim = question.trim().replace(/^(?:请|帮我|帮忙|麻烦|替我|一下|\s)+/, "");
  s = s.replace(/^((?:把|将|给|在|删除|删掉|补充|追加|添加|更新)?\s*(?:任务)?\s*)readme\s*/i,
    (_, prefix) => prefix.trim() + "README");
  const readmeEdit = s.match(/^(?:把|将)?(?:任务)?(?:readme|说明|要求|正文)(?:中的|里的|中|里)?[「“"]?(.+?)[」”"]?(?:改为|替换为|换成|改成)[「“"]?([\s\S]+?)[」”"]?$/i);
  const append = s.match(/^(?:(?:在|给)?(?:任务)?(?:readme|正文)(?:中|里|末尾)?(?:再)?(?:加上|加一条|加一句|追加|增加|补充|添加|添上|加)|(?:在|给)?(?:再)?(?:追加|增加|补充|添加|更新)(?:到)?(?:任务)?(?:readme|正文))\s*[：:]?\s*([\s\S]+)$/i);
  const removeLine = s.match(/^(?:删除|删掉|移除|去掉)(?:任务)?(?:readme|正文|要求)(?:中的|的|中|里)?第([一二两三四五六七八九十\d]+)[条行项]$/i);
  const raw = /^(?:把|将)?(?:任务)?readme(?:改为|改成|换成)(?:清单|有序列表|无序列表|编号列表|待办清单)(?:格式)?$/i.test(s) ? null : verbatim.match(/^(?:把|将)?(?:任务要求|正文)?(?:改为|改成|使用)?\s*(?:markdown|readme)\s*(?:改为|改成|换成|重写为|[：:])\s*([\s\S]+)$/i);
  const remove = s.match(/^(?:删除|移除|去掉)第?(\d+)?个?附件\s*(\d+)?$/);
  let explicitTarget = false;
  if (answered) {
    s = "";
  } else if (file) {
    if ((p.attachments?.length ?? 0) >= 5 || p.attachments?.some(f => f.id === file.id))
      throw new DraftClarification("请勿重复添加附件，每个任务最多 5 个文件。");
    (p.attachments ??= []).push(file);
  } else if (remove) {
    const i = Number(remove[1] || remove[2]) - 1;
    if (!p.attachments?.[i]) throw new DraftClarification("请核对附件序号，例如「移除附件 1」。");
    p.attachments.splice(i, 1);
  } else if (append) {
    chat.requirements = [chat.requirements || p.title, append[1]].filter(Boolean).join("\n");
  } else if (removeLine) {
    const lines = (chat.requirements || p.title).split(chat.raw ? /\n/ : /[；;\n]+/).filter(line => line.trim());
    const i = numberOf(removeLine[1]) - 1;
    if (!lines[i] || lines.length === 1) throw new DraftClarification("请核对 README 行号，并至少保留一条要求。");
    lines.splice(i, 1);
    chat.requirements = lines.join("\n");
  } else if (raw) {
    chat.requirements = raw[1].trim();
    chat.raw = true;
  } else if (readmeEdit) {
    const body = chat.requirements || p.title;
    const [, from, to] = readmeEdit;
    if (!body.includes(from) || body.indexOf(from) !== body.lastIndexOf(from))
      throw new DraftClarification("请指定 README 里唯一的一段原文，或用「README：…」直接替换全文。");
    chat.requirements = body.replace(from, () => to);
  } else if (/^(?:查看|预览|显示|生成|整理)(?:一下)?(?:任务)?readme$/i.test(s) && old) {
    return { payload: p, text: "这是当前任务的 README，可以继续补充或替换内容。" };
  } else {
    const correction = s.replace(/^(?:我的意思是|我是说|我指的是|其实是|应该是)[，,：:\s]*/, "");
    if (/^(?:把|将)?(?:执行人|负责人|执行对象|指派给|分配给|给|让)/.test(correction))
      s = correction.replace(/^((?:把|将)?(?:执行人|负责人|执行对象))位(?=.+(?:所在|所属))/, "$1为");
    const choice = correction.replace(/^(?:选择|选中|选|换成|改为|改成)\s*/, "");
    const token = choice.split(/[，,。；;]/, 1)[0];
    const person = token.match(groupReference)?.[1];
    // Keep free-form README, title and requirement edits out of recipient parsing.
    if (person && (/^(?:选择|选中|选|换成|改为|改成)/.test(correction) ||
        /^(我|本人|自己)$/.test(person) || directory.members.some(m => m.name === person) ||
        (!/^(?:给|向|让|为|执行人|要求|标题|不)/.test(person) && nearestMembers(person,directory.members).length)))
      s = "执行人改为" + choice;
    else if (old && choice !== correction && directory.groups.some(g => g.name === choice))
      s = "执行人改为" + choice;
    const target = s.match(/^(?:把|将)?(再加上|加上|追加执行人|增加成员|添加成员|执行人|执行对象|负责人|指派给|分配给|派给|给|向|为|让)(?:改为|换成|改成|设为|是|为|[：:])?\s*(.+?)(?=(?:布置|创建|发布|下发|分派|安排|新建|指派|派发|发起|分配|(?:发|建)(?=(?:一个|一项|个|一条)?(?:任务|作业|待办))|[,，。；;\n]|$))/);
    if (target) {
      const name = clean(target[2]).replace(/(?:全体成员|全员|负责)$/, "");
      chat.targets = /加|增/.test(target[1]) && chat.targets ? chat.targets + "、" + name : name;
      s = clean(s.slice(target[0].length));
      explicitTarget = true;
    }
    const before = s;
    s = clean(s.replace(/^(?:布置并发布|布置和发布|布置|创建|发布|下发|分派|安排|新建|指派|派发|发起|新增|添加|分配|建|发)?(?:一个|个|一条|一份|一项)?(?:任务|作业|待办)(?:给|[：:])?/, m => m.endsWith("给") ? "给" : ""));
    const after = s.match(/^(?:给|派给|分配给|执行人[：:为是]?)\s*([^，,。；;「『“"《]+)/);
    if (after && !target) {
      chat.targets = clean(after[1]);
      s = clean(s.slice(after[0].length));
      explicitTarget = true;
    }
    const quote = s.match(/^(?:(?:任务)?(?:标题|名称)(?:改为|改成|为|是|[：:])?)?[「『“"《]([^」』”"》]+)[」』”"》]/);
    if (quote) {
      p.title = clean(quote[1]);
      s = clean(s.slice(quote[0].length));
    }
    const add = s.match(/(?:^|[，,。；;])\s*(?:再加上|加上|追加执行人|增加成员|添加成员)\s*([^，,。；;]+)$/);
    if (add) {
      chat.targets = [chat.targets, clean(add[1])].filter(Boolean).join("、");
      s = clean(s.slice(0, add.index));
      explicitTarget = true;
    }
    s = schedule(s, p, chat, directory.today);
    s = clean(s.replace(/(?:其[他它]不变|其余不变|其他保持不变)/g, ""));
    s = clean(s.replace(/^(?:把|将)?(?:任务)?(?:README|正文)?(?:改为|改成|换成|整理成|用)(?:Markdown\s*)?(有序列表|编号列表|清单|待办清单|无序列表|项目符号)(?:格式)?/i, (_, fmt) => {
      chat.format = /清单/.test(fmt) ? "checklist" : /编号|有序/.test(fmt) ? "numbered" : "bullets";
      chat.raw = false;
      return "";
    }));
    s = clean(s.replace(/(?:改为|改成)?(共同交付|一起提交|共享交付|共同提交|独立提交|分别提交|逐人提交)/, (_, mode) => {
      p.delivery = /共同|一起|共享/.test(mode) ? "shared" : "individual";
      return "";
    }));
    const subject = s.match(/^(?:(?:任务)?(?:标题|名称)|改名)(?:改为|改成|换成|为|叫|是|[：:])?\s*([^，,。；;]+)/);
    if (subject) {
      p.title = clean(subject[1]);
      s = clean(s.slice(subject[0].length));
    }
    if (s && !explicitTarget && (s.includes("#") || !chat.targets ||
      directory.members.some(m => m.name === s) || directory.groups.some(g => g.name === s))) {
      const part = s.split(/[，,。；;]/)[0];
      if (/^(本人|我|自己)$|#(?:组)?\d+$/.test(part) ||
        (!chat.targets && old?.title && nearestMembers(part, directory.members).length) ||
        [...directory.members, ...directory.groups].some(m =>
        part === m.name || part.startsWith(m.name + "和") || part.startsWith(m.name + "、"))) {
        chat.targets = part;
        explicitTarget = true;
        s = clean(s.slice(part.length));
      }
    }
    const req = s.match(/^(添加|追加|补充|再加|新增)?(?:任务|交付)?(?:要求|说明|内容|描述)(?:改为|改成|换成|是|为|[：:])?\s*([\s\S]+)/);
    if (req) {
      chat.requirements = req[1] ? [chat.requirements || p.title, req[2]].filter(Boolean).join("\n") : req[2];
      chat.raw = false;
    } else if (s && !p.title) {
      const first = clean(s.split(/[，,。；;\n]/)[0]);
      const title = clean(first.replace(/^(?:每人|各自)?(?:提交|交|完成|撰写)(?:一份|一个)?/, ""));
      p.title = title.slice(0, 120);
      chat.requirements = s;
    } else if (s && (quote || subject || (!old && before !== s))) {
      chat.requirements = s;
    } else if (s) {
      throw new DraftClarification("我没能确定要改哪一项。请说「执行人改为…」「标题改为…」「补充要求…」或「明天 18:00 截止」。");
    }
  }

  // Repair only the exact auto-generated placeholder from older drafts.
  if (explicitTarget && !chat.raw && !old?.chat?.targets && old?.title && p.title === old.title &&
      chat.requirements === old.title && /^(?:选择|选中|选)/.test(old.title) &&
      groupReference.test(old.title) && chat.targets === old.title.replace(/^(?:选择|选中|选)/, "")) {
    p.title = chat.requirements = "";
  }
  let error: DraftClarification | undefined;
  p.directIds = []; p.groupIds = []; p.targetNames = [];
  p.targetSnapshot = []; p.groupSnapshot = []; p.groupMemberIds = {};
  if (explicitTarget) {
    delete chat.memberCheck;
    const pending = chat.groupChoice;
    const selected = pending?.options.find(g => chat.targets === g.name + "#组" + g.id);
    if (!selected || !directory.groups.some(g => g.id === selected.id &&
        g.members?.some(m => m.id === pending?.memberId))) delete chat.referenceMember;
  }
  if (chat.targets && !chat.memberCheck) {
    try {
      groupTargets(chat, directory);
      if (!chat.memberCheck) {
        const names = resolveTargets(chat.targets, chat.targets, directory);
        Object.assign(p, withRoster({ ...p, ...names }, directory));
      }
    } catch (e) {
      if (!(e instanceof DraftClarification)) throw e;
      if (e.memberCheck) chat.memberCheck = e.memberCheck;
      else error = e;
    }
  }
  if (p.title.length > 120 || chat.targets.length > 1000) throw new DraftClarification("任务名称或执行对象过长，请缩短后重试。");
  p.description = render(p, chat);
  if (p.description.length > 20000) throw new DraftClarification("任务要求最多 20000 字。");
  const start = p.startsAt ? Date.parse(p.startsAt) : null;
  const end = p.deadlineDate ? Date.parse(p.deadlineDate + "T" + (p.deadlineTime || "23:59") + ":00+08:00") : null;
  const missing = [
    error?.message ?? (!chat.memberCheck && !p.targetSnapshot?.length ? "请告诉我执行人或小组的完整名称。" : ""),
    !p.title && "请告诉我任务名称或要完成的内容。",
    !chat.deadlineSet && "什么时候截止？也可以说「不设截止时间」。",
    start && start < now && "开始时间已过，请重新指定或说「立即开始」。",
    end && end <= Math.max(now, start ?? 0) && "请把截止时间设在当前时间和开始时间之后。",
  ].filter(Boolean);
  chat.incomplete = !!chat.memberCheck || !!missing.length;
  return {
    payload: p, text: missing.join("\n") || "任务草稿已整理好。请核对成员、时间和要求，点击「确认发布」后才会创建任务并通知成员。",
    followUps: error?.followUps?.map(choice => "执行人改为" + choice) ?? (!chat.deadlineSet ? ["不设截止时间"] : undefined),
  };
}

export function taskItems(p: CreateTaskPayload) {
  const first = { ...p };
  delete first.others;
  delete first.selected;
  return [first, ...p.others ?? []];
}

type TaskFile = { id: string; name: string };
export function advanceTask(question: string, directory: TaskDirectory, old?: CreateTaskPayload,
  file?: TaskFile, now = Date.now()): {
    payload: CreateTaskPayload; text: string; lead?: string; followUps?: string[];
  } {
  const items = old ? taskItems(old) : [];
  if (file && items.some(t => t.attachments?.some(f => f.id === file.id)))
    throw new DraftClarification("这个附件已在草稿中，请勿重复添加。");
  let active = old?.selected ?? 0;
  let instruction = question.trim().replace(/^(?:帮我|请|麻烦|替我|一下|\s)+/, "");
  if (old && !file) instruction = contextualReply(instruction, items[active], directory);
  let s = clean(instruction);
  let text = "", followUps: string[] | undefined;
  const add = s.match(/^(?:再|另)?(?:增加|添加|加上|加|新增|另建|新建|布置)(?:一项|一个|个|一条|项|条)?(?:新)?任务(?:[：:，,]\s*)?([\s\S]*)$/);
  const select = s.match(/^(?:把|将|给|在|切换到|修改|编辑|选择|查看|切到|切换|删除|删掉|移除|去掉|删)?(?:第([一二两三四五六七八九十\d]+)(?:个|项|条)?(?:任务)?|任务\s*([一二两三四五六七八九十\d]+))(?:的)?/);
  const adding = !!(!file && old && add && !/^(附件|文件)$/.test(add[1]) && /^(?:再|另|增加|添加|加|新增|新建)/.test(s));
  if (adding) {
    if (items.length >= 5) throw new DraftClarification("一次可以准备 5 项任务，请先核对并发布这一批。");
    const current = items[active];
    const instruction = clean(add![1]);
    // Only copy the people and schedule. Never copy an attachment or README across tasks.
    const seed: CreateTaskPayload = {
      title:"", description:"", directIds:[], groupIds:[], targetNames:[],
      delivery:current.delivery, startsAt:current.startsAt, deadlineDate:current.deadlineDate,
      deadlineTime:current.deadlineTime,
      chat:{ targets:current.chat!.targets, requirements:"", deadlineSet:current.chat!.deadlineSet, incomplete:true },
    };
    const next = reviseTask(instruction, directory, seed, file, now);
    items.push(next.payload);
    active = items.length - 1;
    text = "已新增第 " + items.length + " 项，默认沿用上一项的执行人和时间。" + next.text;
    followUps = next.followUps;
  } else {
    if (select && old && !file) {
      active = numberOf(select[1] || select[2]) - 1;
      if (!items[active]) throw new DraftClarification("这份草稿中没有该序号，请按卡片上的任务编号选择。");
      instruction = instruction.slice(select[0].length).replace(/^[，,、：:\s。；;]+/, "");
      s = clean(instruction);
    }
    const removing = old && ((select && (/^(?:删除|删掉|移除|去掉|删)/.test(select[0]) && !s ||
      /^(?:删除|删掉|移除|去掉)$/.test(s))) || /^(?:删除|删掉|移除)(?:当前|这个|本项)任务$/.test(s));
    if (removing) {
      if (items.length === 1) throw new DraftClarification("只剩一项任务。点击卡片上的「取消」即可丢弃整份草稿。");
      items.splice(active, 1);
      text = "已从草稿移除第 " + (active + 1) + " 项，未更改任何已发布任务。";
      active = Math.min(active, items.length - 1);
    } else if (old && !file && ((select && !s) || /^(?:再)?(?:添加|增加|上传|补充|补个|加个|加)(?:一个|个|一份)?(?:任务)?(?:附件|文件)$/.test(s))) {
      text = s ? "点输入框旁的「上传任务附件」选文件，文件会加到第 " + (active + 1) + " 项。" :
        "正在编辑第 " + (active + 1) + " 项。可以继续修改 README、时间或附件。";
    } else {
      if (select && old) instruction = instruction.replace(/^(?:改为|改成|换成)/,"标题改为");
      const next = reviseTask(instruction, directory, items[active], file, now);
      items[active] = next.payload;
      text = next.text;
      followUps = next.followUps;
    }
  }
  const [payload, ...others] = items;
  payload.selected = active;
  if (others.length) payload.others = others;
  const incomplete = items.findIndex(t => t.chat?.incomplete);
  if (incomplete >= 0 && !items[active].chat?.incomplete) {
    text = "第 " + (incomplete+1) + " 项还没填完，请先补齐再一起发布。";
    followUps = ["编辑第" + (incomplete+1) + "项"];
  }
  const check = items[active].chat?.memberCheck;
  if (check) {
    const options = check.options.filter(o => directory.members.some(m => o.id === m.id && o.name === m.name));
    const current = { ...check, options };
    items[active].chat = { ...items[active].chat!, memberCheck: current };
    const prompt = memberPrompt(current, directory);
    if (check.groupTarget) {
      if (options.length > 1 && options.every(m => m.name === check.raw))
        prompt.lead = "有多位「" + check.raw + "」，请选择要查找小组的成员。";
      prompt.lead += " 核对后将查找这位成员所在的小组。";
    }
    return { payload, ...prompt, text: options.length
      ? "选人只会更新草稿。也可以直接回复正确的姓名。"
      : "其他任务信息已保留，补充执行人后可以继续编辑。" };
  }
  return { payload, text, followUps };
}
