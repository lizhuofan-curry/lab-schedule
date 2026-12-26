"use client";

import { isAttachmentReturn } from "@/lib/attachment-navigation";
import { signIn } from "@/lib/auth-client";
import { ArrowRight, CalendarDays, Eye, EyeOff, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { BciLogo } from "@/components/bci-logo";
import { ThemeSwitcher } from "@/components/theme-switcher";

const codeHint = "请从「本机模拟登录」标签页复制本轮 24 位临时口令。";

export default function LoginForm({ trial, localTrial }: { trial: boolean; localTrial: boolean }) {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function enterAsGuest() {
    setLoading(true);
    setError("");
    const response = await fetch("/api/guest-session", { method: "POST" });
    setLoading(false);
    if (!response.ok) {
      setError("游客模式暂时不可用，请稍后重试。");
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get(localTrial ? "trialCode" : "password") ?? "");
    if (localTrial && !/^[0-9a-fA-F]{24}$/.test(password)) {
      setError(codeHint);
      return;
    }
    setLoading(true);
    setError("");
    const result = await signIn.username({
      username: localTrial ? "demo101" : String(data.get("studentNo") ?? "").trim(),
      password: localTrial ? password.toLowerCase() : password,
      rememberMe: !trial,
    });
    setLoading(false);
    if (result.error) {
      setError(localTrial ? "未能登录。" + codeHint : trial ? "请检查模拟账号和测试密码。" : "学号或密码不正确，请检查后重试。");
      return;
    }
    const requestedPath = new URLSearchParams(window.location.search).get("next");
    // These responses are served outside the App Router, including the trial timer.
    if (requestedPath && (isAttachmentReturn(requestedPath) || (trial && requestedPath === "/__trial")
      || requestedPath === "/connect/oauth/consent" || requestedPath === "/connect/oauth/manage")) {
      window.location.replace(requestedPath);
      return;
    }
    const destination = requestedPath?.startsWith("/") && !requestedPath.startsWith("//") &&
      !requestedPath.includes("\\") && !requestedPath.startsWith("/api/")
      ? requestedPath
      : "/dashboard";
    router.push(destination);
    router.refresh();
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <Link href="/" className="auth-brand"><span className="brand-mark"><BciLogo /></span><strong>HenuBCI</strong></Link>
        <div className="story-copy">
          <span className="eyebrow light">实验室协作</span>
          <h1>今天，<br />大家什么时候有空？</h1>
          <p>查课表、约组会、跟进任务，或连接常用的 AI 助手。</p>
        </div>
        <MiniBoard />
      </section>
      <section className="auth-form-side">
        <ThemeSwitcher compact />
        <form className="auth-form" method="post" onSubmit={handleSubmit} autoComplete={localTrial ? "off" : undefined}>
          {trial
            ? <div><span className="eyebrow">隔离测试站</span><h2>登录模拟账号</h2><p><strong>只用模拟账号，勿填真实学号或密码。</strong></p></div>
            : <div><span className="eyebrow">欢迎回来</span><h2>登录实验室课表</h2><p>使用你的学号和密码登录。</p></div>}
          {localTrial ? <label className="field">
            <span>本轮临时口令</span>
            <input name="trialCode" type="password" autoComplete="off" autoCapitalize="none"
              spellCheck={false} required pattern="[0-9a-fA-F]{24}" title={codeHint}
              aria-describedby="trial-help" placeholder="粘贴 24 位临时口令"
              onInvalid={() => setError(codeHint)} onInput={() => setError("")} />
            <small id="trial-help">{codeHint}模拟账号已固定为 demo101。</small>
          </label> : <>
            <label className="field"><span>{trial ? "模拟账号" : "学号"}</span>
              <input name="studentNo" autoComplete={trial ? "off" : "username"} required placeholder={trial ? "请输入模拟账号" : "请输入学号"} /></label>
            <label className="field"><span>{trial ? "测试密码" : "密码"}</span><span className="password-input">
              <input name="password" type={showPassword ? "text" : "password"} autoComplete={trial ? "off" : "current-password"} required placeholder={trial ? "请输入测试密码" : "请输入密码"} />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "隐藏密码" : "显示密码"}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>
          </>}
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button primary wide" disabled={loading}>{loading ? "正在登录…" : <>登录 <ArrowRight size={17} /></>}</button>
          {trial && !localTrial && <p className="form-help">没有模拟账号时，请联系测试组织者。</p>}
          {!trial && <>
            <button className="button secondary wide" type="button" disabled={loading} onClick={enterAsGuest}><UserRound size={17} /> 游客只读访问</button>
            <p className="auth-switch">第一次使用？<Link href="/register">用姓名和学号注册</Link></p>
            <p className="form-help">忘记密码时，请联系项目维护者协助重置。</p>
          </>}
        </form>
        <footer className="absolute inset-x-0 bottom-3 text-center text-xs text-[var(--ink-soft)]">
          <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" className="inline-block px-3 py-1 underline-offset-4 hover:underline focus-visible:underline">
            湘ICP备2026056974号-1
          </a>
        </footer>
      </section>
    </main>
  );
}

function MiniBoard() {
  return (
    <div className="mini-board" aria-hidden="true">
      <div className="mini-board-title"><CalendarDays size={17} /><span>本周共同空闲</span><strong>8 个时段</strong></div>
      <div className="mini-grid">{Array.from({ length: 35 }, (_, index) => <i key={index} className={[8, 9, 17, 24, 25].includes(index) ? "busy" : ""} />)}</div>
      <small>深色格子为已有安排，其余时间都可以约。</small>
    </div>
  );
}
