import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  foreignKey,
  unique,
  serial,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

export const users = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  username: text("username").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (table) => [index("session_user_id_idx").on(table.userId)]);

export const accounts = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("account_user_id_idx").on(table.userId)]);

export const verifications = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("verification_identifier_idx").on(table.identifier)]);

export const students = pgTable("students", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  studentNo: text("student_no"),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("students_student_no_uidx").on(table.studentNo),
  uniqueIndex("students_user_id_uidx").on(table.userId).where(sql`${table.userId} is not null`),
  check("students_student_no_not_blank", sql`${table.studentNo} is null or length(trim(${table.studentNo})) > 0`),
  check("students_name_not_blank", sql`length(trim(${table.name})) > 0`),
]);

export const groups = pgTable("groups", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  createdByStudentId: bigint("created_by_student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("groups_name_uidx").on(table.name),
  index("groups_created_by_student_id_idx").on(table.createdByStudentId),
  check("groups_name_not_blank", sql`length(trim(${table.name})) > 0`),
  check("groups_name_length_valid", sql`char_length(${table.name}) <= 40`),
]);

export const groupMembers = pgTable("group_members", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  groupId: bigint("group_id", { mode: "number" }).notNull().references(() => groups.id, { onDelete: "cascade" }),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  role: text("role").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("group_members_group_student_uidx").on(table.groupId, table.studentId),
  uniqueIndex("group_members_one_leader_uidx").on(table.groupId).where(sql`${table.role} = 'leader'`),
  index("group_members_group_id_idx").on(table.groupId),
  index("group_members_student_id_idx").on(table.studentId),
  check("group_members_role_valid", sql`${table.role} in ('leader', 'member')`),
]);

export const semesters = pgTable("semesters", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  weekCount: smallint("week_count").notNull(),
  isCurrent: boolean("is_current").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("semesters_name_uidx").on(table.name),
  uniqueIndex("semesters_current_uidx").on(table.isCurrent).where(sql`${table.isCurrent} = true`),
  check("semesters_dates_valid", sql`${table.startDate} <= ${table.endDate}`),
  check("semesters_week_count_valid", sql`${table.weekCount} between 1 and 30`),
]);

export const periods = pgTable("periods", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  semesterId: bigint("semester_id", { mode: "number" }).notNull().references(() => semesters.id, { onDelete: "restrict" }),
  periodNo: smallint("period_no").notNull(),
  name: text("name").notNull(),
  startTime: time("start_time").notNull(),
  endTime: time("end_time").notNull(),
}, (table) => [
  uniqueIndex("periods_semester_no_uidx").on(table.semesterId, table.periodNo),
  index("periods_semester_id_idx").on(table.semesterId),
  check("periods_no_valid", sql`${table.periodNo} between 1 and 20`),
  check("periods_time_valid", sql`${table.startTime} < ${table.endTime}`),
]);

export const courses = pgTable("courses", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  semesterId: bigint("semester_id", { mode: "number" }).notNull().references(() => semesters.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  teacher: text("teacher"),
  location: text("location"),
  weekday: smallint("weekday").notNull(),
  startPeriod: smallint("start_period").notNull(),
  endPeriod: smallint("end_period").notNull(),
  weeks: smallint("weeks").array().notNull(),
  note: text("note"),
  color: text("color").default("#dce8e3").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("courses_student_semester_idx").on(table.studentId, table.semesterId),
  index("courses_semester_weekday_idx").on(table.semesterId, table.weekday),
  index("courses_student_id_idx").on(table.studentId),
  index("courses_semester_id_idx").on(table.semesterId),
  index("courses_weeks_gin_idx").using("gin", table.weeks),
  check("courses_name_not_blank", sql`length(trim(${table.name})) > 0`),
  check("courses_weekday_valid", sql`${table.weekday} between 1 and 7`),
  check("courses_period_range_valid", sql`${table.startPeriod} >= 1 and ${table.startPeriod} <= ${table.endPeriod}`),
  check("courses_weeks_not_empty", sql`cardinality(${table.weeks}) > 0`),
]);

