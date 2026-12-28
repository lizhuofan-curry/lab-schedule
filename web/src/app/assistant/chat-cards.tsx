"use client";

import { guides, selectedClient } from "@/lib/ai-connect-clients";
import { TaskMarkdown } from "@/components/task-markdown";
import { createContext, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock3,
  Plug,
  Copy,
  Crown,
  MapPin,
  NotebookPen,
  Pencil,
  ShieldCheck,
  Sparkles,
  User,
  UsersRound,
  X,
} from "lucide-react";
import type {
  ActionDraftCard,
  ActionDraftEditable,
  AssistantCard,
  AvailabilityCard,
  CardMember,
  GroupsCard,
  NotificationsCard,
  ReportCard,
  ScheduleCard,
  TasksCard,
} from "@/lib/assistant-card-types";
import {
  ActionDraftApiError,
  cancelActionDraft,
  confirmActionDraft,
  fetchActionDraft,
} from "./chat-client";
import s from "./assistant.module.css";

function CopyButton({
  text,
  label,
}: {
  text: string;
  label: string;
}) {
  const [state, setState] = useState<"idle" | "ok" | "err">("idle");
  return (
    <button
      type="button"
      className={s.cardCopyBtn}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("ok");
          window.setTimeout(() => setState("idle"), 2000);
        } catch {
          setState("err");
          window.setTimeout(() => setState("idle"), 2400);
        }
      }}
    >
      {state === "ok" ? <Check /> : <Copy />}
      <span>
        {state === "ok" ? "已复制" : state === "err" ? "复制失败" : label}
      </span>
    </button>
  );
}

