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

async function context(browser: Browser, width: number, memberCheck = false) {
  // Each synthetic client has one address for both registration and assistant requests.
  const client = "192.0.2." + ((memberCheck ? 5 : 1) + [1440,390,320,820].indexOf(width));
  const ctx = await browser.newContext({
    extraHTTPHeaders: { "X-Real-IP": client, "X-Forwarded-For": client },
    baseURL: origin, hasTouch: width === 390, viewport: {width, height: width === 390 ? 844 : 900}, serviceWorkers: "block",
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

async function fits(page: Page, path = "/assistant") {
  expect(new URL(page.url()).pathname).toBe(path);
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
  await page.goto("/ai-connect?client=Claude%20Code");
  const guide = page.locator("details[open]").filter({hasText:"接入与使用"});
  await expect(guide).toContainText("Claude Code 接入与使用");
  await expect(guide).toContainText("/mcp");
  await expect(guide).toContainText("步骤预览");
  await page.getByRole("group",{name:"选择 AI 客户端"}).getByRole("button",{name:"Codex",exact:true}).click();
  await expect(guide).toContainText("Codex 接入与使用");
  await fits(page, "/ai-connect");
  await page.goto("/assistant");
  await checkTabIcon(page);
  const input = page.getByLabel("提问", {exact:true});
  await expect(input).toBeEnabled();
  await input.fill("尚未发送的内容");
  const taskButton = page.getByRole("button", {name:"布置任务", exact:true});
  async function openTask() {
    if (mobile) await page.getByTitle("实验室工具",{exact:true}).click();
    else await page.getByRole("button", {name:"实验室工具",exact:true}).click();
    await taskButton.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/把任务交给谁/)).toBeVisible();
    await expect(input).toBeFocused();
    await fits(page);
  }
  await openTask();
  await expect(input).toHaveValue("尚未发送的内容");
  await page.getByLabel("退出任务编辑").click();
  assert.equal(sent.length,0);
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
    await article.locator("h3").first().waitFor();
    if (i === 8) {
      const client = article.getByLabel("使用的客户端");
      await expect(client.locator("option")).toHaveCount(13);
      for (const name of ["Codex","ChatGPT","Claude Code","反重力","Kimi Code CLI"]) {
        await client.selectOption(name);
        await expect(article.getByRole("link",{name:/接入配置/})).toHaveAttribute("href","/ai-connect?client="+encodeURIComponent(name));
        await expect(article).toContainText("试用验证");
        if (process.env.UI_ARTIFACT_DIR && name === "Codex")
          await article.locator("section[aria-label='AI 接入指南']").screenshot({
            path:join(process.env.UI_ARTIFACT_DIR,"guide-"+width+".png")
          });
        await fits(page);
      }
    }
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
  await openTask();
  await ask("给本人布置任务「" + taskTitle + "」，明天截止，要求：请补充原始数据表");
  await expect(article).toContainText("请补充原始数据表");
  const publish = article.getByRole("button",{name:"确认发布"});
  await expect(publish).toBeVisible();
  await fits(page);
  const tasks = () => sql`select task_id from task_rounds where title=${taskTitle}`;
  assert.equal((await tasks()).length, 0);
  await publish.click();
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
  const count = sent.length;
  await ask("知识库：补充表格");
  const library = page.getByRole("dialog",{name:"实验室知识库"});
  await expect(library.getByRole("status")).toContainText("匹配 1 条原文");
  await expect(library.locator("blockquote").first()).toContainText("补充表格");
  await expect(library.getByRole("link").first()).toHaveAttribute("href","/tasks/"+published[0].task_id);
  await expect(library.getByLabel("上传文档")).toBeEnabled();
  await library.getByLabel("上传文档").setInputFiles({
    name:"个人笔记.md",mimeType:"text/markdown",buffer:Buffer.from("# 指标\n正确率为 92%")
  });
  await expect(library.getByLabel("检索范围")).toBeVisible();
  await expect(library.getByText("自动摘要 · 个人笔记.md",{exact:true})).toBeVisible();
  await library.getByLabel("知识库问题").fill("正确率是多少？");
  await library.getByRole("button",{name:"查找"}).click();
  await expect(library).toContainText("正确率为 92%");
  await expect(library.getByRole("link").first()).toHaveAttribute("href",/^\/api\/task-files\//);
  await library.getByRole("button",{name:"我的文档"}).click();
  await expect(library.getByLabel("检索范围")).toContainText("个人笔记.md");
  await expect(library.getByRole("button",{name:"查找"})).toBeEnabled();
  await library.getByRole("button",{name:"查找"}).click();
  await expect(library).toContainText("正确率为 92%");
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if (process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"private-"+width+".png")});
  if (process.env.ASSISTANT_TEST_LOCAL_KB === "1") {
    await library.getByRole("checkbox",{name:/让站内模型/}).check();
    await library.getByLabel("知识库问题").fill("准确率有多高？");
    const response = page.waitForResponse(r=>r.url()===origin+"/api/assistant/knowledge",{timeout:65000});
    await library.getByRole("button",{name:"查找"}).click();
    const result = await (await response).json();
    assert.equal(result.semantic,true);
    assert.match(result.answer?.text ?? "", /92/);
    const cited = result.hits[result.answer.source-1];
    assert.equal(cited.location,"第 2 行");
    assert.ok(cited.text.includes(result.answer.quote));
    await expect(library).toContainText("站内模型回答");
    if (process.env.UI_ARTIFACT_DIR)
      await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"local-qa-"+width+".png")});
    console.log(width,"local model answer and source OK");
  }
  await library.getByLabel("上传文档").setInputFiles(["甲","乙"].map((name,i)=>({
    name:name+".md",mimeType:"text/markdown",buffer:Buffer.from("材料费为 "+(20+5*i)+" 元。预算为"+(100+40*i)+"元。设备费为"+(30+10*i)+"元。")
  })));
  await expect(library).toContainText("已选 2 / 4");
  await expect(library.getByLabel("检索范围")).toContainText("第 1 份 · 甲.md");
  await expect(library.getByLabel("检索范围")).toContainText("第 2 份 · 乙.md");
  await library.getByLabel("知识库问题").fill("对比材料费");
  await library.getByRole("button",{name:"查找"}).click();
  await expect(library).toContainText("相差 5元");
  await expect(library.locator("blockquote")).toHaveCount(2);
  for(const [query,expected] of [
    ["第二份呢？","材料费为 25 元"],["对比预算","相差 40元"],
    ["为什么第二个贵这么多？","比第一份多10元"],["那把设备费去掉呢？","相差 30元"],["合计多少","合计 170元"]
  ]){
    await library.getByLabel("知识库问题").fill(query);
    await library.getByRole("button",{name:"查找"}).click();
    await expect(library).toContainText(expected);
  }
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"followup-"+width+".png")});
  await library.getByRole("button",{name:"新问题",exact:true}).click();
  await expect(library).not.toContainText("接着问");
  const scope=library.getByLabel("共享范围 甲.md");
  await expect(scope).toHaveValue("private");
  page.once("dialog",dialog=>void dialog.dismiss());
  await scope.selectOption("lab");
  await expect(scope).toHaveValue("private");
  for(const target of ["lab","private"]){
    page.once("dialog",dialog=>void dialog.accept());
    const saved=page.waitForResponse(r=>r.url().endsWith("/knowledge/shares") && r.request().method()==="POST");
    await scope.selectOption(target);
    assert.equal((await saved).status(),200);
    await expect(scope).toHaveValue(target);
  }
  await library.getByRole("button",{name:"共享给我"}).click();
  await expect(library).toContainText("暂无共享给你的文档");
  await expect(library.getByLabel("共享范围 甲.md")).toHaveCount(0);
  await library.getByRole("button",{name:"我的文档"}).click();
  await expect(scope).toHaveValue("private");
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"sharing-"+width+".png")});
  console.log(width,"sharing confirmation, cancel and revoke OK");
  const button=(name:string)=>library.getByRole("button",{name,exact:true});
  await button("管理分类").click();
  const folder="项目资料";
  const tag="待复核";
  await library.getByLabel("文件夹名称").fill(folder);
  await button("新建文件夹").click();
  await expect(button("重命名文件夹 "+folder)).toBeVisible();
  await button("标签").click();
  await library.getByLabel("标签名称").fill(tag);
  await button("新建标签").click();
  await expect(button("重命名标签 "+tag)).toBeVisible();
  await button("关闭分类管理").click();
  await button("批量管理").click();
  const batch=library.getByLabel("管理范围");
  await batch.getByRole("checkbox",{name:"甲.md",exact:true}).first().check();
  await batch.getByRole("checkbox",{name:"乙.md",exact:true}).first().check();
  await library.getByLabel("目标文件夹").selectOption({label:folder});
  await button("应用").click();
  await expect(library).toContainText("已移动 2 份文档");
  await library.getByLabel("批量操作").selectOption("add");
  await library.getByLabel("目标标签").selectOption({label:tag});
  await button("应用").click();
  await expect(library).toContainText("2 份文档已添加标签");
  await library.getByLabel("批量操作").selectOption("star");
  await button("应用").click();
  await expect(library).toContainText("2 份文档已收藏");
  await library.getByLabel("筛选文件夹").selectOption({label:folder});
  await expect(library).toContainText("已选 0 / 2 份");
  await expect(batch.getByRole("checkbox",{checked:true})).toHaveCount(0);
  await library.getByLabel("全选本页").check();
  if(process.env.UI_ARTIFACT_DIR) {
    await library.evaluate(el=>el.scrollTop=0);
    await page.screenshot({animations:"disabled",path:join(process.env.UI_ARTIFACT_DIR,"manage-"+width+".png")});
  }
  await library.getByLabel("批量操作").selectOption("delete");
  page.once("dialog",dialog=>void dialog.dismiss());
  await button("删除所选").click();
  await expect(batch.getByRole("checkbox",{checked:true})).toHaveCount(2);
  await button("完成管理").click();
  await library.getByLabel("筛选标签").selectOption({label:tag});
  await button("只看收藏").click();
  await expect(button("只看收藏")).toHaveAttribute("aria-pressed","true");
  const results=library.getByLabel("检索范围");
  await expect(results.getByRole("checkbox")).toHaveCount(2);
  await expect(results).toContainText("#"+tag);
  await expect(results).not.toContainText("个人笔记.md");
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.UI_ARTIFACT_DIR) {
    await library.evaluate(el=>el.scrollTop=0);
    await page.screenshot({animations:"disabled",path:join(process.env.UI_ARTIFACT_DIR,"organized-"+width+".png")});
  }
  await button("取消收藏 甲.md").click();
  await expect(results.getByRole("checkbox")).toHaveCount(1);
  await button("管理分类").click();
  page.once("dialog",dialog=>void dialog.accept());
  await button("删除文件夹 "+folder).click();
  await expect(library.getByLabel("筛选文件夹")).toHaveValue("");
  await button("关闭分类管理").click();
  await button("只看收藏").click();
  await expect(results.getByRole("checkbox")).toHaveCount(2);
  await expect(results.getByRole("link",{name:"原文"})).toHaveCount(2);
  await results.getByRole("checkbox",{name:"甲.md"}).check();
  await library.getByLabel("知识库问题").fill("材料费是多少？");
  await button("查找").click();
  await expect(library.locator("blockquote").first()).toContainText("20 元");
  console.log(width,"folders, tags, batch edit, delete cancellation, favorites, retained documents OK");
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"compare-"+width+".png")});
  // Insert list-only fixtures in this disposable database so paging never needs 51 uploads.
  const source=(await results.getByRole("link",{name:"原文"}).first().getAttribute("href"))!.split("/").at(-1)!;
  const [owner]=await sql`select creator_id from task_files where id=${source}`;
  const fixtures=Array.from({length:51},(_,i)=>({
    id:randomUUID(),name:"分页资料-"+i+".md",creator_id:owner.creator_id,size:10,sha256:"b".repeat(64),
  }));
  await sql`insert into task_files ${sql(fixtures)}`;
  await button("我的文档").click();
  await expect(results.getByRole("checkbox")).toHaveCount(50);
  await button("下一页").click();
  await expect(results).toContainText("第 1 份 · 分页资料-");
  await results.getByRole("checkbox",{name:"乙.md"}).check();
  await expect(results).toContainText("第 2 份 · 乙.md");
  await button("批量管理").click();
  await expect(library).toContainText("已选 0 / 4 份");
  await library.getByLabel("全选本页").check();
  await button("上一页").click();
  await expect(library).toContainText("已选 0 / 50 份");
  await library.getByLabel("筛选文件名").fill("个人笔记");
  await button("搜索文档").click();
  await expect(batch.getByRole("checkbox")).toHaveCount(1);
  await expect(batch).toContainText("个人笔记.md");
  await library.getByLabel("全选本页").check();
  await library.getByLabel("批量操作").selectOption("delete");
  page.once("dialog",dialog=>void dialog.accept());
  await button("删除所选").click();
  await expect(library).toContainText("已删除 1 份文档");
  await expect(batch.getByRole("checkbox")).toHaveCount(0);
  console.log(width,"cross-page scope, page-only selection, global filtering and confirmed deletion OK");
  await button("完成管理").click();
  await library.getByLabel("上传文档").setInputFiles({
    name:"值班安排.md",mimeType:"text/markdown",buffer:Buffer.from("周末值班安排\n集合地点为东门。\n登记人数为 18 人。")
  });
  await button("摘要与版本 值班安排.md").click();
  const versions=library.getByRole("region",{name:"文档版本"});
  await expect(versions).toContainText("集合地点为东门");
  const replacement={name:"值班安排.md",mimeType:"text/markdown",
    buffer:Buffer.from("周末值班安排\n集合地点为南门。\n登记人数为 18 人。\n携带签到表。")};
  page.once("dialog",d=>void d.dismiss());
  await versions.getByLabel("上传新版本").setInputFiles(replacement);
  await expect(versions).toContainText("自动摘要 · V1");
  page.once("dialog",d=>void d.accept());
  await versions.getByLabel("上传新版本").setInputFiles(replacement);
  await expect(versions).toContainText("新增 1 · 删除 0 · 修改 1");
  await expect(versions).toContainText("− V1 集合地点为东门。");
  await expect(versions).toContainText("+ V2 集合地点为南门。");
  await expect(versions).toContainText("自动摘要 · V2");
  const links=await versions.getByRole("link",{name:"第 2 行"}).evaluateAll(nodes=>nodes.map(n=>n.getAttribute("href")));
  assert.equal(new Set(links).size,2);
  assert.ok(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.UI_ARTIFACT_DIR) {
    await library.evaluate(el=>el.scrollTop=0);
    await page.screenshot({animations:"disabled",path:join(process.env.UI_ARTIFACT_DIR,"revisions-"+width+".png")});
  }
  await versions.getByLabel("查看版本").selectOption({index:1});
  await expect(versions).toContainText("自动摘要 · V1");
  page.once("dialog",d=>void d.accept());
  await button("恢复此版本").click();
  await expect(versions).toContainText("自动摘要 · V3");
  await expect(versions).toContainText("新增 0 · 删除 1 · 修改 1");
  await versions.getByLabel("对比基准").selectOption({index:1});
  await button("对比差异").click();
  await expect(versions).toContainText("已提取的正文相同");
  await button("返回列表").click();
  await expect(results).toContainText("V3");
  await expect(results.getByRole("button",{name:"摘要与版本 值班安排.md"})).toHaveCount(1);
  console.log(width,"automatic highlights, replacement, difference locations, restore and earlier comparison OK");
  assert.equal(sent.length,count);
  await library.getByRole("button",{name:"关闭知识库"}).click();
  await expect(library).toHaveCount(0);
  console.log(width,"knowledge citations + chat isolation OK");
  console.log(width, "task chat, publish, general mode delivery, history isolation and submit OK");
  assert.deepEqual(pageErrors, []);
  console.log(width, "4 themes, interrupted responses + retry, edits, cancel, lost confirmation, history, temporary chat OK");
  await ctx.close();
}