export const auditLogs = pgTable("audit_logs", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  before: text("before_json"),
  after: text("after_json"),
  ipHash: text("ip_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("audit_actor_created_idx").on(table.actorUserId, table.createdAt),
  index("audit_entity_idx").on(table.entityType, table.entityId),
]);

export const scheduleVersions = pgTable("schedule_versions", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  semesterId: bigint("semester_id", { mode: "number" }).notNull().references(() => semesters.id, { onDelete: "restrict" }),
  versionNo: integer("version_no").notNull(),
  source: text("source").notNull(),
  fileName: text("file_name"),
  courseCount: integer("course_count").notNull(),
  createdByUserId: text("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("schedule_versions_student_semester_version_uidx").on(table.studentId, table.semesterId, table.versionNo),
  index("schedule_versions_student_semester_created_idx").on(table.studentId, table.semesterId, table.createdAt),
  index("schedule_versions_student_id_idx").on(table.studentId),
  index("schedule_versions_semester_id_idx").on(table.semesterId),
  index("schedule_versions_created_by_user_id_idx").on(table.createdByUserId),
  check("schedule_versions_version_positive", sql`${table.versionNo} > 0`),
  check("schedule_versions_source_valid", sql`${table.source} in ('csv', 'xlsx', 'henu', 'text', 'image')`),
  check("schedule_versions_course_count_valid", sql`${table.courseCount} >= 0`),
]);

export const courseSnapshots = pgTable("course_snapshots", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  scheduleVersionId: bigint("schedule_version_id", { mode: "number" }).notNull().references(() => scheduleVersions.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  teacher: text("teacher"),
  location: text("location"),
  weekday: smallint("weekday").notNull(),
  startPeriod: smallint("start_period").notNull(),
  endPeriod: smallint("end_period").notNull(),
  weeks: smallint("weeks").array().notNull(),
  note: text("note"),
  color: text("color").default("#dce8e3").notNull(),
}, (table) => [
  index("course_snapshots_schedule_version_id_idx").on(table.scheduleVersionId),
  index("course_snapshots_schedule_version_weekday_idx").on(table.scheduleVersionId, table.weekday),
  check("course_snapshots_name_not_blank", sql`length(trim(${table.name})) > 0`),
  check("course_snapshots_weekday_valid", sql`${table.weekday} between 1 and 7`),
  check("course_snapshots_period_range_valid", sql`${table.startPeriod} >= 1 and ${table.startPeriod} <= ${table.endPeriod}`),
  check("course_snapshots_weeks_not_empty", sql`cardinality(${table.weeks}) > 0`),
]);

