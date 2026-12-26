import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { additional, bundleLink, checkGatewayHealth, checkGateway, clients, configFor, featured, guides, setupPrompt, dshCredential, installLink, mobileLink, remoteEndpoint, selectedClient } from "./ai-connect.ts";
import { dshPluginFiles } from "./dsh-plugin.ts";

test("远程地址默认关闭，拒绝拼入凭据、路径和非 HTTPS 服务", () => {
  assert.equal(remoteEndpoint(undefined, "https://lab.test"), null);
  for (const value of ["http://lab.test", "https://u:p@lab.test", "https://lab.test/?a", "https://lab.test:99999"])
    assert.equal(remoteEndpoint("1", value), null);
  assert.equal(remoteEndpoint("1", "https://lab.test/"), "https://lab.test/connect/mcp");
});
for (const name of clients) test(name + " 连接方式与授权边界", () => {
  const url = "https://lab.test/connect/mcp";
  const config = configFor(name, url);
  assert.ok(config.includes(url));
  assert.doesNotMatch(config, /cookie|password|token|bearer/i);
  if (name === "通用 HTTP" || name === "ChatGPT") return assert.equal(config, url);
  assert.match(configFor(name, null), /--demo/);
  if (name === "Claude Desktop") return assert.equal(config, url);
  if (name === "Codex") return assert.match(config, /^\[mcp_servers.henubci\]\nurl =/);
  if (name === "Claude Code") return assert.equal(config, "claude mcp add --transport http henubci " + url);
  const json = JSON.parse(config);
  if (name === "OpenCode V2") return assert.deepEqual(json, { mcp: { servers: { henubci: { type: "remote", url } } } });
  const entry = name === "VS Code" ? json.servers.henubci : name === "DSH" ? json[0].insert[0].config : json.mcpServers.henubci;
  if (name === "VS Code") assert.deepEqual(entry, { type: "http", url });
  else if (name === "DSH") assert.deepEqual(entry, { serverName: "henubci", transport: "streamable-http", url,
    toolCallTimeoutMs: 200000, startupTimeoutMs: 200000, reconnect: { enabled: false } });
  else if (name === "Gemini CLI" || name === "Qwen Code") assert.deepEqual(entry, { httpUrl: url });
  else assert.deepEqual(entry, name === "反重力" ? { serverUrl: url } : { url });
});

test("远程配置不依赖本地 MCP 程序", () => {
  for (const name of clients.filter(name => name !== "通用 HTTP")) {
    const text = configFor(name, "https://lab.test/connect/mcp");
    if (name === "Claude Code") assert.doesNotMatch(text, /henubci-mcp --remote/);
    else assert.doesNotMatch(text, /command[ =].*henubci-mcp|--remote/);
  }
});

test("安装链接只包含选中的命令与参数", () => {
  for (const endpoint of [null, "https://lab.test/connect/mcp"]) {
    const cursor = new URL(installLink("Cursor", endpoint)!);
    const config = JSON.parse(atob(cursor.searchParams.get("config")!));
    const vscode = JSON.parse(decodeURIComponent(installLink("VS Code", endpoint)!.split("?")[1]));
    if (endpoint) assert.deepEqual(vscode, { name: "henubci", type: "http", url: endpoint });
    else {
      assert.deepEqual(vscode, { name: "henubci", type: "stdio", ...config });
      assert.deepEqual(config.args, ["--demo"]);
    }
  }
  assert.equal(installLink("Codex", null), null);
  assert.equal(installLink("Cursor", "https://lab.test/connect/mcp?token=test"), null);
});

