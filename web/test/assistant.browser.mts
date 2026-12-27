import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Deliberately independent of the developer's .env, browser profile and app DB.
const password = process.env.POSTGRES_PASSWORD;
const port = Number(process.env.ASSISTANT_TEST_PGPORT);
assert.ok(password && Number.isInteger(port) && port > 0 && port <= 65535,
  "请指定临时 PostgreSQL 的 ASSISTANT_TEST_PGPORT 与 POSTGRES_PASSWORD。");
const host = "127.0.0.1";
const database = "assistant_ui_" + randomUUID().replaceAll("-", "");
const config = { host, port, username: "schedule", password, max: 1, prepare: false };
const admin = postgres({ ...config, database: "postgres" });
const sql = postgres({ ...config, database });
const testPassword = randomUUID();
const listener = createServer().listen(0, host);
await once(listener, "listening");
const address = listener.address();
assert.ok(address && typeof address === "object");
const origin = "http://" + host + ":" + address.port;
await new Promise<void>(resolve => listener.close(() => resolve()));

async function ready() {
  for (let i = 0; i < 100; i++) {
    const res = await fetch(origin + "/api/health", {redirect: "error", signal: AbortSignal.timeout(1500)}).catch(() => null);
    if (res?.ok && (await res.json()).status === "ok") return;
    await delay(200);
  }
  throw new Error("隔离应用未就绪。");
}

async function context(browser: Browser, width: number) {
  const ctx = await browser.newContext({
    // Separate synthetic client addresses for two independent 15-request journeys.
    extraHTTPHeaders: { "X-Real-IP": width === 390 ? "192.0.2.2" : "192.0.2.1" },
    baseURL: origin, viewport: {width, height: width === 390 ? 844 : 900}, serviceWorkers: "block",
  });
  await ctx.route("**/*", route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  ctx.setDefaultTimeout(10000);
  return ctx;
}

async function authenticated(ctx: BrowserContext, username: string, name?: string) {
  const response = await ctx.request.post("/api/auth/" + (name ? "sign-up/email" : "sign-in/username"), {
    headers: {origin}, maxRedirects: 0,
    data: {username, password: testPassword, ...(name ? {name, email: username + "@members.local"} : {})},
  });
  assert.equal(response.status(), 200);
}

async function seed() {
  await sql`insert into semesters (name,start_date,end_date,week_count,is_current)
    select '模拟学期', d, d+125,18,true from
    (select date_trunc('week', now() at time zone 'Asia/Shanghai')::date as d) t`;
  await sql`insert into periods(semester_id,period_no,name,start_time,end_time)
    values(1,1,'第一节','08:00','08:45'),(1,2,'第二节','09:00','09:45')`;
  await sql`insert into courses (student_id,semester_id,name,location,weekday,start_period,end_period,weeks)
    select id,1,'模拟课-' || student_no,'模拟教室',extract(isodow from now() at time zone 'Asia/Shanghai'),1,1,ARRAY[1]::smallint[]
    from students`;
  await sql`insert into groups(name,created_by_student_id) values('模拟小组',1)`;
  await sql`insert into group_members(group_id,student_id,role) values(1,1,'leader'),(1,2,'member')`;
}

async function fits(page: Page) {
  expect(new URL(page.url()).pathname).toBe("/assistant");
  await expect.poll(() => page.evaluate(() => {
    const nodes = [document.documentElement, ...document.querySelectorAll("article,article section")];
    return nodes.every(node => node.scrollWidth <= node.clientWidth + 1);
  })).toBe(true);
}

async function checkTabIcon(page: Page) {
  for (const [href, type] of [["/icon.svg", "image/svg+xml"], ["/favicon.ico", "image/x-icon"]]) {
    const link = page.locator(`head link[rel="icon"][type="${type}"]`).first();
    await expect(link).toHaveAttribute("href", href);
    // Playwright aborts intercepted /favicon.ico requests. Fetch the exact
    // public URL without redirects and let Chromium decode the response bytes.
    const response = await page.request.get(href, {maxRedirects: 0});
    assert.equal(response.status(), 200, href);
    assert.equal(response.headers()["content-type"].split(";")[0], type, href);
    const bytes = await response.body();
    if (href === "/favicon.ico") assert.equal(bytes.readUInt32LE(0), 0x00010000);
    const loaded = await page.evaluate(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalWidth > 0 && image.naturalHeight > 0;
    }, `data:${type};base64,${bytes.toString("base64")}`);
    assert.ok(loaded, href);
  }
}

