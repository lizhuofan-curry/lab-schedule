import type { ActionDraftCard, AssistantCard, AssistantReply } from "./assistant-card-types";
import { actionCardFromRow, parseDraftId } from "./assistant-actions.ts";
import { applyReceipt } from "./assistant-receipt.ts";

export const DAILY_CALLS_LIMIT = 60;
export const DAILY_TOKENS_LIMIT = 120000;
export const DEFAULT_GLOBAL_DAILY_CALLS = 300;
export const DEFAULT_GLOBAL_DAILY_TOKENS = 600000;
export const MAX_CONVERSATIONS = 50;
export const MAX_TURNS_PER_CONVERSATION = 40;

export type GlobalDailyLimits = {
  callsLimit: number;
  tokensLimit: number;
};

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^[1-9]\d{0,9}$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function globalDailyLimits(
  env: Record<string, string | undefined> = process.env,
): GlobalDailyLimits {
  return {
    callsLimit: parsePositiveInt(
      env.ASSISTANT_GLOBAL_DAILY_CALLS,
      DEFAULT_GLOBAL_DAILY_CALLS,
    ),
    tokensLimit: parsePositiveInt(
      env.ASSISTANT_GLOBAL_DAILY_TOKENS,
      DEFAULT_GLOBAL_DAILY_TOKENS,
    ),
  };
}

export function isGlobalQuotaExhausted(
  usage: { calls: number; tokens: number },
  limits: GlobalDailyLimits = globalDailyLimits(),
): boolean {
  return usage.calls >= limits.callsLimit || usage.tokens >= limits.tokensLimit;
}

export type AssistantUsage = {
  calls: number;
  callsLimit: number;
  tokens: number;
  tokensLimit: number;
};

export type ConversationSummary = {
  id: number;
  title: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export type StoredReplyMeta = {
  href?: string;
  label?: string;
  lead?: string;
  card?: AssistantCard;
  followUps?: string[];
  sourceNote?: string;
};

export type StoredTurn = {
  id: number;
  q: string;
  model: boolean;
  reply: AssistantReply;
  status: "ok" | "failed" | "pending";
  error?: string;
  createdAt: string;
};

export function shanghaiUsageDate(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

export function formatUsage(calls: number, tokens: number): AssistantUsage {
  return {
    calls: Math.max(0, Math.trunc(calls)),
    callsLimit: DAILY_CALLS_LIMIT,
    tokens: Math.max(0, Math.trunc(tokens)),
    tokensLimit: DAILY_TOKENS_LIMIT,
  };
}

export function isUsageExhausted(usage: { calls: number; tokens: number }) {
  return usage.calls >= DAILY_CALLS_LIMIT || usage.tokens >= DAILY_TOKENS_LIMIT;
}

export function deriveConversationTitle(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim();
  if (!cleaned) return "新对话";
  const chars = Array.from(cleaned);
  return chars.slice(0, 24).join("");
}

export function parseConversationId(raw: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) return null;
  return num;
}

export function isSameOriginRequest(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): { ok: true } | { ok: false; status: 403 | 503; error: string } {
  const origin = req.headers.get("origin");
  let trusted: string;
  try {
    trusted = new URL(env.BETTER_AUTH_URL || req.url).origin;
  } catch {
    return { ok: false, status: 503, error: "站点地址未配置，请联系维护者。" };
  }
  if (origin !== trusted) {
    return { ok: false, status: 403, error: "请从本站打开助手后重试。" };
  }
  return { ok: true };
}

export function validateBrowserFetchContext(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): { ok: true } | { ok: false; status: 403 | 503; error: string } {
  const originCheck = isSameOriginRequest(req, env);
  if (!originCheck.ok) return originCheck;

  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin") {
    return {
      ok: false,
      status: 403,
      error: "仅允许从本站页面直接访问助手。",
    };
  }

  const fetchMode = req.headers.get("sec-fetch-mode")?.trim().toLowerCase();
  if (fetchMode && fetchMode !== "cors" && fetchMode !== "same-origin") {
    return {
      ok: false,
      status: 403,
      error: "仅允许从本站页面直接访问助手。",
    };
  }

  return { ok: true };
}

