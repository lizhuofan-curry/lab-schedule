import assert from "node:assert/strict";
import test from "node:test";
import { bundleLink, clients, configFor, installLink, remoteEndpoint } from "./ai-connect.ts";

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
