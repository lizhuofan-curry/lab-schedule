import { useEffect, useRef, useState } from "react";
import { checkGateway, type Features } from "@/lib/ai-connect";
import { dshPluginZip } from "@/lib/dsh-plugin";

export function useGateway(endpoint: string, siteChat: boolean) {
  const [gateway, setGateway] = useState<Features | "checking" | "unavailable">("checking");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let active = true;
    checkGateway(endpoint, window.location.origin, controller.signal)
      .then(features => {
        if (active) setGateway(features ? { ...features, chat: siteChat && features.chat } : "unavailable");
      })
      .catch(() => { if (active) setGateway("unavailable"); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [endpoint, attempt, siteChat]);
  return { gateway, recheck: () => { setGateway("checking"); retry(n => n + 1); } };
}

// Changing client or plugin mode must not deliver the old download or feedback.
export function useActions() {
  const [feedback, show] = useState("");
  const generation = useRef(0);
  const manual = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const pending = generation;
    return () => { pending.current++; };
  }, []);
  function reset() {
    generation.current++;
    show("");
  }
  async function download(endpoint: string, chat: boolean, trial: boolean) {
    const request = ++generation.current;
    try {
      const blob = await dshPluginZip(endpoint, chat, trial);
      if (request !== generation.current) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = chat ? "henubci-dsh-chat.zip" : "henubci-dsh-read.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      show("DSH 插件 ZIP 已生成，请解压后导入。");
    } catch {
      if (request !== generation.current) return;
      if (manual.current) manual.current.open = true;
      show("无法生成插件 ZIP，请改用手动接入里的补丁。");
    }
  }
  async function copy(text: string, label: string) {
    const request = ++generation.current;
    try {
      await navigator.clipboard.writeText(text);
      if (request === generation.current) show(label + "已复制");
    } catch {
      if (request !== generation.current) return;
      if (manual.current) manual.current.open = true;
      show("未能复制" + label + "，请手动选中内容复制。");
    }
  }
  return { feedback, reset, manual, download, copy };
}
