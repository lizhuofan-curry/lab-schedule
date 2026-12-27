function render() {
  if (!layout()) {
    decorate();
    return;
  }
  const m = scope === "mcp",
    lat = m && chart === "latency";
  const base = rows.filter((r) => (scope === "all" ? r.p !== "mcp" : r.p === scope));
  const comparison = scope === "all" ? aligned() : null;
  const end = comparison
    ? comparison.end
    : scope === "mini" && snap.mini
      ? snap.mini.through
      : bj().slice(0, 10);
  const start = shift(end, 1 - days),
    today = end === bj().slice(0, 10);
  const list = base.filter((r) => r.d >= start && r.d <= end && (!comparison || comparison.used.has(r.d)));
  const data = (selection = list.filter((r) => !filter || key(r) === filter));
  const total = sum(data),
    last = sum(data.filter((r) => r.d === end)),
    stats = metrics(data);
  const daysArr = Array.from({ length: days }, (_, i) => shift(start, i)),
    byDay = new Map(group(data, (r) => r.d));
  const series = daysArr.map((d) => {
    const rs = byDay.get(d) || [],
      n = sum(rs);
    return { d, n, value: lat ? metrics(rs).p95 : n, known: n > 0 || (!lat && rs.length > 0) };
  });
  const known = series.filter((r) => r.known),
    max = Math.max(0, ...series.map((r) => r.value)),
    peak = known
      .slice()
      .reverse()
      .find((r) => r.value === max);
  const names = [...new Set(base.map(key))];
  const src = snap[scope === "all" ? "web" : scope];
  $("stamp").textContent = src
    ? "更新于 " + md(src.at.slice(0, 10)) + " " + src.at.slice(11, 16)
    : "等待首次同步";
  const delayed =
    src && Date.now() - Date.parse(src.at) > (scope === "mini" ? 30 : scope === "mcp" ? 24 : 0.5) * 3600000;
  const info =
    scope === "all"
      ? comparison.common.length
        ? "双端可比 " + comparison.common.length + "/" + days + " 天"
        : "无共同日期 · 分端查看"
      : scope === "mini"
        ? src && !src.rows.length
          ? "微信暂无页面记录"
          : "微信日汇总"
        : m
          ? "本机 MCP"
          : "Umami";
  $("status").textContent =
    (delayed ? "上次同步 · " : "") +
    info +
    " · " +
    md(start) +
    " – " +
    md(end) +
    (src?.partial ? " · 部分日期缺失" : "");

  $("filter").replaceChildren(
    new Option(m ? "全部 MCP 工具" : "全部功能与页面", ""),
    ...names.map((k) => new Option(k, k)),
  );
  $("filter").value = filter;
  const split = (p) => (data.some((r) => r.p === p) ? num(sum(data.filter((r) => r.p === p))) : "—");
  const show = (x) => (data.length ? x : "—");
  $("tiles").innerHTML = m
    ? cell("调用总数", show(num(total))) +
      cell("调用成功率", pct(stats.ok, total)) +
      cell("平均延迟", total ? unit(num(stats.avg), "ms") : "—") +
      cell("P95 延迟", total ? unit(num(stats.p95), "ms") : "—")
    : cell("近 " + days + " 天浏览", show(num(total))) +
      cell(today ? "今日浏览" : md(end) + " 浏览", byDay.has(end) ? num(last) : "—") +
      (scope === "all"
        ? cell("网站浏览", split("web")) + cell("小程序浏览", split("mini"))
        : cell("日均浏览", known.length ? num(total / known.length) : "—") +
          cell("访问页面数", show(num(new Set(data.filter((r) => r.n).map(key)).size))));
  $("trend").hidden = m;
  $("trend").innerHTML = icon("chart") + "浏览趋势";
  $("measure").hidden = !m;
  if (m) tabs("measure", { calls: "调用趋势", latency: "P95 延迟" }, chart, (v) => (chart = v));
  tabs("period", { 7: "近 7 天", 30: "近 30 天" }, days, (v) => (days = +v));
  $("sum").innerHTML = "期间共 <b>" + show(num(total)) + "</b> 次";
  const valueText = (r) => (r.known ? num(r.value) + (lat ? " ms" : " 次") : "无记录");
  const bars = $("bars");
  bars.replaceChildren();
  bars.className = days === 30 ? "dense" : "";
  $("axis").className = bars.className;
  $("axis").innerHTML = series
    .filter((r, i) => days === 7 || [0, 6, 12, 17, 23, 29].includes(i))
    .map((r) => "<small>" + md(r.d) + "</small>")
    .join("");
  const mark = (i) => {
    const r = series[i];
    $("focus").textContent = md(r.d) + " · " + valueText(r);
    bars.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
    bars.children[i].setAttribute("aria-pressed", "true");
  };
  series.forEach((r, i) => {
    const b = document.createElement("button");
    b.setAttribute("aria-label", r.d + " " + valueText(r));
    b.innerHTML = r.value
      ? '<span style="height:' + (r.value / max) * 96 + '%"></span>'
      : '<span class="zero"></span>';
    b.onfocus = b.onmouseenter = b.onclick = () => mark(i);
    b.onkeydown = (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight")
        bars.children[i + (e.key === "ArrowLeft" ? -1 : 1)]?.focus();
    };
    bars.append(b);
  });
  mark(days - 1);
  $("summary").innerHTML =
    "<span>" +
    (lat ? "期间 P95" : "日均") +
    " <b>" +
    (known.length ? (lat ? num(stats.p95) + " ms" : num(total / known.length)) : "—") +
    "</b></span><span>最高 <b>" +
    (peak ? md(peak.d) + " · " + valueText(peak) : "—") +
    "</b></span>";
  $("footnote").innerHTML =
    (m ? "工具执行耗时含桥接与上游等待，按毫秒统计。" : "日均仅计算有记录的日期，缺失日期不补零。") +
    "<br>北京时间 · " +
    start +
    " 至 " +
    end;
  const ranked = group(data, key)
    .map(([name, rs]) => ({ name, path: rs[0].path, ...metrics(rs), last: sum(rs.filter((r) => r.d === end)) }))
    .filter((r) => r.n)
    .sort((a, b) => b[rank] - a[rank] || b.n - a.n);
  $("popular").innerHTML = icon("eye") + (m ? "工具排行" : "热门页面");
  tabs(
    "sort",
    m ? { n: "调用量", p95: "P95" } : { n: "期间", last: today ? "今日" : md(end) },
    rank,
    (v) => (rank = v),
  );
  const metric = rank;
  const top = ranked.slice(0, 7);
  $("ranking").innerHTML = !top.length
    ? empty
    : '<div class="rank muted"><span>' +
      (m ? "工具" : "页面") +
      "</span><span>" +
      (m ? "调用" : "浏览") +
      "</span><span>" +
      (m ? "P95" : today ? "今日" : md(end)) +
      "</span></div>" +
      top
        .map(
          (r, i) =>
            '<button type="button" class="rank" data-i="' +
            i +
            '"><span>' +
            r.name +
            "</span><strong>" +
            num(r.n) +
            "</strong><b>" +
            (m ? num(r.p95) + " ms" : num(r.last)) +
            "</b>" +
            bar(r[metric], top[0][metric]) +
            "</button>",
        )
        .join("");
  $("ranking")
    .querySelectorAll("button")
    .forEach(
      (b, i) =>
        (b.onclick = () => {
          filter = filter ? "" : top[i].name;
          render();
        }),
    );
  $("distTitle").innerHTML =
    icon(m ? "clock" : "pie") + (m ? "调用延迟分布" : scope === "all" ? "平台分布" : "页面分布");
  $("distNum").textContent = "近 " + days + " 天 · " + show(num(total)) + " 次" + (m ? "调用" : "浏览");
  const comparable = !comparison || comparison.common.length > 0;
  const dist = m
    ? [
        ["< 100 ms", 0, 100],
        ["100 – 299 ms", 100, 300],
        ["300 – 999 ms", 300, 1000],
        ["≥ 1 s", 1000, Infinity],
      ].map(([s, a, b]) => [s, sum(data.filter((r) => r.ms >= a && r.ms < b))])
    : scope === "all"
      ? group(data, (r) => (r.p === "web" ? "网站" : "微信小程序")).map(([s, rs]) => [s, sum(rs)])
      : ranked.map((r) => [r.name, r.n]).sort((a, b) => b[1] - a[1]);
  $("dist").innerHTML =
    data.length && comparable
      ? dist
          .map(
            ([s, n]) =>
              "<span>" +
              s +
              "</span>" +
              bar(n, total) +
              "<strong>" +
              num(n) +
              " 次 · " +
              pct(n, total) +
              "</strong>",
          )
          .join("")
      : "";
  $("distNote").textContent = !comparable
    ? "暂无共同日期，仅展示已有记录。选择网站可查看今天的数据。"
    : !data.length
      ? "该范围暂无记录，请查看数据来源及同步时间。"
      : m
        ? "成功 " +
          num(stats.ok) +
          " 次，失败 " +
          num(total - stats.ok) +
          " 次。P95 按全部调用计算，包含失败调用。"
        : "按页面浏览次数统计，同一人重复打开会重复计数。MCP 调用单独统计。";
  renderDetail(m, ranked, series);
  $("extra").innerHTML = m && total ? mcpStats() + deepMcp() : "";
  decorate();
}
function renderDetail(m, ranked, series) {
  $("detailTitle").innerHTML = icon("list") + (m ? "工具明细" : "每日明细");
  $("detailAction").onclick = null;
  if (m) $("detailAction").innerHTML = "<small>按期间汇总</small>";
  else {
    $("detailAction").innerHTML =
      days === 30 ? '<button class="soft">' + (showAll ? "收起" : "展开 30 天") + "</button>" : "";
    $("detailAction").onclick = () => {
      showAll = !showAll;
      render();
    };
  }
  const header = m ? ["工具", "调用", "失败", "平均(ms)", "P95(ms)"] : ["日期", "网站", "小程序", "合计"];
  const body = m
    ? ranked.map((r) => [
        r.name + "<small>" + r.path + "</small>",
        num(r.n),
        num(r.n - r.ok),
        num(r.avg),
        num(r.p95),
      ])
    : series
        .slice()
        .reverse()
        .slice(0, showAll ? 30 : 7)
        .map((r) => {
          const split = (p) => {
            const rs = selection.filter((a) => a.d === r.d && a.p === p);
            return rs.length ? num(sum(rs)) : "—";
          };
          return [md(r.d), split("web"), split("mini"), r.known ? num(r.n) : "—"];
        });
  $("detail").innerHTML = !selection.length
    ? empty
    : "<table><thead><tr>" +
      header.map((h) => "<th>" + h + "</th>").join("") +
      "</tr></thead><tbody>" +
      body.map((row) => "<tr>" + row.map((v) => "<td>" + v + "</td>").join("") + "</tr>").join("") +
      "</tbody></table>";
}
const actions = {
  home: "返回访问总览",
  refresh: "刷新数据",
  moon: "切换深浅色",
  save: "导出当前范围的页面或工具明细 CSV",
  exit: "退出看板",
};
$("actions").innerHTML = Object.entries(actions)
  .map(
    ([k, v]) =>
      '<button id="' +
      k +
      '" aria-label="' +
      v +
      '" title="' +
      v +
      '">' +
      icon(k) +
      (k === "exit" ? "<span>退出</span>" : "") +
      "</button>",
  )
  .join("");

