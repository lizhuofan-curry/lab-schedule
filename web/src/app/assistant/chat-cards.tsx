"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock3,
  Copy,
  Crown,
  MapPin,
  NotebookPen,
  Sparkles,
  User,
  UsersRound,
} from "lucide-react";
import type {
  AssistantCard,
  AvailabilityCard,
  CardMember,
  GroupsCard,
  NotificationsCard,
  ReportCard,
  ScheduleCard,
  TasksCard,
} from "@/lib/assistant-card-types";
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

function CardIcon({ kind }: { kind: AssistantCard["kind"] }) {
  switch (kind) {
    case "schedule":
      return <CalendarDays />;
    case "availability":
      return <Clock3 />;
    case "tasks":
      return <ClipboardList />;
    case "groups":
      return <UsersRound />;
    case "notifications":
      return <Bell />;
    case "report":
      return <NotebookPen />;
  }
}

export function AssistantCardView({
  card,
  followUps,
  sourceNote,
  href,
  label,
  disabled,
  onFollowUp,
}: {
  card: AssistantCard;
  followUps?: string[];
  sourceNote?: string;
  href?: string;
  label?: string;
  disabled?: boolean;
  onFollowUp?: (question: string) => void;
}) {
  const badgeTone =
    card.kind === "notifications" && card.unreadCount > 0
      ? s.badgeAlert
      : card.kind === "availability" || card.kind === "report"
        ? s.badgeOk
        : s.badgeAccent;

  const copyPayload =
    card.kind === "report" && card.markdown
      ? { text: card.markdown, label: "复制周报" }
      : card.kind === "availability" && card.copyNotice
        ? { text: card.copyNotice, label: "复制通知" }
        : null;

  return (
    <section className={s.card} aria-label={card.title}>
      <header className={s.cardHead}>
        <span className={s.cardIcon} aria-hidden="true">
          <CardIcon kind={card.kind} />
        </span>
        <div className={s.cardHeading}>
          <h3>{card.title}</h3>
          {card.subtitle && <p>{card.subtitle}</p>}
        </div>
        <div className={s.cardHeadRight}>
          {copyPayload && (
            <CopyButton text={copyPayload.text} label={copyPayload.label} />
          )}
          {card.badge && (
            <span className={`${s.cardBadge} ${badgeTone} ${s.num}`}>
              {card.badge}
            </span>
          )}
        </div>
      </header>

      <div className={s.cardBody}>
        {card.kind === "schedule" && <ScheduleBody card={card} />}
        {card.kind === "availability" && <AvailabilityBody card={card} />}
        {card.kind === "tasks" && <TasksBody card={card} />}
        {card.kind === "groups" && <GroupsBody card={card} />}
        {card.kind === "notifications" && <NotificationsBody card={card} />}
        {card.kind === "report" && <ReportBody card={card} />}
      </div>

      {followUps && followUps.length > 0 && onFollowUp && (
        <div className={s.followUps}>
          <span className={s.followLabel}>
            <Sparkles />
            继续追问
          </span>
          <div className={s.followList}>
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
          </div>
        </div>
      )}

      {(sourceNote || (href && label)) && (
        <footer className={s.cardFoot}>
          {sourceNote ? (
            <span className={s.sourceNote}>
              <code>&gt;_</code>
              {sourceNote}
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