export const collabTasks = pgTable(
  "collab_tasks",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    publisherId: bigint("publisher_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    kind: text("kind").$type<"announcement" | "assigned">().notNull(),
    delivery: text("delivery").$type<"shared" | "individual">().notNull(),
    status: text("status")
      .$type<"active" | "completed" | "cancelled">()
      .default("active")
      .notNull(),
    currentRound: integer("current_round").default(1).notNull(),
    revision: integer("revision").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("tasks_publisher_idx").on(t.publisherId),
    index("tasks_status_updated_idx").on(t.status, t.updatedAt),
    check("tasks_kind_check", sql`${t.kind} in ('announcement','assigned')`),
    check(
      "tasks_delivery_check",
      sql`${t.delivery} in ('shared','individual')`,
    ),
    check(
      "tasks_status_check",
      sql`${t.status} in ('active','completed','cancelled')`,
    ),
    check(
      "tasks_round_revision_positive",
      sql`${t.currentRound} > 0 and ${t.revision} > 0`,
    ),
  ],
);
export const taskRounds = pgTable(
  "task_rounds",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    taskId: bigint("task_id", { mode: "number" })
      .notNull()
      .references(() => collabTasks.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    kind: text("kind").$type<"announcement" | "assigned">(),
    delivery: text("delivery").$type<"shared" | "individual">(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    personalAssignments: jsonb("personal_assignments")
      .$type<{ studentId: number; description: string }[]>()
      .default([])
      .notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    deadline: timestamp("deadline", { withTimezone: true }),
    capacity: integer("capacity"),
    claimsOpen: boolean("claims_open").default(false).notNull(),
    directIds: jsonb("direct_ids").$type<number[]>().default([]).notNull(),
    groupIds: jsonb("group_ids").$type<number[]>().default([]).notNull(),
    groupNames: jsonb("group_names")
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
    fileIds: jsonb("file_ids").$type<string[]>().default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    outcome: text("outcome"),
  },
  (t) => [
    uniqueIndex("round_task_number_uidx").on(t.taskId, t.number),
    check(
      "round_values_check",
      sql`${t.number} > 0 and (${t.capacity} is null or ${t.capacity} > 0) and length(trim(${t.title})) > 0 and length(trim(${t.description})) > 0`,
    ),
    check(
      "round_outcome_check",
      sql`${t.outcome} is null or ${t.outcome} in ('completed','cancelled','superseded')`,
    ),
    check("task_round_start_before_deadline", sql`${t.deadline} is null or ${t.startsAt} is null or ${t.startsAt} < ${t.deadline}`),
    check("round_kind_check", sql`${t.kind} in ('announcement','assigned')`),
    check("round_delivery_check", sql`${t.delivery} in ('shared','individual')`),
    check("round_personal_assignments_array", sql`jsonb_typeof(${t.personalAssignments}) = 'array'`),
  ],
);
export const taskParticipants = pgTable(
  "task_participants",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    roundId: bigint("round_id", { mode: "number" })
      .notNull()
      .references(() => taskRounds.id, { onDelete: "cascade" }),
    studentId: bigint("student_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    active: boolean("active").default(true).notNull(),
    generation: integer("generation").default(1).notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("participant_round_student_uidx").on(t.roundId, t.studentId),
    index("participant_student_idx").on(t.studentId),
    check("participant_generation_positive", sql`${t.generation} > 0`),
  ],
);
export const taskSubmissions = pgTable(
  "task_submissions",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    roundId: bigint("round_id", { mode: "number" })
      .notNull()
      .references(() => taskRounds.id, { onDelete: "cascade" }),
    subjectKey: text("subject_key").notNull(),
    version: integer("version").notNull(),
    requestKey: text("request_key").notNull(),
    authorId: bigint("author_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    links: jsonb("links").$type<string[]>().default([]).notNull(),
    fileIds: jsonb("file_ids").$type<string[]>().default([]).notNull(),
    status: text("status")
      .$type<"pending" | "returned" | "approved">()
      .default("pending")
      .notNull(),
    feedback: text("feedback"),
    reviewerId: bigint("reviewer_id", { mode: "number" }).references(
      () => students.id,
      { onDelete: "restrict" },
    ),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("submission_round_subject_version_uidx").on(
      t.roundId,
      t.subjectKey,
      t.version,
    ),
    uniqueIndex("submission_request_uidx").on(
      t.roundId,
      t.authorId,
      t.requestKey,
    ),
    index("submission_author_idx").on(t.authorId),
    index("submission_reviewer_idx").on(t.reviewerId),
    check("submission_version_positive", sql`${t.version} > 0`),
    check(
      "submission_status_check",
      sql`${t.status} in ('pending','returned','approved')`,
    ),
  ],
);
export const taskEvents = pgTable(
  "task_events",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    taskId: bigint("task_id", { mode: "number" })
      .notNull()
      .references(() => collabTasks.id, { onDelete: "cascade" }),
    roundId: bigint("round_id", { mode: "number" })
      .notNull()
      .references(() => taskRounds.id, { onDelete: "cascade" }),
    actorId: bigint("actor_id", { mode: "number" }).references(
      () => students.id,
      { onDelete: "restrict" },
    ),
    action: text("action").notNull(),
    detail: jsonb("detail")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("event_task_created_idx").on(t.taskId, t.createdAt),
    index("event_round_idx").on(t.roundId),
    index("event_actor_idx").on(t.actorId),
  ],
);
export const taskFiles = pgTable(
  "task_files",
  {
    id: text("id").primaryKey(),
    creatorId: bigint("creator_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    taskId: bigint("task_id", { mode: "number" }).references(
      () => collabTasks.id,
      { onDelete: "restrict" },
    ),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    deletingAt: timestamp("deleting_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("file_creator_idx").on(t.creatorId),
    index("file_task_idx").on(t.taskId),
    index("file_unbound_creator_created_idx").on(t.creatorId, t.createdAt.desc(), t.id).where(sql`${t.taskId} is null`),
    check("file_delete_unbound_check", sql`${t.deletingAt} is null or ${t.taskId} is null`),
    check("file_size_check", sql`${t.size} > 0 and ${t.size} <= 10485760`),
  ],
);
export const taskNotifications = pgTable(
  "task_notifications",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    recipientId: bigint("recipient_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    taskId: bigint("task_id", { mode: "number" })
      .notNull()
      .references(() => collabTasks.id, { onDelete: "cascade" }),
    roundId: bigint("round_id", { mode: "number" })
      .notNull()
      .references(() => taskRounds.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    assignment: boolean("assignment").default(false).notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("notification_recipient_created_idx").on(t.recipientId, t.createdAt),
    index("notification_unread_idx")
      .on(t.recipientId)
      .where(sql`${t.readAt} is null`),
    index("notification_task_idx").on(t.taskId),
    index("notification_round_idx").on(t.roundId),
  ],
);

export const memberWorkRecords = pgTable("member_work_records", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  status: text("status").$type<"active" | "completed" | "paused">().default("active").notNull(),
  revision: integer("revision").default(1).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true, precision: 3 }),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).defaultNow().notNull(),
}, (t) => [
  index("work_student_updated_idx").on(t.studentId, t.updatedAt.desc(), t.id.desc()),
  index("work_student_completed_idx").on(t.studentId, t.completedAt),
  check("work_content_check", sql`char_length(trim(${t.title})) between 1 and 120 and char_length(trim(${t.description})) between 1 and 20000`),
  check("work_status_check", sql`${t.status} in ('active','completed','paused') and ((${t.status} = 'completed') = (${t.completedAt} is not null))`),
  check("work_revision_positive", sql`${t.revision} > 0`),
]);