const tools = ["课表总览","我的课表","找共同空闲","实验室成员","项目小组","任务协作","消息中心","本周工作周报","AI 接入中心"];
const themes = [["纸面黄","warm"],["夜墨黄","ink"],["极夜蓝","night"],["素白灰","white"]];
async function theme(page: Page, [label, id]: string[]) {
  const toggle = page.getByTitle("外观设置");
  await toggle.click();
  await page.getByRole("button", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
  if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
  await fits(page);
}

async function verify(browser: Browser, ctx: BrowserContext, username: string, width: number) {
  const mobile = width === 390;
  const page = await ctx.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", e => pageErrors.push(e.name));
  const sent: {model: boolean; smart: boolean}[] = [];
  page.on("request", req => {
    if (req.url() === origin + "/api/assistant" && req.method() === "POST") sent.push(req.postDataJSON());
  });
  await page.goto("/assistant");
  await checkTabIcon(page);
  if (mobile) await page.getByTitle("展开侧栏").click();
  const taskButton = page.getByRole("button", {name:"布置任务", exact:true});
  await expect(taskButton).toBeVisible();
  await taskButton.click();
  const taskDialog = page.getByRole("dialog", {name:"布置任务"});
  await expect(taskDialog).toBeVisible();
  await expect(taskDialog.getByLabel("任务名称", {exact:true})).toBeVisible();
  await taskDialog.getByRole("button", {name:"关闭任务表单", exact:true}).click();
  await expect(taskDialog).not.toBeVisible();
  if (mobile) await page.getByTitle("收起侧栏").click();
  const input = page.getByLabel("提问", {exact:true});
  await expect(input).toBeEnabled();
  await input.fill("尚未发送的内容");
  for (const [i, label] of tools.entries()) {
    const interrupt = i >= 2 && i < 6;
    if (interrupt) {
      await theme(page, themes[i-2]);
      await page.route("**/api/assistant", route => route.fulfill({
        contentType:"application/x-ndjson", body:'{"delta":"测试中断"}\n',
      }), { times:1 });
    }
    if (mobile) await page.getByTitle("实验室工具",{exact:true}).click();
    else await page.getByRole("button", {name:"实验室工具",exact:true}).click();
    await page.locator("button[title]").filter({ hasText: label }).first().click();
    const article = page.locator("article").nth(i);
    if (interrupt) {
      await expect(article.getByRole("alert")).toContainText("中断");
      await fits(page);
      await article.getByTitle("重新生成").click();
    }
    await article.getByTitle("重新生成").waitFor();
    if (i !== 8) await article.locator("h3").first().waitFor();
    if (i === 1) await expect(article).toContainText("模拟课-" + username);
    if (i === 4) await expect(article).toContainText("模拟小组");
    if (i === 6) await expect(article).toContainText("没有未读通知");
    await expect(input).toHaveValue("尚未发送的内容");
    await fits(page);
    console.log(width, label, "inline OK");
  }
  assert.equal(sent.length, 9 + themes.length); // Four intercepted before reaching the server.
  assert.ok(sent.every(request => !request.model && !request.smart));
  for (const appearance of themes) await theme(page, appearance);
  const article = page.locator("article").last();
  const confirm = article.getByRole("button",{name:"确认执行"});
  const ask = async (question:string) => {
    await input.fill(question);
    await page.getByRole("button",{name:"发送",exact:true}).click();
  };
  await ask("记录一条个人工作进展：准备取消");
  await article.getByRole("button",{name:"取消",exact:true}).click();
  await expect(article).toContainText("已取消该操作");
  await expect(confirm).toHaveCount(0);

  await ask("记录一条个人工作进展：已完成组会材料整理。核对了本周实验记录和图表，补充了上次讨论中提出的问题，并按小组汇总了需要复查的数据。下一次组会将重点讨论记录中存在差异的条目，确认统计口径后再更新汇报材料。");
  await article.getByText("修改内容").click();
  const title = article.getByLabel("标题", {exact:true});
  await title.fill("不要保存此修改");
  await article.getByText("放弃修改").click();
  await article.getByText("修改内容").click();
  await expect(title).not.toHaveValue("不要保存此修改");
  const finalTitle = mobile ? "整理组会材料" : "核对本周实验记录";
  await title.fill(finalTitle);
  await article.getByLabel("说明", {exact:true}).fill("已核对本周实验记录，补全图表说明。下次组会将逐项讨论需要复查的数据。");
  for (const appearance of themes) await theme(page, appearance);
  let attempts = 0, reads = 0;
  const responseSeen = page.waitForRequest(req =>
    req.method() === "GET" && /\/api\/assistant\/actions\/\d+$/.test(req.url()));
  await page.route("**/actions/*/confirm", async route => {
    attempts++;
    const saved = await route.fetch({maxRedirects: 0});
    assert.equal(saved.status(), 200);
    await route.abort("failed"); // Only the response is lost.
  });
  await page.route(/\/api\/assistant\/actions\/\d+$/, async route => {
    reads++;
    if (mobile && reads === 1) await route.abort("failed");
    else await route.continue();
  });
  await confirm.click();
  await responseSeen;
  if (mobile) {
    await article.getByText("核对结果",{exact:true}).waitFor();
    await expect(confirm).toHaveCount(0);
    await article.getByText("核对结果",{exact:true}).click();
  }
  await expect(article.getByRole("status")).toContainText(finalTitle);
  await expect(confirm).toHaveCount(0);
  await expect(article).not.toContainText("待本人确认");
  assert.equal(attempts, 1);
  assert.ok(reads >= (mobile ? 2 : 1));
  const records = await sql`select description from member_work_records where title=${finalTitle}`;
  assert.equal(records.length, 1);
  assert.match(records[0].description, /^已核对本周实验记录/);
  await fits(page);
  if (process.env.ASSISTANT_TEST_SHOTS)
    await page.screenshot({path:join(process.env.ASSISTANT_TEST_SHOTS,"assistant-"+width+".png")});

  const viewer = await context(browser,1440);
  await authenticated(viewer, username);
  const other = await viewer.newPage();
  for (let pass=0; pass<2; pass++) {
    if (pass) await other.reload();
    else await other.goto("/assistant");
    await other.getByTitle("本周的课表安排怎么样？",{exact:true}).click();
    await expect(other.locator("article").last().getByRole("status")).toContainText(finalTitle);
    await expect(other.getByText("已取消该操作草稿",{exact:false})).toBeVisible();
    await expect(other.getByRole("button",{name:"确认执行"})).toHaveCount(0);
  }
  await viewer.close();
  await page.getByTitle("临时对话（不保存历史）",{exact:true}).click();
  await expect(page.getByText(/操作草稿暂存/)).toBeVisible();
  await ask("记录个人工作进展：临时草稿");
  await expect(confirm).toBeVisible();
  const [history] = await sql`select count(*)::int n from assistant_messages where question like '%临时草稿%'`;
  assert.equal(history.n,0);
  await page.unroute("**/actions/*/confirm");
  const taskTitle = "模拟发布" + width;
  if (mobile) await page.getByTitle("展开侧栏").click();
  await taskButton.click();
  await taskDialog.getByLabel("任务名称").fill(taskTitle);
  await taskDialog.getByLabel("任务要求").fill("请补充原始数据表");
  await taskDialog.getByRole("checkbox", {name:mobile ? /模拟乙/ : /模拟甲/}).check();
  await taskDialog.getByText("生成草稿").click();
  await expect(article).toContainText("请补充原始数据表");
  await expect(confirm).toBeVisible();
  const tasks = () => sql`select task_id from task_rounds where title=${taskTitle}`;
  assert.equal((await tasks()).length, 0);
  await confirm.click();
  await expect(article.getByRole("status")).toContainText("已发布任务");
  const published = await tasks();
  assert.equal(published.length, 1);
  const target = "任务 #" + published[0].task_id;
  await page.getByTitle("切换问答模式").click();
  await page.getByRole("button",{name:/通用问答.*接入通用模型/}).click();
  await ask("查看" + target + " 的成果");
  await expect(article.locator("dd")).toContainText(["请补充原始数据表"]);
  assert.equal(sent.at(-1)?.model,true);
  await ask("提交" + target + "：补充表格");
  await expect(article.getByLabel("说明",{exact:true})).toHaveValue("补充表格");
  assert.deepEqual((sent.at(-1) as {history?: unknown[]}).history, []);
  await confirm.click();
  await expect(article.getByRole("status")).toContainText("已提交");
  await fits(page);
  console.log(width, "task form, publish, general mode delivery, history isolation and submit OK");
  assert.deepEqual(pageErrors, []);
  console.log(width, "4 themes, interrupted responses + retry, edits, cancel, lost confirmation, history, temporary chat OK");
  await ctx.close();
}

const root = await mkdtemp(join(tmpdir(), "assistant-ui-"));
let server: ReturnType<typeof spawn> | undefined, browser: Browser | undefined;
let created = false;
try {
  await admin`create database ${admin(database)}`;
  created = true;
  await migrate(drizzle(sql), {migrationsFolder: "drizzle"});
  await cp(".next/standalone", root, {recursive:true});
  await cp(".next/static", join(root,".next/static"), {recursive:true});
  await cp("public", join(root,"public"), {recursive:true});
  server = spawn(process.execPath, ["server.js"], { cwd:root, stdio:["ignore","ignore","inherit"], env:{
    NODE_ENV:"production", HOSTNAME:host, PORT:String(address.port), NEXT_TELEMETRY_DISABLED:"1",
    DATABASE_URL:"postgresql://schedule:" + encodeURIComponent(password) + "@" + host + ":" + port + "/" + database,
    BETTER_AUTH_URL:origin, BETTER_AUTH_SECRET:randomUUID()+randomUUID(), ASSISTANT_WRITES_ENABLED:"1",
    ASSISTANT_MODEL:"test", ASSISTANT_ENDPOINT:"https://model.invalid/test", ASSISTANT_API_KEY:randomUUID(),
  }});
  await ready();
  browser = await chromium.launch({
    channel: process.env.ASSISTANT_TEST_CHROME === "1" ? "chrome" : undefined,
    args:["--disable-background-networking"],
  });
  const desktop = await context(browser,1440), mobile = await context(browser,390);
  const login = await desktop.newPage();
  await login.goto("/login");
  await checkTabIcon(login);
  await login.close();
  await authenticated(desktop,"demo101","模拟甲");
  await authenticated(mobile,"demo102","模拟乙");
  await seed();
  const home = await desktop.newPage();
  await home.goto("/");
  await expect(home).toHaveURL(origin + "/dashboard");
  await checkTabIcon(home);
  await home.close();
  await verify(browser,desktop,"demo101",1440);
  await verify(browser,mobile,"demo102",390);
  const [usage] = await sql`select coalesce(sum(model_calls),0)::int calls from assistant_daily_usage`;
  assert.equal(usage.calls, 0);
  console.log("18/18 inline, model calls 0");
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const done = once(server,"exit");
    server.kill("SIGTERM");
    await done;
  }
  await sql.end();
  try {
    if (created) await admin`drop database ${admin(database)}`;
  } finally {
    await admin.end();
    await rm(root,{recursive:true,force:true});
  }
}
