"use strict";
const $ = (id) => document.getElementById(id);
const paths = {
  all: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  web: "M3 4h18v13H3zM8 21h8M12 17v4",
  mini: "M9 11v3a4 4 0 1 0 4 4M15 13v-3a4 4 0 1 0-4-4M9 14l6-4",
  mcp: "M8 6L2 12l6 6m8-12 6 6-6 6M14 3l-4 18",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  chart: "M2 20h20M4 20V12h5v8M9 12V8h5v12M14 8V4h5v16",
  eye: "M2 12Q12 -4 22 12Q12 28 2 12zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  bell: "M4 17c4-4-1-11 8-13 9 2 4 9 8 13zM10 20h4M12 4V2",
  pie: "M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8",
  refresh: "M20 4v6h-6M20 10a8.5 8.5 0 1 0-2 8",
  moon: "M9 3a9 9 0 1 0 12 12A11 11 0 0 1 9 3M17 3v5m-2.5-2.5h5",
  sun: "M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  home: "M3 10l9-8 9 8v11h-6v-7H9v7H3z",
  down: "M6 9l6 6 6-6",
  save: "M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5",
  list: "M3 4h18v16H3zM7 9h10M7 14h10",
};
const icon = (k) => '<svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[k] + '"/></svg>';
const pages = {
  web: {
    "/assistant": "AI 助手",
    "/ai-connect": "AI 接入",
    "/mcp": "MCP 接入",
    "/dashboard": "课表总览",
    "/my-schedule": "我的课表",
    "/tasks": "任务协作",
    "/availability": "共同空闲",
    "/members": "成员列表",
    "/notifications": "消息中心",
    "/groups": "项目小组",
    "/tasks/:id": "任务详情",
    "/members/:id": "成员课表",
    "/groups/:id": "小组详情",
    "/tasks/new": "发布任务",
    "/graph": "关系图谱",
    "/": "网站首页",
    "/login": "登录",
    "/register": "注册",
    "/registration": "注册进度",
    "/other": "其他页面",
  },
  mini: {
    "pages/schedule/index": "成员课表",
    "pages/tasks/list": "任务协作",
    "pages/free/index": "共同空闲",
    "pages/work/index": "工作记录",
    "pages/inbox/index": "消息中心",
    "pages/workbench/index": "个人工作台",
    "pages/me/index": "我的",
    "pages/index/index": "小程序首页",
    "pages/tasks/detail": "任务详情",
    "pages/tasks/preview": "附件预览",
    "pages/tasks/editor": "编辑任务",
    "pages/schedule/manage": "课表管理",
    "pages/inbox/explore": "消息检索",
    "pages/reminders/index": "微信提醒",
    other: "其他页面",
  },
  mcp: {
    get_my_schedule: "个人课表",
    list_tasks: "任务列表",
    get_my_dashboard: "个人工作台",
    find_common_free_time: "共同空闲",
    list_notifications: "消息查询",
    get_task_detail: "任务详情",
    list_work_records: "工作记录",
    get_connection_status: "连接状态",
    get_current_user: "当前用户",
    search_members: "成员查询",
    list_task_attachments: "任务附件",
    get_task_attachment: "读取附件",
    preview_attachment: "预览附件",
    download_attachment: "下载附件",
  },
};
const labels = { all: "访问总览", web: "网站统计", mini: "微信小程序", mcp: "MCP 调用" };
const csvHead = "date,platform,path,count,ok,ms";
const bj = () => new Date(Date.now() + 28800000).toISOString();
const shift = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const md = (d) => d.slice(5).replace("-", "/");
const num = (n) => n.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
const pct = (x, y) => (y ? num((x / y) * 100) + "%" : "—");
const sum = (rows) => rows.reduce((v, r) => v + r.n, 0);
const key = (r) => pages[r.p][r.path];
const group = (rows, fn) => {
  const g = new Map();
  for (const r of rows) {
    let k = fn(r);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  }
  return Array.from(g);
};
function metrics(rows) {
  const n = sum(rows),
    ok = sum(rows.filter((r) => r.ok)),
    avg = n ? rows.reduce((a, r) => a + r.ms * r.n, 0) / n : 0;
  let left = Math.ceil(0.95 * n),
    p95 = 0;
  for (const r of rows.slice().sort((a, b) => a.ms - b.ms)) {
    left -= r.n;
    if (left <= 0) {
      p95 = r.ms;
      break;
    }
  }
  return { n, ok, avg, p95 };
}
function csv(rows) {
  return [
    csvHead,
    ...rows.map((r) => [r.d, r.p, r.path, r.n, r.ok === null ? "" : Number(r.ok), r.ms].join(",")),
  ].join("\n");
}
function download(text, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function tabs(id, choices, current, cb, icons = false) {
  const box = $(id);
  box.replaceChildren();
  for (const [k, v] of Object.entries(choices)) {
    const b = document.createElement("button");
    b.setAttribute("aria-pressed", String(k === String(current)));
    if (icons) b.innerHTML = icon(k);
    b.append(v);
    b.onclick = () => {
      cb(k);
      render();
      $(id).querySelector("[aria-pressed=true]")?.focus({ preventScroll: true });
    };
    box.append(b);
  }
}
let rows = [],
  scope = "all",
  days = 7,
  filter = "",
  rank = "n",
  chart = "calls",
  showAll = false,
  selection = [],
  updated;
let toastTimer;
function toast(s) {
  $("toast").textContent = s;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 2500);
}
function switchScope(v) {
  scope = v;
  filter = "";
  rank = "n";
  chart = "calls";
  showAll = false;
}
const bar = (value, max) =>
  '<span class="track"><i style="width:' + (max ? (value / max) * 100 : 0) + '%"></i></span>';
