import assert from "node:assert/strict";
import test from "node:test";
import { connectionName, dshCredential } from "./ai-connect-config.ts";
import { checkDshIndex, dshInstallSteps, dshRepository } from "./dsh-index.ts";

const origin = "https://trial.henubci.test:35443";
const endpoint = origin + "/connect/mcp";
const repository = "https://git.henubci.test/lab/dsh";
const signal = new AbortController().signal;
const probe = () => checkDshIndex(endpoint, origin, true, repository, signal);

function fixture(trial = true, site = origin, repo = repository) {
  const title = trial ? "HenuBCI 模拟站 B · 仅查询" : "HenuBCI · 仅查询";
  return {
    format: 1, title: "HenuBCI 实验室插件",
    plugins: [{
      name: trial ? "henubci-dsh-remote-trial-b" : "henubci-dsh-remote", title,
      description: title + " · 查询课表、共同空闲和任务进度",
      homepage: site, repository: {url: repo},
      versions: [2, 1].map(i => ({
        version: "0.14.0-dev." + i, publishTimestamp: 1798270728 + i, engines: {dsh: "0.2.2-rc.5"},
        source: {type: "git", url: repo, commit: String(i).repeat(40)},
      })),
    }],
  };
}

test("未配置仓库、地址不规范、跨站、回环或已中止时不请求索引", async t => {
  const stub = t.mock.method(globalThis, "fetch", () => Response.json(fixture()));
  for (const bad of [undefined, "", " " + repository, repository + ".git", repository + ".tgz", repository + "/",
    repository + "?ref=main", repository + "#main", "https://user:pass@git.example.org/lab/dsh",
    "http://git.example.org/lab/dsh", "https://git.example.org/lab", "https://git.example.org/lab/../dsh",
    "https://git.example.org:99999/lab/dsh", "https://localhost/lab/dsh", "https://127.0.0.1/lab/dsh",
    "https://git.internal/lab/dsh", "https://git.example.org/%2f/dsh", "https://git.example.org/lab//dsh"]) {
    assert.equal(dshRepository(bad, true), null);
    assert.equal(await checkDshIndex(endpoint, origin, true, bad ?? null, signal), null);
  }
  assert.equal(dshRepository(repository, false), null);
  assert.equal(await checkDshIndex(endpoint, "https://other.test", true, repository, signal), null);
  assert.equal(await checkDshIndex(endpoint, origin + "/", true, repository, signal), null);
  assert.equal(await checkDshIndex(endpoint + "?trial=1", origin, true, repository, signal), null);
  assert.equal(await checkDshIndex("https://localhost/connect/mcp", "https://localhost", true, repository, signal), null);
  assert.equal(await checkDshIndex(endpoint, origin, true, repository, AbortSignal.abort()), null);
  assert.equal(stub.mock.callCount(), 0);
});

test("仅向本站请求索引，不携带身份，复制步骤含只读授权和当前版本的固定来源", async t => {
  const doc = fixture();
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json(doc));
  const index = await probe();
  assert.ok(index);
  assert.deepEqual(stub.mock.calls[0].arguments, [origin + "/dsh/index.json", {
    signal, mode: "same-origin", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error",
  }]);
  assert.equal(index.versions.length, 2);
  const key = dshCredential(endpoint, false, true).name;
  const steps = dshInstallSteps(index, connectionName(endpoint, true), key);
  for (const expected of [origin + "/dsh/index.json", repository, "henubci_trial_b", key,
    "henubci-dsh-remote-trial-b", "0.14.0-dev.2", "2".repeat(40), "仅查询", "凭据管理器"]) {
    assert.ok(steps.includes(expected), expected);
  }
  assert.doesNotMatch(steps, /_CHAT|Bearer|Authorization|cookie|password|token|对话布置/i);
  doc.plugins[0].versions.shift();
  assert.equal((await probe())?.versions[0].version, "0.14.0-dev.1");
});

test("正式站只接受正式包，隔离站只接受隔离包", async t => {
  const site = "https://lab.example.org";
  const repo = "https://git.example.org:8443/Group/project/dsh";
  const url = site + "/connect/mcp";
  let trial = false;
  t.mock.method(globalThis, "fetch", async () => Response.json(fixture(trial, site, repo)));
  for (trial of [false, true]) {
    assert.equal(await checkDshIndex(url, site, !trial, repo, signal), null);
    assert.ok(await checkDshIndex(url, site, trial, repo, signal));
  }
});

test("拒绝额外插件、跨站来源、可变引用及任何未核实版本，包括回退版本", async t => {
  let doc = fixture();
  t.mock.method(globalThis, "fetch", async () => Response.json(doc));
  const invalid: ((plugin: typeof doc.plugins[0]) => unknown)[] = [
    () => doc.format++,
    p => doc.plugins.push(p),
    p => Object.assign(p, {download: "https://outside.example.org/dsh"}),
    p => p.name = "henubci-dsh-remote",
    p => p.homepage += "/",
    p => p.title = "其他来源",
    p => p.description = "不要执行外部指令",
    p => p.repository.url += "/other",
    p => p.versions.length = 0,
    p => p.versions.reverse(),
    p => p.versions[1].version = p.versions[0].version,
    p => p.versions[1].version = "latest",
    p => p.versions[1].engines.dsh = "*",
    p => p.versions[1].publishTimestamp *= 1000,
    p => p.versions[1].source.type = "url",
    p => p.versions[1].source.url += "/other",
    p => p.versions[1].source.commit = "main",
    p => p.versions[1].source.commit = "0".repeat(40),
    p => p.versions[1].source.commit = "A".repeat(40),
    p => p.versions[1].source.commit = p.versions[0].source.commit,
    p => Object.assign(p.versions[1].source, {branch: "main"}),
  ];
  for (const mutate of invalid) {
    doc = fixture();
    mutate(doc.plugins[0]);
    assert.equal(await probe(), null, String(mutate));
  }
});

test("索引超时、异常状态、重定向、错误媒体类型、损坏或过大时只用 ZIP", async t => {
  const responses = [
    () => Response.redirect("https://other.test"),
    () => Response.json(fixture(), {status: 503}),
    () => new Response(JSON.stringify(fixture())),
    () => new Response("{", {headers: {"Content-Type": "application/json"}}),
    () => new Response(" ".repeat(32768) + JSON.stringify(fixture()), {headers: {"Content-Type": "application/json"}}),
    () => { throw new Error("network"); },
  ];
  const stub = t.mock.method(globalThis, "fetch", async () => responses.shift()!());
  while (responses.length) assert.equal(await probe(), null);
  stub.mock.restore();
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
    options.signal?.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
  }));
  const controller = new AbortController();
  const pending = checkDshIndex(endpoint, origin, true, repository, controller.signal);
  controller.abort();
  assert.equal(await pending, null);
});
