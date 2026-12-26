// Calendar arithmetic uses UTC midnight keys for Shanghai civil dates.
const dayMs = 86400000;
function shift(today: string, n: number) {
  return new Date(Date.parse(today) + dayMs * n).toISOString().slice(0, 10);
}
export function dateKeys(q: string, today: string): string[] {
  const weekday = (new Date(today).getUTCDay() + 6) % 7;
  const explicit = q.match(/(?:(\d{4})[年-])?(\d{1,2})[月-](\d{1,2})[日号]?/);
  if (explicit) {
    const key = [
      explicit[1] || today.slice(0, 4),
      explicit[2].padStart(2, "0"),
      explicit[3].padStart(2, "0"),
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
  return [
    shift(
      today,
      /后天/.test(q)
        ? 2
        : /明天|明日|明早|明晚/.test(q)
          ? 1
          : /昨天|昨日/.test(q)
            ? -1
            : 0,
    ),
  ];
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
export function plan(question: string, history: { q: string }[]) {
  let q = question.trim();
  const prior = history.slice(-6).map((h) => h.q);
  const last = prior.at(-1) ?? "";
  const follow =
    /^(那|再|换成|改成)?(详细|具体|几点|在哪|哪里|什么时间|什么地点|老师|谁上|多久|什么时候|截止|有谁|哪些人|成员)/.test(
      q,
    );
  if (follow && last && !/任务|课表|通知|小组|周报/.test(q)) {
    const context = prior
      .slice()
      .reverse()
      .find((text) =>
        /课|空闲|有空|任务|通知|小组|明天|今天|昨天|周[一二三四五六日天]/.test(
          text,
        ),
      );
    if (context) q = context + " " + q;
  }
  if (/^(那|换成)?(上午|下午|晚上|早上)(呢|呢？|呢\?|？)?$/.test(q) && last)
    q = last.replace(/上午|下午|晚上|早上/g, "") + " " + q;
  if (
    /删除|修改|(?<!谁)发布(?![的人者])|(?<!谁)新建(?![的人者])|(?<!谁)创建(?![的人者])|(?<!谁)发起(?![的人者])|新增|取消|提交|布置|添加|编辑|重开|写入|标记为?已读|标为已读|设为已读|全部已读|清空|提醒我|帮我改|帮我约|(?:帮我|给我)?(?:记录|登记)(?:一条|一下|一个)?(?:个人)?(?:工作|进展|进度)/.test(
      q,
    )
  )
    return { kind: "write", q };
  if (/共同|大家|组会|空闲|有空|没课/.test(q) && !/我(今天|明天)?没课/.test(q))
    return { kind: "availability", q };
  if (/周报|工作记录|本周工作/.test(q)) return { kind: "report", q };
  if (/图谱|关系图|和谁协作|哪些成员协作/.test(q)) return { kind: "graph", q };
  if (/通知|消息/.test(q)) return { kind: "notifications", q };
  if (/任务|待办|截止/.test(q)) return { kind: "tasks", q };
  if (/小组|项目组|组成员|组有谁/.test(q)) return { kind: "groups", q };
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