const unit = (x, s) => x + "<small>" + s + "</small>";
const cell = (a, b) => '<div class="card"><span class="muted">' + a + "</span><strong>" + b + "</strong></div>";
const empty = '<div class="empty">所选范围暂无记录。</div>';
Object.assign(pages.mcp, {
  diagnose_connection: "连接诊断",
  get_cache_status: "缓存状态",
  clear_preview_cache: "清理预览",
  search_tasks: "搜索任务",
  get_task_full_context: "任务完整上下文",
  compare_task_versions: "对比任务版本",
  read_attachment_text: "附件文本",
  search_attachment_content: "搜索附件",
});
const menu = {
  all: "访问总览",
  people: "活跃留存",
  features: "功能排行",
  tasks: "任务协作",
  ai: "AI 调用",
  mcp: "MCP 分析",
  system: "运行监控",
};
Object.assign(paths, {
  ai: "M10 3L12.8 10 20 13 12.8 16 10 23 7.2 16 1 13 7.2 10zM19 1V7M16 4H22",
  people: "M15 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M3 21a8 8 0 0 1 16 0M18 4q5 3 0 7M21 15l2 5",
  features: paths.chart,
  tasks: "M6 4H3v17h18V4h-3M8 2h8v5H8zM8 14l3 3 5-6",
  system: "M2 12h5l3-9 5 18 3-9h4",
  exit: "M11 3H3v18h8M8 12h13M16 7l5 5-5 5",
});
let page = "all",
  insights = {},
  auth = "",
  epoch = 0;
const escapeHTML = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const dt = (v) => {
  if (!v || !Number.isFinite(Date.parse(v))) return "—";
  const t = new Date(Date.parse(v) + 28800000).toISOString();
  return md(t.slice(0, 10)) + " " + t.slice(11, 16);
};
const section = (title, content, note = "", badge = "") =>
  '<article><div class="heading"><h2>' +
  title +
  "</h2><small>" +
  badge +
  "</small></div>" +
  content +
  (note ? '<p class="note">' + note + "</p>" : "") +
  "</article>";
