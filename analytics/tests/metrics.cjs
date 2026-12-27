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
console.log("Beijing date windows, missing data, source precedence, split and blended pricing OK");
