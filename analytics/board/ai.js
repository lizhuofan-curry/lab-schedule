let audit = null,
  auditError = false,
  loading = false,
  ticket = 0;
const initialAI = {
  member: "", model: "", purpose: "", result: "", offset: 0,
  range: null, pendingRange: null, series: "cost",
};
const filters = { ...initialAI };
const tokenValue = (v) => Number.isSafeInteger(v) && v >= 0;
const validRate = (v) => Number.isFinite(v) && v >= 0 && v <= 100000;

// Rates are yuan per million. Old ten-column rows have no input/output split.
function estimateCall(row, prices) {
  const model = row[3], [total, input, output, cached] = row.slice(9);
  if (!tokenValue(total) || !prices || !Object.hasOwn(prices, model)) return null;
  const rate = prices[model];
  if (!rate || typeof rate !== "object") return null;
  if (validRate(rate.yuan_per_million_total)) return total * rate.yuan_per_million_total / 1e6;
  if (!validRate(rate.input) || !validRate(rate.output)) return null;
  if (!tokenValue(input) || !tokenValue(output) || input + output !== total) return null;
  let hit = 0;
  if (Object.hasOwn(rate, "cached")) {
    if (!validRate(rate.cached) || !tokenValue(cached) || cached > input) return null;
    hit = cached;
  }
  return ((input - hit) * rate.input + hit * (rate.cached ?? 0) + output * rate.output) / 1e6;
}
function formatCost(value) {
  if (!Number.isFinite(value)) return "—";
  if (value > 0 && value < 0.0001) return "不足 0.0001 元";
  return value.toFixed(4) + " 元";
}
function callBreakdown(list, amounts, column, field, title, label) {
  const groups = new Map();
  list.forEach((row, i) => {
    const key = row[column];
    if (!groups.has(key)) groups.set(key, { calls: 0, ok: 0, priced: 0, cost: 0, tokens: 0, metered: 0 });
    const group = groups.get(key);
    group.calls++;
    if (row[6] === "ok") group.ok++;
    if (tokenValue(row[9])) {
      group.metered++;
      group.tokens += row[9];
    }
    if (valid(amounts[i])) {
      group.priced++;
      group.cost += amounts[i];
    }
  });
  if (!groups.size) return "";
  const sorted = [...groups].sort((a, b) => b[1].calls - a[1].calls);
  const items = sorted.map(([key, g]) =>
    '<button type="button" data-group="' + field + '" data-value="' + escapeHTML(key) + '">' +
      '<span>' + escapeHTML(label(key)) + '</span><span>' + num(g.calls) + ' 次 · 成功 ' + pct(g.ok, g.calls) +
      '</span><span>' + (g.metered ? num(g.tokens) : "—") + ' Token · 可估算 ' + num(g.priced) + ' / ' + num(g.calls) +
      '</span><b>' + formatCost(g.priced ? g.cost : null) + '</b></button>'
  );
  return '<details class="callGroups"><summary>' + title + ' · ' + num(groups.size) +
    '</summary><div>' + items.join("") + '</div></details>';
}
const outcomes = {
  ok: "成功",
  fallback: "转站内查询",
  error: "请求异常",
  timeout: "超时",
  rate_limit: "模型限流",
  truncated: "响应中断",
  unavailable: "服务不可用",
  length: "长度上限",
  cancelled: "已取消",
};
function aiTrend(rows, prices, end, range) {
  const dates = spanDates(end, range);
  const grouped = new Map(dates.map((date) => [date, { calls: 0, ok: 0, tokens: 0, cost: 0, priced: 0, members: new Set() }]));
  rows.forEach((row) => {
    const group = grouped.get(String(row[1]));
    if (!group) return;
    group.calls++;
    if (row[6] === "ok") group.ok++;
    if (tokenValue(row[9])) group.tokens += row[9];
    group.members.add(String(row[0]));
    const amount = estimateCall(row, prices);
    if (valid(amount)) {
      group.priced++;
      group.cost += amount;
    }
  });
  return dates.map((date) => {
    const group = grouped.get(date);
    return {
      date,
      calls: group.calls,
      ok: group.ok,
      tokens: group.tokens,
      cost: group.cost,
      priced: group.priced,
      active: group.members.size,
    };
  });
}
function aiAnomalies(rows, amounts, auditAt, now = Date.now()) {
  const failedByOutcome = new Map();
  rows.forEach((row) => {
    if (["ok", "fallback", "cancelled"].includes(row[6])) return;
    failedByOutcome.set(row[6], (failedByOutcome.get(row[6]) || 0) + 1);
  });
  const staleAt = Date.parse(auditAt);
  return {
    failed: sums([...failedByOutcome.values()]),
    failedByOutcome: [...failedByOutcome].sort((a, b) => b[1] - a[1]),
    missingTokens: rows.filter((row) => !tokenValue(row[9])).length,
    unpriced: rows.filter((row, i) => tokenValue(row[9]) && !valid(amounts[i])).length,
    stale: !Number.isFinite(staleAt) || now - staleAt > 1800000,
    staleMinutes: Number.isFinite(staleAt) ? Math.max(0, Math.round((now - staleAt) / 60000)) : null,
  };
}
function quotaAlerts(quota, limits, start, end, member) {
  if (!["memberCalls", "memberTokens", "globalCalls", "globalTokens"]
    .every((key) => tokenValue(limits?.[key]) && limits[key] > 0)) return null;
  const daily = new Map(), personal = [], global = [];
  for (const [id, date, calls, tokens] of quota) {
    if (date < start || date > end) continue;
    if (!tokenValue(calls) || !tokenValue(tokens)) return null;
    const totals = daily.get(date) || { calls: 0, tokens: 0 };
    totals.calls += calls;
    totals.tokens += tokens;
    daily.set(date, totals);
    if ((!member || member === String(id)) && (calls >= limits.memberCalls || tokens >= limits.memberTokens))
      personal.push({ id, date, calls, tokens });
  }
  // The site pool includes all members even when inspecting one member's calls.
  for (const [date, totals] of daily)
    if (totals.calls >= limits.globalCalls || totals.tokens >= limits.globalTokens)
      global.push({ date, ...totals });
  return { personal, global };
}
function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s\u0000-\u001f\u007f\u200b-\u200f]*[=+\-@＝＋－＠]|^[\r\n\t]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
function aiCSV(rows, amounts, label) {
  const header = [
    "started_at",
    "usage_date",
    "member_id",
    "member_name",
    "model",
    "mode",
    "purpose",
    "outcome",
    "http_status",
    "duration_ms",
    "total_tokens",
    "prompt_tokens",
    "completion_tokens",
    "cached_tokens",
    "estimated_cost_cny",
  ];
  const lines = [header.map(csvCell).join(",")];
  rows.forEach((row, i) => {
    lines.push(
      [
        row[2],
        row[1],
        row[0],
        label(row[0]),
        row[3],
        row[5] ? "professional" : "quick",
        row[4],
        outcomes[row[6]] || "未知",
        row[7],
        row[8],
        row[9],
        row[10],
        row[11],
        row[12],
        valid(amounts[i]) ? Number(amounts[i].toPrecision(12)) : "",
      ].map(csvCell).join(","),
    );
  });
  return lines.join("\r\n");
}
function clearAIControls() {
  $("aiDates").replaceChildren();
  $("aiDates").hidden = true;
  $("aiDownload").replaceChildren();
}
function clearAudit() {
  ticket++;
  audit = null;
  auditError = false;
  loading = false;
  Object.assign(filters, initialAI);
  clearAIControls();
  $("extra").replaceChildren();
}
async function queryAI() {
  if (!auth || page !== "ai") return;
  const seq = ++ticket;
  loading = true;
  auditError = false;
  try {
    const data = await api("ai.json", auth);
    if (page !== "ai" || seq !== ticket || !auth) return;
    if (
      !Array.isArray(data.calls) ||
      !Array.isArray(data.members) ||
      !Array.isArray(data.quota) ||
      !Number.isFinite(Date.parse(data.at))
    )
      throw Error("invalid");
    audit = data;
  } catch (e) {
    if (seq !== ticket) return;
    audit = null;
    auditError = true;
    if (accessDenied(e)) lockAfterDenial(e);
  } finally {
    if (page === "ai" && seq === ticket) {
      loading = false;
      render();
    }
  }
}
function aiTrendCard(trend, through) {
  const daily = trend.slice().reverse().map((r) => {
    const date = '<time>' + md(r.date) + '</time>';
    if (r.date > through) return '<div class="aiTrendRow">' + date + '<span>待同步</span></div>';
    return '<div class="aiTrendRow">' + date +
      '<span>' + num(r.calls) + ' 次 · 成功 ' + pct(r.ok, r.calls) + '</span>' +
      '<span>' + formatCost(r.priced ? r.cost : null) + ' · 可估算 ' + r.priced + ' / ' + r.calls + '</span>' +
      '<span>' + num(r.active) + ' 人</span></div>';
  }).join("");
  return '<article id="aiTrend" class="chartBlock"><div class="heading"><h2><span class="emoji" aria-hidden="true">📈</span>费用与调用趋势</h2>' +
    '<select id="aiSeries" aria-label="趋势指标"><option value="cost">估算费用（元）</option>' +
    '<option value="calls">调用次数</option><option value="active">活跃人数</option></select></div>' +
    '<div id="aiPlot"></div><details><summary>每日明细 · ' + trend.length + ' 天</summary>' +
    '<div class="aiTrendList">' + daily + '</div></details>' +
    '<p class="note">按北京时间统计。部分可估算时仅汇总已知费用，缺少估价的日期留空。活跃人数按当天实际调用去重。</p></article>';
}
function bindAITrend(trend, through) {
  const plot = $("aiPlot"), select = $("aiSeries");
  select.value = filters.series;
  select.onchange = () => {
    const key = select.value, money = key === "cost";
    filters.series = key;
    const dates = trend.map((r) => r.date);
    // Scale small amounts before applying the shared integer tick layout.
    const scale = money ? 1e6 : 1;
    const track = {
      name: money ? "mini" : "web",
      label: money ? "估算" : key === "active" ? "活跃" : "调用",
      values: trend.map((r) => r.date > through || (money && !r.priced) ? null : r[key] * scale),
      format(i) {
        const r = trend[i];
        if (r.date > through) return "待同步";
        if (money) return (r.priced ? formatCost(r.cost) : "—") + (r.priced && r.priced < r.calls ? "（部分）" : "");
        return num(r[key]) + (key === "active" ? " 人" : " 次");
      },
    };
    plot.innerHTML = trendPlot(dates, [track], (n) => String(n / scale));
    bindTrend(plot, dates, [track]);
  };
  select.onchange();
}
function aiSyncFailed(sync, snapshotAt) {
  return sync?.failed === true && (!snapshotAt || Date.parse(sync.at) >= Date.parse(snapshotAt));
}
function aiAnomalyCard(list, amounts, start, end) {
  const anomaly = aiAnomalies(list, amounts, audit.at);
  const items = [];
  function warn(title, detail) {
    items.push('<li><b>' + escapeHTML(title) + '</b><span>' + escapeHTML(detail) + '</span></li>');
  }
  if (aiSyncFailed(insights.aiSync, audit.at))
    warn("最近一次同步失败", dt(insights.aiSync.at) + " 采集失败，保留上次成功的数据");
  else if (!Number.isFinite(Date.parse(insights.aiSync?.at)))
    warn("同步状态未知", "未收到采集状态，请刷新后查看");
  if (anomaly.stale) warn("快照同步延迟", "最近快照约 " + num(anomaly.staleMinutes) + " 分钟前");
  const alerts = quotaAlerts(audit.quota, audit.limits, start, end, filters.member);
  if (!alerts) warn("额度状态未知", "缺少可核对的额度配置或预留记录");
  else {
    for (const [scope, rows, calls, tokens] of [
      ["全站", alerts.global, audit.limits.globalCalls, audit.limits.globalTokens],
      ["个人", alerts.personal, audit.limits.memberCalls, audit.limits.memberTokens],
    ]) {
      if (!rows.length) continue;
      const today = rows.filter((r) => r.date === dayNow()).length;
      const current = today ? (scope === "全站" ? "今日已达上限" : "今日 " + today + " 人达到上限") : "历史记录";
      const summary = scope === "全站" ? rows.length + " 天" : rows.length + " 人次";
      warn(scope + "额度用尽 · " + current, "所选时段 " + summary + " 达到每日 " + num(calls) + " 次或 " + num(tokens) + " Token");
    }
  }
  if (anomaly.failed) warn(num(anomaly.failed) + " 次调用异常",
    anomaly.failedByOutcome.map(([state, count]) => (outcomes[state] || "未知") + " " + num(count) + " 次").join(" · "));
  if (anomaly.missingTokens) warn(num(anomaly.missingTokens) + " 次缺少 Token", "未收到总用量，费用留空");
  if (anomaly.unpriced) warn(num(anomaly.unpriced) + " 次无法估价", "已有总用量，缺少模型单价或有效分项");
  const status = items.length ? items.length + " 项需要关注" : list.length ? "未发现异常" : "暂无调用";
  return '<article id="aiAnomalies" class="aiAnomaly"><div class="heading"><h2><span class="emoji" aria-hidden="true">⚠️</span>异常监控</h2><small>' +
    status + '</small></div>' + (items.length ? '<ul>' + items.join("") + '</ul>' : "") +
    '<p class="note">调用异常随筛选变化，取消和转站内查询单列。个人额度按日期和成员核对，全站额度只看日期。同步状态始终显示最近一次结果。</p></article>';
}
function aiView() {
  clearAIControls();
  $("status").textContent = "模型请求 · 北京时间";
  $("stamp").textContent = audit ? "更新于 " + dt(audit.at) : "仅看板所有者可查看";
  if (!audit) {
    const issue = aiSyncFailed(insights.aiSync)
      ? "最近一次同步失败，暂无可用的调用记录。请在采集恢复后刷新。"
      : "暂时无法读取调用记录，请刷新重试。";
    $("extra").innerHTML = section(
      "模型调用",
      auditError ? '<p role="alert">' + issue + "</p>" : '<p role="status">正在读取调用记录…</p>',
    );
    if (!loading && !auditError) void queryAI();
    return;
  }
  const { members, calls, quota } = audit;
  const models = [...new Set(calls.map((r) => r[3]))].sort();
  const today = dayNow();
  const through = audit.date || new Date(Date.parse(audit.at) + 28800000).toISOString().slice(0, 10);
  const dates = filters.range ? customDates(...filters.range, today) : spanDates(today);
  if (!dates) {
    $("extra").innerHTML = section("时间范围已过期", "<p>请选择近 7 天或近 30 天，再设置日期。</p>");
    return;
  }
  const start = dates[0], end = dates.at(-1);
  $("status").textContent = md(start) + " – " + md(end) + " · 北京时间";
  const names = new Map(members.map(([id, label]) => [String(id), String(label)]));
  // A refresh may drop a member or model. Never silently broaden a filtered export.
  if (filters.member && !names.has(filters.member)) names.set(filters.member, "原成员（暂无记录）");
  if (filters.model && !models.includes(filters.model)) models.push(filters.model);
  const dupes = new Set([...names.values()].filter((n, i, a) => a.indexOf(n) !== i));
  const label = (id) => {
    const n = names.get(String(id)) || "未知成员";
    return n + (dupes.has(n) ? " · #" + id : "");
  };
  const match = (id, d) => d >= start && d <= end && (!filters.member || String(id) === filters.member);
  const list = calls.filter(
    ([id, d, , model, type, , state]) =>
      match(id, d) &&
      (!filters.model || model === filters.model) &&
      (!filters.purpose || type === filters.purpose) &&
      (!filters.result || state === filters.result),
  );
  const historical = quota.filter(([id, d]) => match(id, d));
  const total = list.length,
    counted = list.filter((r) => tokenValue(r[9]));
  const times = list
    .map((r) => r[8])
    .filter(valid)
    .sort((a, b) => a - b);
  const allDays = new Set(list.map((r) => r[1]));
  const successful = list.filter((r) => r[6] === "ok").length;
  const amounts = list.map((r) => estimateCall(r, audit.pricing));
  const priced = amounts.filter(valid);
  const cost = formatCost(priced.length ? sums(priced) : null);
  const incomplete = total - priced.length;
  const breakdown = list.filter((r) => tokenValue(r[10]) && tokenValue(r[11]) && r[10] + r[11] === r[9]);
  const subtotal = (col) => breakdown.length ? formatN(sums(breakdown.map((r) => r[col]))) : "—";
  const trend = aiTrend(list, audit.pricing, end, dates.length);
  const redirected = list.filter((r) => r[6] === "fallback").length;
  const cancelled = list.filter((r) => r[6] === "cancelled").length;
  const selector = list.filter((r) => r[4] === "selector");
  const pro = list.filter((r) => r[5]).length;
  const average = times.length ? num(Math.round(sums(times) / times.length)) + " ms" : "—";
  const cards =
    metric("实际调用", total, new Set(list.map((r) => r[0])).size + " 位成员 · " + allDays.size + " 天", "ai") +
    metric("成功", successful, "成功率 " + pct(successful, total), "chart") +
    metric(
      "总 Token",
      counted.length ? sums(counted.map((r) => r[9])) : null,
      "已返回用量 " + counted.length + " / " + total,
      "mcp",
    ) +
    metric("P95 耗时 / ms", times[Math.ceil(times.length * 0.95) - 1], "平均 " + average, "clock");
  const feeCard =
    '<article class="costSummary"><div class="costGrid"><div><h2>估算费用</h2><strong id="estimate">' + cost +
    '</strong></div><div><span>可估算调用</span><b>' + priced.length + " / " + total +
    '</b></div><div><span>输入 / 输出 Token</span><b>' + subtotal(10) + " / " + subtotal(11) +
    '</b></div></div><p class="note">' +
    (incomplete ? "有 " + incomplete + " 次缺少价格或用量分项，未计入费用。" : "") +
    "输入与输出分项来自 " + breakdown.length + " 次调用。按当前配置单价估算，实际费用以服务商账单为准。</p>" +
    '<p class="note">快速 ' + num(total - pro) + ' 次 · 专业 ' + num(pro) +
    ' 次 · 智能选工具成功率 ' + pct(selector.filter((r) => r[6] === "ok").length, selector.length) +
    ' · 转站内查询 ' + num(redirected) + ' 次 · 已取消 ' + num(cancelled) + ' 次</p>' +
    callBreakdown(list, amounts, 0, "member", "按成员查看", label) +
    callBreakdown(list, amounts, 3, "model", "按模型查看", (name) => name) + "</article>";
  const size = 15;
  filters.offset = Math.min(filters.offset, Math.max(0, Math.ceil(total / size) - 1));
  const from = filters.offset * size;
  const stateLabel = (s) =>
    badge(outcomes[s] || "未知", s === "ok" ? "good" : s === "fallback" || s === "cancelled" ? "" : "warn");
  const detail = list
    .slice(from, from + size)
    .map(([id, d, t, model, type, pro, state, http, elapsed, tokens, input, output, cached], i) => [
      "<time>" + escapeHTML(t.slice(5, 10)) + " " + escapeHTML(t.slice(11)) + "</time>",
      escapeHTML(label(id)),
      escapeHTML(model) + "<small>" + (pro ? "专业" : "快速") + "</small>",
      type === "selector" ? "智能选工具" : "通用问答",
      stateLabel(state) + (http != null ? "<small>HTTP " + escapeHTML(http) + "</small>" : ""),
      formatN(elapsed),
      formatN(tokens) +
        (tokenValue(input) && tokenValue(output)
          ? "<small>入 " + formatN(input) + " / 出 " + formatN(output) +
            (tokenValue(cached) ? " · 缓存 " + formatN(cached) : "") + "</small>" : "") +
        "<small>估算 " + formatCost(amounts[from + i]) + "</small>",
    ]);
  const foot =
    total > size
      ? '<div class="pagination"><button id="backAI" class="soft" ' +
        (from === 0 ? "disabled" : "") +
        ">上一页</button><span>" +
        (filters.offset + 1) +
        " / " +
        Math.ceil(total / size) +
        '</span><button id="nextAI" class="soft" ' +
        (from + size >= total ? "disabled" : "") +
        ">下一页</button></div>"
      : "";
  const historyRows = historical.map(([id, d, c, t]) => [
    escapeHTML(d),
    escapeHTML(label(id)),
    formatN(c),
    formatN(t),
  ]);
  $("aiDates").hidden = false;
  $("aiDates").innerHTML =
    '<input type="date" id="aiStart" aria-label="开始日期"><span>至</span>' +
    '<input type="date" id="aiEnd" aria-label="结束日期"><button id="applyAI" class="soft" type="button" aria-label="应用日期">应用</button>' +
    '<span id="aiDateProblem" role="status"></span>';
  $("aiDownload").innerHTML =
    '<button id="exportAI" class="soft" type="button">' + icon("save") + '导出 CSV · ' + num(total) + ' 条</button>';
  $("extra").innerHTML =
    (aiSyncFailed(insights.aiSync, audit.at) || Date.now() - Date.parse(audit.at) > 1800000
      ? '<p class="delayed">记录尚未更新，显示最近一次成功的快照。</p>' : "") +
    '<div id="aiFilters" class="cluster">' +
    '<select id="byMember" aria-label="成员"></select><select id="byModel" aria-label="模型"></select>' +
    '<select id="byPurpose" aria-label="用途"></select><select id="byOutcome" aria-label="结果"></select></div>' +
    '<div class="tiles">' + cards + "</div>" + feeCard + aiTrendCard(trend, through) +
    aiAnomalyCard(list, amounts, start, end) +
    '<article id="aiDetails"><div class="heading"><h2><span class="emoji" aria-hidden="true">🤖</span>调用明细</h2></div>' +
    (total
      ? '<div class="tableWrap aiTable">' +
        table(["请求时间", "成员", "模型", "用途", "结果", "耗时 / ms", "Token"], detail) +
        "</div>" +
        foot
      : '<div class="empty">所选范围暂无逐次记录。启用前的用量可在下方查看。</div>') +
    '<p class="note">仅统计实际请求模型的通用问答和智能选工具。未返回用量显示为 —。不包含提问、回答或工具参数。</p></article>' +
    '<details class="quota"><summary>每日额度记录 · ' +
    num(sums(historical.map((r) => r[2]))) +
    ' 次预留</summary><p class="note">按成员与日期筛选。包含启用逐次记录之前的预留额度，不能与调用明细相加，也不能推断成功次数。</p>' +
    (historyRows.length
      ? '<div class="tableWrap">' + table(["日期", "成员", "预留次数", "已计 Token"], historyRows) + "</div>"
      : zero) +
    "</details>";
  bindAITrend(trend, through);
  const readRange = () => [$("aiStart").value, $("aiEnd").value];
  const applied = () => $("aiStart").value === start && $("aiEnd").value === end;
  // Member changes and background refreshes must not restore a wider export range.
  function updatePendingRange() {
    filters.pendingRange = applied() ? null : readRange();
    $("exportAI").disabled = !total || !!filters.pendingRange;
    $("aiDateProblem").textContent = filters.pendingRange ? "日期修改后请先应用" : "";
  }
  const [draftStart, draftEnd] = filters.pendingRange || [start, end];
  for (const [id, value] of [["aiStart", draftStart], ["aiEnd", draftEnd]]) {
    const field = $(id);
    field.min = shift(today, -29);
    field.max = today;
    field.value = value;
    field.oninput = updatePendingRange;
  }
  updatePendingRange();
  $("applyAI").onclick = () => {
    const range = readRange();
    if (!customDates(...range, dayNow())) {
      $("aiDateProblem").textContent = "请选择近 30 天内的日期，开始日不能晚于结束日。";
      return;
    }
    filters.range = range;
    filters.pendingRange = null;
    filters.offset = 0;
    render();
    $("applyAI").focus({ preventScroll: true });
  };
  function choose(id, field, options) {
    const el = $(id);
    el.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
    el.value = filters[field];
    el.onchange = () => {
      filters[field] = el.value;
      filters.offset = 0;
      render();
      $(id).focus({ preventScroll: true });
    };
  }
  choose("byMember", "member", [["", "全部成员"], ...[...names.keys()].map((k) => [k, label(k)])]);
  choose("byModel", "model", [["", "全部模型"], ...models.map((name) => [name, name])]);
  choose("byPurpose", "purpose", [
    ["", "全部用途"],
    ["chat", "通用问答"],
    ["selector", "智能选工具"],
  ]);
  choose("byOutcome", "result", [["", "全部结果"], ...Object.entries(outcomes)]);
  $("exportAI").onclick = () => {
    if (!auth || page !== "ai" || !total || !applied()) return;
    download(aiCSV(list, amounts, label), "ai-calls-" + start + "-to-" + end);
  };
  for (const button of $("extra").querySelectorAll(".callGroups button")) {
    button.onclick = () => {
      const member = button.dataset.group === "member";
      filters[member ? "member" : "model"] = button.dataset.value;
      filters.offset = 0;
      render();
      $(member ? "byMember" : "byModel").focus();
    };
  }
  if ($("backAI")) {
    const changePage = (delta) => {
      filters.offset += delta;
      render();
      $(delta > 0 ? "backAI" : "nextAI").focus({ preventScroll: true });
      $("aiDetails").scrollIntoView({ block: "start" });
    };
    $("backAI").onclick = () => changePage(-1);
    $("nextAI").onclick = () => changePage(1);
  }
}
