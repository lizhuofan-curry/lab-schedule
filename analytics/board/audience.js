function comparePlot(range) {
  const { dates, common, web, mini } = range;
  if (!common.length) return '<p class="muted">暂无双方均有记录的完整日期，暂不计算双端占比。</p>';
  const n = dates.length,
    max = Math.max(1, ...common.flatMap((d) => [web.get(d), mini.get(d)]));
  const line = (map, cls) => {
    let path = "",
      dots = "";
    dates.forEach((d, i) => {
      if (!common.includes(d)) return;
      const x = ((i + 0.5) * 360) / n,
        y = 94 - (88 * map.get(d)) / max;

      dots += '<circle cx="' + x + '" cy="' + y + '" r="3"/>';
    });
    path = smoothPath(
      dates.map((d) => (common.includes(d) ? map.get(d) : null)),
      (i) => ((i + 0.5) * 360) / n,
      (v) => 94 - (88 * v) / max,
    );
    return '<g class="' + cls + '"><path vector-effect="non-scaling-stroke" d="' + path + '"/>' + dots + "</g>";
  };
  const title = (d) =>
    md(d) +
    (common.includes(d) ? " · 网站 " + num(web.get(d)) + " · 小程序 " + num(mini.get(d)) : " · 缺少一端记录");
  const w = sums(common.map((d) => web.get(d))),
    m = sums(common.map((d) => mini.get(d)));
  const ring = w + m ? '<div class="donut" style="--pct:' + (w / (w + m)) * 100 + '%"></div>' : "";
  return (
    '<div class="duo"><div class="curve"><div class="plot"><svg viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true">' +
    line(web, "webLine") +
    line(mini, "wxLine") +
    "</svg><div>" +
    dates.map((d) => '<button title="' + title(d) + '" aria-label="' + title(d) + '"></button>').join("") +
    '</div></div><div class="between"><small>' +
    md(dates[0]) +
    "</small><b>" +
    title(common[common.length - 1]) +
    "</b><small>" +
    md(dates[n - 1]) +
    '</small></div></div><div class="shares">' +
    ring +
    "<div><b>网站 " +
    num(w) +
    " · " +
    pct(w, w + m) +
    '</b><br><b class="wxLine">小程序 ' +
    num(m) +
    " · " +
    pct(m, w + m) +
    "</b></div></div></div>"
  );
}
function periodDelta(map, from, until, prev) {
  const total = (start, end) => {
    let n = 0;
    for (let d = start; d < end; d = shift(d, 1)) {
      if (!map.has(d)) return null;
      n += map.get(d);
    }
    return n;
  };
  const a = total(from, until),
    b = total(prev, from);
  if (a == null || b == null) return "样本不足";
  if (!b) return "基期为零";
  return (a > b ? "↑ " : a < b ? "↓ " : "") + pct(Math.abs(a - b), b);
}
function growth({ web, mini }) {
  const today = dayNow(),
    month = today.slice(0, 8) + "01",
    first = shift(month, -1).slice(0, 8) + "01",
    prev = shift(first, -1).slice(0, 8) + "01";
  const wxPV = new Map(
    Object.entries(miniExtra().days || {})
      .filter(([d, r]) => valid(r.trend?.visit_pv))
      .map(([d, r]) => [d, r.trend.visit_pv]),
  );
  const week = shift(today, -7);
  return (
    table(
      ["平台", "周环比", "月环比"],
      [
        ["网站", web],
        ["微信小程序", wxPV],
      ].map(([name, m]) => [
        name,
        periodDelta(m, week, today, shift(week, -7)),
        periodDelta(m, first, month, prev),
      ]),
    ) +
    '<p class="note">最近 7 个完整日对比前 7 日，' +
    first.slice(0, 7) +
    " 对比 " +
    prev.slice(0, 7) +
    "。使用网站浏览量与微信日趋势浏览量，缺日不推算。</p>"
  );
}
function dimensions(tag) {
  const a = insights.audience;
  if (!a?.groups) return missing;
  const list = a.groups.filter((r) => r[0] === days && r[1] === tag);
  return ranking(
    list
      .slice(0, 7)
      .map(([, k, id, n]) => [
        k === "path"
          ? id.split(">").map(webPage).join(" → ")
          : ["entry", "exit"].includes(k)
            ? webPage(id)
            : id,
        n,
      ]),
  );
}
function wxDates() {
  return spanDates(yesterday()).map((d) => [d, miniExtra().days?.[d] || {}]);
}
function wxSources() {
  return ranking(countBy(wxDates().flatMap(([, r]) => Object.entries(r.source || {}))));
}
function audience() {
  const depth = insights.audience?.depth?.[days];
  const data = depth
    ? item("访问次数", num(depth.visits)) +
      item("每次浏览", num(depth.views / depth.visits) + " 页") +
      item("单页访问占比", pct(depth.single, depth.visits))
    : zero;
  return (
    pair(
      section("访问深度", data, "按网站访问编号统计，单页指期间只浏览一页。"),
      section("设备分布", dimensions("device")),
    ) + pair(section("浏览器", dimensions("browser")), section("操作系统", dimensions("os")))
  );
}
function wxGrowth() {
  const records = wxDates(),
    labels = records.map(([d]) => md(d));
  const read = (k) => records.map(([, r]) => r.trend?.[k] ?? null);
  const latest = records
    .slice()
    .reverse()
    .find(([, r]) => valid(r.trend?.visit_uv));
  const total = records
    .slice()
    .reverse()
    .find(([, r]) => valid(r.summary?.visit_total));
  const fmt = (n) => (valid(n) ? num(n) : "—");
  const summary = total ? item("累计用户", fmt(total[1].summary.visit_total), md(total[0])) : "";
  const u = latest?.[1]?.trend;
  const head = latest
    ? item("新增用户", fmt(u.visit_uv_new)) +
      item("活跃用户", fmt(u.visit_uv)) +
      item(
        "当日老用户",
        valid(u.visit_uv_new) && u.visit_uv >= u.visit_uv_new ? num(u.visit_uv - u.visit_uv_new) : "—",
      ) +
      item("访问次数", fmt(u.session_cnt)) +
      item("人均访问次数", u.visit_uv && valid(u.session_cnt) ? num(u.session_cnt / u.visit_uv) : "—")
    : zero;
  const cohorts = [1, 7, 30].map((n) => {
    const obs = Object.entries(miniExtra().days || {}).filter(
      ([d, r]) =>
        timeRange(d, shift(yesterday(), -n)) &&
        r.cohort?.[0] > 0 &&
        valid(r.cohort[n]) &&
        r.cohort[n] <= r.cohort[0],
    );
    const base = sums(obs.map(([, r]) => r.cohort[0])),
      count = sums(obs.map(([, r]) => r.cohort[n]));
    return [n === 1 ? "次日" : n + " 日", base ? num(base) : "—", base ? num(count) : "—", pct(count, base)];
  });
  return (
    pair(
      section(
        "小程序用户",
        summary + head,
        "访问次数采用微信会话口径。",
        latest ? md(latest[0]) : "等待微信返回",
      ),
      section(
        "新增用户留存",
        table(["回访日", "新增", "回访", "留存率"], cohorts),
        "各取最近 " + days + " 个已到回访日的新增用户批次，只统计微信有返回的批次。",
      ),
    ) +
    (latest
      ? pair(
          section("每日活跃用户", plot(read("visit_uv"), labels, " 人")),
          section("每日新增用户", plot(read("visit_uv_new"), labels, " 人")),
        ) +
        pair(
          section("每日访问次数", plot(read("session_cnt"), labels, " 次")),
          section("人均停留时长", plot(read("stay_time_uv"), labels, " 秒")),
        )
      : "")
  );
}
function duration() {
  const all = wxDates().flatMap(([d]) => Object.entries(miniExtra().stay?.[d] || {}));
  const result = group(all, (r) => r[0])
    .map(([name, v]) => [
      pages.mini[name] || "其他页面",
      sums(v.map((x) => x[1][0] * x[1][1])) / sums(v.map((x) => x[1][1])),
    ])
    .sort((a, b) => b[1] - a[1]);
  return result.length
    ? table(
        ["小程序页面", "平均停留"],
        result.map(([name, n]) => [name, num(n) + " 秒"]),
      )
    : zero;
}
function dayComparison(range) {
  const { common, web, mini } = range;
  const weekdays = Array.from("日一二三四五六");
  const series = weekdays.map((name, i) => {
    const ds = common.filter((d) => new Date(d + "T00:00Z").getUTCDay() === i);
    return [
      "周" + name,
      ...[web, mini].map((m) => (ds.length ? num(sums(ds.map((d) => m.get(d))) / ds.length) : "—")),
    ];
  });
  return section(
    "星期偏好",
    common.length ? table(["星期", "网站日均", "小程序日均"], series.slice(1).concat([series[0]])) : zero,
    "仅使用双方有记录的日期。微信没有小时级浏览数据，网站高峰见「活跃留存」。",
  );
}
function business() {
  const h = insights.workflow,
    flow = h?.funnel?.[days],
    types = { assignment: "任务指派", delivery: "成果交付", review: "验收反馈", deadline: "截止提醒" };
  const values = flow ? [flow.claims, flow.submits, flow.approves, flow.completes] : [];
  return pair(
    section(
      "领取至完成",
      flow?.claims
        ? table(
            ["阶段", "轮次", "较上一步"],
            ["已领取", "已提交", "验收通过", "已完成"].map((v, i) => [
              v,
              values[i],
              i ? pct(values[i], values[i - 1]) : "—",
            ]),
          )
        : zero,
      "按期间新建且有领取记录的有效指派轮次统计，每阶段仅保留经过上一步的轮次。",
    ),
    section(
      "微信订阅提醒",
      h?.pending
        ? Object.entries(types)
            .map(([k, label]) => item(label, num(h.pending[k] || 0) + " 次"))
            .join("")
        : missing,
      "当前 7 天有效期内的待发授权。发送前会移除授权，未留存累计授权、发送成功或失败次数。",
      dt(h?.at),
    ),
  );
}
function diagnosticsPanel() {
  const x = miniExtra(),
    a = insights.audience,
    perf = a?.perf?.[days];
  const perfRow = (label, v) => item(label, valid(v) ? num(v) + " ms" : "暂无样本");
  const n = aligned().common.length;
  return pair(
    section(
      "数据完整性",
      item("双端可比日期", n + " / " + days + " 天") +
        item("微信页面查询", x.checked ? x.checked.length + " / 30 天" : "待同步") +
        item(
          "微信扩展指标",
          !x.days
            ? "待同步"
            : x.failed?.length
              ? "部分请求失败"
              : Object.values(x.days).some((r) => valid(r.trend?.visit_uv))
                ? "已返回用户数据"
                : "未返回用户数据",
        ) +
        item("网站分析", dt(a?.at)),
      "微信查询成功可能返回空列表，不计作零浏览。",
    ),
    section(
      "客户端性能",
      perfRow("网站首次内容绘制", perf?.fcp75) +
        perfRow("网站最大内容绘制", perf?.lcp75) +
        perfRow("网站首字节", perf?.ttfb75),
      "网站取第 75 百分位。暂未接入客户端报错、白屏、业务接口耗时及小程序版本性能。健康探测单独统计。",
    ),
  );
}
const expanded = new Set();
function fold(box, id, label, builder) {
  const el = document.createElement("details");
  el.className = "analysis";
  el.id = "a-" + id;
  el.innerHTML = "<summary>" + label + "</summary><div></div>";
  const fill = () => {
    if (el.open && !el.lastElementChild.childElementCount) el.lastElementChild.innerHTML = builder();
  };
  el.ontoggle = () => {
    if (!el.isConnected) return;
    el.open ? expanded.add(id) : expanded.delete(id);
    fill();
  };
  box.append(el);
  el.open = expanded.has(id);
  fill();
}
function enhance() {
  const box = $("analysis");
  box.replaceChildren();
  box.hidden = ["ai", "mcp"].includes(page);
  if (box.hidden) return;
  const a = insights.audience,
    wx = miniExtra();
  const range = aligned(),
    daysLabel = md(range.dates[0]) + " – " + md(range.end);
  if (page === "all" && trafficMode === "today") {
    if (scope === "all")
      fold(
        box,
        "compare",
        "完整日趋势与环比 · " + range.common.length + "/" + days + " 天可比 · " + daysLabel,
        () =>
          section(
            "浏览量对比",
            comparePlot(range),
            "仅用双方均已出数的完整日计算占比。此处展示全站数据。",
            daysLabel,
          ) + section("浏览量变化", growth(range)),
      );
    fold(box, "sources", "访问来源 · 近 " + days + " 个完整日", () =>
      pair(
        section("网站来源", dimensions("source"), "按每次访问的首个页面来源归类。"),
        section("小程序来源", wxSources(), "微信返回的访问场景分布。"),
      ),
    );
    if (scope !== "mini") fold(box, "device", "网站访问深度与设备 · 近 " + days + " 个完整日", audience);
  }
  if (page === "people") fold(box, "wx", "小程序增长、使用与留存", wxGrowth);
  if (page === "features") {
    fold(
      box,
      "paths",
      "网站入口、退出与常见路径",
      () =>
        pair(section("首次浏览", dimensions("entry")), section("最后浏览", dimensions("exit"))) +
        section(
          "常见跳转",
          dimensions("path"),
          "按同次访问内相邻页面累计，隐藏少于 3 次的组合，最多展示 7 项。",
        ),
    );
    fold(box, "time", "使用时间与页面停留", () =>
      pair(dayComparison(range), section("页面停留", duration(), "按各页面有停留时长的浏览次数加权。")),
    );
  }
  if (page === "tasks") fold(box, "flow", "任务转化与微信订阅", business);
  if (page === "system") fold(box, "quality", "数据完整性与客户端性能", diagnosticsPanel);
  const issues = [];
  if (wx.failed?.length || snap.mini?.partial) issues.push("微信部分数据未同步");
  if (snap.mini?.at && Date.now() - Date.parse(snap.mini.at) > 30 * 3600000) issues.push("微信同步延迟");
  if (a?.stale || insights.workflow?.stale) issues.push("扩展统计延迟");
  if (issues.length) {
    $("alert").hidden = false;
    $("alert").textContent = [$("alert").textContent, ...issues].filter(Boolean).join(" · ");
  }
}
