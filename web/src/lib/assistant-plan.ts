// Calendar arithmetic uses UTC midnight keys for Shanghai civil dates.
const dayMs = 86400000;
function shift(today: string, n: number) {
  return new Date(Date.parse(today) + dayMs * n).toISOString().slice(0, 10);
}
export function dateKeys(q: string, today: string): string[] {
  const weekday = (new Date(today).getUTCDay() + 6) % 7;
  const festival = q.match(/元旦/);
  if (festival) {
    const year = Number(today.slice(0, 4)) + (today.slice(5) > "01-01" ? 1 : 0);
    return [year + "-01-01"];
  }
  const nextMonth = q.match(/下个?月\s*(\d{1,2})\s*[日号]?/);
  if (nextMonth) {
    const base = new Date(today.slice(0, 7) + "-01T00:00:00Z");
    base.setUTCMonth(base.getUTCMonth() + 1);
    const key = base.getUTCFullYear() + "-" + String(base.getUTCMonth() + 1).padStart(2, "0") + "-" + nextMonth[1].padStart(2, "0");
    return Number.isFinite(Date.parse(key)) && shift(key, 0) === key ? [key] : [];
  }
  const explicit = q.match(/(?:(\d{4})\s*[年-]\s*)?(\d{1,2})\s*[月-]\s*(\d{1,2})\s*[日号]?/);
  if (explicit) {
    const monthDay = explicit[2].padStart(2, "0") + "-" + explicit[3].padStart(2, "0");
    const currentYear = Number(today.slice(0, 4));
    const year = explicit[1] || String(currentYear);
    if (!explicit[1]) {
      const candidates = [currentYear - 1, currentYear, currentYear + 1]
        .map(y => `${y}-${monthDay}`)
        .filter(key => Number.isFinite(Date.parse(key)) && shift(key, 0) === key)
        .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(today)) - Math.abs(Date.parse(b) - Date.parse(today)));
      return candidates.length ? [candidates[0]] : [];
    }
    const key = [
      year,
      monthDay.slice(0, 2),
      monthDay.slice(3),
    ].join("-");
    return Number.isFinite(Date.parse(key)) && shift(key, 0) === key
      ? [key]
      : [];
  }
  const week = q.match(
    /(下下|下|上|本|这)?(?:周|星期|礼拜)([一二三四五六日天末])?/,
  );
  if (week) {
    const monday = shift(
      today,
      ({ 下下: 14, 下: 7, 上: -7 }[week[1]] ?? 0) - weekday,
    );
    if (week[2] === "末") return [shift(monday, 5), shift(monday, 6)];
    if (week[2])
      return [
        shift(monday, "一二三四五六日".indexOf(week[2].replace("天", "日"))),
      ];
    return Array.from({ length: 7 }, (_, i) => shift(monday, i));
  }
  const relative = q.match(/后天|明天|明日|明早|明晚|昨天|昨日|今天|今日/);
  const offset = relative?.[0].startsWith("后")
    ? 2
    : relative?.[0].startsWith("明")
      ? 1
      : relative?.[0].startsWith("昨")
        ? -1
        : 0;
  return [shift(today, offset)];
}
export function minutesRequested(q: string) {
  const duration = q.match(/(\d+(?:\.\d+)?|一|两|二|三|四|半)个?(小时|分钟)/);
  if (!duration) return 0;
  const value =
    { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 半: 0.5 }[duration[1]] ??
    Number(duration[1]);
  return Math.ceil(value * (duration[2] === "小时" ? 60 : 1));
}
export function windowFor(q: string): [string, string] {
  if (/上午|早上|明早/.test(q)) return ["00:00", "12:00"];
  if (/下午/.test(q)) return ["12:00", "18:00"];
  if (/晚上|明晚|今晚/.test(q)) return ["18:00", "24:00"];
  return ["00:00", "24:00"];
}

