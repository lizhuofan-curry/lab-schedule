"use client";

import { Palette } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

const THEME_STORAGE_KEY = "bci-schedule-theme";

const themes = [
  { id: "warm", label: "纸面黄", colors: ["#f5f3ec", "#ffd84a"], themeColor: "#f5f3ec" },
  { id: "ink", label: "夜墨黄", colors: ["#0b0c0a", "#ffd84a"], themeColor: "#0b0c0a" },
  { id: "night", label: "极夜蓝", colors: ["#09090b", "#3b82f6"], themeColor: "#09090b" },
  { id: "white", label: "素白灰", colors: ["#fafafa", "#3b82f6"], themeColor: "#fafafa" },
] as const;

export type ThemeId = typeof themes[number]["id"];

function isTheme(value: string | null): value is ThemeId {
  return themes.some((item) => item.id === value);
}

function syncThemeMeta(theme: ThemeId) {
  const matched = themes.find((item) => item.id === theme);
  if (!matched) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta && meta.content !== matched.themeColor) {
    meta.content = matched.themeColor;
  }
}

export function applyTheme(next: ThemeId) {
  if (document.documentElement.getAttribute("data-theme") !== next) {
    document.documentElement.setAttribute("data-theme", next);
  }
  syncThemeMeta(next);
}

export function syncStoredTheme(): ThemeId {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isTheme(stored)) {
      applyTheme(stored);
      return stored;
    }
  } catch { /* 隐私模式读取当前文档主题 */ }
  const current = getThemeSnapshot();
  syncThemeMeta(current);
  return current;
}

function subscribe(callback: () => void) {
  function handleStorage(event: StorageEvent) {
    if (event.key && event.key !== THEME_STORAGE_KEY) return;
    if (isTheme(event.newValue)) applyTheme(event.newValue);
    else syncStoredTheme();
    callback();
  }
  function handleThemeChange() {
    syncThemeMeta(getThemeSnapshot());
    callback();
  }
  window.addEventListener("bci-theme-change", handleThemeChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener("bci-theme-change", handleThemeChange);
    window.removeEventListener("storage", handleStorage);
  };
}

function getThemeSnapshot(): ThemeId {
  const current = document.documentElement.getAttribute("data-theme");
  return isTheme(current) ? current : "white";
}

function selectStoredTheme(next: ThemeId) {
  applyTheme(next);
  try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* 隐私模式仅在当前页生效 */ }
  window.dispatchEvent(new Event("bci-theme-change"));
}

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const theme = useSyncExternalStore<ThemeId>(subscribe, getThemeSnapshot, () => "white");

  useEffect(() => {
    syncThemeMeta(theme);
  }, [theme]);

  return (
    <section className={compact ? "theme-switcher compact-theme-switcher" : "theme-switcher"} aria-label="界面主题">
      <div className="theme-heading"><Palette size={15} /><span>主题风格</span></div>
      <div className="theme-options">
        {themes.map((item) => (
          <button
            key={item.id}
            data-theme-choice={item.id}
            type="button"
            className={theme === item.id ? "theme-option active" : "theme-option"}
            onClick={() => selectStoredTheme(item.id)}
            aria-pressed={theme === item.id}
            title={item.label}
          >
            <span className="theme-swatch" style={{ background: `linear-gradient(90deg, var(--preview-bg, ${item.colors[0]}) 0 49%, var(--preview-action, ${item.colors[1]}) 51% 100%)` }} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
