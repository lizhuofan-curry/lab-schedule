const { chromium } = require(
  require.resolve("playwright", { paths: [require("node:path").resolve(__dirname, "../../web")] }),
);
const assert = require("node:assert/strict"),
  fs = require("fs");
const now = new Date(),
  stamp = now.toISOString(),
  day = (n) => new Date(+now + 8 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const span = Array.from({ length: 30 }, (_, n) => day(n));
const home = [10, 3, 8, 5, 4, 6, 7],
  tasks = [2, 4, 7, 3, 2, 1, 1],
  other = [1, 2, 3, 4, 5, 6, 7],
  wx = [null, null, 9, 12, 4, 0, 5];
const series = span.map((d, i) => [d, home[i % 7] + tasks[i % 7] + other[i % 7]]);
const mini = span.slice(2).map((d, i) => [d, wx[i + 2] ?? (i * 11) % 40]);
const usage = {
  web: {
    through: day(0),
    at: stamp,
    rows: span.flatMap((d, i) => [
      [d, "/dashboard", home[i % 7]],
      [d, "/assistant", tasks[i % 7]],
      [d, "/tasks", other[i % 7]],
    ]),
    analysis: { checked: span },
  },
  mini: {
    through: day(2),
    at: stamp,
    rows: mini.flatMap(([d, n]) =>
      n
        ? [
            [d, "pages/schedule/index", Math.round(n * 0.6)],
            [d, "pages/tasks/list", n - Math.round(n * 0.6)],
          ]
        : [],
    ),
    analysis: {
      days: Object.fromEntries(
        mini.map(([d, n]) => [
          d,
          { trend: { visit_pv: n, visit_uv: Math.floor(n * 0.4), session_cnt: Math.floor(n / 2) } },
        ]),
      ),
      checked: span.slice(2),
      failed: [],
      stay: {},
    },
  },
  mcp: { through: day(0), at: stamp, rows: [[day(1), "get_my_schedule", 4, 1, 115]], details: [] },
};
const delayed = process.env.TEST_DELAYED === "1";
if (delayed) {
  usage.mini.through = day(1);
  usage.mini.analysis.days[day(1)] = { trend: { visit_pv: 0, visit_uv: 0 } };
  usage.mini.analysis.pendingPages = [day(1)];
}
const insights = {
  traffic: {
    at: stamp,
    date: day(0),
    daily: series.map(([d, n]) => [d, 3, 6, n]),
    visits: [35, 136],
    hourly: [[day(0), 10, 24]],
    active: [3, 13, 32],
    clicks: [],
  },
  activity: { at: stamp, date: day(0), active: [1, 3, 7], retention: [[1, 0, 0]], actions: [] },
  audience: { through: day(1), at: stamp, daily: series.slice(1), groups: [] },
  system: { at: stamp },
  workflow: { at: stamp },
};
const ai = {
  at: stamp,
  members: [
    [1, "演示成员 A"],
    [2, "演示成员 B"],
    [3, "<img src=x onerror=window.bad=1>"],
  ],
  quota: [[1, day(1), 5, 999]],
  calls: Array.from({ length: 21 }, (_, i) => [
    1 + (i % 3),
    day(0),
    day(0) + " 09:12:30",
    "synthetic-model",
    i % 2 ? "chat" : "selector",
    false,
    i % 3 ? "ok" : "fallback",
    200,
    1400 + i,
    i % 2 ? 205 : null,
  ]),
};
const host = "example.test";
(async () => {
  const html = fs.readFileSync("dist/index.html", "utf8");
  const csp = fs.readFileSync("dist/portal.csp", "utf8");
  const b = await chromium.launch({
    channel: process.env.BOARD_BROWSER_CHANNEL || undefined,
    headless: true,
    args: ["--disable-background-networking"],
  });
  try {
    for (const width of [1440, 390, 320, 820]) {
      const ctx = await b.newContext({ viewport: { width, height: 940 }, timezoneId: "America/Los_Angeles" });
      const p = await ctx.newPage(),
        errors = [];
      p.setDefaultTimeout(10000);
      p.on("pageerror", (e) => {
        console.log("PAGE", e.message, e.stack?.slice(0, 210));
        errors.push(e.message);
      });
      const trusted = delayed && width === 390;
      let aiHits = 0,
        deviceLogins = 0;
      await p.route("**/*", async (r) => {
        const url = new URL(r.request().url()),
          path = url.pathname;
        if (url.host !== host) return r.abort();
        if (path.endsWith("/board/"))
          return r.fulfill({
            contentType: "text/html",
            body: html,
            headers: {
              "Content-Security-Policy":
                "default-src 'none'; script-src '" +
                csp +
                "'; img-src data:; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            },
          });
        if (path.endsWith("ai.json")) {
          aiHits++;
          assert.equal(path, trusted ? "/board/session/ai.json" : "/board/ai.json");
          assert.ok(r.request().headers()[trusted ? "x-board-key" : "authorization"]);
        }
        if (path === "/board/session/unlock") return r.fulfill({ status: 410 });
        if (path === "/board/session/login") deviceLogins++;
        if (path.endsWith("logout") || path.endsWith("login") || path.endsWith("lock"))
          return r.fulfill({ status: 204 });
        if (!r.request().headers()["authorization"] && !r.request().headers()["x-board-key"])
          return r.fulfill({ status: 401 });
        return r.fulfill({
          json: path.endsWith("usage.json") ? usage : path.endsWith("ai.json") ? ai : insights,
        });
      });
      const homeResponse = await p.goto("https://" + host + "/board/", { timeout: 20000 });
      assert.equal(homeResponse.status(), 200);
      assert.ok(homeResponse.headers()["content-security-policy"].includes(csp));
      assert.equal(await p.isVisible("#trust"), delayed);
      assert.equal(await p.isChecked("#trust"), false);
      if (delayed) assert.match(await p.innerText("label.trust"), /信任此设备 30 天/);
      if (trusted) {
        // A saved hint can outlive the old device cookie. Require a new opt-in.
        await p.evaluate(() => localStorage.setItem("board.trusted", "1"));
        await p.reload();
        assert.equal(await p.innerText("#prompt"), "快捷口令");
        assert.equal(await p.isVisible("#trust"), false);
        await p.fill("#pass", "123456");
        await p.click("#enter");
        await p.getByText("设备信任已过期，请用管理口令登录。", { exact: true }).waitFor();
        assert.equal(await p.innerText("#prompt"), "管理口令");
        assert.equal(await p.isChecked("#trust"), false);
        assert.equal(await p.evaluate(() => localStorage.getItem("board.trusted")), null);
        assert.equal(deviceLogins, 0);
        await p.check("#trust");
      }
      await p.fill("#pass", "synthetic-sample");
      await p.click("#enter");
      if (errors.length) throw new Error(errors[0]);
      await p.waitForSelector("#trafficView .metric");
      assert.equal(deviceLogins, trusted ? 1 : 0);
      assert.equal(aiHits, 0);
      const metrics = () => p.locator("#trafficView .metric strong").allInnerTexts();
      assert.deepEqual(await metrics(), ["91", "13", "30", delayed ? "0" : "9"]);
      if (delayed) assert.match(await p.innerText(".chartBlock"), /分页面数据待更新/);
      assert.equal(await p.locator(".point").count(), 7);
      const check = async () => {
        const dims = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
        assert.equal(dims[0], dims[1]);
        assert.deepEqual(errors, []);
        const clear = await p.evaluate(() => {
          const a = document.querySelector("#actions").getBoundingClientRect(),
            b = document.createRange();
          b.selectNodeContents(document.querySelector("#pageTitle"));
          const title = b.getBoundingClientRect();
          return title.right < a.left || title.bottom <= a.top;
        });
        assert.ok(clear, "title overlaps actions on " + width);
      };
      await check();
      const linePaths = await p
        .locator(".chartGrid .seriesLine")
        .evaluateAll((paths) => paths.map((l) => l.getAttribute("d")));
      assert.equal(linePaths.length, 2);
      assert.equal(linePaths[0].split("C").length, 7);
      assert.equal(linePaths[1].split("C").length, delayed ? 6 : 5);
      await p.locator(".point").nth(2).click();
      const tip = await p.innerText("#dataTip");
      assert.ok(tip.includes("网站\n" + series[4][1] + " 次") && tip.includes("小程序\n" + wx[4] + " 次"), tip);
      await p.keyboard.press("ArrowLeft");
      assert.match(await p.innerText("#dataTip"), /0 次/);
      await p.keyboard.press("ArrowRight");
      await p.waitForTimeout(200);
      await p.locator(".point").nth(6).click();
      assert.match(await p.innerText("#dataTip"), /尚未出数/);
      await p.keyboard.press("Escape");
      assert.equal(await p.isVisible("#dataTip"), false);
      await p.getByRole("button", { name: "微信小程序", exact: true }).click();
      assert.equal((await metrics())[1], delayed ? "0" : "9");
      if (delayed) {
        await p.selectOption("#pageFilter", { index: 1 });
        assert.equal((await metrics())[1], "—");
        assert.match(await p.innerText("#trafficView"), /明细待补/);
      }
      await p.getByRole("button", { name: "网站", exact: true }).click();
      await p.selectOption("#pageFilter", { label: "AI 助手" });
      assert.equal((await metrics())[0], "20");
      await p.click("#trafficDays button:last-child");
      assert.equal(await p.locator(".point").count(), 30);
      for (const name of ["活跃留存", "功能排行", "任务协作", "MCP 分析", "运行监控", "AI 调用"]) {
        await p.locator("#nav").getByText(name, { exact: true }).click();
        if (name === "AI 调用") await p.waitForSelector("#byMember");
        await check();
      }
      assert.equal(aiHits, 1);
      assert.equal(await p.locator(".aiTable tbody tr").count(), 15);
      await p.click("#nextAI");
      assert.equal(await p.locator(".aiTable tbody tr").count(), 6);
      await p.selectOption("#byMember", "1");
      assert.equal(await p.locator(".aiTable tbody tr").count(), 7);
      await p.selectOption("#byPurpose", "chat");
      assert.equal(await p.locator(".aiTable tbody tr").count(), 3);
      await p.selectOption("#byOutcome", "ok");
      assert.equal(await p.locator(".aiTable tbody tr").count(), 0);
      await p.selectOption("#byOutcome", "fallback");
      assert.equal(await p.evaluate(() => !!window.bad), false);
      assert.equal(await p.locator(".aiTable").evaluate((e) => e.scrollWidth === e.clientWidth), true);
      assert.ok((await p.innerText("#stamp")).includes(day(0).slice(5).replace("-", "/")));
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.click("#moon");
      await check();
      await p.getByRole("button", { name: "访问总览", exact: true }).click();
      assert.equal(await p.locator("#byMember").count(), 0);
      await p.click("#exit");
      await p.waitForSelector("#entry");
      console.log(width, "ok");
      await ctx.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
