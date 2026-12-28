"use client";
import { useState, useRef, useEffect } from "react";
import {
  BookOpen,
  ArrowDown,
  ArrowUp,
  Square,
  NotebookPen,
  ArrowUpRight,
  MessageSquarePlus,
  CalendarDays,
  CalendarClock,
  Clock3,
  ClipboardList,
  ClipboardPlus,
  Plus,
  Palette,
  PanelLeft,
  History,
  LayoutGrid,
  Settings,
  Trash2,
  ChevronDown,
  Check,
  Users,
  Bell,
  Plug,
  X,
  House,
  CalendarRange,
  UsersRound,
  Paperclip,
  Database,
  Sparkles,
  Bot,
  EyeOff,
} from "lucide-react";
import { knowledgeQuestion } from "@/lib/knowledge";
import { Knowledge } from "./knowledge";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { BciLogo } from "@/components/bci-logo";
import {
  streamAnswer,
  historyFor,
  fetchConversations,
  fetchConversationTurns,
  keepReceipts,
  reconcileDraft,
  updateConversation,
  deleteConversation,
  type AssistantUsage,
  type Turn,
  type Chat,
} from "./chat-client";
import { ChatHistory } from "./chat-history";
import { ChatTurn } from "./chat-turn";
import { TaskChatContext } from "./chat-cards";
import { changeRequest } from "@/lib/assistant-plan";
import s from "./assistant.module.css";

const tools = [
  [
    "课表与排期",
    [
      ["课表总览", "本周的课表安排怎么样？", CalendarRange],
      ["我的课表", "今天有哪些课？", CalendarDays],
      ["找共同空闲", "今天小组有哪些共同空闲时间？", Clock3],
    ],
  ],
  [
    "实验室协作",
    [
      ["实验室知识库", "检索任务要求、成果和附件原文", BookOpen],
      ["实验室成员", "已注册的实验室成员有哪些？", Users],
      ["项目小组", "我所在的项目小组有哪些成员？", UsersRound],
      ["任务协作", "我正在执行哪些任务？", ClipboardList],
      ["布置任务", "在当前对话中准备任务草稿", ClipboardPlus],
      ["消息中心", "我有哪些未读通知？", Bell],
    ],
  ],
  ["工作记录", [["本周工作周报", "生成本周工作周报", NotebookPen]]],
  ["外部接入", [["AI 接入中心", "怎么把课表接入 AI 客户端？", Plug]]],
] as const;

const prompts = [
  ["今天有哪些课？", CalendarDays],
  ["明天的课程在哪里上？", CalendarClock],
  ["我正在执行哪些任务？", ClipboardList],
  ["怎么找大家的共同空闲？", Clock3],
] as const;

const chips = [
  ["今日课表", CalendarDays],
  ["明日课表", CalendarClock],
  ["我的任务", ClipboardList],
  ["本周课表", CalendarRange],
  ["我的小组", UsersRound],
  ["未读通知", Bell],
  ["本周工作周报", NotebookPen],
  ["共同空闲", Clock3],
] as const;

const DEFAULT_USAGE: AssistantUsage = {
  calls: 0,
  callsLimit: 60,
  tokens: 0,
  tokensLimit: 120000,
};

type QueryMode = "local" | "smart" | "model";

