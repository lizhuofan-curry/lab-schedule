import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bundleLink, checkGateway, checkGatewayHealth, clients, configFor, dshCredential, installLink, remoteEndpoint } from "./ai-connect.ts";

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
  if (name === "通用 HTTP") return assert.equal(config, url);
  assert.match(configFor(name, null), /--demo/);
  if (name === "Claude Desktop") return assert.equal(config, url);
  if (name === "Codex") return assert.match(config, /^\[mcp_servers.henubci\]\nurl =/);
  if (name === "Claude Code") return assert.equal(config, "claude mcp add --transport http henubci " + url);
  const json = JSON.parse(config);
  const entry = name === "VS Code" ? json.servers.henubci : name === "DSH" ? json[0].insert[0].config : json.mcpServers.henubci;
  if (name === "VS Code") assert.deepEqual(entry, { type: "http", url });
  else if (name === "DSH") assert.deepEqual(entry, { serverName: "henubci", transport: "streamable-http", url,
    toolCallTimeoutMs: 200000, startupTimeoutMs: 200000, reconnect: { enabled: false } });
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
  const stub = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    if (url === endpoint) return new Response(null, { status, headers: { "www-authenticate": 'Bearer resource_metadata="' + meta + '"' } });
    if (url === meta) return Response.json({ resource: endpoint, authorization_servers: [issuer] });
    assert.equal(url, origin + "/.well-known/oauth-authorization-server/connect/oauth");
    return Response.json(auth);
  });
  const { signal } = new AbortController();
  assert.equal(await checkGateway(endpoint, "https://other.test", signal), false);
  assert.equal(stub.mock.callCount(), 0);
  assert.equal(await checkGateway(endpoint, origin, signal), true);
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
  assert.deepEqual(entry.headers, {Authorization: "Bearer ${credential:" + name + "}"});
  assert.equal(entry.url, url);
  assert.throws(() => dshCredential(url + "?token=bad"));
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
