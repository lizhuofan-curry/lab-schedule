// A standalone installation has no device gateway. Ignore stale browser hints.
const deviceSessions = !$("trust").parentElement.hidden;
const pref = (key, v) => {
  if (!deviceSessions && (key === "retry" || key === "trusted")) return false;
  try {
    if (v === undefined) return localStorage.getItem("board." + key) === "1";
    if (v) localStorage.setItem("board." + key, "1");
    else localStorage.removeItem("board." + key);
  } catch {}
};
const requestOptions = () => ({
  redirect: "error",
  cache: "no-store",
  signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15000) : undefined,
});
let quick = false,
  pageKey = "";
function mode(usePin) {
  quick = usePin;
  const input = $("pass");
  input.value = "";
  input.type = "password";
  $("reveal").setAttribute("aria-pressed", "false");
  $("reveal").setAttribute("aria-label", "显示口令");
  input.inputMode = quick ? "numeric" : "text";
  input.maxLength = quick ? 6 : 100;
  input.autocomplete = quick ? "off" : "current-password";
  input.placeholder = quick ? "请输入六位快捷口令" : "请输入看板口令";
  $("prompt").textContent = quick ? "快捷口令" : "管理口令";
  $("trust").parentElement.hidden = !deviceSessions || quick;
  $("trust").checked = false;
  $("alternate").hidden = !pref("trusted");
  $("alternate").textContent = quick ? "改用管理口令" : "使用快捷口令";
  $("problem").textContent = "";
}
$("alternate").onclick = () => {
  mode(!quick);
  $("pass").focus();
};
async function sessionRequest(path, token, pin) {
  if (path === "login" || path === "unlock")
    pageKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
  const headers = { "X-Board": "1", "X-Board-Key": pageKey };
  if (token) headers.Authorization = token;
  const r = await fetch("./session/" + path, {
    ...requestOptions(),
    method: "POST",
    body: pin,
    headers,
    credentials: "same-origin",
  });
  if (r.status !== 204) throw Error(String(r.status));
}
async function api(file, token) {
  const device = token === "device";
  const response = await fetch("./" + (device ? "session/" : "") + file, {
    ...requestOptions(),
    headers: device ? { "X-Board-Key": pageKey } : { Authorization: token },
    credentials: device ? "same-origin" : "omit",
  });
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}
async function logout() {
  const trusted = auth === "device" || pref("trusted");
  clearAudit();
  auth = "";
  epoch++;
  $("board").hidden = true;
  $("dialog").close();
  $("entry").hidden = false;
  $("enter").disabled = true;
  $("problem").textContent = "正在退出…";
  pref("trusted", false);
  if (trusted) {
    try {
      await sessionRequest("logout");
    } catch {
      pref("retry", true);
      location.replace("/board/");
      return;
    }
  }
  pref("retry", false);
  location.replace("/board/");
}
$("exit").onclick = logout;
$("exit").insertAdjacentHTML(
  "beforebegin",
  '<button id="lock" aria-label="锁定看板" title="锁定，保留设备信任" hidden><svg class="i" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v3"/></svg></button>',
);
$("lock").onclick = async () => {
  clearAudit();
  auth = "";
  epoch++;
  $("board").hidden = true;
  $("dialog").close();
  try {
    await sessionRequest("lock");
  } catch {
  } finally {
    pageKey = "";
    location.replace("/board/");
  }
};
$("signin").onsubmit = async (e) => {
  e.preventDefault();
  if ($("enter").disabled) return;
  const value = $("pass").value.trim();
  if (!/^[\x20-\x7e]+$/.test(value)) {
    $("problem").textContent = "请核对管理口令。";
    return;
  }
  if (quick && !/^[0-9]{6}$/.test(value)) {
    $("problem").textContent = "请输入六位数字。";
    return;
  }
  const credential = quick ? "" : "Basic " + btoa("owner:" + value);
  $("pass").value = "";
  $("enter").disabled = true;
  $("problem").textContent = "正在验证…";
  try {
    if (quick) {
      await sessionRequest("unlock", null, value);
      auth = "device";
    } else if (deviceSessions && $("trust").checked) {
      await sessionRequest("login", credential);
      pref("trusted", true);
      auth = "device";
    } else auth = credential;
    await refresh();
  } catch (err) {
    if (err.message === "410") {
      pref("trusted", false);
      mode(false);
    }
    $("problem").textContent =
      {
        410: "设备信任已过期，请用管理口令登录。",
        401: "口令不正确，请重试。",
        429: "尝试过多，15 分钟后重试或改用管理口令。",
      }[err.message] || "连接失败，请稍后重试。";
  } finally {
    $("enter").disabled = false;
  }
};
$("auto").checked = pref("auto");
$("auto").onchange = () => pref("auto", $("auto").checked);
setInterval(() => {
  if (auth && !document.hidden && $("auto").checked && !$("refresh").disabled) refresh();
}, 600000);
addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
addEventListener("storage", (e) => {
  if (e.key === "board.trusted" && !e.newValue && auth === "device") location.replace("/board/");
});
async function restore() {
  if (pref("retry")) {
    $("enter").disabled = true;
    try {
      await sessionRequest("logout");
      pref("retry", false);
    } catch {
      $("problem").textContent = "未能撤销设备信任，请联网后刷新重试。";
    } finally {
      $("enter").disabled = false;
    }
  } else if (pref("trusted")) {
    mode(true);
  }
}
restore();
