import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  clients, cloudIssue, codexCommand, configFor, connectionName, connectionNotice, dshCredential, guideLink, installLink, mobileLink, setupPrompt, trialSite,
} from "./ai-connect.ts";
import { dshPluginFiles } from "./dsh-plugin.ts";

const endpoint = "https://lab-test.example.org:35443/connect/mcp";
const service = "henubci_trial_b";
const features = { chat: true, claude: true, chatGPT: true, remember: true };

test("本机和模拟地址不可转发，不提供分享链接、手机二维码或浏览器直登指令", () => {
  for (const host of ["127.0.0.1", "127.12.34.56", "localhost", "lab.localhost", "trial.henubci.test"]) {
    const url = "https://" + host + ":35443/connect/mcp";
    const scope = host.endsWith(".test") ? "仅限模拟环境" : "仅限本机测试";
    assert.ok(connectionNotice(url).includes(scope));
    for (const client of clients) {
      assert.equal(guideLink(client, url, features, true), null);
      assert.equal(mobileLink(client, url, features, true), null);
    }
    for (const client of ["Codex", "反重力"] as const) {
      const prompt = setupPrompt(client, url, true)!;
      assert.ok(prompt.includes(scope));
      assert.match(prompt, /请勿转发/);
      assert.match(prompt, /不要在浏览器直接打开/);
      assert.equal(prompt.split(url).length, 2);
    }
  }
});

test("成员分享接入页，只保留选中的客户端，正式与隔离环境提示分开", () => {
  assert.match(connectionNotice(endpoint, true), /受邀成员.*模拟账号/);
  assert.doesNotMatch(connectionNotice(endpoint), /模拟账号|受邀成员/);
  for (const client of clients) {
    for (const trial of [true, false]) {
      const link = guideLink(client, endpoint, features, trial);
      if (cloudIssue(client, endpoint, features, trial)) {
        assert.equal(link, null);
        continue;
      }
      const url = new URL(link!);
      assert.equal(url.origin, new URL(endpoint).origin);
      assert.equal(url.pathname, "/ai-connect");
      assert.deepEqual([...url.searchParams], [["client", client]]);
      assert.equal(url.hash, "");
    }
    assert.equal(guideLink(client, endpoint + "?unsafe=yes", features), null);
  }
});

