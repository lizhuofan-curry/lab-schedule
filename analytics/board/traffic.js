// Compare days explicitly, without using the intersection to filter either source.
function trafficSeries() {
  const web = new Map(insights.audience?.daily || []);
  const mini = new Map(),
    pagesTotal = { web: new Map(), mini: new Map() };
  for (const p of ["web", "mini"]) {
    for (const [d, list] of group(
      rows.filter((r) => r.p === p),
      (r) => r.d,
    ))
      pagesTotal[p].set(d, sum(list));
  }
  for (const d of snap.web?.analysis?.checked || []) web.set(d, 0);
  for (const [d, n] of pagesTotal.web) web.set(d, n);
  for (const [d, n] of pagesTotal.mini) mini.set(d, n);
  for (const [d, r] of Object.entries(miniExtra().days || {})) {
    const pv = r.trend?.visit_pv;
    if (Number.isSafeInteger(pv) && pv >= 0) mini.set(d, pv);
  }
  return { web, mini, pagesTotal };
}
function aligned() {
  const end = [
    yesterday(),
    snap.mini?.through || yesterday(),
    insights.audience?.through || yesterday(),
  ].sort()[0];
  const dates = spanDates(end);
  const { web, mini } = trafficSeries();
  const common = dates.filter((d) => web.has(d) && mini.has(d));
  return { end, dates, web, mini, common, used: new Set(common) };
}
const formatN = (n) => (valid(n) ? num(n) : "—");
const badge = (text, tone = "") => '<span class="pill ' + tone + '">' + escapeHTML(text) + "</span>";
function metric(label, value, hint, glyph, accent = "") {
  return (
    '<div class="card metric ' +
    accent +
    '"><div class="between"><span>' +
    label +
    "</span>" +
    icon(glyph) +
    "</div><strong>" +
    formatN(value) +
    "</strong><small>" +
    escapeHTML(hint) +
    "</small></div>"
  );
}
// Monotone cubic Hermite interpolation for equally spaced samples.
// Endpoints stay on their own day. Missing segments restart with a new M.
function smoothPath(values, x, y) {
  let path = "";
  const tangent = (a, b) => (a * b > 0 ? (2 * a * b) / (a + b) : 0);
  for (let i = 0; i < values.length; i++) {
    const curr = values[i],
      prev = values[i - 1];
    if (!valid(curr)) continue;
    if (!valid(prev)) {
      path += "M" + x(i) + " " + y(curr);
      continue;
    }
    const a = y(prev),
      b = y(curr),
      dy = b - a,
      dx = (x(i) - x(i - 1)) / 3;
    const m = valid(values[i - 2]) ? tangent(a - y(values[i - 2]), dy) : dy;
    const n = valid(values[i + 1]) ? tangent(dy, y(values[i + 1]) - b) : dy;
    path += "C" + [x(i - 1) + dx, a + m / 3, x(i) - dx, b - n / 3, x(i), b].join(" ");
  }
  return path;
}
function trendPlot(dates, lines) {
  const numbers = lines.flatMap((l) => l.values.filter(valid));
  if (!numbers.length) return '<div class="empty">这个时段还没有可用的统计数据。</div>';
  const peak = Math.max(1, ...numbers),
    base = 10 ** Math.floor(Math.log10(peak / 4));
  const tick = Math.max(
    1,
    Math.ceil([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12].map((n) => n * base).find((n) => n * 4 >= peak * 1.055)),
  );
  const top = 4 * tick;
  const x = (i) => (100 * i) / Math.max(1, dates.length - 1),
    y = (n) => 100 * (1 - n / top);
  let html = '<div class="chartArea"><div class="chartGrid' + (dates.length > 7 ? " dense" : "") + '">';
  for (let i = 0; i <= 4; i++)
    html += '<div class="gridLine" style="top:' + i * 25 + '%"><span>' + num(top - i * tick) + "</span></div>";
  html += '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs>';
  let areas = "",
    strokes = "";
  for (const { name, values } of lines) {
    const color = "var(--" + name + ")";
    html +=
      '<linearGradient id="fade-' +
      name +
      '" x1="0" x2="0" y1="0" y2="100" gradientUnits="userSpaceOnUse"><stop stop-color="' +
      color +
      '" stop-opacity=".19"/><stop offset="1" stop-color="' +
      color +
      '" stop-opacity=".008"/></linearGradient>';
    for (let start = 0; start < values.length; start++) {
      if (!valid(values[start])) continue;
      let end = start;
      while (valid(values[end + 1])) end++;
      if (start === end) continue;
      const path = smoothPath(values.slice(start, end + 1), (i) => x(start + i), y);
      areas += '<path d="' + path + " V100 H" + x(start) + ' Z" fill="url(#fade-' + name + ')"/>';
      strokes +=
        '<path class="seriesLine" d="' +
        path +
        '" stroke="' +
        color +
        '" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4" fill="none"/>';
      start = end;
    }
  }
  html += "</defs>" + areas + strokes + "</svg>";
  const tip = (i) =>
    md(dates[i]) +
    "　" +
    lines
      .map(
        (l) => l.label + " " + (valid(l.values[i]) ? num(l.values[i]) + " 次" : pointMissing(l.name, dates[i])),
      )
      .join("　");
  dates.forEach((d, i) => {
    html +=
      '<button type="button" class="point" data-index="' +
      i +
      '" aria-label="' +
      escapeHTML(tip(i)) +
      '" style="left:' +
      x(i) +
      "%;width:" +
      100 / (dates.length - 1) +
      '%">';
    for (const l of lines)
      if (valid(l.values[i])) {
        const single = !valid(l.values[i - 1]) || !valid(l.values[i + 1]);
        html +=
          '<i class="' +
          (single ? "edge" : "") +
          '" style="top:' +
          y(l.values[i]) +
          "%;--point:var(--" +
          l.name +
          ')"></i>';
      }
    html += "</button>";
    if (dates.length <= 7 || [0, 6, 12, 17, 23, 29].includes(i))
      html += '<small style="left:' + x(i) + '%">' + md(d) + "</small>";
  });
  return (
    html +
    '<div class="dataTip" id="dataTip" aria-hidden="true" hidden></div></div></div><output class="trendRead" id="trendRead">' +
    tip(dates.length - 1) +
    "</output>"
  );
}
function pointMissing(p, d) {
  if (p === "mini") {
    if (d >= dayNow()) return "尚未出数";
    if (miniExtra().pendingPages?.includes(d)) return "明细待补";
    if ((miniExtra().checked || []).includes(d)) return "无样本";
    if (snap.mini?.partial) return "同步不全";
    if (!snap.mini?.through || d > snap.mini.through) return "待同步";
  }
  return "未采集";
}
function trafficView() {
  const src = snap[scope],
    single = scope !== "all";
  const last = scope === "mini" && src?.through ? src.through : dayNow();
  const dates = spanDates(last),
    series = trafficSeries(),
    daySet = new Set(dates);
  const sources = single ? [scope] : ["web", "mini"];
  const list = rows.filter((r) => sources.includes(r.p) && daySet.has(r.d));
  const names = [...new Set(list.map(key))];
  if (!names.includes(filter)) filter = "";
  selection = list.filter((r) => !filter || key(r) === filter);
  const keys = { web: "网站", mini: "小程序" };
  const tracks = sources.map((p) => {
    const values = dates.map((d) => {
      if (!filter) return series[p].get(d);
      if (p === "mini" && miniExtra().pendingPages?.includes(d)) return undefined;
      if (!Object.values(pages[p]).includes(filter)) return undefined;
      if (!series.pagesTotal[p].has(d) && series[p].get(d) !== 0) return undefined;
      return sum(selection.filter((r) => r.p === p && r.d === d));
    });
    const known = values.filter(valid);
    return { name: p, label: keys[p], values, count: known.length, total: known.length ? sums(known) : null };
  });
  const dateTitle = md(dates[0]) + " – " + md(last);
  $("status").textContent = dateTitle + " · 北京时间";
  $("stamp").textContent =
    "网站更新于 " +
    dt(snap.web?.at) +
    "　小程序统计至 " +
    (snap.mini?.through ? md(snap.mini.through) : "待同步");
  const head = (t) => metric(t.label + "浏览量", t.total, t.count + "/" + days + " 天有数据", t.name, t.name);
  const current = (t) =>
    metric(
      t.name === "web" ? "今日网站浏览" : "最近一日浏览",
      t.values.at(-1),
      md(last) +
        " · " +
        (valid(t.values.at(-1)) ? (last === dayNow() ? "截至本次更新" : "已出数") : pointMissing(t.name, last)),
      "clock",
      t.name,
    );
  let cards = "";
  const traffic = insights.traffic;
  if (single) {
    const t = tracks[0];
    cards =
      head(t) +
      current(t) +
      metric("日均浏览", t.count ? t.total / t.count : null, "按已出数日期计算", "chart") +
      metric(
        "有浏览的页面",
        selection.length ? new Set(selection.filter((r) => r.n > 0).map(key)).size : t.total === 0 ? 0 : null,
        "按页面类别去重",
        "features",
      );
  } else {
    const [w, m] = tracks;
    const latest = dates.findLastIndex((d, i) => valid(m.values[i]));
    cards =
      head(w) +
      current(w) +
      head(m) +
      metric(
        "小程序最近一日",
        m.values[latest],
        latest < 0 ? "等待微信数据" : md(dates[latest]) + " · 已出数",
        "clock",
        "mini",
      );
  }
  const rankPanel = (p) => {
    const ranked = group(
      selection.filter((r) => r.p === p),
      key,
    )
      .map(([name, a]) => [name, sum(a)])
      .filter((r) => r[1] > 0)
      .sort((a, b) => b[1] - a[1]);
    const total = sums(ranked.map((x) => x[1]));
    const items = ranked.map(
      ([k, n]) =>
        '<button class="pageRank" data-page-name="' +
        escapeHTML(k) +
        '"><span>' +
        escapeHTML(k) +
        "</span>" +
        bar(n, ranked[0][1]) +
        "<strong>" +
        num(n) +
        "</strong></button>",
    );
    const content =
      items.slice(0, 5).join("") +
      (items.length > 5
        ? "<details><summary>其余 " +
          (items.length - 5) +
          " 个页面</summary>" +
          items.slice(5).join("") +
          "</details>"
        : "");
    const partial = p === "mini" ? dates.filter((d) => miniExtra().pendingPages?.includes(d)) : [];
    return section(
      keys[p] + "热门页面",
      content || zero,
      partial.length ? partial.map(md).join("、") + " 的分页面数据待补齐。" : "",
      total ? "明细 " + num(total) + " 次" : "",
    );
  };
  const pending = dates.filter((d) => miniExtra().pendingPages?.includes(d));
  const fallback = filter
    ? []
    : dates.filter((d) => series.pagesTotal.mini.has(d) && !valid(miniExtra().days?.[d]?.trend?.visit_pv));
  const mismatch = filter
    ? []
    : dates.filter(
        (d) =>
          !pending.includes(d) &&
          series.mini.has(d) &&
          (series.pagesTotal.mini.get(d) ?? 0) !== series.mini.get(d),
      );
  const dayRows = dates
    .map((d, i) => {
      const latestWx = miniExtra().days?.[d]?.trend;
      const website = traffic?.daily?.find((v) => v[0] === d);
      const data = [md(d) + (d === dayNow() ? " · 今" : "")];
      for (const t of tracks) {
        const val = t.values[i];
        data.push(valid(val) ? num(val) : "<small>" + pointMissing(t.name, d) + "</small>");
        if (!filter)
          data.push(formatN(t.name === "web" ? (website?.[1] ?? (val === 0 ? 0 : null)) : latestWx?.visit_uv));
      }
      return data;
    })
    .reverse();
  const headings = [
    "日期",
    ...tracks.flatMap((t) => [t.label + "浏览", ...(!filter ? [t.label + "访客"] : [])]),
  ];
  const legend = tracks.map((t) => '<span class="legendItem ' + t.name + '">' + t.label + "</span>").join("");
  const point =
    tracks.length === 2 ? dates.map((d, i) => i).filter((i) => tracks.every((t) => valid(t.values[i]))) : [];
  const coverage = point.length ? point.map((i) => dates[i]) : [];
  const joined = coverage.length ? tracks.map((t) => sums(point.map((i) => t.values[i]))) : [];
  const compare = joined.length
    ? '<div class="comparison">同日对比 · ' +
      coverage.length +
      " 天　网站 " +
      num(joined[0]) +
      " 次　小程序 " +
      num(joined[1]) +
      " 次</div>"
    : "";
  $("trafficView").innerHTML =
    '<div class="trafficTools"><div id="platformTabs" class="tabs"></div><div class="cluster"><select id="pageFilter" aria-label="筛选页面"></select><div class="tabs" id="trafficDays"></div></div></div>' +
    '<div class="tiles">' +
    cards +
    "</div>" +
    '<article class="chartBlock"><div class="heading"><h2><span class="emoji" aria-hidden="true">📈</span>浏览趋势</h2><div class="cluster">' +
    legend +
    "</div></div>" +
    trendPlot(dates, tracks) +
    compare +
    (scope === "web"
      ? ""
      : '<p class="note">微信按日更新。缺数据的日期留空，确认无浏览时显示 0。' +
        (pending.length
          ? " " +
            pending.map(md).join("、") +
            (filter ? " 的页面明细待更新。" : " 已有总量，分页面数据待更新。")
          : "") +
        (fallback.length ? " 有 " + fallback.length + " 天暂用页面合计。" : "") +
        (mismatch.length ? "有 " + mismatch.length + " 天页面明细与日趋势不一致，浏览量采用微信日趋势。" : "") +
        "</p>") +
    "</article>" +
    (single ? rankPanel(scope) : pair(rankPanel("web"), rankPanel("mini"))) +
    section(
      "按日明细",
      '<div class="tableWrap">' + table(headings, dayRows) + "</div>",
      filter
        ? "仅筛选页面明细。"
        : "访客按日统计，不能跨日相加。网站访客为匿名估算，小程序访客来自微信日趋势。",
      dateTitle,
    );
  tabs("platformTabs", { all: "双端概览", web: "网站", mini: "微信小程序" }, scope, switchScope);
  tabs("trafficDays", { 7: "近 7 天", 30: "近 30 天" }, days, (v) => (days = +v));
  $("pageFilter").replaceChildren(new Option("全部页面", ""), ...names.map((k) => new Option(k, k)));
  $("pageFilter").value = filter;
  $("pageFilter").onchange = (e) => {
    filter = e.target.value;
    render();
  };
  $("trafficView")
    .querySelectorAll("[data-page-name]")
    .forEach(
      (btn) =>
        (btn.onclick = () => {
          filter = filter ? "" : btn.dataset.pageName;
          render();
        }),
    );
  const points = [...$("trafficView").querySelectorAll(".point")];
  if (!points.length) return;
  const grid = points[0].parentElement,
    tip = $("dataTip"),
    read = $("trendRead");
  function selectPoint(i) {
    const btn = points[i];
    for (const p of points) p.classList.toggle("picked", p === btn);
    read.textContent = btn.getAttribute("aria-label");
    const day = "日一二三四五六"[new Date(dates[i] + "T00:00:00Z").getUTCDay()];
    tip.innerHTML =
      "<b>" +
      md(dates[i]) +
      " · 周" +
      day +
      "</b>" +
      tracks
        .map(
          ({ name, label, values }) =>
            '<div><span class="legendItem ' +
            name +
            '">' +
            label +
            "</span><strong>" +
            (valid(values[i]) ? num(values[i]) + " 次" : pointMissing(name, dates[i])) +
            "</strong></div>",
        )
        .join("");
    tip.hidden = false;
    const at = (grid.clientWidth * i) / (points.length - 1),
      w = tip.offsetWidth;
    const left = at < grid.clientWidth / 2 ? at + 16 : at - w - 16;
    tip.style.left = Math.min(grid.clientWidth - w, Math.max(0, left)) + "px";
  }
  function dismiss() {
    tip.hidden = true;
    points.forEach((p) => p.classList.remove("picked"));
    read.textContent = points.at(-1).getAttribute("aria-label");
  }
  grid.onpointerleave = (e) => {
    if (e.pointerType === "mouse") dismiss();
  };
  grid.onfocusout = (e) => {
    if (!grid.contains(e.relatedTarget)) dismiss();
  };
  points.forEach((btn, i) => {
    btn.onclick = btn.onfocus = () => selectPoint(i);
    btn.onpointerenter = (e) => {
      if (e.pointerType !== "touch") selectPoint(i);
    };
    btn.onkeydown = (e) => {
      if (e.key === "Escape") dismiss();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        points[i + (e.key === "ArrowLeft" ? -1 : 1)]?.focus({ preventScroll: true });
      }
    };
  });
}