test("对话卡仅显式启用，通道按端分隔，离线不加载", () => {
  const url = "https://lab.test/connect/mcp";
  for (const client of clients) {
    assert.doesNotMatch(configFor(client, null, true), /--card/);
    assert.doesNotMatch(configFor(client, url), /--card/);
    const text = configFor(client, url, true);
    if (client === "Codex") {
      assert.match(text, /--card-channel",\s*"codex"/);
      assert.match(text, /\[mcp_servers.henubci_cards\]/);
      assert.match(text, /--cards",\s*"codex"/);
    } else if (client === "DSH") {
      assert.deepEqual(JSON.parse(text)[0].insert[0].config.args.slice(-2), ["--card-channel","dsh"]);
    } else if (client === "反重力") {
      assert.deepEqual(JSON.parse(text).mcpServers.henubci.args.slice(-2), ["--card-channel","agy"]);
    } else assert.equal(text, configFor(client, url));
  }
});

test("仅可信稳定包与纯 HTTPS 命令", () => {
  for (const input of [undefined, "0.13.0.dev4", "../1.0.0", "0.1.0?x"]) assert.equal(bundleLink(input), null);
  assert.equal(bundleLink("0.13.0"), "https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/download/v0.13.0/HenuBCI-MCP-v0.13.0.mcpb");
  assert.throws(() => configFor("Claude Code", "https://lab.test/connect/mcp;echo x"));
});

test("DSH 同时配置业务和本地卡片，路径只用作数据", () => {
  const url = "https://lab.test/connect/mcp";
  const paths = { root: "/用户/MCP 文件/", plugin: "/插件/DSH #1?%" };
  const entries = JSON.parse(configFor("DSH", url, true, paths))[0].insert;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].config.reconnect.enabled, false);
  assert.equal(entries[0].config.startupTimeoutMs, 200000);
  assert.doesNotMatch(configFor("DSH", null), /reconnect/);
  assert.deepEqual(entries[0].config.args, ["--remote", url, "--card-channel", "dsh"]);
  assert.deepEqual(entries[1].config, {root: "/用户/MCP 文件", channel: "dsh"});
  assert.equal(decodeURIComponent(new URL(entries[1].name).pathname), paths.plugin + "/index.mjs");
  for (const path of ["", "/", "~/app", "../a", "//host/x", "/a/../b", "https://x", "/a\nb", "/a\u202eb"]) {
    assert.equal(configFor("DSH", url, true, {...paths, plugin: path}), "");
    assert.equal(configFor("DSH", url, true, {...paths, root: path}), "");
  }
  assert.equal(configFor("DSH", null, true, paths), configFor("DSH", null));
  assert.equal(configFor("DSH", url, false, paths), configFor("DSH", url));
});

test("所有客户端拒绝夹带敏感参数和非本站路径", () => {
  for (const client of clients) {
    for (const endpoint of ["http://lab.test/connect/mcp", "https://lab.test/connect/mcp?token=secret",
      "https://other@lab.test/connect/mcp", "https://lab.test/mcp", "https://lab.test/ai/mcp"])
      assert.throws(() => configFor(client, endpoint));
  }
});

test("授权发现仅限同源，网关缺失或授权地址不一致时不提供配置", async t => {
  const origin = "https://lab.test";
  const endpoint = origin + "/connect/mcp";
  const issuer = origin + "/connect/oauth";
  const meta = origin + "/.well-known/oauth-protected-resource/connect/mcp";
  const auth = { issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
    registration_endpoint: issuer + "/register", code_challenge_methods_supported: ["S256"] };
  let status = 401;
  const scopes = ["personal:read", "workspace:read"];
  const stub = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    if (url === endpoint) return new Response(null, { status, headers: { "www-authenticate": 'Bearer resource_metadata="' + meta + '"' } });
    if (url === meta) return Response.json({ resource: endpoint, authorization_servers: [issuer], scopes_supported: scopes });
    assert.equal(url, origin + "/.well-known/oauth-authorization-server/connect/oauth");
    return Response.json(auth);
  });
  const { signal } = new AbortController();
  assert.equal(await checkGateway(endpoint, "https://other.test", signal), false);
  assert.equal(stub.mock.callCount(), 0);
  const base = { chat: false, remember: false, claude: false, chatGPT: false };
  assert.deepEqual(await checkGateway(endpoint, origin, signal), base);
  Object.assign(auth, { scopes_supported: [...scopes, "tasks:chat"], henubci_remember_days: "30",
    henubci_redirect_origins: ["https://claude.ai.example.org", "https://chatgpt.com/"] });
  assert.deepEqual(await checkGateway(endpoint, origin, signal), base);
  scopes.push("tasks:chat");
  Object.assign(auth, { henubci_remember_days: 30, henubci_redirect_origins: ["https://claude.ai", "https://chatgpt.com"] });
  assert.deepEqual(await checkGateway(endpoint, origin, signal), { chat: true, remember: true, claude: true, chatGPT: true });
  Object.assign(auth, { scopes_supported: "tasks:chat", henubci_redirect_origins: "https://chatgpt.com" });
  assert.deepEqual(await checkGateway(endpoint, origin, signal), { ...base, remember: true });
  status = 404;
  assert.equal(await checkGateway(endpoint, origin, signal), false);
  status = 401;
  auth.token_endpoint = "https://other.test/token";
  assert.equal(await checkGateway(endpoint, origin, signal), false);
  auth.token_endpoint = issuer + "/token";
  auth.code_challenge_methods_supported = ["plain"];
  assert.equal(await checkGateway(endpoint, origin, signal), false);
});