// Only the instruction can request a change. A task title or a past turn cannot.
export function instructionOf(q: string) {
  return q
    .replace(/[「『“"《][^」』”"》]*[」』”"》]/gu, " ")
    .replace(/\s+/gu, " ")
    .split(/[：:]/u, 1)[0]
    .trim();
}

const mutation = /下发|分派|建个|发个任务|删除|修改|发布|新建|创建|发起|新增|取消|提交|布置|派发|派给|派(?=个|给)|发(?=个|一|条)?(?=任务|作业|待办)|分配|指派|添加|编辑|重开|写入|建(?:一条|一个|一项|一|个|条)?(?:任务|作业|待办)|标记(?:通知|消息)?(?:为|成)?已读|标为已读|设为?已读|设成已读|全部已读|清空|提醒我|帮我改|帮我约|安排.*(?:任务|作业|待办)|(?:记录|登记|记)(?:一条|一下|一个)?(?:我的)?(?:个人)?(?:工作|进展|进度)|工作日志.*补/;
const naturalTaskVerb = /发(?:个|一个|一项|一条|一|条)?(?:任务|作业|待办)|建(?:一条|一个|一项)?(?:任务|作业|待办)|(?:任务|作业|待办).*(?:派给|分给|指派给)/;
const naturalWorkVerb = /记到.*(?:个人进度|工作记录|工作日志)/;
const negative = /暂时不|暂时别|先别|不要|不要|无需|不用|不必|不想|不能|不需要|不允许|不打算|先不|暂不|别(?!的|字)|勿|禁止|停止|放弃|撤回|拒绝|不再|不(?:要)?给|不(?:创建|新建|发布|布置|标记|设为|记录|提交|分配|安排|添加)/;
const inquiry = /有哪些|有哪几|哪[些个条位]|什么|怎么|如何|是否|有没有|多少|需要我|谁|为什[么麽]|能否|可以吗|可以不可以|(?:吗|么|呢|没|了吗)[？?。！!]*$|[?？]|(?:发布|创建|布置|提交|发起)人|(?:新建|发布|创建|布置|提交|发起)的(?:任务|小组|消息|通知|作业)|^(?:请问|查询|查看|查一下|帮我查|找出|看看|显示|列出|已提交)/;

export function changeRequest(q: string) {
  const instruction = instructionOf(q);
  if (!mutation.test(instruction) && !naturalTaskVerb.test(instruction) && !naturalWorkVerb.test(instruction)) {
    if (negative.test(q) && /已读|布置任务|记录(?:工作|进展)|工作日志|不要记/.test(q)) return "clarify";
    return "none";
  }
  const outsideQuotes = q.replace(/[「『“"《][^」』”"》]*[」』”"》]/gu, " ");
  const noDeadline = /先不设截止(?:日期|时间|日)?|不设截止(?:日期|时间|日)?/;
  if (negative.test(outsideQuotes.replace(noDeadline, "")) || /请勿|算了|先等等|暂缓操作/.test(outsideQuotes)) return "clarify";
  if (inquiry.test(instruction) || /^(?:我|今天我|昨天我|我今天|我昨天)(?:已|刚|刚刚)?(?:向.+?)?(?:给.+?)?(?:发布|创建|布置|提交)了/.test(instruction)) return "query";
  if (/已读/.test(instruction) && /[：:「『“"《]|仅|只|排除|除了|除外|保留/.test(q))
    return "clarify";
  if (/(?:这|那|第|一|某).{0,4}(?:通知|消息).*已读/.test(instruction))
    return "clarify";
  return "write";
}

// Keep explicit laboratory operations on the site, also in "general chat".
// Only the current message may initiate a draft. Never use history or model output.
export function deliveryIntent(question: string) {
  const head = instructionOf(question);
  if (negative.test(head)) return false;
  return /退回|打回|重交|补交|重新提交|待验收|验收成果|成果验收|验收意见|版本对比|对比.*版本|成果对比|成果差异|被驳回|任务\s*#\d+|提交(?:任务|成果)|提交.*(?:为什么|还缺|缺少)/.test(head)
    && /任务|成果|验收|交付|退回|打回|重交|补交|驳回/.test(head);
}

export function siteOperation(question: string) {
  const action = changeRequest(question);
  return /接入|MCP/i.test(question) || deliveryIntent(question) || action === "write" || action === "clarify" ||
    /(?:布置|发布|派发|发起|指派|分配|创建|新建|安排|下发|分派|派给|发个).{0,48}(?:任务|作业|待办)/.test(instructionOf(question));
}

export function plan(question: string, history: { q: string }[]) {
  let q = question.trim();
  if (/接入|MCP/i.test(q) && /如何|怎么|配置|教程|接入中心/.test(q) && !/布置|发布/.test(q)) return {kind:"connect",q};
  const action = changeRequest(q);
  if (deliveryIntent(q) && action !== "clarify" && !/(?:布置|发布|派发|指派|新建|创建|记录|标记)/.test(instructionOf(q))) return { kind: "delivery", q };
  if (action === "clarify" || action === "write") return { kind: action, q };
  if (action === "query") {
    if (/通知|消息/.test(q)) return { kind: "notifications", q };
    if (/任务|作业|待办|提交/.test(q)) return { kind: "tasks", q };
  }
  const prior = history.slice(-6).map((h) => h.q);
  const last = prior.at(-1) ?? "";
  const follow =
    /^(那|再|换成|改成)?(详细|具体|几点|在哪|哪里|什么时间|同一时间|什么地点|老师|谁上|多久|什么时候|截止|有谁|哪些人|成员|上午|下午|晚上|早上|明天|后天|昨天|今天|上周|这里面|其中|只看|只留|最早|能连续|按这个|压缩|每个|只算|说错了|换成周)/.test(
      q,
    );
  if (follow && last && !/任务|课表|通知|小组|周报/.test(q)) {
    const context = prior
      .slice()
      .reverse()
      .find((text) =>
        /课|空闲|有空|任务|通知|小组|项目组|周报|工作|本周|明天|今天|昨天|周[一二三四五六日天]/.test(
          text,
        ),
      );
    if (context) {
      const timeFollow = q.match(/^(?:那|换成)?(上午|下午|晚上|早上)/)?.[1];
      q = q + " " + (timeFollow ? context.replace(/上午|下午|晚上|早上/g, "") : context);
    }
  }
  if (follow && !last && /^(那|再|换成|改成)/.test(q)) return { kind: "clarify", q };
  if (/^(那|换成)?(上午|下午|晚上|早上)(呢|呢？|呢\?|？)?$/.test(q) && last)
    q = last.replace(/上午|下午|晚上|早上/g, "") + " " + q;
  if (/小组|项目组|组成员|组有谁|分组|组长|角色|共同加入|名单|几个组|各个组/.test(q) &&
      !/共同空闲|空档|没课|空着|有空/.test(q))
    return { kind: "groups", q };
  if (/共同|大家|大伙|咱们|组会|空闲|有空|没课|空着|空档|全员|所有人|全组/.test(q) && !/我(今天|明天)?没课/.test(q))
    return { kind: "availability", q };
  if (/周报|工作记录|工作小结|工作成果|工作汇总|本周工作|发言稿/.test(q)) return { kind: "report", q };
  if (/图谱|关系图|和谁协作|哪些成员协作/.test(q)) return { kind: "graph", q };
  if (/通知|消息|提醒|公告|消息中心/.test(q)) return { kind: "notifications", q };
  if (/任务|待办|截止|验收|协作任务|活儿|交上去|派新|最迟.*交|负责.*交/.test(q)) return { kind: "tasks", q };
  if (/接入|MCP/i.test(q)) return { kind: "connect", q };
  if (
    /课|日程|安排|明天|今天|后天|昨天|下周|本周|周[一二三四五六日天末]|星期|礼拜|\d+月/.test(
      q,
    )
  ) {
    if (!/课/.test(q) && /共同|组会|空闲|有空/.test(last))
      return {
        kind: "availability",
        q:
          last.replace(
            /(?:[上下本这]?周[一二三四五六日天末]?|[今明后昨]天|上午|下午|晚上)/g,
            "",
          ) +
          " " +
          q,
      };
    return { kind: "courses", q };
  }
  return { kind: "unknown", q };
}
