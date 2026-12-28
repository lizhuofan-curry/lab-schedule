"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  Pencil,
  RotateCw,
  Send,
  X,
} from "lucide-react";
import { BciLogo } from "@/components/bci-logo";
import { TaskMarkdown } from "@/components/task-markdown";
import type { AssistantCard } from "@/lib/assistant-card-types";
import type { Turn } from "./chat-client";
import { AssistantCardView } from "./chat-cards";
import { describeCard } from "./describe-card";
import s from "./assistant.module.css";

export function ChatTurn({
  turn,
  busy,
  retry,
  onEdit,
  onFollowUp,
  onCardUpdate,
}: {
  turn: Turn;
  busy?: boolean;
  retry?: () => void;
  onEdit?: (nextQuestion: string) => void;
  onFollowUp?: (question: string) => void;
  onCardUpdate?: (nextCard: AssistantCard) => void;
}) {
  const [copied, setCopied] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(turn.q);
  const { q, reply, model, status, error } = turn;

  const hasCard = Boolean(!model && reply.card);
  const taskPrompt = reply.card?.kind === "action_draft" && reply.card.taskChat &&
    reply.card.status === "pending" ? reply.lead : undefined;
  const hasAnswer = Boolean(reply.text.trim() || reply.lead || hasCard);
  const insight = hasCard && reply.card ? describeCard(reply.card) : null;
  const showTextSummary =
    Boolean(reply.text.trim()) &&
    (!hasCard || reply.text.trim() !== (reply.lead ?? "").trim());

  function submitEdit() {
    const trimmed = draft.trim();
    if (!trimmed || !onEdit || busy) return;
    setEditing(false);
    onEdit(trimmed);
  }

  return (
    <article className={s.turn}>
      <div className={s.userBlock}>
        {editing ? (
          <div className={s.editBox}>
            <textarea
              aria-label="编辑问题"
              rows={2}
              maxLength={2000}
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setEditing(false);
                  setDraft(q);
                } else if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  submitEdit();
                }
              }}
            />
            <div className={s.editActions}>
              <button
                type="button"
                className={s.editCancel}
                onClick={() => {
                  setEditing(false);
                  setDraft(q);
                }}
              >
                <X />
                取消
              </button>
              <button
                type="button"
                className={s.editSubmit}
                disabled={!draft.trim() || busy}
                onClick={submitEdit}
              >
                <Send />
                重新发送
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className={s.bubble}>{q}</div>
            {onEdit && !busy && (
              <div className={s.userActions}>
                <button
                  type="button"
                  title="编辑并重新发送"
                  onClick={() => {
                    setDraft(q);
                    setEditing(true);
                  }}
                >
                  <Pencil />
                  编辑
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <div className={s.response}>
      <strong className={s.roleHead}>
        <BciLogo />
        <span className={s.srOnly}>{model ? "通用问答" : "实验室助手"}</span>
      </strong>

      {!hasAnswer && status === "pending" && (
        <div className={s.thinking} role="status" aria-live="polite">
          <span className={s.typingDots} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>{model ? "正在思考…" : "正在查询实验室数据…"}</span>
        </div>
      )}

      {!model && reply.lead && !taskPrompt && (reply.card?.kind !== "action_draft" || reply.card.status === "pending") &&
        <p className={s.lead}>{reply.lead}</p>}

      {hasCard && reply.card && (
        <AssistantCardView
          card={reply.card}
          taskPrompt={taskPrompt}
          followUps={reply.card.kind === "action_draft" ? reply.followUps : undefined}
          sourceNote={reply.sourceNote}
          href={reply.href}
          label={reply.label}
          disabled={busy}
          onFollowUp={onFollowUp}
          onCardUpdate={onCardUpdate}
        />
      )}

      {insight ? (
        <div className={s.insight}>
          {insight.map(line => <p key={line}>{line}</p>)}
        </div>
      ) : showTextSummary && (
        <section className={hasCard ? `${s.answer} ${s.cardSummary}` : s.answer}>
          <TaskMarkdown text={reply.text} />
        </section>
      )}

      {!hasCard && !model && reply.sourceNote && (
        <div className={s.plainSourceNote}>
          <code>&gt;_</code>
          <span>{reply.sourceNote}</span>
        </div>
      )}

      {!hasCard && reply.followUps?.filter(question => question === "填写任务信息").map(question => (
        <button key={question} type="button" disabled={busy || !onFollowUp}
          className={s.followBtn} onClick={() => onFollowUp?.(question)}>{question}</button>
      ))}

      {error && (
        <p className={s.errorText} role="alert">
          {error}
        </p>
      )}

      {!hasCard && reply.href && (
        <a className={s.turnLink} href={reply.href}>
          {reply.label}
          <ArrowUpRight />
        </a>
      )}

      {status !== "pending" && (
        <footer className={s.messageActions}>
          {reply.text && (
            <button
              type="button"
              title="复制回复"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText([reply.text, ...(insight ?? [])].join("\n\n"));
                  setCopied("已复制");
                  window.setTimeout(() => setCopied(""), 2000);
                } catch {
                  setCopied("请手动选择文本复制");
                }
              }}
            >
              {copied === "已复制" ? <Check /> : <Copy />}
              {copied || "复制"}
            </button>
          )}
          {retry && (
            <button
              type="button"
              title="重新生成"
              onClick={() => {
                setCopied("");
                retry();
              }}
            >
              <RotateCw />
              {status === "failed" ? "重试" : "重新生成"}
            </button>
          )}
        </footer>
      )}
      </div>
    </article>
  );
}