test("DSH 兼容模式仅生成按站点区分的凭据引用", () => {
  const url = "https://lab.test:8443/connect/mcp";
  const {name, config} = dshCredential(url);
  assert.match(name, /^[A-Z_][A-Z0-9_]+$/);
  assert.notEqual(name, dshCredential("https://lab-test:8443/connect/mcp").name);
  assert.notEqual(name, dshCredential("https://lab.test/connect/mcp").name);
  const entry = JSON.parse(config)[0].insert[0].config;
  assert.equal(entry.expandTemplates, true);
  assert.deepEqual(entry.headers, {Authorization: "Bearer ${credential:" + name + "}", "x-henubci-access": "read"});
  const chat = dshCredential(url, true);
  assert.equal(chat.name, name + "_CHAT");
  assert.deepEqual(JSON.parse(chat.config)[0].insert[0].config.headers, {Authorization: "Bearer ${credential:" + chat.name + "}"});
  assert.equal(entry.url, url);
  assert.throws(() => dshCredential(url + "?token=bad"));
});

test("云端入口确认回调来源，预填链接不携带登录凭据", () => {
  const endpoint = "https://lab.example.org/connect/mcp";
  const features = { chat: true, claude: true, chatGPT: true, remember: true };
  const install = new URL(installLink("Claude Desktop", endpoint, features)!);
  assert.equal(install.origin + install.pathname, "https://claude.ai/customize/connectors");
  assert.deepEqual([...install.searchParams], [
    ["modal", "add-custom-connector"], ["connectorName", "HenuBCI"], ["connectorUrl", endpoint],
  ]);
  assert.equal(installLink("ChatGPT", endpoint, features), "https://chatgpt.com/plugins");
  assert.equal(installLink("Claude Desktop", endpoint, {...features, claude: false}), null);
  assert.equal(installLink("ChatGPT", endpoint, {...features, chatGPT: false}), null);
  for (const client of clients) {
    assert.equal(selectedClient(client), client);
    for (const host of ["127.0.0.1", "10.1.2.3", "192.168.1.2", "localhost", "gateway.local", "x.lan", "host.internal", "corp.test"]) {
      const local = "https://" + host + "/connect/mcp";
      assert.equal(mobileLink(client, local, features), null);
      if (client === "Claude Desktop" || client === "ChatGPT") assert.equal(installLink(client, local, features), null);
    }
    assert.equal(installLink(client, endpoint + "?studentNo=1", features), null);
    assert.equal(mobileLink(client, endpoint + "?session=1", features), null);
    const mobile = new URL(mobileLink(client, endpoint, features)!);
    if (client === "Claude Desktop") assert.equal(mobile.href, install.href);
    else {
      assert.equal(mobile.origin + mobile.pathname, "https://lab.example.org/ai-connect");
      assert.deepEqual([...mobile.searchParams], [["client", client]]);
    }
  }
  assert.equal(installLink("Claude Desktop", "https://lab.example.org:8443/connect/mcp", features), null);
  for (const name of [null, ["Kimi Code CLI"], "https://foreign.org", "__proto__", "Codex?redirect=/login"]) {
    assert.equal(selectedClient(name), "通用 HTTP");
  }
});


