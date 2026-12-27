let audit = null,
  auditError = false,
  loading = false,
  ticket = 0;
const filters = { member: "", purpose: "", result: "", offset: 0 };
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
  Object.assign(filters, { member: "", purpose: "", result: "", offset: 0 });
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
    if (["401", "403", "410"].includes(e.message)) {
      clearAudit();
      location.replace("/board/");
      return;
    }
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
  const end = dayNow(),
    start = shift(end, 1 - days);
  const names = new Map(members.map(([id, label]) => [String(id), String(label)]));
  const dupes = new Set([...names.values()].filter((n, i, a) => a.indexOf(n) !== i));
  const label = (id) => {
    const n = names.get(String(id)) || "未知成员";
    return n + (dupes.has(n) ? " · #" + id : "");
  };
  const match = (id, d) => d >= start && d <= end && (!filters.member || String(id) === filters.member);
  const list = calls.filter(
    ([id, d, , , type, , state]) =>
      match(id, d) &&
      (!filters.purpose || type === filters.purpose) &&
      (!filters.result || state === filters.result),
  );
  const historical = quota.filter(([id, d]) => match(id, d));
  const total = list.length,
    counted = list.filter((r) => valid(r[9]));
  const times = list
    .map((r) => r[8])
    .filter(valid)
    .sort((a, b) => a - b);
  const allDays = new Set(list.map((r) => r[1]));
  const cards =
    metric("实际调用", total, new Set(list.map((r) => r[0])).size + " 位成员 · " + allDays.size + " 天", "ai") +
    metric("成功", list.filter((r) => r[6] === "ok").length, "按模型结果统计", "chart") +
    metric(
      "总 Token",
      counted.length ? sums(counted.map((r) => r[9])) : null,
      "已返回用量 " + counted.length + " / " + total,
      "mcp",
    ) +
    metric("P95 耗时", times[Math.ceil(times.length * 0.95) - 1], "单位为毫秒", "clock");
  const size = 15;
  filters.offset = Math.min(filters.offset, Math.max(0, Math.ceil(total / size) - 1));
  const from = filters.offset * size;
  const stateLabel = (s) =>
    badge(outcomes[s] || "未知", s === "ok" ? "good" : s === "fallback" || s === "cancelled" ? "" : "warn");
  const detail = list
    .slice(from, from + size)
    .map(([id, d, t, model, type, pro, state, http, elapsed, tokens]) => [
      "<time>" + escapeHTML(t.slice(5, 10)) + " " + escapeHTML(t.slice(11)) + "</time>",
      escapeHTML(label(id)),
      escapeHTML(model) + "<small>" + (pro ? "专业" : "快速") + "</small>",
      type === "selector" ? "智能选工具" : "通用问答",
      stateLabel(state) + (http != null ? "<small>HTTP " + escapeHTML(http) + "</small>" : ""),
      formatN(elapsed),
      formatN(tokens),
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
    cards +
    '</div><article><div class="heading"><h2><span class="emoji" aria-hidden="true">🤖</span>调用明细</h2><div class="cluster"><select id="byMember" aria-label="成员"></select><select id="byPurpose" aria-label="用途"></select><select id="byOutcome" aria-label="结果"></select></div></div>' +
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
  choose("byPurpose", "purpose", [
    ["", "全部用途"],
    ["chat", "通用问答"],
    ["selector", "智能选工具"],
  ]);
  choose("byOutcome", "result", [["", "全部结果"], ...Object.entries(outcomes)]);
  if ($("backAI")) {
    $("backAI").onclick = () => {
      filters.offset--;
      render();
    };
    $("nextAI").onclick = () => {
      filters.offset++;
      render();
    };
  }
}