export function extractReplyMeta(reply: AssistantReply): StoredReplyMeta | null {
  const meta: StoredReplyMeta = {};
  if (typeof reply.href === "string" && reply.href) meta.href = reply.href;
  if (typeof reply.label === "string" && reply.label) meta.label = reply.label;
  if (typeof reply.lead === "string" && reply.lead) meta.lead = reply.lead;
  if (reply.card) meta.card = reply.card;
  if (Array.isArray(reply.followUps) && reply.followUps.length > 0) {
    meta.followUps = reply.followUps.slice(0, 3);
  }
  if (typeof reply.sourceNote === "string" && reply.sourceNote) {
    meta.sourceNote = reply.sourceNote;
  }
  return Object.keys(meta).length > 0 ? meta : null;
}

export function serializeConversationRow(row: {
  id: number;
  title: string;
  pinned: boolean;
  createdAt: Date;
  updatedAt: Date;
}): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    pinned: row.pinned,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeTurnRow(row: {
  id: number;
  question: string;
  model: boolean;
  replyText: string;
  replyMeta: StoredReplyMeta | null;
  status: string;
  error: string | null;
  createdAt: Date;
}): StoredTurn {
  const meta = row.replyMeta ?? undefined;
  const reply: AssistantReply = {
    text: row.replyText,
    ...(meta?.href && meta?.label ? { href: meta.href, label: meta.label } : {}),
    ...(meta?.lead ? { lead: meta.lead } : {}),
    ...(meta?.card ? { card: meta.card } : {}),
    ...(meta?.followUps?.length ? { followUps: meta.followUps.slice(0, 3) } : {}),
    ...(meta?.sourceNote ? { sourceNote: meta.sourceNote } : {}),
  };
  const status =
    row.status === "failed" || row.status === "pending" ? row.status : "ok";
  return {
    id: row.id,
    q: row.question,
    model: row.model,
    reply,
    status,
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

async function loadDb() {
  const [{ db }, schema, orm] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("drizzle-orm"),
  ]);
  return {
    db,
    assistantConversations: schema.assistantConversations,
    assistantMessages: schema.assistantMessages,
    assistantActionDrafts: schema.assistantActionDrafts,
    assistantDailyUsage: schema.assistantDailyUsage,
    and: orm.and,
    desc: orm.desc,
    eq: orm.eq,
    inArray: orm.inArray,
    lt: orm.lt,
    sql: orm.sql,
  };
}

export async function getDailyUsage(
  studentId: number,
  now = new Date(),
): Promise<AssistantUsage> {
  const { db, assistantDailyUsage, and, eq } = await loadDb();
  const usageDate = shanghaiUsageDate(now);
  const [row] = await db
    .select({
      modelCalls: assistantDailyUsage.modelCalls,
      totalTokens: assistantDailyUsage.totalTokens,
    })
    .from(assistantDailyUsage)
    .where(
      and(
        eq(assistantDailyUsage.studentId, studentId),
        eq(assistantDailyUsage.usageDate, usageDate),
      ),
    )
    .limit(1);
  return formatUsage(row?.modelCalls ?? 0, row?.totalTokens ?? 0);
}