function MemberPills({
  members,
  limit = 8,
}: {
  members: CardMember[];
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const canCollapse = members.length > limit;
  const visible = expanded || !canCollapse ? members : members.slice(0, limit);
  return (
    <div className={s.pillMatrixWrap}>
      <div className={s.pillMatrix}>
        {visible.map((member, idx) => (
          <span
            key={`${member.name}-${idx}`}
            className={member.isLeader ? `${s.memberPill} ${s.memberLeader}` : s.memberPill}
          >
            {member.isLeader && <Crown />}
            <span>{member.name}</span>
            {member.isLeader && <em>组长</em>}
          </span>
        ))}
        {canCollapse && (
          <button
            type="button"
            className={s.pillToggle}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <>
                <ChevronUp />
                收起
              </>
            ) : (
              <>
                <ChevronDown />
                展开其余 {members.length - limit} 人
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function ScheduleBody({ card }: { card: ScheduleCard }) {
  const multiDay = card.days.length > 1;
  return (
    <div className={multiDay ? s.scheduleGrid : s.scheduleSingle}>
      {card.days.map((day) => (
        <section key={day.date} className={s.dayBlock}>
          <header className={s.dayHead}>
            <div className={s.dayTitle}>
              <span className={s.num}>{day.date}</span>
              {day.weekdayLabel && <em>{day.weekdayLabel}</em>}
            </div>
            {typeof day.week === "number" && (
              <span className={`${s.dayWeek} ${s.num}`}>第 {day.week} 周</span>
            )}
          </header>
          {!day.inSemester || day.courses.length === 0 ? (
            <div className={s.emptySlot}>
              {day.emptyReason || "当日无排课"}
            </div>
          ) : (
            <ul className={s.courseList}>
              {day.courses.map((course, idx) => (
                <li
                  key={`${day.date}-${course.startPeriod}-${course.name}-${idx}`}
                  className={s.courseItem}
                >
                  <div className={`${s.courseTime} ${s.num}`}>
                    <strong>{course.periodLabel}</strong>
                    {course.timeRange && <span>{course.timeRange}</span>}
                  </div>
                  <div className={s.courseInfo}>
                    <div className={s.courseName}>{course.name}</div>
                    {(course.location || course.teacher) && (
                      <div className={s.courseMeta}>
                        {course.location && (
                          <span>
                            <MapPin />
                            {course.location}
                          </span>
                        )}
                        {course.teacher && (
                          <span>
                            <User />
                            {course.teacher}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function AvailabilityBody({ card }: { card: AvailabilityCard }) {
  const multiDay = card.days.length > 1;
  return (
    <div className={s.availWrap}>
      {(card.windowLabel || typeof card.minMinutes === "number") && (
        <div className={s.availMeta}>
          {card.windowLabel && <span>统计窗口：{card.windowLabel}</span>}
          {typeof card.minMinutes === "number" && (
            <span className={s.num}>最小时长 ≥ {card.minMinutes} 分钟</span>
          )}
        </div>
      )}
      {card.members.length > 0 && <MemberPills members={card.members} limit={8} />}
      <div className={multiDay ? s.availGrid : s.scheduleSingle}>
        {card.days.map((day) => (
          <section key={day.date} className={s.dayBlock}>
            <header className={s.dayHead}>
              <div className={s.dayTitle}>
                <span className={s.num}>{day.date}</span>
                {day.weekdayLabel && <em>{day.weekdayLabel}</em>}
              </div>
              <span className={`${s.dayWeek} ${s.num}`}>
                {day.slots.length > 0 ? `${day.slots.length} 个时段` : "无空闲"}
              </span>
            </header>
            {!day.inSemester || day.slots.length === 0 ? (
              <div className={s.emptySlot}>
                {day.emptyReason || "当日暂无满足条件的共同空闲"}
              </div>
            ) : (
              <div className={s.slotList}>
                {day.slots.map((slot, idx) => (
                  <div
                    key={`${day.date}-${slot.startTime}-${slot.endTime}-${idx}`}
                    className={`${s.slotPill} ${s.num}`}
                  >
                    <strong>
                      {slot.startTime} - {slot.endTime}
                    </strong>
                    <span>{slot.netMinutes} 分钟</span>
                    {slot.periodLabel && <em>{slot.periodLabel}</em>}
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function TasksBody({ card }: { card: TasksCard }) {
  if (card.items.length === 0) {
    return <div className={s.emptySlot}>当前条件下暂无任务记录。</div>;
  }
  return (
    <div className={s.listWrap}>
      <ul className={s.taskList}>
        {card.items.map((item, idx) => (
          <li key={`${item.title}-${idx}`} className={s.taskItem}>
            <div className={s.taskRowMain}>
              <span
                className={
                  item.urgent
                    ? `${s.statusTag} ${s.statusUrgent}`
                    : card.mode === "completed"
                      ? `${s.statusTag} ${s.statusOk}`
                      : s.statusTag
                }
              >
                {item.urgent ? "临期" : item.status}
              </span>
              <span className={s.taskTitle}>{item.title}</span>
            </div>
            {(item.deadline || item.roleOrProgress) && (
              <div className={`${s.taskMeta} ${s.num}`}>
                {item.deadline && <span>截止 {item.deadline}</span>}
                {item.roleOrProgress && <span>{item.roleOrProgress}</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {card.truncated && (
        <div className={s.truncHint}>仅展示前部分任务，完整列表可前往任务协作页查看。</div>
      )}
    </div>
  );
}

function GroupsBody({ card }: { card: GroupsCard }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  if (card.groups.length === 0) {
    return <div className={s.emptySlot}>当前暂未加入任何项目小组。</div>;
  }
  return (
    <div className={s.groupList}>
      {card.groups.map((group) => {
        const isClosed = Boolean(collapsed[group.name]);
        return (
          <section key={group.name} className={s.groupBlock}>
            <button
              type="button"
              className={s.groupHead}
              aria-expanded={!isClosed}
              onClick={() =>
                setCollapsed((prev) => ({ ...prev, [group.name]: !isClosed }))
              }
            >
              <span className={s.groupName}>{group.name}</span>
              <span className={`${s.groupCount} ${s.num}`}>
                {group.memberCount} 人
              </span>
              {isClosed ? <ChevronDown /> : <ChevronUp />}
            </button>
            {!isClosed && (
              <div className={s.groupMembers}>
                {group.members.length > 0 ? (
                  <MemberPills members={group.members} limit={10} />
                ) : (
                  <div className={s.emptySlot}>暂无成员信息</div>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function NotificationsBody({ card }: { card: NotificationsCard }) {
  if (card.unreadCount === 0 || card.items.length === 0) {
    return <div className={`${s.emptySlot} ${s.emptyOk}`}>当前没有未读通知。</div>;
  }
  return (
    <div className={s.listWrap}>
      <ul className={s.notifList}>
        {card.items.map((item, idx) => (
          <li key={`${item.title}-${idx}`} className={s.notifItem}>
            <i className={s.notifDot} aria-hidden="true" />
            <span>{item.title}</span>
          </li>
        ))}
      </ul>
      {card.hasMore && (
        <div className={s.truncHint}>还有更多未读通知，点击下方入口查看全部。</div>
      )}
    </div>
  );
}

function ReportBody({ card }: { card: ReportCard }) {
  if (card.items.length === 0) {
    return (
      <div className={s.emptySlot}>
        {card.periodLabel} 暂无可汇总的任务记录。
      </div>
    );
  }
  return (
    <div className={s.listWrap}>
      <ul className={s.reportList}>
        {card.items.map((item, idx) => (
          <li key={`${item.title}-${idx}`} className={s.reportItem}>
            <span
              className={
                item.status === "completed"
                  ? `${s.statusTag} ${s.statusOk}`
                  : item.status === "active"
                    ? `${s.statusTag} ${s.statusAccent}`
                    : s.statusTag
              }
            >
              {item.statusLabel}
            </span>
            <span className={s.taskTitle}>{item.title}</span>
          </li>
        ))}
      </ul>
      {card.truncated && (
        <div className={s.truncHint}>条目较多已截断，完整内容请复制周报 Markdown 查看。</div>
      )}
    </div>
  );
}

export const TaskChatContext = createContext({ scope: "", edit: (() => {}) as (id: number) => void });

function ActionDraftBody({
  card,
  disabled,
  onCardUpdate,
}: {
  card: ActionDraftCard;
  disabled?: boolean;
  onCardUpdate?: (nextCard: ActionDraftCard) => void;
}) {
  const task = useContext(TaskChatContext);
  const scope = card.taskChat ? task.scope : undefined;
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState<"confirm" | "cancel" | null>(
    null,
  );
  const [err, setErr] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [checking, setChecking] = useState(false);
  const requestPending = useRef(false);
  const [title, setTitle] = useState(card.editable?.title ?? "");
  const [description, setDescription] = useState(
    card.editable?.description ?? "",
  );
  const [deadlineDate, setDeadlineDate] = useState(
    card.editable?.deadlineDate ?? "",
  );
  const [workStatus, setWorkStatus] = useState<
    "active" | "completed" | "paused"
  >(card.editable?.status ?? "active");

  const isPending = card.status === "pending";
  const deliveryEdit = card.actionKind === "submit_result" || card.actionKind === "return_result";
  const canEdit = isPending && Boolean(card.editable);
  const readOnly = Boolean(disabled || submitting || uncertain);
  const locked = readOnly || checking;

  async function readBack(afterSubmit: boolean) {
    if (!isPending || requestPending.current) return;
    requestPending.current = true;
    setChecking(true);
    try {
      const latest = await fetchActionDraft(card.draftId);
      if (latest.actionKind !== card.actionKind) throw new Error("Unexpected draft");
      setUncertain(false);
      if (latest.status !== "pending") {
        setErr("");
        setEditing(false);
        onCardUpdate?.(latest);
      } else if (afterSubmit || uncertain) {
        setErr("服务器仍显示待确认。请核对本卡片的状态，避免重复新建。");
      }
    } catch (error) {
      setUncertain(true);
      setErr(error instanceof ActionDraftApiError
        ? error.message
        : "暂时无法核对结果。请恢复网络后点「核对结果」，不要重复提交。");
    } finally {
      requestPending.current = false;
      setChecking(false);
    }
  }

  const refreshVisible = useEffectEvent(() => {
    if (document.visibilityState === "visible") void readBack(false);
  });
  useEffect(() => {
    if (!isPending) return;
    const refresh = () => refreshVisible();
    const expiry = window.setTimeout(refresh, Math.max(0, Date.parse(card.expiresAt) - Date.now()) + 300);
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(expiry);
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isPending, card.expiresAt]);

  async function submit(action: "confirm" | "cancel") {
    if (locked || !isPending || requestPending.current) return;
    requestPending.current = true;
    setSubmitting(action);
    setErr("");
    try {
      let edits: ActionDraftEditable | undefined;
      if (action === "confirm" && (editing || deliveryEdit) && card.editable) {
        edits = {};
        if (deliveryEdit) edits.description = description.trim();
        else if (title.trim()) edits.title = title.trim();
        if (card.actionKind === "create_task") {
          edits.description = description.trim();
          edits.deadlineDate = deadlineDate.trim() || null;
        } else if (card.actionKind === "create_work") {
          edits.description = description.trim();
          edits.status = workStatus;
        }
      }
      const res = action === "confirm"
        ? await confirmActionDraft(card.draftId, edits, scope)
        : await cancelActionDraft(card.draftId, scope);
      if (res.card.actionKind !== card.actionKind) throw new Error("Unexpected draft");
      setEditing(false);
      onCardUpdate?.(res.card);
    } catch (e) {
      if (e instanceof ActionDraftApiError && [400, 401, 403, 415, 422].includes(e.status)) {
        setErr(e.message);
      } else {
        // A server commit may have succeeded. Only GET is retried.
        requestPending.current = false;
        await readBack(true);
      }
    } finally {
      requestPending.current = false;
      setSubmitting(null);
    }
  }

  return (
    <div className={s.draftWrap} id={"task-draft-" + card.draftId}>
      {card.fields.length > 0 && (
        <dl className={card.taskChat ? s.chatDraft : s.draftGrid}>
          {card.fields.map((field, idx) => (
            <div key={`${field.label}-${idx}`} className={s.draftRow}
              data-part={field.label.startsWith("任务 ") ? "title" : field.label === "README" ? "body" : undefined}
              data-wide={card.actionKind === "create_task" && (idx === 2 || field.label === "README" || field.label === "附件" || field.label.startsWith("时间"))}>
              <dt>{field.label}</dt>
              <dd className={s.num}>{card.taskChat && field.label === "README"
                ? <TaskMarkdown text={field.value} /> : field.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {isPending && (editing || deliveryEdit) && card.editable && (
        <div className={s.draftEditForm}>
          {!deliveryEdit && <label className={s.draftField}>
            <span>标题</span>
            <input
              type="text"
              aria-label="标题"
              maxLength={120}
              value={title}
              disabled={readOnly}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>}
          {card.actionKind === "create_task" && (
            <label className={s.draftField}>
              <span>截止日期</span>
              <input
                type="date"
                aria-label="截止日期"
                value={deadlineDate}
                disabled={readOnly}
                onChange={(e) => setDeadlineDate(e.target.value)}
              />
            </label>
          )}
          {card.actionKind === "create_work" && (
            <label className={s.draftField}>
              <span>状态</span>
              <select
                aria-label="状态"
                value={workStatus}
                disabled={readOnly}
                onChange={(e) =>
                  setWorkStatus(
                    e.target.value as "active" | "completed" | "paused",
                  )
                }
              >
                <option value="active">进行中</option>
                <option value="completed">已完成</option>
                <option value="paused">已暂停</option>
              </select>
            </label>
          )}
          <label className={s.draftField}>
            <span>{card.actionKind === "submit_result" ? "本次汇报" : card.actionKind === "return_result" ? "退回原因" : card.actionKind === "create_task" ? "任务要求" : "详细说明"}</span>
            <textarea
              aria-label="说明"
              rows={2}
              maxLength={20000}
              value={description}
              disabled={readOnly}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>
      )}

      {isPending && uncertain && (
        <div className={s.draftActions}>
          <button type="button" className={s.draftEditBtn} disabled={checking}
            onClick={() => void readBack(false)}>{checking ? "核对中…" : "核对结果"}</button>
        </div>
      )}
      {isPending && !uncertain && (
        <div className={s.draftActions}>
          {!card.taskChat?.incomplete && <button
            type="button"
            className={s.draftConfirmBtn}
            disabled={locked || (deliveryEdit && !description.trim()) || (editing && (!title.trim() || !description.trim()))}
            onClick={() => void submit("confirm")}
          >
            <Check />
            <span>{checking ? "核对中…" : submitting === "confirm" ? "执行中…" : card.taskChat ? "确认发布" : "确认执行"}</span>
          </button>}
          {card.taskChat && <button type="button" className={s.draftEditBtn} disabled={locked}
            onClick={() => task.edit(card.draftId)}><Pencil />修改任务</button>}
          {canEdit && !deliveryEdit && (
            <button
              type="button"
              className={s.draftEditBtn}
              disabled={locked}
              onClick={() => {
                if (editing) {
                  setTitle(card.editable?.title ?? "");
                  setDescription(card.editable?.description ?? "");
                  setDeadlineDate(card.editable?.deadlineDate ?? "");
                  setWorkStatus(card.editable?.status ?? "active");
                  setErr("");
                }
                setEditing(!editing);
              }}
            >
              <Pencil />
              <span>{editing ? "放弃修改" : "修改内容"}</span>
            </button>
          )}
          <button
            type="button"
            className={s.draftCancelBtn}
            disabled={locked}
            onClick={() => void submit("cancel")}
          >
            <X />
            <span>{submitting === "cancel" ? "取消中…" : "取消"}</span>
          </button>
        </div>
      )}

      {card.status === "confirmed" && (
        <div className={s.draftResult} role="status">
          <CheckCircle2 />
          <div className={s.draftResultText}>
            <strong>{card.result?.summary || "已确认并执行完成。"}</strong>
          </div>
          {card.result?.href && (
            <a className={s.draftResultLink} href={card.result.href}>
              {card.result.label || "查看详情"}
              <ArrowUpRight />
            </a>
          )}
        </div>
      )}

      {(card.status === "cancelled" || card.status === "expired") && (
        <div className={s.draftMuted} role="status">
          {card.status === "cancelled"
            ? "已取消该操作草稿，未对实验室数据做任何修改。"
            : "该操作草稿已超过 15 分钟有效期，请重新发起。"}
        </div>
      )}

      {isPending && err && (
        <p className={s.draftError} role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

function CardIcon({ card }: { card: AssistantCard }) {
  switch (card.kind) {
    case "connection": return <Plug />;
    case "schedule":
      return <CalendarDays />;
    case "availability":
      return <Clock3 />;
    case "delivery":
    case "tasks":
      return <ClipboardList />;
    case "groups":
      return <UsersRound />;
    case "notifications":
      return <Bell />;
    case "report":
      return <NotebookPen />;
    case "action_draft":
      if (card.actionKind === "create_task") return <ClipboardList />;
      if (card.actionKind === "create_work") return <NotebookPen />;
      if (card.actionKind === "mark_notifications_read") return <Bell />;
      return <ShieldCheck />;
  }
}

function ConnectionBody({ card }: {card: Extract<AssistantCard,{kind:"connection"}>}) {
  const [selected, choose] = useState(card.selected);
  const guide = card.options.find(o => o.name === selected) ?? card.options[0];
  const name = selectedClient(guide.name);
  const docs = guides[name].docs;
  return <div className={s.clientSteps}>
    <label>使用的客户端
      <select value={name} onChange={e => choose(selectedClient(e.target.value))}>
        {card.options.map(o => <option value={o.name} key={o.name}>{o.name === "DSH" ? "DeepSeek Harness（DSH）" : o.name}</option>)}
      </select>
    </label>
    <ol>
      <li><b>添加服务</b>{guide.setup}</li>
      <li><b>本人授权</b>{guide.auth}</li>
      <li><b>试用验证</b>{guide.verify}</li>
    </ol>
    <details key={name}><summary>连接不上怎么办？</summary>{guide.problem}</details>
    <div>
      <a href={"/ai-connect?client=" + encodeURIComponent(name)} target="_blank" rel="noopener noreferrer">打开 {name} 接入配置 <ArrowUpRight /></a>
      {docs && <a href={docs} target="_blank" rel="noopener noreferrer">官方说明 <ArrowUpRight /></a>}
    </div>
  </div>;
}

export function AssistantCardView({
  card,
  taskPrompt,
  followUps,
  sourceNote,
  href,
  label,
  disabled,
  onFollowUp,
  onCardUpdate,
}: {
  card: AssistantCard;
  taskPrompt?: string;
  followUps?: string[];
  sourceNote?: string;
  href?: string;
  label?: string;
  disabled?: boolean;
  onFollowUp?: (question: string) => void;
  onCardUpdate?: (nextCard: AssistantCard) => void;
}) {
  const effectiveCard = card;

  const isMutedDraft =
    effectiveCard.kind === "action_draft" &&
    (effectiveCard.status === "cancelled" || effectiveCard.status === "expired");

  const badgeTone =
    effectiveCard.kind === "action_draft"
      ? effectiveCard.status === "confirmed"
        ? s.badgeOk
        : isMutedDraft
          ? s.badgeMuted
          : s.badgeAccent
      : effectiveCard.kind === "notifications" && effectiveCard.unreadCount > 0
        ? s.badgeAlert
        : effectiveCard.kind === "availability" || effectiveCard.kind === "report"
          ? s.badgeOk
          : s.badgeAccent;

  const copyPayload =
    effectiveCard.kind === "report" && effectiveCard.markdown
      ? { text: effectiveCard.markdown, label: "复制周报" }
      : effectiveCard.kind === "availability" && effectiveCard.copyNotice
        ? { text: effectiveCard.copyNotice, label: "复制通知" }
        : null;

  const effectiveSourceNote = effectiveCard.kind !== "action_draft" ? sourceNote :
    effectiveCard.status === "pending"
      ? sourceNote || "需本人确认后才会执行写入，草稿 15 分钟内有效。"
      : undefined;

  return (
    <section
      className={isMutedDraft ? `${s.card} ${s.cardMuted}` : s.card}
      aria-label={effectiveCard.title}
    >
      <header className={s.cardHead}>
        <span className={s.cardIcon} aria-hidden="true">
          <CardIcon card={effectiveCard} />
        </span>
        <div className={s.cardHeading}>
          <h3>{effectiveCard.title}</h3>
          {effectiveCard.subtitle && <p>{effectiveCard.subtitle}</p>}
        </div>
        <div className={s.cardHeadRight}>
          {copyPayload && (
            <CopyButton text={copyPayload.text} label={copyPayload.label} />
          )}
          {effectiveCard.badge && (
            <span className={`${s.cardBadge} ${badgeTone} ${s.num}`}>
              {effectiveCard.badge}
            </span>
          )}
        </div>
      </header>

      <div className={s.cardBody}>
        {effectiveCard.kind === "connection" && <ConnectionBody card={effectiveCard} />}
        {effectiveCard.kind === "schedule" && <ScheduleBody card={effectiveCard} />}
        {effectiveCard.kind === "availability" && (
          <AvailabilityBody card={effectiveCard} />
        )}
        {effectiveCard.kind === "tasks" && <TasksBody card={effectiveCard} />}
        {effectiveCard.kind === "groups" && <GroupsBody card={effectiveCard} />}
        {effectiveCard.kind === "notifications" && (
          <NotificationsBody card={effectiveCard} />
        )}
        {effectiveCard.kind === "report" && <ReportBody card={effectiveCard} />}
        {effectiveCard.kind === "delivery" && (
          <dl className={s.draftGrid}>
            {effectiveCard.fields.map((field, i) => (
              <div className={s.draftRow} data-wide="true" key={i}>
                <dt>{field.label}</dt><dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {effectiveCard.kind === "action_draft" && !effectiveCard.taskChat?.replaced && (
          <ActionDraftBody
            key={effectiveCard.draftId}
            card={effectiveCard}
            disabled={disabled}
            onCardUpdate={onCardUpdate}
          />
        )}
      </div>

      {(taskPrompt || (followUps && followUps.length > 0 && onFollowUp)) &&
        (effectiveCard.kind !== "action_draft" || effectiveCard.status === "pending") && (
        <div className={s.followUps}>
          {taskPrompt ? <p className={s.taskPrompt} role="status">{taskPrompt}</p> : <span className={s.followLabel}>
            <Sparkles />
            继续追问
          </span>}
          {followUps && followUps.length > 0 && onFollowUp && <div className={s.followList}>
            {followUps.map((question) => (
              <button
                key={question}
                type="button"
                disabled={disabled}
                className={s.followBtn}
                onClick={() => onFollowUp(question)}
              >
                {question}
              </button>
            ))}
          </div>}
        </div>
      )}

      {(effectiveSourceNote || (href && label)) && (
        <footer className={s.cardFoot}>
          {effectiveSourceNote ? (
            <span className={s.sourceNote}>

              {effectiveSourceNote}
            </span>
          ) : (
            <span />
          )}
          {href && label && (
            <a className={s.cardLink} href={href}>
              {label}
              <ArrowUpRight />
            </a>
          )}
        </footer>
      )}
    </section>
  );
}
