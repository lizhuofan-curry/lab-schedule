/**
 * Structured replies, including member-confirmed operations.
 * Backward-compatible with the legacy `{ text, href?, label? }` reply contract.
 */

export type ScheduleCardCourse = {
  periodLabel: string;
  startPeriod: number;
  endPeriod: number;
  timeRange?: string;
  name: string;
  location?: string;
  teacher?: string;
};

export type ScheduleCardDay = {
  date: string;
  weekdayLabel?: string;
  week?: number;
  inSemester: boolean;
  emptyReason?: string;
  courses: ScheduleCardCourse[];
};

export type ScheduleCard = {
  kind: "schedule";
  title: string;
  subtitle?: string;
  badge?: string;
  days: ScheduleCardDay[];
};

export type CardMember = {
  name: string;
  isLeader: boolean;
};

export type AvailabilityCardSlot = {
  startTime: string;
  endTime: string;
  netMinutes: number;
  periodLabel?: string;
};

export type AvailabilityCardDay = {
  date: string;
  weekdayLabel?: string;
  inSemester: boolean;
  emptyReason?: string;
  slots: AvailabilityCardSlot[];
};

export type AvailabilityCard = {
  kind: "availability";
  title: string;
  subtitle?: string;
  groupName: string;
  badge: string;
  memberCount: number;
  members: CardMember[];
  windowLabel?: string;
  minMinutes?: number;
  days: AvailabilityCardDay[];
  copyNotice?: string;
};

export type TaskCardItem = {
  title: string;
  status: string;
  deadline?: string;
  urgent?: boolean;
  roleOrProgress?: string;
};

export type TasksCard = {
  kind: "tasks";
  title: string;
  subtitle?: string;
  badge: string;
  mode: "active" | "soon" | "completed";
  truncated?: boolean;
  items: TaskCardItem[];
};

export type GroupCardItem = {
  name: string;
  memberCount: number;
  members: CardMember[];
};

export type GroupsCard = {
  kind: "groups";
  title: string;
  subtitle?: string;
  badge: string;
  groups: GroupCardItem[];
};

export type NotificationCardItem = {
  title: string;
};

export type NotificationsCard = {
  kind: "notifications";
  title: string;
  subtitle?: string;
  badge: string;
  unreadCount: number;
  hasMore?: boolean;
  items: NotificationCardItem[];
};

export type ReportCardItem = {
  status: "active" | "paused" | "completed";
  statusLabel: string;
  title: string;
};

export type ReportCard = {
  kind: "report";
  title: string;
  subtitle?: string;
  periodLabel: string;
  badge: string;
  truncated?: boolean;
  items: ReportCardItem[];
  markdown: string;
};

export type ActionDraftKind =
  | "submit_result" | "approve_result" | "return_result"
  | "create_task"
  | "create_work"
  | "mark_notifications_read";

export type ActionDraftStatus =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "expired";

export type ActionDraftField = {
  label: string;
  value: string;
};

export type ActionDraftEditable = {
  fileIds?: string[];
  title?: string;
  description?: string;
  deadlineDate?: string | null;
  status?: "active" | "completed" | "paused";
};

export type ActionDraftResult = {
  summary: string;
  href?: string;
  label?: string;
  recordId?: number;
  affectedCount?: number;
};

export type ActionDraftCard = {
  kind: "action_draft";
  draftId: number;
  taskChat?: { previous?: number; incomplete: boolean; selected?: number; count?: number; replaced?: boolean };
  actionKind: ActionDraftKind;
  status: ActionDraftStatus;
  title: string;
  subtitle?: string;
  badge: string;
  expiresAt: string;
  fields: ActionDraftField[];
  editable?: ActionDraftEditable;
  result?: ActionDraftResult;
};

export type DeliveryCard = {
  kind: "delivery";
  title: string;
  subtitle: string;
  badge: string;
  fields: ActionDraftField[];
};
export type ConnectionCard = ReturnType<typeof import("./ai-connect-help.ts").connectionCard>;
export type AssistantCard =
  | ConnectionCard
  | DeliveryCard
  | ScheduleCard
  | AvailabilityCard
  | TasksCard
  | GroupsCard
  | NotificationsCard
  | ReportCard
  | ActionDraftCard;

export type AssistantReply = {
  text: string;
  href?: string;
  label?: string;
  lead?: string;
  card?: AssistantCard;
  followUps?: string[];
  sourceNote?: string;
};

export type AssistantCardKind = AssistantCard["kind"];

const VALID_CARD_KINDS = new Set<string>([
  "connection",
  "schedule",
  "availability",
  "tasks",
  "groups",
  "notifications",
  "report",
  "delivery",
  "action_draft",
]);

export function isAssistantCard(value: unknown): value is AssistantCard {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.kind !== "string" ||
    !VALID_CARD_KINDS.has(candidate.kind) ||
    typeof candidate.title !== "string"
  ) {
    return false;
  }
  switch (candidate.kind) {
    case "connection":
      return typeof candidate.selected === "string" && Array.isArray(candidate.options) &&
        candidate.options.length > 0 && candidate.options.every(o => o &&
          [o.name, o.setup, o.auth, o.verify, o.problem].every(v => typeof v === "string"));
    case "schedule":
      return Array.isArray(candidate.days);
    case "availability":
      return (
        typeof candidate.groupName === "string" &&
        typeof candidate.badge === "string" &&
        typeof candidate.memberCount === "number" &&
        Array.isArray(candidate.members) &&
        Array.isArray(candidate.days)
      );
    case "tasks":
      return (
        typeof candidate.badge === "string" &&
        Array.isArray(candidate.items)
      );
    case "groups":
      return (
        typeof candidate.badge === "string" &&
        Array.isArray(candidate.groups)
      );
    case "notifications":
      return (
        typeof candidate.badge === "string" &&
        typeof candidate.unreadCount === "number" &&
        Array.isArray(candidate.items)
      );
    case "report":
      return (
        typeof candidate.periodLabel === "string" &&
        typeof candidate.badge === "string" &&
        typeof candidate.markdown === "string" &&
        Array.isArray(candidate.items)
      );
    case "delivery":
      return Array.isArray(candidate.fields) && typeof candidate.badge === "string";
    case "action_draft":
      return (
        typeof candidate.draftId === "number" &&
        typeof candidate.actionKind === "string" &&
        typeof candidate.status === "string" &&
        typeof candidate.badge === "string" &&
        typeof candidate.expiresAt === "string" &&
        Array.isArray(candidate.fields)
      );
    default:
      return false;
  }
}