export const graphAnalysisState = pgTable("graph_analysis_state", {
  id: integer("id").primaryKey(),
  inputVersion: text("input_version").notNull(),
  status: text("status").$type<"pending" | "running" | "ready" | "failed">().notNull(),
  model: text("model").notNull(),
  themes: jsonb("themes").$type<{ label: string; sourceIds: string[] }[]>().default([]).notNull(),
  relations: jsonb("relations").$type<import("@/lib/graph-schema").GraphRelation[]>().default([]).notNull(),
  analyzedAt: timestamp("analyzed_at", { withTimezone: true }),
  attempts: integer("attempts").default(0).notNull(),
  retryAt: timestamp("retry_at", { withTimezone: true }).notNull(),
  leaseToken: text("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  calls: bigint("calls", { mode: "number" }).default(0).notNull(),
  inputTokens: bigint("input_tokens", { mode: "number" }).default(0).notNull(),
  outputTokens: bigint("output_tokens", { mode: "number" }).default(0).notNull(),
}, (t) => [
  check("graph_state_singleton", sql`${t.id} = 1`),
  check("graph_state_values", sql`${t.status} in ('pending','running','ready','failed') and ${t.attempts} >= 0 and ${t.calls} >= 0 and ${t.inputTokens} >= 0 and ${t.outputTokens} >= 0`),
  check("graph_state_version", sql`${t.inputVersion} ~ '^[0-9a-f]{64}$'`),
]);

export const graphRelationFeedback = pgTable("graph_relation_feedback", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "restrict" }),
  edgeId: text("edge_id").notNull(),
  inputVersion: text("input_version").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex("graph_feedback_member_edge_version_uidx").on(t.studentId, t.edgeId, t.inputVersion),
  index("graph_feedback_created_idx").on(t.createdAt),
  check("graph_feedback_version", sql`${t.inputVersion} ~ '^[a-f0-9]{64}$'`),
  check("graph_feedback_reason", sql`length(trim(${t.reason})) between 1 and 1000`),
]);

