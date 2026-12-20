import "server-only";
import { TaskError } from "./task-service";

export function escape(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "�");
}
const labels: Record<string, string> = {
  action: "操作",operation:"变更方式",affected:"可能受影响的进行中任务",normalized:"导入后的课表",slots:"节次",semester:"学期",groupId:"目标小组",target:"目标成员",notice:"注意事项",addedFiles:"新增附件",retained:"保留附件",removedFileIds:"移除附件编号",
  steps: "操作明细",
  atomic: "全部成功才生效",
  course: "课程",
  record: "工作记录",
  notifications: "消息范围",
  message: "消息正文",
  recordId: "工作编号",
  courseId: "课程编号",
  results: "各项结果",
  task: "任务要求",
  taskId: "任务编号",
  title: "标题",
  description: "内容",
  directIds: "直接成员编号",
  groupIds: "小组编号",
  groupNames: "小组名称",
  personalAssignments: "个人分工",
  studentId: "成员编号",
  kind: "任务类型",
  delivery: "提交方式",
  deadline: "截止时间",
  previousDeadline: "原截止时间",
  startsNewRound: "将开启新一轮",
  memberCount: "当前人数",
  nextRound: "新轮次",
  claimsOpen: "新一轮开放领取",
  capacity: "人数上限",
  fileIds: "附件编号",
  files: "附件",
  notifyCount: "预计通知人数",
  members: "执行名单",
  groups: "小组",
  round: "轮次",
  revision: "修订号",
  roundId: "轮次编号",
  overdue: "已逾期",
  version: "成果版本",
  submission: "本次验收成果",
  submissionId: "成果编号",
  previous: "变更前内容",
  generation: "加入批次",
  missing: "未提交人员",
  added: "新增成员",
  removed: "移出成员",
  name: "名称",
  author: "提交人",
  subject: "成果归属",
  authorId: "提交人编号",
  status: "状态",
  latest: "当前成果",
  reason: "验收意见",
  decision: "决定",
  effect: "影响",
  autoComplete: "将自动完成",
  before: "原范围",
  after: "新范围",
  targets: "拟替换的范围",
  body: "成果说明",
  links: "链接",
  size: "字节数",
  id: "编号",
  confirmedAt: "执行时间",
  taskStatus: "任务状态",
};
const enums: Record<string, string> = {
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
  assign: "调整执行人员",
  submit: "提交成果",
  review: "验收成果",
  complete: "手动完成任务",
  reopen: "重新开启任务",
  edit: "编辑任务要求",
  deadline: "修改截止时间",
  delivery: "修改交付方式",
  capacity: "调整人数上限",
  cancel: "撤销任务",
  claim: "本人领取公告",
  close: "停止领取",
  cancelled: "已撤销",
  approve: "通过",
  return: "退回",
  approved: "已通过",
  pending: "待验收",
  returned: "已退回",
  individual: "个人提交",
  shared: "共同提交",
  announcement: "公告",
  assigned: "指定",
  active: "进行中",
  completed: "已完成",
};
export function describe(value: unknown, field = ""): string {
  if (value == null) return "无";
  if (Array.isArray(value))
    return value.length
      ? value.map((v) => `<div class="item">${describe(v)}</div>`).join("")
      : "无";
  if (value instanceof Date)
    return (
      escape(value.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })) +
      " 北京时间"
    );
  if (typeof value === "object")
    return (
      "<dl>" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(
          ([k, v]) =>
            `<dt>${escape(labels[k] ?? k)}</dt><dd>${describe(v, k)}</dd>`,
        )
        .join("") +
      "</dl>"
    );
  if (typeof value === "boolean") return value ? "是" : "否";
  if (
    ["action", "kind", "decision", "delivery", "status", "taskStatus"].includes(
      field,
    ) &&
    Object.hasOwn(enums, String(value))
  )
    return escape(enums[String(value)]);
  if (["deadline", "previousDeadline", "confirmedAt"].includes(field))
    return describe(new Date(String(value)));
  return `<bdi>${escape(value)}</bdi>`;
}
export function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} · HenuBCI</title><style>
  *{box-sizing:border-box}body{font:16px/1.6 system-ui;color:#163345;background:#f4f7f9;margin:0}
  main{max-width:780px;margin:4vh auto;padding:clamp(16px,4vw,36px);background:white;border:1px solid #dae4e9;border-radius:18px;overflow-wrap:anywhere}
  header{color:#007662;font-weight:700;letter-spacing:.05em}h1{font-size:26px;margin:14px 0}
  dl{margin:0}dt{font-size:14px;color:#456372;margin-top:10px}dd{margin:0;padding:3px 0 5px;border-bottom:1px solid #edf0f3}
  dd dl,.item{padding-left:12px;border-left:2px solid #d3e5e3}bdi{white-space:pre-wrap}
  form,aside{margin-top:22px;padding:16px;border-radius:12px;background:#ecf7f4}
  button,a{display:inline-block;border:0;padding:11px 18px;margin:10px 8px 0 0;font:inherit;color:white;background:#006f5e;border-radius:9px;cursor:pointer}
  button[value=decline]{background:#415665}input{max-width:100%}
  </style></head><body><main><header>HenuBCI / MCP</header><h1>${escape(title)}</h1>${body}</main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "same-origin",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      },
    },
  );
}
export function failure(e: unknown) {
  if (e instanceof TaskError)
    return page(
      "操作未完成",
      `<p>${escape(e.message)}</p>` +
        (e.status === 401
          ? '<a href="/login" target="_blank" rel="noopener">登录后返回此页刷新</a>'
          : ""),
      e.status,
    );
  return page("暂时无法核对", "请先查询操作状态，再决定是否重新预览。", 500);
}