test("DSH 插件固定文件集不含秘密且区分只读与对话授权", () => {
  const read = dshPluginFiles("https://lab.example.org/connect/mcp", false);
  const chat = dshPluginFiles("https://lab.example.org/connect/mcp", true);
  assert.deepEqual(Object.keys(read).sort(), [
    "README.md", "cordis.patch.yml", "henubci-read.patch.yml", "henubci-remote/SKILL.md",
    "package.json", "skill.mjs",
  ]);
  assert.deepEqual(Object.keys(chat).sort(), [
    "README.md", "cordis.patch.yml", "henubci-chat.patch.yml", "henubci-remote/SKILL.md",
    "package.json", "skill.mjs",
  ]);
  assert.match(read["henubci-read.patch.yml"], /x-henubci-access/);
  assert.doesNotMatch(chat["henubci-chat.patch.yml"], /x-henubci-access/);
  for (const body of Object.values(read).concat(Object.values(chat))) {
    assert.doesNotMatch(body, /password|token=[^ ]+|Bearer [A-Za-z0-9_-]{20,}/i);
  }
  assert.throws(() => dshPluginFiles("https://lab.example.org/connect/mcp?student=1"));
});

test("接入中心的常用和更多客户端互不重复，所有主操作均有对应的配置或跳转", () => {
  const endpoint = "https://gateway.example.org/connect/mcp";
  const gateway = { chat: true, remember: true, claude: true, chatGPT: true };
  assert.deepEqual(featured, ["DSH", "反重力", "Codex", "ChatGPT", "Claude Desktop"]);
  assert.equal(featured.length + additional.length, clients.length);
  assert.deepEqual(new Set([...featured, ...additional]), new Set(clients));
  for (const client of clients) {
    const guide = guides[client];
    assert.ok(guide.add.trim());
    if (guide.primary === "install") assert.ok(installLink(client, endpoint, gateway));
    if (guide.primary === "download") assert.equal(client, "DSH");
    if (guide.primary === "config" || guide.primary === "command") assert.notEqual(configFor(client, endpoint), endpoint);
    if (guide.docs) assert.equal(new URL(guide.docs).protocol, "https:");
  }
});

test("对话接入只为指定本机助手生成无凭据指令，模拟站与正式连接分名", () => {
  const url = "https://lab.example.org/connect/mcp";
  assert.ok(setupPrompt("Codex", url)?.includes("codex mcp add henubci --url " + url));
  for (const client of clients) {
    const text = setupPrompt(client, "https://127.0.0.1:35443/connect/mcp");
    if (client !== "Codex" && client !== "反重力") {
      assert.equal(text, null);
      continue;
    }
    assert.match(text!, /henubci_trial_b/);
    assert.match(text!, /同名不同址请停止/);
    assert.match(text!, /证书校验失败/);
    assert.doesNotMatch(text!, /bearer|authorization|password|cookie|token|credential/i);
    for (const bad of [null, "http://lab.example.org/connect/mcp", url + "?key=secret", url + "\nls", url + ";echo", url.replace("//", "//me@")]) {
      assert.equal(setupPrompt(client, bad), null);
    }
  }
  assert.ok(setupPrompt("反重力", url)?.includes('"serverUrl":"' + url + '"'));
});