export default function Assistant({
  localKnowledge = false,
  modelEnabled,
  writesEnabled = false,
}: {
  modelEnabled: boolean;
  writesEnabled?: boolean;
  localKnowledge?: boolean;
}) {
  const [chats, setChats] = useState<Chat[]>([]),
    [active, setActive] = useState(0),
    [ephemeral, setEphemeral] = useState(false),
    [ephemeralTurns, setEphemeralTurns] = useState<Turn[]>([]),
    [usage, setUsage] = useState<AssistantUsage>(DEFAULT_USAGE),
    [loadingHistory, setLoadingHistory] = useState(true),
    [loadingChat, setLoadingChat] = useState(false),
    [q, setQ] = useState(""),
    [busy, setBusy] = useState(false),
    [panel, setPanel] = useState(""),
    [detail, setDetail] = useState(false),
    [model, setModel] = useState(false),
    [smart, setSmart] = useState(false),
    [knowledge, setKnowledge] = useState<string|null>(null),
    [toolsOpen, setTools] = useState(false),
    [sidebar, setSidebar] = useState(""),
    [showScrollDown, setShowScrollDown] = useState(false),
    [notice, setNotice] = useState(""),
    [selection, setSelection] = useState<{ turn: Turn; index: number }>();
  const [compose, setCompose] = useState(false);
  const [paused, setPaused] = useState(false);
  const [thread, setThread] = useState("");
  const [uploading, setUploading] = useState(false);
  const attachmentInput = useRef<HTMLInputElement>(null);

  const input = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null);
  const chat = ephemeral ? undefined : chats.find((c) => c.id === active);
  const turns = ephemeral
    ? ephemeralTurns.length > 0
      ? ephemeralTurns
      : undefined
    : chat && chat.turns.length > 0
      ? chat.turns
      : undefined;
  const draft = turns?.map(t => t.reply.card).findLast(c =>
    c?.kind === "action_draft" && c.taskChat && c.status === "pending");
  const taskInfo = draft?.kind === "action_draft" ? draft.taskChat : undefined;
  const pending = draft?.kind === "action_draft" ? draft.draftId : undefined;
  const composing = writesEnabled && (compose || pending && !paused);
  const latest = turns?.at(-1);
  const card = latest?.reply.card;
  const taskCard = card?.kind === "action_draft" && card.taskChat ? card : undefined;
  // Never reuse a task reply outside the draft it belongs to.
  const canSuggest = latest?.status === "ok" && !busy && !uploading && !loadingChat && !q &&
    (taskCard
      ? composing && taskCard.draftId === pending && !taskCard.taskChat?.replaced
      : !composing && card?.kind !== "action_draft");
  const composerSuggestions = canSuggest
    ? [...new Set(latest.reply.followUps?.length ? latest.reply.followUps.filter(item => item !== "填写任务信息") :
        taskCard && !taskCard.taskChat?.incomplete ? ["预览README", "添加附件"] : [])].slice(0, 4)
    : [];
  const suggestionIndex = selection && selection.turn === latest && selection.index < composerSuggestions.length
    ? selection.index : 0;

  function fillSuggestion(value: string) {
    setQ(value);
    setSelection(undefined);
    input.current?.focus({ preventScroll: true });
  }
  const controller = useRef<AbortController | null>(null);
  const follow = useRef(true);
  const sideRef = useRef<HTMLDivElement>(null);
  const loadSeq = useRef(0);
  const tempSeq = useRef(0);

  const currentMode: QueryMode = model ? "model" : smart ? "smart" : "local";

  useEffect(() => {
    try {
      if (localStorage.getItem("bci-assistant-side") === "closed") {
        sideRef.current?.setAttribute("data-folded", "true");
      }
    } catch {}
    let cancelled = false;
    fetchConversations()
      .then((data) => {
        if (cancelled) return;
        setUsage(data.usage);
        setChats((old) => {
          const existingById = new Map(old.map((c) => [c.id, c]));
          const remote: Chat[] = data.conversations.map((item) => {
            const prev = existingById.get(item.id);
            return prev
              ? {
                  ...prev,
                  title: item.title,
                  pinned: item.pinned,
                  persisted: true,
                }
              : {
                  id: item.id,
                  title: item.title,
                  pinned: item.pinned,
                  turns: [],
                  loaded: false,
                  persisted: true,
                };
          });
          const remoteIds = new Set(remote.map((c) => c.id));
          const localOnly = old.filter((c) => !remoteIds.has(c.id));
          return [...localOnly, ...remote];
        });
      })
      .catch(() => {
        if (!cancelled) setNotice("历史对话同步失败，可继续发起新对话。");
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
      controller.current?.abort();
    };
  }, []);

  function switchSide(open: boolean) {
    if (matchMedia("(min-width:761px)").matches) {
      sideRef.current?.setAttribute("data-folded", String(!open));
      try {
        localStorage.setItem("bci-assistant-side", open ? "open" : "closed");
      } catch {}
      setSidebar("");
    } else {
      setSidebar(open ? "open" : "closed");
    }
  }

  function applyMode(next: QueryMode) {
    if (busy) return;
    if (next === "local") {
      setModel(false);
      setSmart(false);
    } else if (next === "smart" && modelEnabled) {
      setModel(false);
      setSmart(true);
    } else if (next === "model" && modelEnabled) {
      setSmart(false);
      setModel(true);
    }
    setPanel("");
  }

  useEffect(() => {
    const box = input.current;
    if (box) {
      box.style.height = "auto";
      box.style.height = box.scrollHeight + "px";
    }
  }, [q]);

  useEffect(() => {
    if (scroll.current && follow.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight;
      setShowScrollDown(false);
    }
  }, [turns, busy, active, ephemeral]);

  useEffect(() => {
    function close(e: PointerEvent) {
      if (!(e.target as Element).closest("[data-popup]")) setPanel("");
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  function toggle(value: string) {
    setPanel(panel === value ? "" : value);
  }

  function toggleEphemeral(next?: boolean) {
    if (busy) return;
    const enabled = next ?? !ephemeral;
    loadSeq.current += 1;
    setLoadingChat(false);
    follow.current = true;
    setShowScrollDown(false);
    setThread(enabled ? crypto.randomUUID() : "");
    setCompose(false);
    setPaused(false);
    setEphemeral(enabled);
    setEphemeralTurns([]);
    setActive(0);
    setNotice("");
    setPanel("");
    if (matchMedia("(max-width: 760px)").matches) setSidebar("closed");
    input.current?.focus();
  }

  function select(id: number) {
    if (busy) return;
    const seq = ++loadSeq.current;
    follow.current = true;
    setShowScrollDown(false);
    setCompose(false);
    setPaused(false);
    setEphemeral(false);
    setActive(id);
    setQ("");
    setNotice("");
    setModel(false);
    setSmart(false);
    setPanel("");
    if (matchMedia("(max-width: 760px)").matches) setSidebar("closed");

    if (id > 0) {
      const target = chats.find((c) => c.id === id);
      if (target?.persisted && (!target.loaded || target.turns.some(
        (t) => t.reply.card?.kind === "action_draft" && t.reply.card.status === "pending",
      ))) {
        setLoadingChat(true);
        fetchConversationTurns(id)
          .then((data) => {
            if (loadSeq.current !== seq) return;
            setChats((old) =>
              old.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      title: data.conversation.title,
                      pinned: data.conversation.pinned,
                      turns: keepReceipts(data.turns, c.turns),
                      loaded: true,
                      persisted: true,
                    }
                  : c,
              ),
            );
          })
          .catch(() => {
            if (loadSeq.current !== seq) return;
            setNotice("加载该历史对话失败，请稍后重试。");
          })
          .finally(() => {
            if (loadSeq.current === seq) setLoadingChat(false);
          });
      } else {
        setLoadingChat(false);
      }
    } else {
      setLoadingChat(false);
    }
    input.current?.focus();
  }

  function handleChangeChat(nextChat: Chat) {
    const prev = chats.find((c) => c.id === nextChat.id);
    if (!prev) return;
    const patch: Pick<Chat, "title" | "pinned"> = {};
    if (prev.title !== nextChat.title && nextChat.title) patch.title = nextChat.title;
    if (Boolean(prev.pinned) !== Boolean(nextChat.pinned)) patch.pinned = Boolean(nextChat.pinned);
    if (!Object.keys(patch).length) return;
    setChats(old => old.map(c => c.id === nextChat.id ? { ...c, ...patch } : c));
    if (nextChat.persisted && nextChat.id > 0) {
      // Roll back only the edited metadata. A receipt can arrive during the PATCH.
      function settle(value: Pick<Chat, "title" | "pinned">) {
        setChats(old => old.map(c => c.id !== nextChat.id ? c : {
          ...c,
          title: patch.title !== undefined && c.title === patch.title ? value.title : c.title,
          pinned: patch.pinned !== undefined && c.pinned === patch.pinned ? value.pinned : c.pinned,
        }));
      }
      updateConversation(nextChat.id, patch).then(settle).catch(() => {
        settle(prev);
        setNotice("保存会话更改失败，请稍后重试。");
      });
    }
  }

  function handleRemoveChat(id: number) {
    const target = chats.find((c) => c.id === id);
    const prevIndex = chats.findIndex((c) => c.id === id);
    setChats((old) => old.filter((c) => c.id !== id));
    if (active === id) select(0);
    if (target?.persisted && id > 0) {
      deleteConversation(id).catch(() => {
        if (target) {
          setChats((old) => {
            if (old.some((c) => c.id === target.id)) return old;
            const copy = [...old];
            copy.splice(Math.min(prevIndex, copy.length), 0, target);
            return copy;
          });
        }
        setNotice("删除对话失败，请稍后重试。");
      });
    }
  }

  async function handleClearAll() {
    if (busy) return;
    if (ephemeral) {
      setEphemeralTurns([]);
      setPanel("");
      return;
    }
    const snapshot = chats;
    setChats([]);
    select(0);
    const persistedIds = snapshot
      .filter((c) => c.persisted && c.id > 0)
      .map((c) => c.id);
    if (persistedIds.length > 0) {
      const results = await Promise.allSettled(
        persistedIds.map((id) => deleteConversation(id)),
      );
      if (results.some((r) => r.status === "rejected")) {
        setNotice("部分对话删除失败，刷新后可重试。");
      }
    }
  }

  function scrollToBottom() {
    const b = scroll.current;
    if (!b) return;
    follow.current = true;
    setShowScrollDown(false);
    b.scrollTo({ top: b.scrollHeight, behavior: "smooth" });
  }

  function beginTask(id = pending) {
    if (busy || loadingChat || loadingHistory || !writesEnabled) return;
    applyMode("local");
    setPaused(false);
    setCompose(!id);
    if (matchMedia("(max-width: 760px)").matches) switchSide(false);
    requestAnimationFrame(() => {
      if (id) document.getElementById("task-draft-" + id)?.scrollIntoView({ block: "center" });
      else scrollToBottom();
      input.current?.focus({ preventScroll: true });
    });
  }

  async function uploadAttachment(file: File) {
    if (busy || controller.current) return;
    if (!file.size || file.size > 10 * 1024 * 1024) return setNotice("文件须非空且不超过 10 MB。");
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    setUploading(true);
    try {
      const response = await fetch("/api/task-files", { method: "POST", body: form, signal: AbortSignal.timeout(60000) });
      const result = await response.json();
      if (!response.ok || !result.data?.id) throw new Error(result.message ?? "文件上传失败，请重试。");
      setUploading(false);
      await send("添加任务附件", false, false, undefined, true, result.data.id);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "附件上传失败，请重试。");
    } finally {
      setBusy(false);
      setUploading(false);
    }
  }

  function askLab(question: string) {
    if (busy || loadingChat || loadingHistory || controller.current) return;
    applyMode("local");
    setTools(false);
    if (matchMedia("(max-width: 760px)").matches) switchSide(false);
    void send(question, false, false, undefined, true);
  }

  async function send(
    value: string,
    external = model,
    retry = false,
    baseTurns?: Turn[],
    fromTool = false,
    attachment?: string,
    taskChoice = false,
  ) {
    const question = value.trim();
    if (!question || controller.current || busy || (external && !modelEnabled))
      return;
    const lookup = knowledgeQuestion(question);
    if (lookup !== undefined && !composing && !attachment && !fromTool) {
      setKnowledge(lookup);
      setQ("");
      return;
    }
    const create = changeRequest(question) === "write" &&
      /(?:布置|创建|发布|下发|分派|安排|新建|指派|派发|发起|分配|发|建).*(?:任务|作业|待办)/.test(question);
    const taskChat = writesEnabled && (taskChoice || attachment || (!fromTool && (create || composing)))
      ? { compose: true, previous: pending, thread: ephemeral ? thread : undefined, attachment } : undefined;
    if (taskChat) {
      external = false;
      setPaused(false);
    }
    const isEphemeral = ephemeral;
    const request = new AbortController();
    controller.current = request;
    follow.current = true;
    setShowScrollDown(false);
    setBusy(true);
    setNotice("");
    setPanel("");
    if (!retry && !baseTurns && !fromTool) setQ("");

    const previous =
      baseTurns ?? (retry ? (turns?.slice(0, -1) ?? []) : (turns ?? []));
    let reply: Turn["reply"] = { text: "" };

    if (isEphemeral) {
      const saveEphemeral = (status: Turn["status"], error?: string) => {
        const turn: Turn = {
          q: question,
          model: external,
          reply,
          status,
          error,
        };
        setEphemeralTurns((old) => [...keepReceipts(previous, old, reply), turn].slice(-40));
      };
      saveEphemeral("pending");
      try {
        const error = await streamAnswer(
          {
            question,
            detail,
            model: external,
            smart: !taskChat && !external && smart && !retry && !fromTool,
            history: taskChat ? [] : historyFor(previous, external),
            ephemeral: true,
            taskChat,
          },
          request.signal,
          (part) => {
            if (part.card?.kind === "action_draft" && part.card.taskChat) setCompose(false);
            reply = part;
            saveEphemeral("pending");
          },
          (meta) => {
            if (meta.local) external = false;
            if (meta.usage) setUsage(meta.usage);
          },
        );
        if (request.signal.aborted) saveEphemeral("failed", "已停止生成。");
        else saveEphemeral(error ? "failed" : "ok", error);
      } catch {
        saveEphemeral(
          "failed",
          request.signal.aborted
            ? "已停止生成。"
            : "连接中断，请检查网络后重试。",
        );
      } finally {
        controller.current = null;
        setBusy(false);
      }
      return;
    }

    const activeChat = chats.find((c) => c.id === active);
    let currentId = activeChat?.id ?? --tempSeq.current;
    let currentPersisted = Boolean(activeChat?.persisted && activeChat.id > 0);
    let currentTitle = activeChat?.title;
    const requestConversationId = currentPersisted ? currentId : undefined;

    function save(status: Turn["status"], error?: string) {
      const turn: Turn = { q: question, model: external, reply, status, error };
      setChats((old) => {
        const existing = old.find((c) => c.id === currentId);
        const rest = old.filter((c) => c.id !== currentId);
        const updated: Chat = {
          ...existing,
          id: currentId,
          title: currentTitle ?? existing?.title,
          pinned: existing?.pinned ?? false,
          loaded: true,
          persisted: currentPersisted,
          turns: [...keepReceipts(previous, existing?.turns ?? [], reply), turn].slice(-40),
        };
        return [updated, ...rest].slice(0, 50);
      });
    }

    setActive(currentId);
    save("pending");
    try {
      const error = await streamAnswer(
        {
          question,
          detail,
          model: external,
          smart: !taskChat && !external && smart && !retry && !fromTool,
          history: taskChat ? [] : historyFor(previous, external),
          conversationId: requestConversationId,
          ephemeral: false,
          taskChat,
        },
        request.signal,
        (part) => {
          if (part.card?.kind === "action_draft" && part.card.taskChat) setCompose(false);
          reply = part;
          save("pending");
        },
        (meta) => {
          if (meta.local) external = false;
          if (meta.usage) setUsage(meta.usage);
          if (meta.title && !currentTitle) currentTitle = meta.title;
          if (meta.conversationId && meta.conversationId !== currentId) {
            const oldId = currentId;
            currentId = meta.conversationId;
            currentPersisted = true;
            setChats((old) =>
              old.map((c) =>
                c.id === oldId
                  ? {
                      ...c,
                      id: currentId,
                      title: currentTitle ?? c.title,
                      persisted: true,
                      loaded: true,
                    }
                  : c,
              ),
            );
            setActive(currentId);
          } else if (meta.conversationId) {
            currentPersisted = true;
          }
        },
      );
      if (request.signal.aborted) save("failed", "已停止生成。");
      else save(error ? "failed" : "ok", error);
    } catch {
      save(
        "failed",
        request.signal.aborted
          ? "已停止生成。"
          : "连接中断，请检查网络后重试。",
      );
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  const callsPct = Math.min(
    100,
    Math.round((usage.calls / Math.max(1, usage.callsLimit)) * 100),
  );
  const tokensPct = Math.min(
    100,
    Math.round((usage.tokens / Math.max(1, usage.tokensLimit)) * 100),
  );

  return (
    <div
      className={s.shell}
      ref={sideRef}
      data-side={sidebar}
      data-folded="false"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (panel) setPanel("");
          else switchSide(false);
        }
      }}
    >
      {knowledge !== null && <Knowledge localAvailable={localKnowledge} initial={knowledge} close={()=>setKnowledge(null)}/>}
      {sidebar === "open" && (
        <button
          className={s.shade}
          aria-label="收起菜单"
          onClick={() => switchSide(false)}
        />
      )}
      <aside className={s.side}>
        <div className={s.brand}>
          <span className={s.logo}>
            <BciLogo />
          </span>
          <div>
            HenuBCI 助手<small>课表与实验室协作</small>
          </div>
          <button
            type="button"
            title="收起侧栏"
            onClick={() => switchSide(false)}
          >
            <X />
          </button>
        </div>
        <div className={s.sideActions}>
          <button
            type="button"
            className={s.create}
            disabled={busy}
            onClick={() => select(0)}
          >
            <Plus />
            新对话
          </button>
          <button
            type="button"
            className={s.ephemeralBtn}
            aria-pressed={ephemeral}
            disabled={busy}
            title={ephemeral ? "退出临时对话" : "开启临时对话（不保存历史）"}
            onClick={() => toggleEphemeral()}
          >
            <EyeOff />
            <span>临时</span>
          </button>
        </div>
        <div className={s.tabs}>
          <button
            type="button"
            aria-pressed={!toolsOpen}
            disabled={busy}
            onClick={() => setTools(false)}
          >
            <History />
            历史
          </button>
          <button
            type="button"
            aria-pressed={toolsOpen}
            disabled={busy}
            onClick={() => setTools(true)}
          >
            <LayoutGrid />
            实验室工具
          </button>
        </div>
        <div className={s.list} data-busy={busy ? "true" : undefined}>
          {toolsOpen ? (
            tools.map(([title, links]) => (
              <section key={title}>
                <h2>{title}</h2>
                {links.filter(([label]) => label !== "布置任务" || writesEnabled).map(([label, question, Icon]) => (
                  <button
                    type="button"
                    key={label}
                    title={question}
                    className={s.labTool}
                    disabled={busy || loadingChat || loadingHistory}
                    onClick={() => label === "实验室知识库" ? setKnowledge("") : label === "布置任务" ? beginTask() : askLab(question)}
                  >
                    <Icon />
                    {label}
                    {label === "实验室知识库" ? <ArrowUpRight aria-hidden="true"/> : <MessageSquarePlus aria-hidden="true" />}
                  </button>
                ))}
              </section>
            ))
          ) : (
            <ChatHistory
              chats={chats}
              active={ephemeral ? 0 : active}
              disabled={busy}
              loading={loadingHistory}
              select={select}
              change={handleChangeChat}
              remove={handleRemoveChat}
            />
          )}
        </div>
        <a
          className={busy ? `${s.home} ${s.toolDisabled}` : s.home}
          href="/dashboard"
          aria-disabled={busy || undefined}
          tabIndex={busy ? -1 : undefined}
          onClick={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <House />
          返回课表总览
        </a>
      </aside>
      <main className={s.main}>
        <header className={s.bar}>
          <div className={s.barLeft}>
            <button
              type="button"
              className={s.sideToggle}
              title="展开侧栏"
              onClick={() =>
                switchSide(
                  matchMedia("(min-width:761px)").matches
                    ? sideRef.current?.dataset.folded === "true"
                    : sidebar !== "open",
                )
              }
            >
              <PanelLeft />
            </button>
            <button
              type="button"
              className={s.mobileQuick}
              title="新对话"
              disabled={busy}
              onClick={() => select(0)}
            >
              <Plus />
              <span>新对话</span>
            </button>
            <button
              type="button"
              className={s.mobileQuick}
              title="实验室工具"
              disabled={busy}
              onClick={() => {
                setTools(true);
                switchSide(true);
              }}
            >
              <LayoutGrid />
              <span>工具</span>
            </button>
          </div>
          <div className={s.barRight}>
            <button
              type="button"
              className={s.barEphemeral}
              aria-pressed={ephemeral}
              disabled={busy}
              title={ephemeral ? "退出临时对话" : "临时对话（不保存历史）"}
              onClick={() => toggleEphemeral()}
            >
              <EyeOff />
              <span>临时对话</span>
            </button>
            <div data-popup="">
              <button
                type="button"
                title="外观设置"
                aria-expanded={panel === "theme"}
                onClick={() => toggle("theme")}
              >
                <Palette />
              </button>
              {panel === "theme" && (
                <div className={s.pop}>
                  <ThemeSwitcher />
                  <label>
                    动效
                    <select
                      defaultValue={
                        typeof document !== "undefined"
                          ? document.documentElement.dataset.motion || "soft"
                          : "soft"
                      }
                      onChange={(e) => {
                        document.documentElement.dataset.motion = e.target.value;
                        try {
                          localStorage.setItem("bci-motion", e.target.value);
                        } catch {}
                      }}
                    >
                      <option value="soft">柔和</option>
                      <option value="off">关闭</option>
                    </select>
                  </label>
                </div>
              )}
            </div>
            <div data-popup="">
              <button
                type="button"
                title="助手设置"
                aria-expanded={panel === "settings"}
                onClick={() => toggle("settings")}
              >
                <Settings />
              </button>
              {panel === "settings" && (
                <div className={s.pop}>
                  <strong>助手设置</strong>
                  <p>
                    {modelEnabled
                      ? "通用问答将把本次输入和当前对话最近六轮通用问答发给站点配置的模型，不会附带实验室查询记录。请勿输入敏感信息。"
                      : "当前仅提供站内功能，站点未配置通用模型。"}
                  </p>
                  <label>
                    通用问答
                    <input
                      type="checkbox"
                      checked={model}
                      disabled={!modelEnabled || busy || !!q}
                      onChange={(e) => {
                        setSmart(false);
                        setModel(e.target.checked);
                      }}
                    />
                  </label>
                  {modelEnabled && !model && (
                    <>
                      <label>
                        智能选工具
                        <input
                          type="checkbox"
                          checked={smart}
                          disabled={busy || !!q}
                          onChange={(e) => setSmart(e.target.checked)}
                        />
                      </label>
                      <p>
                        开启后仅将当前问题发送给模型选择只读工具，查询结果与历史保留在本站。
                      </p>
                    </>
                  )}
                  {q && <p>清空输入后可切换。</p>}

                  <div className={s.usageBox}>
                    <div className={s.usageTitle}>今日模型配额</div>
                    <div className={s.usageRow}>
                      <span>调用次数</span>
                      <span className={s.num}>
                        {usage.calls} / {usage.callsLimit}
                      </span>
                    </div>
                    <div className={s.usageBar}>
                      <i
                        className={
                          callsPct >= 80
                            ? `${s.usageFill} ${s.usageWarn}`
                            : s.usageFill
                        }
                        style={{ width: `${callsPct}%` }}
                      />
                    </div>
                    <div className={s.usageRow}>
                      <span>Token 用量</span>
                      <span className={s.num}>
                        {usage.tokens.toLocaleString("en-US")} /{" "}
                        {usage.tokensLimit.toLocaleString("en-US")}
                      </span>
                    </div>
                    <div className={s.usageBar}>
                      <i
                        className={
                          tokensPct >= 80
                            ? `${s.usageFill} ${s.usageWarn}`
                            : s.usageFill
                        }
                        style={{ width: `${tokensPct}%` }}
                      />
                    </div>
                    <small>纯本地只读查询不消耗外部模型配额。</small>
                  </div>

                  <button
                    type="button"
                    className={s.clearBtn}
                    disabled={
                      busy ||
                      (ephemeral ? !ephemeralTurns.length : !chats.length)
                    }
                    onClick={() => void handleClearAll()}
                  >
                    <Trash2 />
                    {ephemeral ? "清空当前临时对话" : "清空全部历史对话"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div
          ref={scroll}
          className={s.body}
          onScroll={(e) => {
            const b = e.currentTarget;
            const distance = b.scrollHeight - b.scrollTop - b.clientHeight;
            follow.current = distance < 60;
            setShowScrollDown(Boolean(turns?.length) && distance > 120);
          }}
        >
          {ephemeral && (
            <div className={s.ephemeralBanner} role="status">
              <EyeOff />
              <span>
                临时对话不保存到历史，刷新后清空。
                {writesEnabled && "操作草稿暂存 15 分钟，过期后随提问清理。已确认的操作会保留。"}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => toggleEphemeral(false)}
              >
                退出临时对话
              </button>
            </div>
          )}

          {loadingChat ? (
            <div className={s.loadingTurns} role="status">
              <span className={s.typingDots} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>正在加载对话记录…</span>
            </div>
          ) : !turns ? (
            <section className={s.welcome}>
              <span className={s.logo}>
                <BciLogo />
              </span>
              <strong>HenuBCI 实验室助手</strong>
              <h1>今天想查点什么？</h1>
              <p>
                {writesEnabled
                  ? "查课表、看任务，或找个大家都有空的时间开组会。布置任务、记录进展和标记已读前，我会先请你确认。"
                  : "查课表、看任务，或找个大家都有空的时间开组会。"}
              </p>
              <div className={s.prompts}>
                {prompts.map(([text, Icon]) => (
                  <button
                    type="button"
                    key={text}
                    disabled={busy}
                    onClick={() => {
                      askLab(text);
                    }}
                  >
                    <Icon />
                    <span>{text}</span>
                    <ArrowUpRight className={s.promptArrow} />
                  </button>
                ))}
              </div>
              <h2>我的常用查询</h2>
              <div className={s.chips}>
                {chips.map(([text, Icon]) => (
                  <button
                    type="button"
                    key={text}
                    disabled={busy}
                    onClick={() => {
                      askLab(text);
                    }}
                  >
                    <Icon />
                    {text}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <TaskChatContext.Provider value={{ scope: ephemeral ? "t:" + thread : "c:" + active, edit: beginTask }}>
            <div className={s.messages} aria-live="polite">
              {turns.map((turn, i) => (
                <ChatTurn
                  key={
                    (ephemeral ? "ephemeral" : active) +
                    "-" +
                    (turn.id ?? i) +
                    "-" +
                    turn.q.slice(0, 30)
                  }
                  turn={turn}
                  busy={busy}
                  retry={
                    !busy && i === turns.length - 1 && model === turn.model && turn.reply.card?.kind !== "action_draft"
                      ? () => void send(turn.q, turn.model, true)
                      : undefined
                  }
                  onEdit={
                    !busy && turn.reply.card?.kind !== "action_draft"
                      ? (nextQ) => {
                          setModel(turn.model);
                          void send(
                            nextQ,
                            turn.model,
                            false,
                            turns.slice(0, i),
                          );
                        }
                      : undefined
                  }
                  onFollowUp={
                    !busy
                      ? (nextQ) => {
                          if (nextQ === "填写任务信息" && writesEnabled) beginTask();
                          else if (turn.reply.card?.kind === "action_draft" && turn.reply.card.taskChat)
                            void send(nextQ, false, false, undefined, true, undefined, true);
                          else askLab(nextQ);
                        }
                      : undefined
                  }
                  onCardUpdate={(nextCard) => {
                    if (nextCard.kind !== "action_draft") return;
                    if (ephemeral) {
                      setEphemeralTurns((old) => reconcileDraft(old, nextCard));
                    } else {
                      setChats((old) =>
                        old.map((c) =>
                          c.id === active
                            ? { ...c, turns: reconcileDraft(c.turns, nextCard) }
                            : c,
                        ),
                      );
                    }
                  }}
                />
              ))}
            </div>
            </TaskChatContext.Provider>
          )}
        </div>

        {showScrollDown && !composing && (
          <button
            type="button"
            className={s.scrollBottom}
            title="回到底部"
            aria-label="回到底部"
            onClick={scrollToBottom}
          >
            <ArrowDown />
          </button>
        )}

        <form
          className={s.compose}
          onSubmit={(e) => {
            e.preventDefault();
            void send(q);
          }}
        >
          {composing && <div className={s.taskGuide}>
            <div><strong>{taskInfo?.count && taskInfo.count > 1 ? "编辑第 " + taskInfo.selected + " 项" : "布置任务"}</strong>
              <input type="file" hidden ref={attachmentInput} onChange={e => {
                const selected = e.target.files?.[0];
                e.target.value = "";
                if (selected) void uploadAttachment(selected);
              }} />
              <button type="button" disabled={busy} onClick={() => attachmentInput.current?.click()}>
                <Paperclip />{uploading ? "上传中…" : "上传任务附件"}
              </button>
              <button type="button" aria-label="退出任务编辑" disabled={busy}
                onClick={() => { setCompose(false); setPaused(true); }}><X /></button>
            </div>
            {!composerSuggestions.length && <span>{pending ? "试试“再加个任务”“删掉第二项”或“README 补充交付格式”。"
              : "把任务交给谁？需要完成什么？可以一起告诉我开始和截止时间。"}</span>}
          </div>}
          {notice && (
            <small className={s.composeNotice} role="alert">
              {notice}
            </small>
          )}
          <div className={s.inputArea}>
            <textarea
              ref={input}
              aria-label="提问"
              rows={2}
              value={q}
              maxLength={2000}
              aria-describedby={composerSuggestions.length ? "inline-followup" : undefined}
              placeholder={composerSuggestions.length ? "" :
                composing ? pending ? "补充任务信息，或输入 Markdown：正文…" : "给算法组布置任务，下周五前提交评测报告…"
                : model
                  ? "向外部模型提问，请勿输入隐私信息"
                  : smart
                    ? "仅发送本次问题给模型选工具，数据保留在本站…"
                    : ephemeral
                      ? "临时对话不会保存历史，问问今天的课表或任务…"
                      : "问问今天的课表、明天的上课地点、任务或共同空闲…"
              }
              onChange={(e) => { setSelection(undefined); setQ(e.target.value); }}
              onKeyDown={(e) => {
                if (latest && composerSuggestions.length && !e.nativeEvent.isComposing &&
                    !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                  if (e.key === "Tab") {
                    e.preventDefault();
                    fillSuggestion(composerSuggestions[suggestionIndex]);
                    return;
                  }
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const count = composerSuggestions.length;
                    const delta = e.key === "ArrowDown" ? 1 : -1;
                    setSelection({ turn: latest, index: (suggestionIndex + delta + count) % count });
                    return;
                  }
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send(q);
                }
              }}
            />
            {latest && composerSuggestions.length > 0 && (
              <div className={s.inlineSuggestion} role="group"
                aria-label={taskCard ? "任务草稿建议" : "根据上一条回答推荐的问题"}>
                <button type="button" className={s.acceptSuggestion}
                  aria-label={"填入建议：" + composerSuggestions[suggestionIndex]}
                  onClick={() => fillSuggestion(composerSuggestions[suggestionIndex])}>
                  <span id="inline-followup" aria-live="polite">{composerSuggestions[suggestionIndex]}</span>
                  <kbd aria-hidden="true">Tab</kbd>
                </button>
                {composerSuggestions.length > 1 && (
                  <button type="button" className={s.nextSuggestion}
                    aria-label="下一条建议"
                    onClick={() => setSelection({ turn: latest, index: (suggestionIndex + 1) % composerSuggestions.length })}>
                    {suggestionIndex + 1}/{composerSuggestions.length} <span aria-hidden="true">›</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className={s.actions}>
            {model && !composing && (
              <>
                <input
                  hidden
                  ref={file}
                  type="file"
                  accept=".txt,.md"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    if (f.size > 8000 || !/[.](txt|md)$/i.test(f.name))
                      return setNotice(
                        "请选择 2000 字以内的 TXT 或 Markdown 文本。",
                      );
                    try {
                      const text = await f.text();
                      if (
                        file.current !== e.target ||
                        input.current?.value !== q ||
                        controller.current
                      )
                        return;
                      if ((q + text).length > 2000)
                        return setNotice("文本和问题合计不能超过 2000 字。");
                      setQ(q + text);
                      setNotice("");
                    } catch {
                      setNotice("无法读取，请粘贴文本。");
                    }
                  }}
                />
                <button
                  type="button"
                  title="导入文本"
                  disabled={busy}
                  onClick={() => file.current?.click()}
                >
                  <Paperclip />
                </button>
              </>
            )}

            <div data-popup="">
              <button
                type="button"
                className={s.modePill}
                data-active-mode={currentMode}
                disabled={busy}
                aria-expanded={panel === "queryMode"}
                onClick={() => toggle("queryMode")}
                title="切换问答模式"
              >
                {currentMode === "local" && <Database />}
                {currentMode === "smart" && <Sparkles />}
                {currentMode === "model" && <Bot />}
                <span>
                  {currentMode === "local"
                    ? "仅查实验室"
                    : currentMode === "smart"
                      ? "智能选工具"
                      : "通用问答"}
                </span>
                <ChevronDown size={14} />
              </button>
              {panel === "queryMode" && (
                <div className={`${s.pop} ${s.modePop}`}>
                  <button
                    type="button"
                    className={s.modeOption}
                    onClick={() => applyMode("local")}
                  >
                    <Database />
                    <div>
                      <strong>仅查实验室</strong>
                      <small>站内查询和任务草稿，数据不出站</small>
                    </div>
                    {currentMode === "local" && <Check />}
                  </button>
                  <button
                    type="button"
                    className={s.modeOption}
                    disabled={!modelEnabled}
                    onClick={() => applyMode("smart")}
                  >
                    <Sparkles />
                    <div>
                      <strong>智能选工具</strong>
                      <small>
                        {modelEnabled
                          ? "仅用模型判断查哪项，结果保留在本站"
                          : "站点未配置模型"}
                      </small>
                    </div>
                    {currentMode === "smart" && <Check />}
                  </button>
                  <button
                    type="button"
                    className={s.modeOption}
                    disabled={!modelEnabled}
                    onClick={() => applyMode("model")}
                  >
                    <Bot />
                    <div>
                      <strong>通用问答</strong>
                      <small>
                        {modelEnabled
                          ? "接入通用模型自由问答，不含实验室数据"
                          : "站点未配置模型"}
                      </small>
                    </div>
                    {currentMode === "model" && <Check />}
                  </button>
                </div>
              )}
            </div>

            <div data-popup="">
              <button
                type="button"
                className={s.detailPill}
                disabled={busy}
                aria-expanded={panel === "mode"}
                onClick={() => toggle("mode")}
                title="切换输出详略"
              >
                <span>{detail ? "专业" : "快速"}</span>
                <ChevronDown size={14} />
              </button>
              {panel === "mode" && (
                <div className={`${s.pop} ${s.modePop}`}>
                  {["快速", "专业"].map((label, i) => (
                    <button
                      type="button"
                      key={label}
                      className={s.modeOption}
                      onClick={() => {
                        setDetail(!!i);
                        setPanel("");
                      }}
                    >
                      <div>
                        <strong>{label}</strong>
                        <small>
                          {model
                            ? i
                              ? "分步详细解释"
                              : "简明扼要回答"
                            : i
                              ? "含时间、教师与完整截止日期"
                              : "精简课程地点与任务标题"}
                        </small>
                      </div>
                      {!!i === detail && <Check />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {busy ? (
              <button
                className={`${s.send} ${s.stop}`}
                type="button"
                title="停止生成"
                aria-label="停止生成"
                onClick={() => controller.current?.abort()}
              >
                <Square fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className={s.send}
                disabled={!q.trim() || busy}
                title="发送"
                aria-label="发送"
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