const tiles = (items) => '<div class="tiles">' + items.map(([k, v]) => cell(k, v)).join("") + "</div>";
const item = (name, value, detail = "") =>
  '<div class="item"><span>' +
  name +
  "</span><strong>" +
  value +
  "</strong>" +
  (detail ? "<small>" + detail + "</small>" : "") +
  "</div>";
const table = (heads, values) =>
  "<table><thead><tr>" +
  heads.map((h) => "<th>" + h + "</th>").join("") +
  "</tr></thead><tbody>" +
  values.map((row) => "<tr>" + row.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") +
  "</tbody></table>";
const pair = (a, b) => '<div class="pair">' + a + b + "</div>";
const missing = '<p class="muted">暂时无法读取，请稍后刷新。</p>';
const zero = '<p class="muted">所选期间暂无记录。</p>';
const timeRange = (d, end) => d >= shift(end, 1 - days) && d <= end;
const countBy = (items) => {
  const counts = new Map();
  for (const [name, n] of items) counts.set(name, (counts.get(name) || 0) + n);
  return [...counts].sort((a, b) => b[1] - a[1]);
};
function ranking(items) {
  if (!items.length) return zero;
  return (
    '<div class="distribution">' +
    items
      .map(
        ([name, n]) =>
          "<span>" + escapeHTML(name) + "</span>" + bar(n, items[0][1]) + "<strong>" + num(n) + " 次</strong>",
      )
      .join("") +
    "</div>"
  );
}
const sums = (arr) => arr.reduce((a, b) => a + b, 0);
function people() {
  const { activity: a, traffic: t } = insights;
  let cards = "";
  if (t?.active)
    cards = tiles([
      ["今日访客", t.active[0]],
      ["近 7 天访客", t.active[1]],
      ["近 30 天访客", t.active[2]],
      ["期间访问次数", formatN(t.visits?.[days === 7 ? 0 : 1])],
    ]);
  const activity = section(
    "成员活跃",
    a?.active ? ["今日", "近 7 天", "近 30 天"].map((v, i) => item(v, a.active[i] + " 人")).join("") : missing,
    "按有审计操作的账号去重，仅浏览未计入。顶部访客来自网站匿名标识，可能包含游客。",
  );
  const retention = section(
    "操作留存",
    a?.retention
      ? table(
          ["回访日", "符合条件", "回访", "留存率"],
          a.retention.map(([gap, n, r]) => [gap === 1 ? "次日" : "第 " + gap + " 天", n, r, pct(r, n)]),
        )
      : missing,
    "近 60 天首次有审计操作的账号，在指定日再次操作的比例。只计算已过完整观察日的账号。",
  );
  if (!t?.hourly) return cards + pair(activity, retention) + section("网站浏览热力图", missing);
  const cells = Array(168).fill(0);
  for (const [day, h, n] of t.hourly)
    if (timeRange(day, t.date)) cells[((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7) * 24 + h] += n;
  const peak = Math.max(...cells),
    which = cells.indexOf(peak);
  const text = (i) =>
    "周" +
    "一二三四五六日"[Math.floor(i / 24)] +
    " " +
    String(i % 24).padStart(2, "0") +
    ":00 – " +
    String(i % 24).padStart(2, "0") +
    ":59 · " +
    num(cells[i]) +
    " 次";
  let grid = '<div id="heat"><span></span>';
  for (let h = 0; h < 24; h += 4)
    grid += '<small style="grid-column:span 4;text-align:left">' + String(h).padStart(2, "0") + ":00</small>";
  cells.forEach((n, i) => {
    if (i % 24 === 0) grid += "<small>周" + "一二三四五六日"[i / 24] + "</small>";
    const intensity = n ? Math.ceil(4 * Math.sqrt(n / peak)) : 0;
    grid +=
      '<button aria-label="' +
      text(i) +
      '" title="' +
      text(i) +
      '" class="level' +
      intensity +
      '" data-cell="' +
      i +
      '"></button>';
  });
  grid +=
    '</div><div class="summary"><strong id="hour">' +
    (peak ? "高峰 · " + text(which) : "暂无浏览记录") +
    '</strong><span class="legend">少 ' +
    [0, 1, 2, 3, 4].map((i) => '<i class="swatch level' + i + '"></i>').join("") +
    " 多</span></div>";
  return (
    cards +
    section(
      "网站浏览热力图",
      grid,
      "按北京时间累计相同星期和小时的浏览量。点选色块查看具体次数。",
      "近 " + days + " 天 · " + num(sums(cells)) + " 次",
    ) +
    pair(activity, retention)
  );
}
const clicks = {
  nav_assistant: "AI 助手",
  nav_notifications: "消息中心",
  "nav_ai-connect": "AI 接入",
  nav_dashboard: "课表总览",
  "nav_my-schedule": "我的课表",
  nav_availability: "共同空闲",
  nav_members: "成员列表",
  nav_groups: "项目小组",
  nav_tasks: "任务协作",
  nav_graph: "关系图谱",
  nav_registration: "注册进度",
  graph_settings: "图谱设置",
  task_create: "创建任务",
};
const actionsMap = {
  "task.published": "发布任务",
  "task.claimed": "领取任务",
  "task.submitted": "提交成果",
  "task.approved": "通过验收",
  "task.returned": "退回成果",
  "task.completed": "完成任务",
  "task.reopened": "重开任务",
  "task.cancelled": "取消任务",
};
function features() {
  const families = {
    "AI 助手": ["AI 助手"],
    外部接入: ["AI 接入", "MCP 接入"],
    课表与成员: ["课表总览", "成员课表", "我的课表", "课表管理", "成员列表"],
    共同空闲: ["共同空闲"],
    任务协作: ["任务协作", "发布任务", "任务详情", "附件预览", "编辑任务"],
    消息与提醒: ["消息中心", "消息检索", "微信提醒"],
    项目小组: ["项目小组", "小组详情"],
    工作记录: ["工作记录"],
    个人工作台: ["个人工作台"],
    关系图谱: ["关系图谱"],
  };
  const a = aligned();
  const split = (p) => rows.filter((r) => r.p === p && timeRange(r.d, dayNow()));
  const map = (p) =>
    countBy(
      split(p).map((r) => [Object.keys(families).find((k) => families[k].includes(key(r))) || "其他页面", r.n]),
    );
  const web = map("web"),
    mini = map("mini"),
    combined = countBy([...web, ...mini]);
  const t = insights.traffic;
  const ev = t?.clicks
    ? countBy(t.clicks.filter((r) => timeRange(r[0], t.date)).map((r) => [clicks[r[1]] || "其他", r[2]]))
    : null;
  const total = sum([...split("web"), ...split("mini")]);
  return (
    section(
      "功能使用排行",
      combined.length
        ? table(
            ["功能", "网站", "小程序", "总浏览", "占比"],
            combined.map(([name, n]) => [
              name,
              ...[web, mini].map((m) => (m.length ? num(new Map(m).get(name) || 0) : "—")),
              num(n),
              pct(n, total),
            ]),
          )
        : zero,
      "占比按页面浏览量计算，横线表示该端尚无数据。",
      "近 " + days + " 天 · 各端已上报的页面",
    ) +
    section(
      "网站功能点击",
      ev ? ranking(ev) : missing,
      "仅统计已经记录的入口点击，与浏览量和实际提交次数分开。",
    )
  );
}
function tasks() {
  const a = insights.activity,
    t = a?.tasks?.[days];
  if (!t) return section("任务协作", missing);
  const ev = countBy(
    a.actions.filter((r) => timeRange(r[0], a.date)).map((r) => [actionsMap[r[1]] || "其他操作", r[2]]),
  );
  const hours = (v) => (v == null ? "—" : num(v) + " 小时");
  return (
    tiles([
      ["有效轮次", t.launched],
      ["完成率", pct(t.done, t.launched)],
      ["按时完成率", pct(t.ontime, t.due)],
      ["逾期未完成", t.overdue],
    ]) +
    pair(
      section(
        "任务进度",
        item("已完成", t.done + " / " + t.launched) +
          item("按时完成", t.ontime + " / " + t.due) +
          item("平均完成周期", hours(t.hours)),
        "按期间新建的指派轮次计算，排除已取消及被替代轮次。按时率仅看设有截止时间的已完成轮次。",
      ),
      section(
        "成果验收",
        item("提交成果", t.submitted + " 次") +
          item(
            "首次通过率",
            pct(t.passed, t.decided),
            t.passed + " 次通过，共 " + t.decided + " 次已验收的首次提交",
          ) +
          item("平均验收等待", hours(t.wait)),
        "统计期内提交的成果。平均等待只计算已验收记录，含重提。",
      ),
    ) +
    section(
      "协作操作",
      ranking(ev),
      "按操作发生日期汇总，包含早期发布任务在本期发生的操作。",
      "近 " + days + " 天",
    )
  );
}
function mcpStats() {
  const sorted = selection.slice().sort((a, b) => a.ms - b.ms);
  const quantile = (q) => {
    let target = Math.ceil(sum(sorted) * q);
    for (const r of sorted) if ((target -= r.n) <= 0) return num(r.ms) + " ms";
    return "—";
  };
  const failures = selection.filter((r) => !r.ok),
    slow = selection.filter((r) => r.ms >= 1000);
  const tools = (rs) => ranking(countBy(rs.map((r) => [key(r), r.n])));
  return (
    section(
      "调用延迟",
      table(["P50", "P95", "P99", "最大值"], [[0.5, 0.95, 0.99, 1].map(quantile)]),
      "按每次调用的实际耗时排序，包含失败。少量样本的高分位可能等于最大值。",
    ) +
    pair(
      section(
        "失败工具",
        failures.length ? tools(failures) : '<p class="muted">期间没有失败记录。</p>',
        "统计工具抛出的异常次数，不采集参数、报错原文或结果。",
        sum(failures) + " 次",
      ),
      section(
        "慢调用",
        slow.length ? tools(slow) : '<p class="muted">期间没有达到阈值的调用。</p>',
        "耗时达到 1 秒的调用，可能与失败记录重叠。",
        sum(slow) + " 次",
      ),
    )
  );
}
function system() {
  const s = insights.system;
  if (!s?.health) return section("运行监控", missing);
  const services = {
    "web-app-1": "业务网站",
    "web-db-1": "业务数据库",
    "web-umami-1": "Umami",
    "web-umami-db-1": "统计数据库",
    "web-caddy-1": "入口代理",
  };
  const backups = Object.entries({ schedule: "业务库及附件", umami: "Umami 统计库" })
    .map(([id, label]) => {
      const b = s.backup[id],
        late = b.at && Date.now() - Date.parse(b.at) > 36 * 3600000;
      const ok = b.state === "verified" && !late;
      const desc =
        {
          verified: "校验通过",
          mismatch: "校验不符",
          missing: "未找到",
          incomplete: "文件不完整",
          unchecked: "未校验",
          check: "待检查",
        }[b.state] || "待检查";
      return item(
        label,
        ok ? desc : '<span class="warn">' + (late ? "超过 36 小时 · " : "") + desc + "</span>",
        dt(b.at) + (b.size ? " · " + num(b.size / 1048576) + " MB" : ""),
      );
    })
    .join("");
  return (
    tiles([
      ["CPU 使用率", s.cpu + "%"],
      ["内存使用率", s.memory + "%"],
      ["磁盘使用率", s.disk + "%"],
      ["剩余空间", s.free + " GiB"],
    ]) +
    pair(
      section(
        "服务状态",
        Object.entries(services)
          .map(([id, label]) =>
            item(
              label,
              { healthy: "健康", running: "运行中" }[s.health[id]] || '<span class="warn">待检查</span>',
            ),
          )
          .join(""),
        "显示容器采样状态。运行中表示未提供独立健康检查。",
      ),
      section(
        "最近备份",
        backups,
        "检查最新一组文件是否齐全及 SHA-256 是否匹配。未执行恢复，超过 36 小时标记提醒。",
      ),
    ) +
    ops(s) +
    section(
      "统计同步",
      Object.entries({
        web: "网站浏览",
        mini: "微信页面",
        mcp: "本机 MCP",
        traffic: "网站活跃",
        activity: "协作分析",
        aiSync: "AI 调用",
        system: "资源采样",
      })
        .map(([k, v]) => {
          const rec = insights[k] || snap[k];
          return item(v, dt(rec?.at) + (rec?.failed ? " · 同步失败" : rec?.stale ? " · 上次数据" : ""));
        })
        .join(""),
      "北京时间。资源读数为最近一次采样，MCP 在本机数据变化后同步。" +
        (s.since ? "运维历史从 " + escapeHTML(s.since.slice(0, 16).replace("T", " ")) + " 开始。" : "") +
        "",
    )
  );
}
function showPage(k) {
  if (page === "ai") clearAudit();
  page = k;
  switchScope(k === "mcp" ? "mcp" : "all");
  window.scrollTo(0, 0);
}
function layout() {
  $("pageTitle").textContent = menu[page];
  for (const button of $("nav").querySelectorAll("[data-page]"))
    button.setAttribute("aria-pressed", String(button.dataset.page === page));
  $("home").setAttribute("aria-pressed", String(page === "all"));
  $("quickAI").setAttribute("aria-pressed", String(page === "ai"));
  $("trafficView").hidden = page !== "all";
  if (page !== "all") $("trafficView").replaceChildren();
  const overview = page === "all",
    m = page === "mcp",
    original = overview || m;
  $("primary").hidden = !original;
  $("platform").hidden = !overview;
  $("save").hidden = !original;
  $("rangeRow").hidden = original;
  $("extra").hidden = overview;
  if (overview) {
    $("primary").hidden = true;
    $("extra").replaceChildren();
    trafficView();
    return false;
  }
  if (page === "ai") {
    $("primary").hidden = true;
    $("save").hidden = true;
    tabs("range", { 7: "近 7 天", 30: "近 30 天" }, filters.range ? "" : days, (v) => {
      days = +v;
      filters.range = null;
      filters.pendingRange = null;
      filters.offset = 0;
    });
    aiView();
    return false;
  }
  if (original) return true;
  $("extra").innerHTML = "";
  const src = insights[page === "system" ? "system" : page === "tasks" ? "activity" : "traffic"];
  $("stamp").textContent = src?.at ? "更新于 " + dt(src.at) : "等待同步";
  const stale =
    src?.stale ||
    !src?.at ||
    Date.now() - Date.parse(src.at) > 1800000 ||
    (page === "people" && insights.activity?.stale);
  $("status").textContent =
    (stale ? "数据延迟 · " : "") +
    (page === "system" ? "当前读数 · 近 " + days + " 天历史" : menu[page] + " · 近 " + days + " 天");
  tabs("range", { 7: "近 7 天", 30: "近 30 天" }, days, (v) => (days = +v));
  $("extra").innerHTML = { people, features, tasks, system }[page]();
  const heat = $("heat");
  if (heat)
    heat.querySelectorAll("button").forEach((btn) => {
      btn.onclick =
        btn.onfocus =
        btn.onmouseenter =
          () => {
            heat.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
            btn.setAttribute("aria-pressed", "true");
            $("hour").textContent = btn.title;
          };
    });
  return false;
}