test("外部 Caddy 对健康探针返回 404，容器内仍检查本地网关", () => {
  const caddy = readFileSync(new URL("../../connect.caddy", import.meta.url), "utf8");
  assert.match(caddy, /handle \/healthz\*\s*\{\s*respond 404\s*\}/);
  assert.doesNotMatch(caddy, /^@connect path .*\/healthz/m);
  const compose = readFileSync(new URL("../../../docker-compose.mcp.yml", import.meta.url), "utf8");
  assert.match(compose, /HTTPConnection\('127\.0\.0\.1', 8080, .*'GET', '\/healthz'/);
});

test("隔离站只认显式开关，域名与 URL 参数不参与判断，回环不能改回正式", () => {
  for (const flag of [undefined, "0", "true", "01", "1 ", "", "trial", "yes"]) {
    assert.equal(trialSite(endpoint, flag), false);
    assert.equal(trialSite(endpoint + "?trial=1", flag), false);
    assert.equal(trialSite("https://trial.henubci.test/connect/mcp", flag), false);
    for (const host of ["localhost", "127.0.0.1", "127.42.0.1"]) {
      const local = "https://" + host + ":35443/connect/mcp";
      assert.equal(trialSite(local, flag), true);
      assert.equal(connectionName(local, false), service);
      assert.deepEqual(dshCredential(local, false, true), dshCredential(local));
      assert.deepEqual(dshCredential(local, true, true), dshCredential(local, true));
    }
  }
  assert.equal(trialSite(endpoint + "?trial=0", "1"), true);
  assert.equal(connectionName(endpoint), "henubci");
  assert.equal(connectionName(endpoint, trialSite(endpoint, "1")), service);
});

test("所有含服务名的手动配置、旧兼容配置和本机安装链接沿用测试名", () => {
  for (const client of clients) {
    for (const cards of [false, true]) {
      const config = configFor(client, endpoint, cards, {root: "/work", plugin: "/plugins"}, true);
      if (config !== endpoint) assert.ok(config.includes(service), client);
    }
    const offline = configFor(client, null, false, undefined, true);
    if (offline) assert.ok(offline.includes(service), client);
  }
  assert.match(setupPrompt("Codex", endpoint, true)!, /codex mcp add henubci_trial_b --url /);
  assert.ok(setupPrompt("反重力", endpoint, true)?.includes('"henubci_trial_b":{"serverUrl":"' + endpoint + '"}'));
  const cursor = new URL(installLink("Cursor", endpoint, features, true)!);
  assert.equal(cursor.searchParams.get("name"), service);
  assert.deepEqual(JSON.parse(atob(cursor.searchParams.get("config")!)), {url: endpoint});
  const vscode = JSON.parse(decodeURIComponent(installLink("VS Code", endpoint, features, true)!.split("?")[1]));
  assert.deepEqual(vscode, {name: service, type: "http", url: endpoint});
});

test("公开域名即使允许两种云端回调，隔离模式仍屏蔽两端安装和二维码", () => {
  const url = "https://lab.example.org/connect/mcp";
  for (const client of ["Claude Desktop", "ChatGPT"] as const) {
    assert.ok(installLink(client, url, features));
    assert.ok(mobileLink(client, url, features));
    assert.match(cloudIssue(client, url, features, true)!, /隔离测试站/);
    assert.equal(installLink(client, url, features, true), null);
    assert.equal(mobileLink(client, url, features, true), null);
  }
});

test("同站点正式、隔离、查询及对话插件各用独立凭据，区分包名、Skill 和 MCP", () => {
  const key = "HENUBCI_LAB_DASH_TEST_DOT_EXAMPLE_DOT_ORG_PORT_35443";
  const keys = new Set<string>();
  for (const trial of [false, true]) for (const chat of [false, true]) {
    const { name, config } = dshCredential(endpoint, chat, trial);
    assert.equal(name, key + (trial ? "_TRIAL_B" : "") + (chat ? "_CHAT" : ""));
    keys.add(name);
    const files = dshPluginFiles(endpoint, chat, trial);
    assert.equal(files[chat ? "henubci-chat.patch.yml" : "henubci-read.patch.yml"].trim(), config);
    const [mcp, skill] = JSON.parse(files["cordis.patch.yml"])[0].insert;
    const expected = trial ? service : "henubci";
    assert.equal(mcp.id, "mcp-" + expected);
    assert.equal(mcp.config.serverName, expected);
    assert.equal(mcp.config.headers.Authorization, "Bearer ${credential:" + name + "}");
    assert.equal(mcp.config.headers["x-henubci-access"], chat ? undefined : "read");
    assert.equal(skill.id, trial ? "henubci-trial-b-remote-skill" : "henubci-remote-skill");
    assert.equal(skill.name, trial ? "henubci-dsh-remote-trial-b" : "henubci-dsh-remote");
    assert.equal(JSON.parse(files["package.json"]).name, skill.name);
    assert.ok(files["henubci-remote/SKILL.md"].includes(" " + expected + " "));
    assert.equal(files["henubci-remote/SKILL.md"].includes("henubci-trial-b-remote"), trial);
    assert.ok(files["README.md"].includes(name));
  }
  assert.equal(keys.size, 4);
  assert.throws(() => dshPluginFiles(endpoint, false, "1" as unknown as boolean));
});

test("第二个回环站有独立连接、凭据与插件，保留首轮配置", () => {
  const url = "https://127.0.0.1:36443/connect/mcp";
  const old = url.replace("36443", "35443");
  for (const trial of [true, false]) {
    const name = connectionName(url, trial);
    assert.equal(name, "henubci_trial_rc2");
    assert.equal(connectionName(old, trial), service);
    assert.notEqual(dshCredential(url, false, trial).name, dshCredential(old, false, trial).name);
    for (const client of ["Codex", "反重力"] as const) {
      assert.ok(setupPrompt(client, url, trial)?.includes(name));
      assert.ok(!configFor(client, url, false, undefined, trial).includes(service));
    }
    const files = dshPluginFiles(url, false, trial);
    assert.ok(files["henubci-remote/SKILL.md"].includes(name));
    assert.equal(JSON.parse(files["cordis.patch.yml"])[0].insert[0].config.serverName, name);
    assert.ok(!JSON.stringify(files).includes(service));
    assert.equal(installLink("Claude Desktop", url, features, trial), null);
  }
});

test("终端命令只包含已验证的 HTTPS 地址，与对话指令和连接名一致", () => {
  for (const [address, name, trial] of [
    ["https://gateway.example.org/connect/mcp", "henubci", false],
    [endpoint, service, true],
    ["https://127.0.0.1:36443/connect/mcp", "henubci_trial_rc2", false],
  ] as const) {
    const command = codexCommand(address, trial);
    assert.equal(command, "codex mcp add " + name + " --url " + address);
    assert.ok(setupPrompt("Codex", address, trial)?.split("\n").includes(command));
  }
  for (const bad of ["http://lab.test/connect/mcp", "https://x@y.test/connect/mcp", endpoint + " ",
    endpoint + ";id", endpoint + "?s=test", endpoint + "\nls", "https://lab.test/extra/connect/mcp"]) {
    assert.equal(codexCommand(bad), null);
  }
});
