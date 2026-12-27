// Run the same functions as the built board, with a fixed Beijing calendar.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const state = vm.createContext({
  document: { getElementById: () => ({ addEventListener() {} }) },
  snap: { web: { analysis: { checked: ["2026-12-21", "2026-12-22"] } }, mini: { analysis: { days: {} } } },
});
const run = (code) => vm.runInContext(code, state);
for (const file of ["core", "insights", "traffic", "ai"])
  run(fs.readFileSync("board/" + file + ".js", "utf8"));
run('Date.now = () => Date.parse("2026-12-26T16:01:00Z")');
assert.equal(run("dayNow()"), "2026-12-27");
const series = run(`
  insights.traffic = { daily: [["2026-12-21",1,1,8],["2026-12-23",1,1,6]] };
  rows = [{p:"web",d:"2026-12-21",n:2},{p:"mini",d:"2026-12-23",n:9}];
  [35,11,0,17,0,12,0].forEach((visit_pv,i) => {
    snap.mini.analysis.days[shift(dayNow(),i-7)] = { trend: { visit_pv } };
  });
  const series = trafficSeries();
  const total = () => sums(trafficDates(series).filter(d => series.mini.has(d)).map(d => series.mini.get(d)));
  series;
`);
assert.equal(series.web.get("2026-12-21"), 2); // page snapshot wins
assert.equal(series.web.get("2026-12-22"), 0); // explicitly checked
assert.equal(series.web.get("2026-12-23"), 6); // independent site total
assert.equal(series.web.has("2026-12-24"), false);
assert.equal(series.mini.get("2026-12-23"), 17); // daily report wins
assert.equal(series.mini.get("2026-12-26"), 0);
assert.equal(series.mini.has("2026-12-27"), false);
assert.match(run('syncInfo(trafficDates(series),series,["web"])'), /采集有差异.*仅有总量/);
assert.equal(run("total()"), 40);
assert.equal(run('switchScope("mini"); total()'), 40);
assert.equal(run('trafficMode="latest"; total()'), 75);
assert.equal(run('switchScope("all"); trafficDates(series).at(-1)'), "2026-12-23");
assert.equal(run('customDates("2024-02-29","2024-03-01","2024-03-01").length'), 2);
assert.equal(run('customDates("2026-02-29","2026-03-01","2026-03-01")'), null);
assert.equal(run('customDates("2026-11-27","2026-12-27",dayNow())'), null);
assert.equal(run('customDates("2026-12-27","2026-12-28",dayNow())'), null);
assert.equal(run('trafficMode="custom";customRange=["2026-11-28","2026-11-28"];trafficDates(series).length'), 1);
assert.equal(run('Date.now = () => Date.parse("2026-12-27T16:00:00Z");trafficDates(series).at(-1)'), "2026-12-28");
assert.equal(run("trafficMode"), "today");

const estimate = run("estimateCall"), format = run("formatCost");
const row = (...usage) => [1, "2026-12-27", "", "sample", "chat", false, "ok", 200, 12, ...usage];
const costs = {sample:{input:2, output:4, cached:0.5}};
const flat = {sample:{yuan_per_million_total:4}};
assert.equal(estimate(row(100,80,20,40),costs), 0.00018);
assert.equal(estimate(row(100,80,20),{sample:{input:2,output:4}}), 0.00024);
assert.equal(estimate(row(100),flat), 0.0004); // legacy total
assert.equal(estimate(row(0,0,0,0),costs), 0);
assert.equal(estimate(row(100),{sample:{yuan_per_million_total:0}}), 0);
for (const usage of [[null],[100],[100,80,20],[100,70,20,5],[100,80,20,81],[1,1,0,-1]])
  assert.equal(estimate(row(...usage),costs), null);
