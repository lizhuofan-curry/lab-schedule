import assert from "node:assert/strict";
import test from "node:test";
import { HenuClient } from "./henu-client.ts";

const ids = "https://ids.henu.edu.cn";
const xk = "https://xk.henu.edu.cn";
for (const location of ["http://xk.henu.edu.cn/", "https://example.invalid/", "https://user@xk.henu.edu.cn/"]) {
  test("教务重定向拒绝 " + location, async (t) => {
    const net = t.mock.method(globalThis, "fetch", async () =>
      new Response(null, {status: 302, headers: {location}}));
    await assert.rejects(new HenuClient().fetchContext(), /可信 HTTPS/);
    assert.equal(net.mock.callCount(), 1);
  });
}

test("教务和统一认证分开保存各自的 Cookie", async (t) => {
  const cookies: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    cookies.push(new Headers(init.headers).get("cookie") || "");
    const n = cookies.length;
    if (n === 3) return new Response("var _loginid='demo';");
    return new Response(null, {status:302, headers:{
      "set-cookie": n === 1 ? "test=course" : "test=ids",
      location: n === 1 ? ids + "/authserver/login" : xk + "/caslogin",
    }});
  });
  assert.equal((await new HenuClient().fetchContext()).loginId, "demo");
  assert.deepEqual(cookies, ["", "", "test=course"]);
});