export async function reserveDailyModelQuota(
  studentId: number,
  now = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<{
  ok: boolean;
  reason?: "member" | "global";
  usage: AssistantUsage;
}> {
  const { db, assistantDailyUsage, and, eq, lt, sql } = await loadDb();
  const usageDate = shanghaiUsageDate(now);
  const limits = globalDailyLimits(env);

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`assistant_global_quota:${usageDate}`}))`,
    );

    const [globalRow] = await tx
      .select({
        calls: sql<number>`coalesce(sum(${assistantDailyUsage.modelCalls}), 0)::int`,
        tokens: sql<number>`coalesce(sum(${assistantDailyUsage.totalTokens}), 0)::int`,
      })
      .from(assistantDailyUsage)
      .where(eq(assistantDailyUsage.usageDate, usageDate));

    if (
      isGlobalQuotaExhausted(
        {
          calls: Number(globalRow?.calls ?? 0),
          tokens: Number(globalRow?.tokens ?? 0),
        },
        limits,
      )
    ) {
      const [memberRow] = await tx
        .select({
          modelCalls: assistantDailyUsage.modelCalls,
          totalTokens: assistantDailyUsage.totalTokens,
        })
        .from(assistantDailyUsage)
        .where(
          and(
            eq(assistantDailyUsage.studentId, studentId),
            eq(assistantDailyUsage.usageDate, usageDate),
          ),
        )
        .limit(1);
      return {
        ok: false,
        reason: "global" as const,
        usage: formatUsage(
          memberRow?.modelCalls ?? 0,
          memberRow?.totalTokens ?? 0,
        ),
      };
    }

    const inserted = await tx
      .insert(assistantDailyUsage)
      .values({
        studentId,
        usageDate,
        modelCalls: 1,
        totalTokens: 0,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [assistantDailyUsage.studentId, assistantDailyUsage.usageDate],
        set: {
          modelCalls: sql`${assistantDailyUsage.modelCalls} + 1`,
          updatedAt: now,
        },
        setWhere: and(
          lt(assistantDailyUsage.modelCalls, DAILY_CALLS_LIMIT),
          lt(assistantDailyUsage.totalTokens, DAILY_TOKENS_LIMIT),
        ),
      })
      .returning({
        modelCalls: assistantDailyUsage.modelCalls,
        totalTokens: assistantDailyUsage.totalTokens,
      });

    if (inserted.length > 0) {
      return {
        ok: true,
        usage: formatUsage(inserted[0].modelCalls, inserted[0].totalTokens),
      };
    }

    const [memberRow] = await tx
      .select({
        modelCalls: assistantDailyUsage.modelCalls,
        totalTokens: assistantDailyUsage.totalTokens,
      })
      .from(assistantDailyUsage)
      .where(
        and(
          eq(assistantDailyUsage.studentId, studentId),
          eq(assistantDailyUsage.usageDate, usageDate),
        ),
      )
      .limit(1);
    return {
      ok: false,
      reason: "member" as const,
      usage: formatUsage(
        memberRow?.modelCalls ?? 0,
        memberRow?.totalTokens ?? 0,
      ),
    };
  });
}

export async function addDailyModelTokens(
  studentId: number,
  tokens: number,
  now = new Date(),
): Promise<AssistantUsage> {
  const delta = Number.isFinite(tokens) ? Math.max(0, Math.trunc(tokens)) : 0;
  if (delta <= 0) return getDailyUsage(studentId, now);
  const { db, assistantDailyUsage, sql } = await loadDb();
  const usageDate = shanghaiUsageDate(now);
  const [row] = await db
    .insert(assistantDailyUsage)
    .values({
      studentId,
      usageDate,
      modelCalls: 0,
      totalTokens: delta,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [assistantDailyUsage.studentId, assistantDailyUsage.usageDate],
      set: {
        totalTokens: sql`${assistantDailyUsage.totalTokens} + ${delta}`,
        updatedAt: now,
      },
    })
    .returning({
      modelCalls: assistantDailyUsage.modelCalls,
      totalTokens: assistantDailyUsage.totalTokens,
    });
  return formatUsage(row?.modelCalls ?? 0, row?.totalTokens ?? delta);
}

export async function listConversations(studentId: number): Promise<{
  conversations: ConversationSummary[];
  usage: AssistantUsage;
}> {
  const { db, assistantConversations, desc, eq } = await loadDb();
  const [rows, usage] = await Promise.all([
    db
      .select({
        id: assistantConversations.id,
        title: assistantConversations.title,
        pinned: assistantConversations.pinned,
        createdAt: assistantConversations.createdAt,
        updatedAt: assistantConversations.updatedAt,
      })
      .from(assistantConversations)
      .where(eq(assistantConversations.studentId, studentId))
      .orderBy(
        desc(assistantConversations.pinned),
        desc(assistantConversations.updatedAt),
        desc(assistantConversations.id),
      )
      .limit(MAX_CONVERSATIONS),
    getDailyUsage(studentId),
  ]);
  return {
    conversations: rows.map(serializeConversationRow),
    usage,
  };
}

export async function verifyConversationOwnership(
  studentId: number,
  conversationId: number,
): Promise<{ id: number; title: string } | null> {
  const { db, assistantConversations, and, eq } = await loadDb();
  const [row] = await db
    .select({
      id: assistantConversations.id,
      title: assistantConversations.title,
    })
    .from(assistantConversations)
    .where(
      and(
        eq(assistantConversations.id, conversationId),
        eq(assistantConversations.studentId, studentId),
      ),
    )
    .limit(1);
  return row ?? null;
}

// One bounded, owner-scoped lookup per page, even with multiple action turns.
export async function getActionDraftCards(studentId: number, ids: number[]) {
  const cards = new Map<number, ActionDraftCard>();
  const validIds = [...new Set(ids.filter((id) => parseDraftId(String(id)) === id))];
  if (!validIds.length) return cards;
  const { db, assistantActionDrafts: drafts, eq, and, inArray } = await loadDb();
  const rows = await db
    .select({
      id: drafts.id,
      kind: drafts.kind,
      status: drafts.status,
      expiresAt: drafts.expiresAt,
      payload: drafts.payload,
      resultMeta: drafts.resultMeta,
    })
    .from(drafts)
    .where(and(eq(drafts.studentId, studentId), inArray(drafts.id, validIds)));
  const now = new Date();
  for (const row of rows) cards.set(row.id, actionCardFromRow(row, now));
  return cards;
}

export async function getConversationWithTurns(
  studentId: number,
  conversationId: number,
): Promise<{ conversation: ConversationSummary; turns: StoredTurn[] } | null> {
  const { db, assistantConversations, assistantMessages, and, desc, eq } =
    await loadDb();
  const [conv] = await db
    .select({
      id: assistantConversations.id,
      title: assistantConversations.title,
      pinned: assistantConversations.pinned,
      createdAt: assistantConversations.createdAt,
      updatedAt: assistantConversations.updatedAt,
    })
    .from(assistantConversations)
    .where(
      and(
        eq(assistantConversations.id, conversationId),
        eq(assistantConversations.studentId, studentId),
      ),
    )
    .limit(1);
  if (!conv) return null;

  const recent = await db
    .select({
      id: assistantMessages.id,
      question: assistantMessages.question,
      model: assistantMessages.model,
      replyText: assistantMessages.replyText,
      replyMeta: assistantMessages.replyMeta,
      status: assistantMessages.status,
      error: assistantMessages.error,
      createdAt: assistantMessages.createdAt,
    })
    .from(assistantMessages)
    .where(
      and(
        eq(assistantMessages.conversationId, conversationId),
        eq(assistantMessages.studentId, studentId),
      ),
    )
    .orderBy(desc(assistantMessages.createdAt), desc(assistantMessages.id))
    .limit(MAX_TURNS_PER_CONVERSATION);

  const turns = recent.reverse().map(serializeTurnRow);
  const cards = await getActionDraftCards(
    studentId,
    turns.flatMap(({ reply: { card } }) =>
      card?.kind === "action_draft" ? [card.draftId] : [],
    ),
  );
  for (const turn of turns) {
    const saved = turn.reply.card;
    if (saved?.kind !== "action_draft") continue;
    const card = cards.get(saved.draftId);
    turn.reply = card && card.actionKind === saved.actionKind
      ? applyReceipt(turn.reply, card)
      : { text: "无法读取该操作的最新状态，请先到对应页面核对结果，避免重复提交。" };
  }
  return { conversation: serializeConversationRow(conv), turns };
}

export async function updateConversation(
  studentId: number,
  conversationId: number,
  patch: { title?: string; pinned?: boolean },
): Promise<ConversationSummary | null> {
  const { db, assistantConversations, and, eq } = await loadDb();
  const values: { title?: string; pinned?: boolean; updatedAt: Date } = {
    updatedAt: new Date(),
  };
  if (patch.title !== undefined) values.title = patch.title;
  if (patch.pinned !== undefined) values.pinned = patch.pinned;

  const [updated] = await db
    .update(assistantConversations)
    .set(values)
    .where(
      and(
        eq(assistantConversations.id, conversationId),
        eq(assistantConversations.studentId, studentId),
      ),
    )
    .returning({
      id: assistantConversations.id,
      title: assistantConversations.title,
      pinned: assistantConversations.pinned,
      createdAt: assistantConversations.createdAt,
      updatedAt: assistantConversations.updatedAt,
    });
  return updated ? serializeConversationRow(updated) : null;
}

export async function deleteConversation(
  studentId: number,
  conversationId: number,
): Promise<boolean> {
  const { db, assistantConversations, and, eq } = await loadDb();
  const deleted = await db
    .delete(assistantConversations)
    .where(
      and(
        eq(assistantConversations.id, conversationId),
        eq(assistantConversations.studentId, studentId),
      ),
    )
    .returning({ id: assistantConversations.id });
  return deleted.length > 0;
}

export async function recordConversationTurn(params: {
  studentId: number;
  conversationId?: number;
  question: string;
  model: boolean;
  reply: AssistantReply;
  status?: "ok" | "failed";
  error?: string | null;
}): Promise<{ conversationId: number; title: string } | null> {
  const { db, assistantConversations, assistantMessages, assistantActionDrafts, and, eq } =
    await loadDb();
  const now = new Date();
  return db.transaction(async (tx) => {
    let convId: number;
    let convTitle: string;

    if (params.conversationId) {
      const [existing] = await tx
        .update(assistantConversations)
        .set({ updatedAt: now })
        .where(
          and(
            eq(assistantConversations.id, params.conversationId),
            eq(assistantConversations.studentId, params.studentId),
          ),
        )
        .returning({
          id: assistantConversations.id,
          title: assistantConversations.title,
        });
      if (!existing) return null;
      convId = existing.id;
      convTitle = existing.title;
    } else {
      const [created] = await tx
        .insert(assistantConversations)
        .values({
          studentId: params.studentId,
          title: deriveConversationTitle(params.question),
          pinned: false,
          createdAt: now,
          updatedAt: now,
        })
        .returning({
          id: assistantConversations.id,
          title: assistantConversations.title,
        });
      convId = created.id;
      convTitle = created.title;
    }

    const card = params.reply.card;
    if (!params.conversationId && card?.kind === "action_draft" && card.taskChat) {
      await tx.update(assistantActionDrafts).set({ summary: { ephemeral: false, scope: "c:" + convId } })
        .where(and(eq(assistantActionDrafts.id, card.draftId), eq(assistantActionDrafts.studentId, params.studentId)));
    }
    await tx.insert(assistantMessages).values({
      conversationId: convId,
      studentId: params.studentId,
      question: params.question,
      model: params.model,
      replyText: params.reply.text,
      replyMeta: extractReplyMeta(params.reply),
      status: params.status ?? "ok",
      error: params.error ?? null,
      createdAt: now,
    });

    return { conversationId: convId, title: convTitle };
  });
}