// A separate synthetic member keeps this journey independent of the per-member request budget.
async function verifyMemberCheck(browser: Browser, width: number) {
  const mobile = width === 390;
  const ctx = await context(browser, width, true);
  await authenticated(ctx, "check" + width, "测试发布人" + width);
  const page = await ctx.newPage();
  await page.goto("/assistant");
  const input = page.getByLabel("提问", {exact:true});
  await expect(input).toBeEnabled();
  await page.getByTitle("临时对话（不保存历史）",{exact:true}).click();
  await expect(page.getByText(/操作草稿暂存/)).toBeVisible();
  const article = page.locator("article").last();
  const ask = async (question:string) => {
    await input.fill(question);
    await page.getByRole("button",{name:"发送",exact:true}).click();
    await expect(article).toContainText(question);
    await expect(page.getByRole("button",{name:"发送",exact:true})).toBeVisible();
  };
  await theme(page, themes[0]);
  await ask("今天我有什么课？");
  const inline = page.getByRole("group", {name:"根据上一条回答推荐的问题"});
  await expect(inline).toBeVisible();
  await expect(article.getByRole("button", {name:"明天有什么课？"})).toHaveCount(0);
  const checkInline = async (group: typeof inline) => {
    const field = await input.boundingBox();
    const hint = await group.boundingBox();
    assert.ok(field && hint && hint.x >= field.x && hint.y >= field.y &&
      hint.x + hint.width <= field.x + field.width + 1 && hint.y + hint.height <= field.y + field.height + 1);
    await expect(group.getByRole("button", {name:/^填入建议/})).toHaveCount(1);
    await expect(input).toHaveValue("");
    await fits(page);
  };
  for (const appearance of [...themes.slice(1), themes[0]]) {
    await theme(page, appearance);
    await checkInline(inline);
    if (process.env.UI_ARTIFACT_DIR)
      await page.screenshot({animations:"disabled",path:join(process.env.UI_ARTIFACT_DIR,appearance[1]+"-"+width+".png")});
  }
  if (process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"inline-"+width+".png")});
  const first = await inline.locator("span").first().innerText();
  await inline.getByRole("button", {name:"下一条建议"}).click();
  await expect(inline.locator("span").first()).not.toHaveText(first);
  await input.focus();
  await input.press("ArrowUp");
  await input.press("Tab");
  await expect(input).toHaveValue(first);
  await expect(page.getByRole("button", {name:"发送", exact:true})).toHaveCSS("background-color", "rgb(196, 235, 121)");
  if (process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"accepted-"+width+".png")});
  await expect(inline).toHaveCount(0);
  const expected = mobile ? "模拟乙" : "模拟甲";
  const publish = article.getByRole("button",{name:"确认发布"});
  const title = "姓名核对" + width;
  const tasks = () => sql`select task_id from task_rounds where title=${title}`;
  await ask("布置任务给" + (mobile ? "模拟已" : "模拟假"));
  const prompt = article.getByRole("status").filter({hasText:"你指的是「" + expected + "」吗"});
  await expect(prompt).toBeInViewport({ratio:1});
  await expect(publish).toHaveCount(0);
  const choose = page.getByRole("button",{name:"选"+expected,exact:true});
  await expect(choose).toBeVisible();
  await expect(choose).toBeInViewport({ratio:1});
  await fits(page);
  if (process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"member-check-"+width+".png")});
  const suggestions = page.getByRole("group", {name:"任务草稿建议"});
  await checkInline(suggestions);
  await input.focus();
  await input.press("Shift+Tab");
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("保留我的修改");
  await input.press("Tab");
  await expect(input).toHaveValue("保留我的修改");
  await input.fill("");
  await page.getByLabel("退出任务编辑").click();
  await expect(suggestions).toHaveCount(0);
  await article.getByRole("button",{name:"修改任务"}).click();
  await expect(suggestions).toBeVisible();
  await input.focus();
  await input.press("ArrowDown");
  await input.press("Tab");
  await expect(input).toHaveValue("不是");
  await expect(suggestions).toHaveCount(0);
  await input.fill("");
  await input.press("Tab");
  await expect(input).toHaveValue("选"+expected);
  await expect(prompt).toBeVisible();
  assert.equal((await tasks()).length, 0);
  if (mobile) {
    await input.fill("");
    await suggestions.getByRole("button",{name:"填入建议：选"+expected}).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("选"+expected);
  }
  await input.press("Enter");
  await expect(article).toContainText("1 人 · " + expected);
  await expect(article).toContainText("请告诉我任务名称");
  await expect(publish).toHaveCount(0);
  await expect(choose).toHaveCount(0);
  await input.press("Tab");
  await expect(input).toHaveValue("不设截止时间");
  await ask("标题改为「" + title + "」，明天截止，要求：补充数据表");
  await expect(article).toContainText("补充数据表");
  await expect(publish).toBeVisible();
  await input.focus();
  await input.press("Tab");
  await expect(input).toHaveValue("预览README");
  await ask("执行人改为" + (mobile ? "模拟已" : "模拟假"));
  await expect(choose).toBeVisible();
  if (mobile) await ask("是的");
  else await choose.click();
  await expect(article).toContainText("1 人 · " + expected);
  await expect(publish).toBeVisible();
  await ask(mobile ? "选择模拟假所在的小组" : "我的意思是执行人位模拟假所在的小组");
  await expect(article).toContainText("核对后将查找这位成员所在的小组");
  await expect(publish).toHaveCount(0);
  await ask("是的");
  await expect(article).toContainText("模拟小组");
  await expect(article).toContainText("2 人");
  await expect(article).toContainText("补充数据表");
  await expect(publish).toBeVisible();
  assert.equal((await tasks()).length, 0);
  await ask("执行人改为模拟假");
  await expect(publish).toHaveCount(0);
  await article.getByRole("button",{name:"不是",exact:true}).click();
  await expect(article).toContainText("请直接告诉我");
  await expect(choose).toHaveCount(0);
  await ask("模拟乙");
  await expect(article).toContainText("1 人 · 模拟乙");
  await expect(article).toContainText("补充数据表");
  await expect(publish).toBeVisible();
  assert.equal((await tasks()).length, 0);
  await publish.click();
  await expect(article.getByRole("status")).toContainText("已发布任务");
  await expect(suggestions).toHaveCount(0);
  const saved = await tasks();
  assert.equal(saved.length, 1);
  const people = await sql`select p.name from task_participants p join task_rounds r on r.id=p.round_id
    where r.task_id=${saved[0].task_id}`;
  assert.deepEqual([...people], [{name:"模拟乙"}]);
  console.log(width,"member clarification, rejection, correction and separate confirmation OK");
  await ctx.close();
}

