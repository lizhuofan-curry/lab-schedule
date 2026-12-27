"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen, Sparkles, KeyRound, Plug, CalendarDays, Clock3, ClipboardList, LayoutDashboard, LogOut, Menu, Users, UsersRound, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { BciLogo } from "@/components/bci-logo";
import { ThemeSwitcher, syncStoredTheme } from "@/components/theme-switcher";
import { signOut } from "@/lib/auth-client";
import { TaskNotifications } from "@/components/task-notifications";

const sidebarKey = "bci-workspace-navigation";
function subscribeNavigation(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener("bci-navigation", update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener("bci-navigation", update);
  };
}

function readNavigation() {
  try { return window.localStorage.getItem(sidebarKey) === "folded"; }
  catch { return false; }
}

const navigation = [
  { group: "课表与排期", href: "/dashboard", label: "课表总览", icon: LayoutDashboard },
  { group: "课表与排期", href: "/my-schedule", label: "我的课表", icon: CalendarDays },
  { group: "课表与排期", href: "/availability", label: "找共同空闲", icon: Clock3 },
  { group: "实验室协作", href: "/members", label: "实验室成员", icon: Users },
  { group: "实验室协作", href: "/groups", label: "项目小组", icon: UsersRound },
  { group: "实验室协作", href: "/tasks", label: "任务协作", icon: ClipboardList },
];

export function AppShell({ children, currentUser, guest = false, connectEnabled }: { children: React.ReactNode; currentUser: { name: string; studentNo: string }; guest?: boolean; connectEnabled?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const storedFold = useSyncExternalStore(subscribeNavigation, readNavigation, () => false);
  const [temporaryFold, setTemporaryFold] = useState<boolean | null>(null);
  const folded = temporaryFold ?? storedFold;
  function toggleFold() {
    try {
      window.localStorage.setItem(sidebarKey, folded ? "open" : "folded");
      setTemporaryFold(null);
      window.dispatchEvent(new Event("bci-navigation"));
    } catch { setTemporaryFold(!folded); }
  }
  const visibleNavigation = guest ? navigation.filter((item) => item.href !== "/my-schedule") : navigation;
  const assistantActive = pathname === "/assistant" || pathname.startsWith("/assistant/");

  useEffect(() => {
    syncStoredTheme();
    function handleThemeStorage(event: StorageEvent) {
      if (!event.key || event.key === "bci-schedule-theme") syncStoredTheme();
    }
    window.addEventListener("storage", handleThemeStorage);
    return () => window.removeEventListener("storage", handleThemeStorage);
  }, []);

  async function exit() {
    if (guest) await fetch("/api/guest-session", { method: "DELETE" });
    else await signOut();
    router.push("/login");
    router.refresh();
  }

  if (!guest && connectEnabled !== undefined) {
    return (
      <div className="connect-shell">
        <header className="connect-bar">
          <Link href="/dashboard" aria-label="返回 HenuBCI 课表总览">
            <span className="brand-mark"><BciLogo /></span>HenuBCI
          </Link>
          <span className="connect-title">AI 接入中心</span>
          {connectEnabled && <a href="/connect/oauth/manage"><KeyRound size={16} />管理授权</a>}
        </header>
        <main>{children}</main>
      </div>
    );
  }

  return (
    <div className="app-frame" data-nav-folded={folded}>
      <header className="mobile-header">
        <Link href="/dashboard" className="brand-mark" aria-label="HenuBCI首页"><BciLogo /></Link>
        <span className="mobile-brand-title">HenuBCI</span>
        <button className="icon-button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="account-navigation" aria-label={open ? "关闭账户菜单" : "打开账户菜单"}>
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
      </header>

      <aside id="account-navigation" className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><BciLogo /></div>
          <div>
            <strong>HenuBCI</strong>
            <small>实验室协作</small>
          </div>
          <button type="button" className="icon-button navigation-toggle" aria-expanded={!folded}
            aria-controls="workspace-links" title={folded ? "展开侧栏" : "折叠侧栏"} onClick={toggleFold}>
            {folded ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
          </button>
          <button type="button" className="icon-button navigation-dismiss" aria-label="关闭导航抽屉" onClick={() => setOpen(false)}>
            <X size={19} />
          </button>
        </div>
        <nav className="nav-list" id="workspace-links" aria-label="主要导航">
          {!guest && <Link href="/assistant" data-analytics-event="nav_assistant" className={assistantActive ? "nav-item assistant-entry active" : "nav-item assistant-entry"} aria-label="AI 助手" title="AI 助手" aria-current={assistantActive ? "page" : undefined} onClick={() => setOpen(false)}>
            <Sparkles size={19} strokeWidth={1.8} /><span>AI 助手</span>
          </Link>}
          {["课表与排期", "实验室协作"].map(group => (
            <div className="navigation-section" key={group} role="group" aria-label={group}>
              <div className="navigation-caption" aria-hidden="true">{group}</div>
              {visibleNavigation.filter(item => item.group === group).map(({ href, label, icon: Icon }) => {
                const active = pathname === href || pathname.startsWith(href + "/");
                return (
                  <Link key={href} href={href} aria-label={label} title={label} data-analytics-event={`nav_${href.slice(1)}`} aria-current={active ? "page" : undefined} className={active ? "nav-item active" : "nav-item"} onClick={() => setOpen(false)}>
                    <Icon size={19} strokeWidth={1.8} />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
          {!guest && (
            <Link href="/ai-connect" data-analytics-event="nav_ai-connect" title="AI 接入" aria-label="AI 接入" onClick={() => setOpen(false)}
              className={pathname === "/ai-connect" ? "nav-item active" : "nav-item"}>
              <Plug size={19} strokeWidth={1.8} /><span>AI 接入</span>
            </Link>
          )}
        </nav>
        {!guest && <TaskNotifications />}
        <ThemeSwitcher />
        <div className="sidebar-footer">
          <div className="current-user">
            <div className="avatar">{currentUser.name.slice(0, 1)}</div>
            <div><strong>{currentUser.name}</strong><small>{guest ? "只读访问" : currentUser.studentNo}</small></div>
          </div>
          <button type="button" className="icon-button" aria-label={guest ? "退出游客模式" : "退出登录"} onClick={exit}><LogOut size={18} /></button>
        </div>
      </aside>

      {open && <button className="sidebar-backdrop" onClick={() => setOpen(false)} aria-label="关闭导航" />}
      <main className="main-content">{children}</main>
      <nav className={`mobile-bottom-nav ${guest ? "guest-nav" : ""}`} aria-label="手机端主要导航">
        {visibleNavigation.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return (
            <Link key={href} href={href} data-analytics-event={`nav_${href.slice(1)}`} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
              <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
              <span>{label.replace("实验室", "")}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