$("filter").insertAdjacentHTML("afterend", icon("down"));
$("filter").onchange = (e) => {
  filter = e.target.value;
  render();
};
$("moon").onclick = () => {
  $("moon").innerHTML = icon(document.documentElement.classList.toggle("dark") ? "sun" : "moon");
};
$("home").onclick = () => {
  showPage("all");
  days = 7;
  trafficMode = "today";
  customRange = null;
  render();
  window.scrollTo(0, 0);
};
$("manage").onclick = () => {
  $("dialog").showModal();
};
$("close").onclick = () => $("dialog").close();
$("save").onclick = () => {
  if (!selection.length) return toast("当前筛选没有数据可导出");
  const dates = page === "all" ? trafficDates(trafficSeries()) : null;
  const range = dates ? dates[0] + "_" + dates.at(-1) : days + "天";
  download(csv(selection), "HenuBCI-明细-" + scope + "-" + range);
};
let snap = {};
async function refresh() {
  if (!auth) return;
  const token = auth,
    version = ++epoch;
  $("refresh").disabled = true;
  try {
    const data = await api("usage.json", token),
      parsed = [];
    const extra = await api("insights.json", token).catch((err) => {
      if (accessDenied(err)) throw err;
      return {};
    });
    if (version !== epoch) return;
    insights = extra;
    for (const p of ["web", "mini", "mcp"]) {
      if (!data[p]) continue;
      for (const [d, path, n, ok, ms] of data[p].rows) {
        if (
          !Object.hasOwn(pages[p], path) ||
          !Number.isSafeInteger(n) ||
          n < 0 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(d)
        )
          throw Error();
        if (p === "mcp" && (![0, 1].includes(ok) || !Number.isSafeInteger(ms))) throw Error();
        parsed.push({ p, d, path, n, ok: p === "mcp" ? Boolean(ok) : null, ms: ms ?? null });
      }
    }
    snap = data;
    rows = parsed;
    $("sources").replaceChildren();
    for (const p of ["web", "mini", "mcp"]) {
      const line = document.createElement("p"),
        src = snap[p];
      line.textContent =
        labels[p] +
        " · " +
        (src
          ? src.at.slice(0, 16).replace("T", " ") +
            (src.partial ? " · 部分日期缺失" : "") +
            (!src.rows.length ? " · 暂无记录" : "")
          : "等待同步");
      $("sources").append(line);
    }
    for (const [k, label] of Object.entries({
      traffic: "访客与热力图",
      activity: "任务及留存",
      system: "运行与备份",
      audience: "网站行为",
      workflow: "订阅与转化",
    })) {
      const line = document.createElement("p"),
        src = insights[k];
      line.textContent = label + " · " + dt(src?.at) + (src?.stale ? " · 上次数据" : "");
      $("sources").append(line);
    }
    if (!rows.some((r) => key(r) === filter)) filter = "";
    render();
    $("lock").hidden = auth !== "device";
    if (page === "ai" && !loading) void queryAI();
    $("board").hidden = false;
    $("entry").hidden = true;
    $("problem").textContent = "";
  } catch (err) {
    if (version !== epoch) return;
    const denied = accessDenied(err);
    if ($("board").hidden) {
      const device = auth === "device";
      auth = "";
      pageKey = "";
      if (device && denied) deviceExpired();
      else $("problem").textContent = ({
        401: "管理口令不正确，请重试。",
        403: "当前凭据无权查看，请联系看板维护者。",
        429: "尝试过多，请稍后再试。",
      })[err.message] || "连接失败，请稍后重试。";
      $("pass").focus();
    } else if (denied) lockAfterDenial(err);
    else $("status").textContent = "刷新失败，请稍后重试 · 保留上次数据";
  } finally {
    if (version === epoch) $("refresh").disabled = false;
  }
}
$("refresh").onclick = refresh;
$("reveal").innerHTML = icon("eye");
$("reveal").onclick = () => {
  const input = $("pass"),
    show = input.type === "password";
  input.type = show ? "text" : "password";
  $("reveal").setAttribute("aria-pressed", String(show));
  $("reveal").setAttribute("aria-label", show ? "隐藏口令" : "显示口令");
};