async function taskChat(ctx: BrowserContext, width: number) {
  const page = await ctx.newPage();
  await page.setViewportSize({width,height:900});
  await page.goto("/assistant");
  const input = page.getByLabel("提问",{exact:true});
  const last = page.locator("article").last();
  const publish = page.getByRole("button",{name:"确认发布",exact:true});
  const ask = async (question:string) => {
    await input.fill(question);
    await page.getByRole("button",{name:"发送",exact:true}).click();
    await expect(last).toContainText(question);
    await expect(page.getByRole("button",{name:"发送",exact:true})).toBeVisible();
    await fits(page);
  };
  const title = "评测报告" + width;
  await page.getByTitle("切换问答模式").click();
  await page.getByRole("button",{name:/通用问答.*接入通用模型/}).click();
  await ask("给模拟小组和模拟甲布置一个任务，每人交一份"+title+"，附上统计表。");
  await expect(last).toContainText("2 人");
  await expect(last).toContainText("什么时候截止");
  await expect(publish).toHaveCount(0);
  await ask("明天上午九点开始，下周五下午六点截止");
  await expect(publish).toHaveCount(1);
  await last.getByRole("button",{name:"修改任务"}).click();
  await ask("改到晚上八点，其他不变。");
  await expect(last).toContainText("20:00");
  await expect(last).toContainText("09:00");
  await ask("改成清单");
  await expect(last.locator("input[type=checkbox]")).toHaveCount(1);
  await input.fill("暂存文字");
  await page.locator('input[type="file"]:not([accept])').setInputFiles({
    name:"example.txt",mimeType:"text/plain",buffer:Buffer.from("fixture")
  });
  await expect(last).toContainText("example.txt");
  await expect(input).toHaveValue("暂存文字");
  await expect(publish).toHaveCount(1);
  await fits(page);
  const rounds = () => sql`select task_id, description,
    extract(hour from starts_at at time zone 'Asia/Shanghai')::int as starts,
    extract(hour from deadline at time zone 'Asia/Shanghai')::int as ends
    from task_rounds where title=${title}`;
  assert.equal((await rounds()).length,0);
  if (process.env.UI_ARTIFACT_DIR)
    await page.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"draft-"+width+".png")});
  if (width === 820) {
    await ask("再加一个任务：整理代码");
    await expect(last).toContainText("整理代码");
    await ask("README 补充：请附测试步骤");
    await expect(last).toContainText("请附测试步骤");
    if (process.env.UI_ARTIFACT_DIR) {
      await page.setViewportSize({width,height:1600});
      const preview = last.locator("section").first();
      await preview.evaluate(el => el.scrollIntoView({block:"center",behavior:"instant"}));
      await preview.screenshot({path:join(process.env.UI_ARTIFACT_DIR,"batch-820.png")});
      await page.setViewportSize({width,height:900});
    }
    await ask("删除第二项");
    await expect(last).not.toContainText("整理代码");
    await expect(last).toContainText("example.txt");
  }
  await ask("确认发布");
  await expect(last).toContainText("没有执行操作");
  assert.equal((await rounds()).length,0);
  await publish.click();
  await expect(page.getByRole("status").filter({hasText:"已发布任务"})).toBeVisible();
  await expect(publish).toHaveCount(0);
  const saved = await rounds();
  assert.equal(saved.length,1);
  assert.match(saved[0].description,/\[ \] 每人交一份评测报告/);
  assert.equal(saved[0].starts,9);
  assert.equal(saved[0].ends,20);
  assert.equal((await sql`select id from task_files where task_id=${saved[0].task_id}`).length,1);
  console.log(width,"in-chat assignment, group deduplication, follow-ups, Markdown, attachment and explicit confirmation OK");
  await page.close();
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
    ...(process.env.ASSISTANT_TEST_LOCAL_KB === "1" ? {
      KNOWLEDGE_OLLAMA_PORT:process.env.KNOWLEDGE_OLLAMA_PORT,
      KNOWLEDGE_EMBED_MODEL:process.env.KNOWLEDGE_EMBED_MODEL,
      KNOWLEDGE_CHAT_MODEL:process.env.KNOWLEDGE_CHAT_MODEL,
    } : {}),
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
  const tablet = await context(browser,820);
  await authenticated(tablet, "demo820", "模拟发布人");
  for (const width of [320,820]) await taskChat(tablet,width);
  await tablet.close();
  for (const width of [1440,390]) await verifyMemberCheck(browser,width);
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