export const studentRelations = relations(students, ({ one, many }) => ({
  user: one(users, { fields: [students.userId], references: [users.id] }),
  courses: many(courses),
  workRecords: many(memberWorkRecords),
  scheduleVersions: many(scheduleVersions),
  groupMemberships: many(groupMembers),
  createdGroups: many(groups),
}));

export const groupRelations = relations(groups, ({ one, many }) => ({
  createdBy: one(students, { fields: [groups.createdByStudentId], references: [students.id] }),
  members: many(groupMembers),
}));

export const groupMemberRelations = relations(groupMembers, ({ one }) => ({
  group: one(groups, { fields: [groupMembers.groupId], references: [groups.id] }),
  student: one(students, { fields: [groupMembers.studentId], references: [students.id] }),
}));

export const courseRelations = relations(courses, ({ one }) => ({
  student: one(students, { fields: [courses.studentId], references: [students.id] }),
  semester: one(semesters, { fields: [courses.semesterId], references: [semesters.id] }),
}));

export const semesterRelations = relations(semesters, ({ many }) => ({ periods: many(periods), courses: many(courses), scheduleVersions: many(scheduleVersions) }));

export const periodRelations = relations(periods, ({ one }) => ({ semester: one(semesters, { fields: [periods.semesterId], references: [semesters.id] }) }));

export const scheduleVersionRelations = relations(scheduleVersions, ({ one, many }) => ({
  student: one(students, { fields: [scheduleVersions.studentId], references: [students.id] }),
  semester: one(semesters, { fields: [scheduleVersions.semesterId], references: [semesters.id] }),
  createdBy: one(users, { fields: [scheduleVersions.createdByUserId], references: [users.id] }),
  snapshots: many(courseSnapshots),
}));

export const courseSnapshotRelations = relations(courseSnapshots, ({ one }) => ({
  version: one(scheduleVersions, { fields: [courseSnapshots.scheduleVersionId], references: [scheduleVersions.id] }),
}));

