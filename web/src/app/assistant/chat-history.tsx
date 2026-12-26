import { useState } from "react";
import { Check, Pencil, Pin, PinOff, Search, Trash2, X } from "lucide-react";
import type { Chat } from "./chat-client";
import s from "./assistant.module.css";

export function ChatHistory({
  chats,
  active,
  disabled,
  loading,
  select,
  change,
  remove,
}: {
  chats: Chat[];
  active: number;
  disabled: boolean;
  loading?: boolean;
  select: (id: number) => void;
  change: (chat: Chat) => void;
  remove: (id: number) => void;
}) {
  const [filter, setFilter] = useState("");
  const [editor, setEditor] = useState<{ id: number; title: string } | null>(
    null,
  );
  const needle = filter.trim().toLowerCase();
  const visible = chats
    .filter(
      (c) =>
        !needle ||
        c.title?.toLowerCase().includes(needle) ||
        c.turns.some(
          (t) =>
            t.q.toLowerCase().includes(needle) ||
            t.reply.text.toLowerCase().includes(needle),
        ),
    )
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));

  return (
    <>
      <h2>最近的对话</h2>
      {chats.length > 0 && (
        <label className={s.search}>
          <Search />
          <input
            type="search"
            value={filter}
            aria-label="搜索对话"
            placeholder="搜索对话"
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      )}
      {loading && chats.length === 0 && <p>正在同步历史对话…</p>}
      {needle && !visible.length && <p>没有匹配的对话，换个关键词试试。</p>}
      {visible.map((c) => {
        const name = c.title || c.turns[0]?.q || "新对话";
        if (editor?.id === c.id)
          return (
            <form
              key={c.id}
              className={s.row}
              onSubmit={(e) => {
                e.preventDefault();
                if (editor.title.trim() && !disabled) {
                  change({ ...c, title: editor.title.trim() });
                  setEditor(null);
                }
              }}
            >
              <input
                autoFocus
                maxLength={80}
                aria-label="对话标题"
                value={editor.title}
                onChange={(e) =>
                  setEditor({ ...editor, title: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setEditor(null);
                  }
                }}
              />
              <button
                type="submit"
                title="保存标题"
                disabled={!editor.title.trim() || disabled}
              >
                <Check />
              </button>
              <button
                type="button"
                title="取消重命名"
                onClick={() => setEditor(null)}
              >
                <X />
              </button>
            </form>
          );
        return (
          <div className={s.row} key={c.id} data-active={active === c.id}>
            <button
              type="button"
              title={name.slice(0, 80)}
              disabled={disabled}
              onClick={() => select(c.id)}
            >
              <span>{name}</span>
            </button>
            <button
              type="button"
              title={c.pinned ? "取消置顶" : "置顶对话"}
              aria-pressed={!!c.pinned}
              disabled={disabled}
              onClick={() => change({ ...c, pinned: !c.pinned })}
            >
              {c.pinned ? <PinOff /> : <Pin />}
            </button>
            <button
              type="button"
              title="重命名对话"
              disabled={disabled}
              onClick={() => setEditor({ id: c.id, title: name.slice(0, 80) })}
            >
              <Pencil />
            </button>
            <button
              type="button"
              title="删除对话"
              disabled={disabled}
              onClick={() => remove(c.id)}
            >
              <Trash2 />
            </button>
          </div>
        );
      })}
      <p>对话自动同步到当前账号，开启临时对话则不保存历史。</p>
    </>
  );
}