assert.equal(estimate(row(12),{}), null);
assert.equal(estimate(row(null),flat), null);
assert.equal(format(null), "—");
assert.equal(format(0), "0.0000 元");
assert.equal(format(estimate(row(1),flat)), "不足 0.0001 元");
const trendRows = [row(100, 80, 20, 0), row(200, 160, 40, 0), row(null)];
trendRows[0][1] = "2026-12-25";
trendRows[1][1] = "2026-12-27";
trendRows[2][1] = "2026-12-27";
assert.deepEqual(
  JSON.parse(JSON.stringify(run("aiTrend(" + JSON.stringify(trendRows) + "," + JSON.stringify(costs) + ", '2026-12-27', 3).map(r => [r.date,r.calls,r.ok,r.priced,r.active])"))),
  [["2026-12-25", 1, 1, 1, 1], ["2026-12-26", 0, 0, 0, 0], ["2026-12-27", 2, 2, 1, 1]],
);
const anomalyRows = [trendRows[0], Object.assign([], row(null)), Object.assign([], row(5))];
anomalyRows[2][6] = "timeout";
const anomaly = run(
  "aiAnomalies(" + JSON.stringify(anomalyRows) + ", [0,null,null], '2026-12-26T15:00:00Z')",
);
assert.equal(anomaly.failed, 1);
assert.deepEqual(JSON.parse(JSON.stringify(anomaly.failedByOutcome)), [["timeout", 1]]);
assert.equal(anomaly.missingTokens, 1);
assert.equal(anomaly.unpriced, 1);
assert.equal(anomaly.stale, true);
const exported = run("aiCSV([" + JSON.stringify(row(10)) + "], [0], () => '=成员')");
assert.match(exported, /started_at/);
assert.match(exported, /\"'=成员\"/);
assert.doesNotMatch(exported, /提问|回答|参数/);
const cell = run("csvCell");
for (const text of ["=1", " +1", "\uFEFF@成员", "\t2", "\r-1", "\u200B＝1", "  ＠1"]) {
  assert.ok(cell(text).startsWith("\"'"));
}
assert.equal(cell('甲,"乙"'), '"甲,""乙"""');
const csv = run("aiCSV");
const tricky = [...row(1, 1, 0, 0), "PRIVATE_SENTINEL"];
assert.equal(csv([tricky], [1e-10], () => "demo").split("\r\n")[1].split(",").length, 15);
assert.doesNotMatch(csv([tricky], [null], () => "demo"), /PRIVATE_SENTINEL/);
assert.ok(csv([tricky], [null], () => "demo").endsWith(',""'));
const failed = run("aiSyncFailed");
const marker = {failed:true, at:"2026-12-26T15:31:00Z"};
assert.equal(failed(marker), true);
assert.equal(failed(marker, marker.at), true);
assert.equal(failed(marker, "2026-12-26T15:32:00Z"), false);
assert.equal(failed({...marker, failed:false}), false);
assert.equal(failed(undefined), false);
const alerts = run("quotaAlerts");
const limits = { memberCalls: 60, memberTokens: 120000, globalCalls: 61, globalTokens: 200000 };
const quota = [[1, "2026-12-27", 1, 80000], [2, "2026-12-27", 60, 0],
  [2, "2026-12-26", 1, 120000], [1, "2026-12-26", 1, 80000]];
const all = alerts(quota, limits, "2026-12-26", "2026-12-27", "");
assert.equal(all.personal.length, 2);
assert.equal(all.global.length, 2);
const one = alerts(quota, limits, "2026-12-26", "2026-12-26", "1");
assert.equal(one.personal.length, 0);
assert.equal(one.global.length, 1);
assert.equal(alerts(quota, null, "2026-12-26", "2026-12-27", ""), null);
const states = ["ok", "fallback", "cancelled", "timeout", "rate_limit", "unavailable", "error"]
  .map((outcome) => Object.assign(row(50), { 6: outcome }));
const recent = run("aiAnomalies")(states, states.map(() => 1), "2026-12-27T15:31:00Z");
assert.equal(recent.failed, 4);
assert.equal(recent.stale, false);
console.log("Beijing dates, pricing, daily trend, quota, errors and scoped CSV OK");
