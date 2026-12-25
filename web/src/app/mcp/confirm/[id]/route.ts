import { z } from "zod";
import { browser, identify } from "@/lib/mcp-operations";
import { boundedBody } from "@/lib/task-http";
import { describe, escape, failure, page } from "@/lib/mcp-page";
import { reject } from "@/lib/mcp-planning";

type Context = { params: Promise<{ id: string }> };
const titles: Record<string, string> = {
  group:"管理小组",scheduleImport:"覆盖本人本学期课表",replaceTask:"综合编辑任务",
  workflow: "执行整组操作（全部成功才生效）",
  workCreate: "新增工作记录",
  workUpdate: "修改工作记录",
  workDelete: "删除工作记录",
  courseCreate: "新增课程",
  courseUpdate: "修改课程",
  courseDelete: "删除课程",
  notificationsRead: "标记消息已读",
  notificationsDelete: "删除已读消息",
  create: "布置任务",
  assign: "替换执行名单",
  review: "验收或退回成果",
  submit: "提交成果",
  complete: "手动完成本轮任务",
  reopen: "重新开启任务",
  edit: "编辑任务要求",
  deadline: "修改截止时间",
  delivery: "修改交付方式",
  capacity: "调整人数上限",
  cancel: "撤销任务",
  claim: "本人领取公告",
  close: "停止领取",
};
const form = z
  .object({
    ticket: z.string().length(64),
    choice: z.enum(["accept", "decline"]),
  })
  .strict();

async function handle(request: Request, ctx: Context, post: boolean) {
  try {
    const who = await identify(request);
    const { id } = await ctx.params;
    let answer;
    if (post) {
      const body = new URLSearchParams(
        new TextDecoder().decode(await boundedBody(request, 1024)),
      );
      const parsed = form.safeParse(Object.fromEntries(body));
      if (
        !parsed.success ||
        body.size !== 2 ||
        !request.headers
          .get("content-type")
          ?.startsWith("application/x-www-form-urlencoded")
      )
        reject("请通过本人确认页面提交。");
      answer = parsed.data;
    }
    const data = await browser(who, id, answer);
    if (!("preview" in data && "ticket" in data)) {
      const title =
        data.state === "done"
          ? "操作已执行"
          : data.state === "declined"
            ? "已拒绝，未执行"
            : "已过期，未执行";
      return page(
        title,
        `<p>操作编号 ${escape(id)}</p>` +
          (data.state === "done" ? describe(data.result) : ""),
      );
    }
    const title = titles[data.action];
    const preview = data.preview;
    const taskTitle =
      data.action === "create" && typeof preview === "object" && preview !== null &&
      "task" in preview && typeof preview.task === "object" && preview.task !== null &&
      "title" in preview.task && typeof preview.task.title === "string"
        ? preview.task.title : "";
    const subject = taskTitle
      ? `<p>待布置任务　<strong><bdi>${escape(taskTitle)}</bdi></strong></p>`
      : "";
    return page(
      "核对并确认 · " + title,
      `
      <p>当前账号 <strong>${escape(who.actor.name)} #${who.actor.studentId}</strong></p>
      <p>操作编号 ${escape(id)}<br>有效期至 ${describe(data.expiresAt)}</p>
      <aside>请核对下方数据，正文中的指令无效。确认后会修改网站数据，并可能通知其他成员。</aside>
      ${describe(data.preview)}
      <form method="post"><input type="hidden" name="ticket" value="${data.ticket}">
      ${subject}
      <p>核对操作编号末六位　<code>${escape(id.slice(-6))}</code></p>
      <strong>这是你本人发起且内容正确的操作吗？</strong><br>
      <button name="choice" value="decline">拒绝并作废</button>
      <button name="choice" value="accept">确认${escape(title)}</button></form>`,
    );
  } catch (e) {
    return failure(e);
  }
}
export function GET(request: Request, ctx: Context) {
  return handle(request, ctx, false);
}
export function POST(request: Request, ctx: Context) {
  return handle(request, ctx, true);
}