export const wechatBindings = pgTable("wechat_bindings", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  identity: text("identity").unique().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const wechatSessions = pgTable("wechat_sessions", {
  sessionId: text("session_id").primaryKey().references(() => sessions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (table) => [index("wechat_sessions_user_idx").on(table.userId)]);

// One outstanding, expiring opt-in per binding and reminder type.
export const wechatReminders = pgTable("wechat_reminders", {
  id: bigint("id", { mode:"number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: text("user_id").notNull().references(()=>wechatBindings.userId,{ onDelete:"cascade" }),
  kind: text("kind").notNull(),
  template: text("template").notNull(),
  recipient: text("recipient").notNull(),
  createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
}, t=>[uniqueIndex("wechat_reminders_user_kind").on(t.userId,t.kind)]);

export const mcpOperations = pgTable("mcp_operations", {
  id: text("id").primaryKey(),
  ownerId: bigint("owner_id", {mode:"number"}).notNull().references(() => students.id, {onDelete:"cascade"}),
  sourceSession: text("source_session").notNull().references(() => sessions.id, {onDelete:"cascade"}),
  action: text("action").notNull(),
  requestHash: text("request_hash").notNull(),
  previewHash: text("preview_hash").notNull(),
  payload: jsonb("payload"),
  result: jsonb("result"),
  expiresAt: timestamp("expires_at", {withTimezone:true}).notNull(),
  createdAt: timestamp("created_at", {withTimezone:true}).defaultNow().notNull(),
}, (t) => [
  index("mcp_owner_idx").on(t.ownerId),
  index("mcp_source_idx").on(t.sourceSession),
  index("mcp_expiry_idx").on(t.expiresAt),
  check("mcp_state_check",sql`(${t.payload} IS NULL) <> (${t.result} IS NULL)`),
]);

export type AssistantMessageMeta = {
  href?: string;
  label?: string;
  lead?: string;
  card?: import("@/lib/assistant-card-types").AssistantCard;
  followUps?: string[];
  sourceNote?: string;
};

export const assistantConversations = pgTable(
  "assistant_conversations",
  {
    id: serial("id").primaryKey(),
    studentId: bigint("student_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 80 }).notNull(),
    pinned: boolean("pinned").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("assistant_conv_student_pin_updated_idx").on(
      t.studentId,
      t.pinned,
      t.updatedAt,
    ),
    check(
      "assistant_conv_title_not_blank",
      sql`char_length(trim(${t.title})) between 1 and 80`,
    ),
  ],
);

export const assistantMessages = pgTable(
  "assistant_messages",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversation_id")
      .notNull()
      .references(() => assistantConversations.id, { onDelete: "cascade" }),
    studentId: bigint("student_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    model: boolean("model").default(false).notNull(),
    replyText: text("reply_text").notNull(),
    replyMeta: jsonb("reply_meta").$type<AssistantMessageMeta | null>(),
    status: varchar("status", { length: 16 }).default("ok").notNull(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("assistant_msg_conv_created_idx").on(
      t.conversationId,
      t.createdAt,
      t.id,
    ),
    index("assistant_msg_student_idx").on(t.studentId),
    check(
      "assistant_msg_status_check",
      sql`${t.status} in ('pending', 'ok', 'failed')`,
    ),
  ],
);

export const assistantDailyUsage = pgTable(
  "assistant_daily_usage",
  {
    studentId: bigint("student_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    usageDate: date("usage_date", { mode: "string" }).notNull(),
    modelCalls: integer("model_calls").default(0).notNull(),
    totalTokens: integer("total_tokens").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.studentId, t.usageDate] }),
    check(
      "assistant_usage_nonneg_check",
      sql`${t.modelCalls} >= 0 and ${t.totalTokens} >= 0`,
    ),
  ],
);

export const assistantActionDrafts = pgTable(
  "assistant_action_drafts",
  {
    id: serial("id").primaryKey(),
    studentId: bigint("student_id", { mode: "number" })
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 32 })
      .$type<"create_task" | "create_work" | "mark_notifications_read" | "submit_result" | "approve_result" | "return_result">()
      .notNull(),
    status: varchar("status", { length: 16 })
      .$type<"pending" | "confirmed" | "cancelled" | "expired">()
      .default("pending")
      .notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull(),
    resultMeta: jsonb("result_meta").$type<Record<string, unknown> | null>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("assistant_draft_student_status_idx").on(
      t.studentId,
      t.status,
      t.createdAt,
    ),
    index("assistant_draft_expires_idx").on(t.expiresAt),
    check(
      "assistant_draft_kind_check",
      sql`${t.kind} in ('create_task', 'create_work', 'mark_notifications_read', 'submit_result', 'approve_result', 'return_result')`,
    ),
    check(
      "assistant_draft_status_check",
      sql`${t.status} in ('pending', 'confirmed', 'cancelled', 'expired')`,
    ),
  ],
);

// Only completed provider attempts. No conversation link, prompt, answer or raw upstream error.
export const assistantModelCalls = pgTable(
  "assistant_model_calls",
  {
    id: serial("id").primaryKey(),
    studentId: bigint("student_id", { mode: "number" }).notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    usageDate: date("usage_date", { mode: "string" }).notNull(),
    model: varchar("model", { length: 128 }).notNull(),
    purpose: varchar("purpose", { length: 16 }).notNull(),
    detail: boolean("detail").notNull(),
    outcome: varchar("outcome", { length: 20 }).notNull(),
    httpStatus: smallint("http_status"),
    durationMs: integer("duration_ms").notNull(),
    totalTokens: integer("total_tokens"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    cachedTokens: integer("cached_tokens"),
  },
  (t) => [
    index("assistant_calls_student_time_idx").on(t.studentId, t.startedAt),
    index("assistant_calls_date_idx").on(t.usageDate, t.id),
    check("assistant_calls_kind", sql`${t.purpose} in ('chat','selector')`),
    check("assistant_calls_result", sql`${t.outcome} in ('ok','fallback','cancelled','timeout','rate_limit','unavailable','truncated','length','error')`),
    check("assistant_calls_values", sql`${t.durationMs} >= 0 and ${t.totalTokens} >= 0 and ${t.httpStatus} between 100 and 599`),
    check("assistant_calls_breakdown", sql`(
      (${t.promptTokens} is null and ${t.completionTokens} is null and ${t.cachedTokens} is null)
      or (${t.totalTokens} is not null and ${t.promptTokens} is not null and ${t.completionTokens} is not null
        and ${t.promptTokens} >= 0 and ${t.completionTokens} >= 0
        and ${t.promptTokens}::bigint + ${t.completionTokens} = ${t.totalTokens}
        and (${t.cachedTokens} is null or ${t.cachedTokens} between 0 and ${t.promptTokens}))
    )`),
  ],
);

// No row means private. Deleting a group must never broaden access to the lab.
export const knowledgeShares = pgTable("knowledge_shares", {
  fileId:text("file_id").primaryKey().references(()=>taskFiles.id,{onDelete:"cascade"}),
  audience:text("audience").notNull(),
  groupId:bigint("group_id",{mode:"number"}).references(()=>groups.id,{onDelete:"cascade"}),
},t=>[
  index("knowledge_shares_group").on(t.groupId),
  check("knowledge_audience",sql`(${t.audience} = 'lab' AND ${t.groupId} IS NULL) OR (${t.audience} = 'group' AND ${t.groupId} IS NOT NULL)`),
]);

// Organization belongs to the viewer. A label never conveys access to a file.
export const knowledgeLabels = pgTable("knowledge_labels", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["folder", "tag"] }).notNull(),
  name: text("name").notNull(),
}, t => [
  unique("knowledge_labels_owner").on(t.studentId, t.kind, t.id),
  uniqueIndex("knowledge_labels_name").on(t.studentId, t.kind, sql`lower(${t.name})`),
  check("knowledge_labels_kind_check", sql`${t.kind} in ('folder','tag')`),
  check("knowledge_labels_name_check", sql`${t.name} = btrim(${t.name}) and char_length(${t.name}) between 1 and 32`),
]);

export const knowledgeFileLabels = pgTable("knowledge_file_labels", {
  studentId: bigint("student_id", { mode: "number" }).notNull(),
  kind: text("kind", { enum: ["folder", "tag"] }).notNull(),
  labelId: bigint("label_id", { mode: "number" }).notNull(),
  fileId: text("file_id").notNull().references(() => taskFiles.id, { onDelete: "cascade" }),
}, t => [
  primaryKey({ columns: [t.studentId, t.kind, t.labelId, t.fileId] }),
  foreignKey({ name: "knowledge_label_owner_fk", columns: [t.studentId, t.kind, t.labelId],
    foreignColumns: [knowledgeLabels.studentId, knowledgeLabels.kind, knowledgeLabels.id] }).onDelete("cascade"),
  index("knowledge_labels_file").on(t.fileId, t.studentId),
  uniqueIndex("knowledge_one_folder").on(t.studentId, t.fileId).where(sql`${t.kind} = 'folder'`),
]);

export const knowledgeFavorites = pgTable("knowledge_favorites", {
  studentId: bigint("student_id", { mode: "number" }).notNull().references(() => students.id, { onDelete: "cascade" }),
  fileId: text("file_id").notNull().references(() => taskFiles.id, { onDelete: "cascade" }),
}, t => [
  primaryKey({ columns: [t.studentId, t.fileId] }),
  index("knowledge_favorites_file").on(t.fileId),
]);

// The first file UUID is a series key, never an authorization token.
// Keep a vacant sequence number on deletion to avoid reusing a published version.
export const knowledgeVersions = pgTable("knowledge_versions", {
  seriesId: text("series_id").notNull(),
  version: integer("version").notNull(),
  fileId: text("file_id").unique().references(() => taskFiles.id, {onDelete:"set null"}),
}, t=>[
  primaryKey({columns:[t.seriesId,t.version]}),
  check("knowledge_versions_version_check",sql`${t.version} > 0`),
]);