test("网关 /healthz 探针校验同源 HTTPS、响应结构、超时与安全降级", async t => {
  const origin = "https://lab.test";
  let reply: () => Promise<Response> = async () =>
    Response.json({
      status: "ok",
      service: "henubci-mcp-gateway",
      mode: "read_only",
      resource: "/connect/mcp",
    });
  const stub = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, origin + "/healthz");
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return reply();
  });

  // 非法或非 HTTPS origin 直接降级，不发起请求
  for (const bad of ["http://lab.test", "https://lab.test/path", "https://u:p@lab.test", ""]) {
    assert.deepEqual(await checkGatewayHealth(bad), { ok: false });
  }
  assert.equal(stub.mock.callCount(), 0);

  // read_only 模式正常返回
  assert.deepEqual(await checkGatewayHealth(origin + "/"), {
    ok: true,
    service: "henubci-mcp-gateway",
    mode: "read_only",
    resource: "/connect/mcp",
  });

  // drafts 模式正常返回
  reply = async () =>
    Response.json({
      status: "ok",
      service: "henubci-mcp-gateway",
      mode: "drafts",
      resource: "/connect/mcp",
    });
  assert.deepEqual(await checkGatewayHealth(origin), {
    ok: true,
    service: "henubci-mcp-gateway",
    mode: "drafts",
    resource: "/connect/mcp",
  });

  const chat = {status: "ok", service: "henubci-mcp-gateway", mode: "chat", resource: "/connect/mcp"};
  reply = async () => Response.json(chat);
  assert.equal((await checkGatewayHealth(origin)).mode, "chat");
  reply = async () => Response.json({...chat, mode: "unknown"});
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });
  reply = async () => Response.json(chat, {status: 202});
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });

  // 非 200 状态码安全降级
  reply = async () => new Response("unavailable", { status: 503 });
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });

  // 字段不匹配或非 JSON 安全降级
  reply = async () => Response.json({ status: "ok", service: "other", mode: "read_only", resource: "/connect/mcp" });
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });
  reply = async () => new Response("not-json", { status: 200 });
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });

  // 网络异常安全降级
  reply = async () => { throw new TypeError("network down"); };
  assert.deepEqual(await checkGatewayHealth(origin), { ok: false });

  // 已中止的外部 AbortSignal 立即返回，不发起请求
  const before = stub.mock.callCount();
  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await checkGatewayHealth(origin, { signal: aborted.signal }), { ok: false });
  assert.equal(stub.mock.callCount(), before);

  // 超时自动中止并安全降级
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }),
  );
  assert.deepEqual(await checkGatewayHealth(origin, { timeoutMs: 15 }), { ok: false });
});

test("MCP 共享契约文件包含版本与核心结构", () => {
  const contractUrl = new URL("../../../contracts/mcp-contract-v1.json", import.meta.url);
  const contract = JSON.parse(readFileSync(contractUrl, "utf8"));
  assert.equal(contract.mcpContractVersion, "1.0");
  assert.equal(contract.majorVersion, 1);
  assert.equal(contract.permissions?.responseEnvelope?.data?.mcpContractVersion, "1.0");
  assert.equal(contract.gatewayHealth?.path, "/healthz");
  assert.equal(contract.gatewayHealth?.response?.service, "henubci-mcp-gateway");
});

test("回环地址的手动配置、插件和安装链接都使用隔离服务名", () => {
  for (const host of ["localhost", "127.0.0.1", "127.1.2.3"]) {
    const endpoint = "https://" + host + ":35443/connect/mcp";
    for (const client of clients) {
      const config = configFor(client, endpoint);
      if (config !== endpoint) assert.match(config, /\bhenubci_trial_b\b/, client);
    }
    const dsh = JSON.parse(dshCredential(endpoint).config)[0].insert[0];
    assert.equal(dsh.id, "mcp-henubci_trial_b");
    assert.equal(dsh.config.serverName, "henubci_trial_b");
    const cursor = new URL(installLink("Cursor", endpoint)!);
    assert.equal(cursor.searchParams.get("name"), "henubci_trial_b");
    assert.deepEqual(JSON.parse(atob(cursor.searchParams.get("config")!)), {url: endpoint});
    const code = JSON.parse(decodeURIComponent(installLink("VS Code", endpoint)!.split("?")[1]));
    assert.deepEqual(code, {name: "henubci_trial_b", type: "http", url: endpoint});
  }
});
