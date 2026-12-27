const dayNow = () => bj().slice(0, 10);
const spanDates = (end, n = days) => Array.from({ length: n }, (_, i) => shift(end, i + 1 - n));
const valid = Number.isFinite;
const hourText = (h) => String(h).padStart(2, "0") + ":00";

const namesErr = {
  disconnected: "连接失效",
  timeout: "超时",
  expired: "登录过期",
  denied: "权限不足",
  network: "网络请求失败",
  file: "文件操作",
  invalid: "数据格式",
  other: "其他异常",
};
function plot(vals, labels, suffix = "", tiny = false, fixed = 0) {
  const all = vals.filter(valid);
  if (!all.length) return tiny ? "" : zero;
  const max = fixed || Math.max(...all, 1),
    min = 0;
  const value = (i) => (valid(vals[i]) ? num(vals[i]) + suffix : "无记录");
  const desc = (i) => escapeHTML(labels[i] + " · " + value(i));
  const n = vals.length,
    last = vals.findLastIndex ? vals.findLastIndex(valid) : vals.map(valid).lastIndexOf(true);
  let path = "",
    dots = "",
    points = "";
  vals.forEach((v, i) => {
    const x = (360 * (i + 0.5)) / n,
      y = 94 - (88 * (v - min)) / (max - min);
    if (valid(v)) {
      dots += '<circle cx="' + x + '" cy="' + y + '" r="' + (tiny ? 4 : 3) + '"/>';
    }
    points += '<button type="button" title="' + desc(i) + '" aria-label="' + desc(i) + '"></button>';
  });
  path = smoothPath(
    vals,
    (i) => (360 * (i + 0.5)) / n,
    (v) => 94 - (88 * (v - min)) / (max - min),
  );
  const svg =
    '<svg viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="' +
    path +
    '"/>' +
    dots +
    "</svg>";
  const diff = valid(vals[last - 1]) ? vals[last] - vals[last - 1] : null;
  const delta =
    diff === null
      ? "暂无对比"
      : (diff > 0 ? "↑ " : diff < 0 ? "↓ " : "→ ") +
        num(Math.abs(diff)) +
        (suffix === "%" ? " 个百分点" : suffix);
  const label = tiny
    ? '<small data-delta="' + delta + '" title="最近两个相邻有记录时点的差值">' + delta + "</small>"
    : '<div class="between"><small>' +
      escapeHTML(labels[0]) +
      "</small><b>" +
      desc(last) +
      "</b><small>" +
      escapeHTML(labels[n - 1]) +
      "</small></div>";
  return (
    '<div class="curve' +
    (tiny ? " spark" : "") +
    '"><div class="plot">' +
    svg +
    "<div>" +
    points +
    "</div></div>" +
    label +
    "</div>"
  );
}
function inspectPoint(e) {
  const b = e.target.closest(".plot button,#heat button,.calendar button");
  if (!b) return;
  if (b.closest("#heat")) {
    $("hour").textContent = b.title;
    return;
  }
  const wrap = b.closest(".curve,.month");
  const output = wrap.querySelector(".between b,output") || wrap.querySelector("small");
  output.textContent = b.title;
  wrap.querySelector(".hovering")?.classList.remove("hovering");
  b.classList.add("hovering");
}
for (const event of ["mouseover", "focusin", "click"]) $("board").addEventListener(event, inspectPoint);
$("board").addEventListener("mouseout", (e) => {
  const spark = e.target.closest(".spark");
  if (!spark || spark.contains(e.relatedTarget)) return;
  const out = spark.querySelector("small");
  out.textContent = out.dataset.delta;
  spark.querySelector(".hovering")?.classList.remove("hovering");
});
function addSparks(selector, series, labels) {
  document.querySelectorAll(selector).forEach((el, i) => {
    if (series[i])
      el.insertAdjacentHTML(
        "beforeend",
        plot(series[i][0], labels, series[i][1], true, series[i][1] === "%" ? 100 : 0),
      );
  });
}
function deepMcp() {
  const end = dayNow(),
    dates = spanDates(end),
    labels = dates.map(md),
    daily = new Map(group(selection, (r) => r.d));
  const stats = dates.map((d) => (daily.has(d) ? metrics(daily.get(d)) : null));
  const rows = (snap.mcp?.details || [])
    .filter(([d, h, t]) => timeRange(d, end) && (!filter || pages.mcp[t] === filter))
    .map(([d, h, t, v, c, ms, n]) => ({ d, h, t, v, c, ms, n, ok: c === "ok" || c === "diagnostic" }));
  const byVersion = group(rows, (r) => r.v)
    .map(([v, rs]) => [escapeHTML(v), metrics(rs)])
    .sort((a, b) => b[0].localeCompare(a[0], "en", { numeric: true }));
  const errors = countBy(rows.filter((r) => !r.ok).map((r) => [namesErr[r.c] || "其他异常", r.n]));
  const unknown = sum(selection.filter((r) => !r.ok)) - sum(rows.filter((r) => !r.ok));
  if (unknown > 0) errors.push(["早期未分类", unknown]);
  const disconnected = sum(rows.filter((r) => r.c === "diagnostic"));
  const hours = Array(24).fill(null);
  for (const r of rows) hours[r.h] += r.n;
  const top = hours.indexOf(Math.max(...hours)),
    sample = sum(rows);
  const slow = group(selection, key)
    .map(([name, rs]) => [name, metrics(rs)])
    .sort((a, b) => b[1].p95 - a[1].p95 || b[1].avg - a[1].avg);
  const trend = (field, unit, limit) =>
    plot(
      stats.map((s) => (s?.n ? field(s) : null)),
      labels,
      unit,
      false,
      limit,
    );
  const coverage = "分时与版本已覆盖 " + num(sample) + " / " + num(sum(selection)) + " 次调用。";
  const counts = stats.map((s) => s?.n ?? null);
  return (
    pair(
      section(
        "延迟趋势",
        trend((s) => s.p95, " ms"),
        "按日计算 P95，使用上方工具筛选切换。",
        escapeHTML(filter || "全部工具"),
      ),
      section(
        "成功率趋势",
        trend((s) => (100 * s.ok) / s.n, "%", 100),
        "成功返回次数 ÷ 调用次数。无样本日期留空。",
        "近 " + days + " 天",
      ),
    ) +
    pair(
      section(
        "最慢工具",
        table(
          ["工具", "调用", "平均 ms", "P95 ms"],
          slow.slice(0, 7).map(([name, s]) => [name, num(s.n), num(s.avg), num(s.p95)]),
        ),
        "按 P95 从高到低，最多展示 7 项。",
      ),
      section(
        "错误分类",
        errors.length ? ranking(errors) : '<p class="muted">期间没有失败记录。</p>',
        "只对能识别的错误分类。" +
          (disconnected ? "另有 " + num(disconnected) + " 次诊断返回未连接，工具本身成功执行。" : ""),
      ),
    ) +
    pair(
      section(
        "调用高峰",
        sample
          ? plot(
              hours,
              hours.map((_, h) => hourText(h)),
              " 次",
            )
          : zero,
        coverage + "按北京时间小时累计。",
        sample ? hourText(top) + " · " + num(hours[top]) + " 次" : "待采集",
      ),
      section(
        "版本对比",
        byVersion.length
          ? table(
              ["版本", "调用", "成功率", "平均 ms", "P95 ms"],
              byVersion.map(([v, s]) => [v, num(s.n), pct(s.ok, s.n), num(s.avg), num(s.p95)]),
            )
          : zero,
        "按本机 MCP 服务版本统计。" +
          (byVersion.length < 2 ? "有两个版本后可比较。" : "建议筛选同一工具比较。"),
      ),
    ) +
    '<details class="daily"><summary>逐日调用明细</summary>' +
    table(
      ["日期", "调用", "成功率", "P95 ms"],
      stats
        .map((s, i) => [labels[i], num(counts[i] || 0), s ? pct(s.ok, s.n) : "—", s ? num(s.p95) : "—"])
        .filter((r, i) => counts[i] != null)
        .reverse(),
    ) +
    "</details>"
  );
}
function forecast(hist) {
  const entries = [...new Map(hist.map((r) => [r[0].slice(0, 10), r])).values()].slice(-30);
  if (entries.length < 7) return "至少需要 7 天样本";
  const start = entries[0],
    end = entries[entries.length - 1];
  const elapsed = (Date.parse(end[0] + ":00:00+08:00") - Date.parse(start[0] + ":00:00+08:00")) / 86400000;
  if (elapsed < 7) return "等待满 7 天";
  const rate = (start[4] - end[4]) / elapsed;
  if (rate <= 0) return "未见净增长";
  const remaining = end[4] / rate;
  return remaining > 365 ? "超过 365 天" : "约 " + Math.ceil(remaining) + " 天";
}
function calendarView(s, dates) {
  const gap = (new Date(dates[0] + "T00:00Z").getUTCDay() + 6) % 7;
  const head = Array.from("一二三四五六日", (d) => "<small>" + d + "</small>").join("");
  const cells = dates
    .map((d) => {
      const record = s.calendar?.[d] || {};
      const keys = ["schedule", "umami"];
      const status = keys.map((k) => (record[k] === true ? "齐全" : record[k] === false ? "不全" : "无记录"));
      const title = md(d) + " · 业务 " + status[0] + " · 统计 " + status[1];
      const cls = keys.every((k) => record[k]) ? "full" : keys.some((k) => k in record) ? "part" : "";
      return (
        '<button class="' + cls + '" title="' + title + '" aria-label="' + title + '">' + md(d) + "</button>"
      );
    })
    .join("");
  return (
    '<div class="month"><div class="calendar">' +
    head +
    '<i style="display:none"></i>' +
    "<i></i>".repeat(gap) +
    cells +
    "</div><output>点选日期查看两组备份</output></div>"
  );
}
function ops(s) {
  const dates = spanDates(dayNow()),
    history = s.history || [],
    hist = history.filter((r) => timeRange(r[0].slice(0, 10), dayNow()));
  const daysMap = new Map(group(hist, (r) => r[0].slice(0, 10)));
  const daily = dates.map((d) => daysMap.get(d) || []),
    labels = dates.map(md);

  const storage = new Map((s.storage || []).map((r) => [r[0].slice(0, 10), r]));
  const last = (arr) => arr[arr.length - 1];
  const res = (i) => daily.map((rs) => last(rs)?.[i] ?? null);
  const dailySum = (rs, i) => sums(rs.map((r) => r[i]));
  const ok = dailySum(hist, 5),
    n = dailySum(hist, 6);
  const bins = daily.map((rs) => (dailySum(rs, 5) ? dailySum(rs, 7) / dailySum(rs, 5) : null));
  const availability = daily.map((rs) => (rs.length ? (100 * dailySum(rs, 5)) / dailySum(rs, 6) : null));
  const chart = (name, vals, unit, note = "", tag = "") =>
    section(name, plot(vals, labels, unit, false, unit === "%" ? 100 : 0), note, tag);
  const sizes = (i) => dates.map((d) => (valid(storage.get(d)?.[i]) ? storage.get(d)[i] / 1048576 : null));
  const certs = Object.entries(s.certs || {})
    .map(([host, exp]) => {
      const left = Math.floor((exp * 1000 - Date.now()) / 86400000);
      return item(
        escapeHTML(host),
        exp ? left + " 天" : "检查失败",
        exp ? new Date(exp * 1000 + 28800000).toISOString().slice(0, 10) + " 到期" : "",
      );
    })
    .join("");
  return (
    pair(
      chart("CPU 使用率", res(1), "%", "按日取最后一个小时的最近样本。", "近 " + days + " 天"),
      chart("内存使用率", res(2), "%", "主机可用内存按 MemAvailable 计算。"),
    ) +
    pair(
      chart(
        "磁盘使用率",
        res(3),
        "%",
        "按最近 30 天内首尾可用空间净变化线性估算，仅供参考。",
        "预计可用 · " + forecast(history),
      ),
      section("HTTPS 证书", certs || missing, "每小时检查一次，剩余不足 15 天时提示。"),
    ) +
    pair(
      chart(
        "网站响应时间",
        bins,
        " ms",
        "服务器请求网站健康接口的每日平均成功耗时，含 HTTPS 连接。",
        s.up ? "最近 " + num(s.latency) + " ms" : s.up === false ? "最近探测失败" : "等待探测",
      ),
      chart(
        "网站可用率",
        availability,
        "%",
        "成功 " + num(ok) + " / " + num(n) + " 次探测。仅代表服务器侧采样，缺测不计。",
        pct(ok, n),
      ),
    ) +
    pair(
      chart("业务数据库", sizes(1), " MiB", "按日取末次库大小，包含索引。"),
      chart("任务附件", sizes(2), " MiB", "附件卷文件大小，每小时采集。"),
    ) +
    section(
      "备份日历",
      calendarView(s, dates),
      "蓝色表示两组文件齐全，橙色表示缺项，灰色表示没有记录。历史日期仅检查文件，最新一组另做校验。",
      "近 " + days + " 天",
    )
  );
}
function decorate() {
  const s = insights.system,
    warnings = [];
  if (s?.up === false) warnings.push("网站探测失败");
  if (s?.disk >= 85) warnings.push("磁盘已用 " + s.disk + "%");
  if (s?.memory >= 95) warnings.push("内存使用率达到 " + s.memory + "%");
  if (s?.health && (Object.keys(s.health).length < 5 || Object.values(s.health).includes("check")))
    warnings.push("容器状态待检查");
  if (
    Object.values(s?.backup || {}).some(
      (b) => b.state !== "verified" || Date.now() - Date.parse(b.at) > 36 * 3600000,
    )
  )
    warnings.push("备份待检查");
  for (const [host, expiry] of Object.entries(s?.certs || {})) {
    if (!expiry || expiry * 1000 - Date.now() < 15 * 86400000)
      warnings.push(host + (expiry ? " 证书即将到期" : " 证书检查失败"));
  }
  if (
    [insights.system, insights.activity, insights.traffic, snap.web].some(
      (r) => !r?.at || r.stale || Date.now() - Date.parse(r.at) > 1800000,
    )
  )
    warnings.push("部分数据未及时更新");
  $("alert").hidden = !warnings.length;
  $("alert").textContent = warnings.join(" · ");
  $("digest").hidden = true;
  if (page === "system" && s?.history?.length) {
    const recent = s.history.slice(-24);
    addSparks(
      "#extra .card",
      [1, 2, 3, 4].map((k) => [recent.map((r) => (k === 4 ? r[k] / 2 ** 30 : r[k])), k === 4 ? " GiB" : "%"]),
      recent.map((r) => md(r[0].slice(0, 10)) + " " + r[0].slice(11) + ":00"),
    );
  }
  enhance();
  if (page !== "mcp") return;
  const end = scope === "all" ? aligned().end : scope === "mini" && snap.mini ? snap.mini.through : dayNow();
  const dates = spanDates(end),
    buckets = new Map(group(selection, (r) => r.d)),
    rs = dates.map((d) => buckets.get(d));
  const values = (fn) => rs.map((a) => (a?.length ? fn(a) : null));
  const views = [values(sum), " 次"];
  const split = (p) => [
    values((a) => (a.some((r) => r.p === p) ? sum(a.filter((r) => r.p === p)) : null)),
    " 次",
  ];
  const mcp = [
    views,
    [values((a) => (100 * metrics(a).ok) / sum(a)), "%"],
    [values((a) => metrics(a).avg), " ms"],
    [values((a) => metrics(a).p95), " ms"],
  ];
  addSparks(
    "#tiles .card",
    page === "mcp"
      ? mcp
      : [
          views,
          views,
          ...(scope === "all"
            ? [split("web"), split("mini")]
            : [views, [values((a) => new Set(a.map(key)).size), " 页"]]),
        ],
    dates.map(md),
  );
  if (page === "all") {
    const top = countBy(selection.map((r) => [key(r), r.n]))[0];
    const calls = rows.filter((r) => r.p === "mcp" && timeRange(r.d, end));
    $("digestText").textContent =
      (filter || labels[scope]) +
      " · " +
      md(dates[0]) +
      " – " +
      md(end) +
      (top
        ? "共 " + num(sum(selection)) + " 次浏览" + (filter ? "" : "，访问最多的是「" + top[0] + "」")
        : "暂无浏览记录") +
      "。" +
      (calls.length
        ? "同期 MCP 调用 " + num(sum(calls)) + " 次，成功率 " + pct(metrics(calls).ok, sum(calls)) + "。"
        : "") +
      (s?.at ? "服务器最近采样于 " + dt(s.at) + "。" : "");
  }
}
// Comparisons use complete Beijing days. Unreported samples stay missing.
const yesterday = () => shift(dayNow(), -1);
const miniExtra = () => snap.mini?.analysis || {};
const webPage = (path) => pages.web[path] || "其他页面";
