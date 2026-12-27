let audit = null,
  auditError = false,
  loading = false,
  ticket = 0;
const filters = { member: "", model: "", purpose: "", result: "", offset: 0 };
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
    if (!groups.has(key)) groups.set(key, { calls: 0, ok: 0, priced: 0, cost: 0 });
    const group = groups.get(key);
    group.calls++;
    if (row[6] === "ok") group.ok++;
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
      '</span><span>可估算 ' + num(g.priced) + ' / ' + num(g.calls) +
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
function clearAudit() {
  ticket++;
  audit = null;
  auditError = false;
  loading = false;
  Object.assign(filters, { member: "", model: "", purpose: "", result: "", offset: 0 });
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
function aiView() {
  $("status").textContent = "模型请求 · 北京时间";
  $("stamp").textContent = audit ? "更新于 " + dt(audit.at) : "仅看板所有者可查看";
  if (!audit) {
    $("extra").innerHTML = section(
      "模型调用",
      auditError ? "<p>暂时无法读取调用记录，请刷新重试。</p>" : '<p role="status">正在读取调用记录…</p>',
    );
    if (!loading && !auditError) void queryAI();
    return;
  }
  const { members, calls, quota } = audit;
  const models = [...new Set(calls.map((r) => r[3]))].sort();
  const end = dayNow(),
    start = shift(end, 1 - days);
  const names = new Map(members.map(([id, label]) => [String(id), String(label)]));
  if (!names.has(filters.member)) filters.member = "";
  if (!models.includes(filters.model)) filters.model = "";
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
  const cards =
    metric("实际调用", total, new Set(list.map((r) => r[0])).size + " 位成员 · " + allDays.size + " 天", "ai") +
    metric("成功", successful, "成功率 " + pct(successful, total), "chart") +
    metric(
      "总 Token",
      counted.length ? sums(counted.map((r) => r[9])) : null,
      "已返回用量 " + counted.length + " / " + total,
      "mcp",
    ) +
    metric("P95 耗时", times[Math.ceil(times.length * 0.95) - 1], "单位为毫秒", "clock");
  const feeCard =
    '<article class="costSummary"><div class="costGrid"><div><h2>估算费用</h2><strong id="estimate">' + cost +
    '</strong></div><div><span>可估算调用</span><b>' + priced.length + " / " + total +
    '</b></div><div><span>输入 / 输出 Token</span><b>' + subtotal(10) + " / " + subtotal(11) +
    '</b></div></div><p class="note">' +
    (incomplete ? "有 " + incomplete + " 次缺少价格或用量分项，未计入费用。" : "") +
    "输入与输出分项来自 " + breakdown.length + " 次调用。按当前配置单价估算，实际费用以服务商账单为准。</p>" +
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
  $("extra").innerHTML =
    (Date.now() - Date.parse(audit.at) > 1800000
      ? '<p class="delayed">记录同步延迟，显示最近一次成功的快照。</p>'
      : "") +
    '<div class="tiles">' +
    cards + "</div>" + feeCard +
    '<article><div class="heading"><h2><span class="emoji" aria-hidden="true">🤖</span>调用明细</h2><div class="cluster"><select id="byMember" aria-label="成员"></select><select id="byModel" aria-label="模型"></select><select id="byPurpose" aria-label="用途"></select><select id="byOutcome" aria-label="结果"></select></div></div>' +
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
  function choose(id, field, options) {
    const el = $(id);
    el.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
    el.value = filters[field];
    el.onchange = () => {
      filters[field] = el.value;
      filters.offset = 0;
      render();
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
      $("byMember").focus({ preventScroll: true });
      $("byMember").closest("article").scrollIntoView({ block: "start" });
    };
    $("backAI").onclick = () => changePage(-1);
    $("nextAI").onclick = () => changePage(1);
  }
}
