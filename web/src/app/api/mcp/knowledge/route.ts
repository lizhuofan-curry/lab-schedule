import { and, desc, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { taskFiles } from "@/db/schema";
import type { KnowledgeResult } from "@/lib/knowledge";
import { knowledgeAccess } from "@/lib/knowledge-access";
import { queryKnowledge } from "@/lib/knowledge-query";
import { identify } from "@/lib/mcp-operations";
import { readInput, taskError } from "@/lib/task-http";
import { TaskError, validActor } from "@/lib/task-service";

const file = z.string().uuid().transform(id => id.toLowerCase());
const files = z.array(file).min(1).max(4);
const question = z.string().trim().min(1).max(120);
const input = z.discriminatedUnion("method", [
  z.strictObject({
    method: z.literal("list"), scope: z.enum(["personal", "shared"]),
    offset: z.number().int().min(0).max(1_000_000),
  }),
  z.strictObject({ method: z.literal("search"), files, question }),
  z.strictObject({ method: z.literal("ask"), file, question }),
  z.strictObject({ method: z.literal("compare"), files: files.min(2), question }),
  z.strictObject({
    method: z.literal("citation"), file,
    location: z.string().trim().min(1).max(128),
    quote: z.string().trim().min(1).max(320),
  }),
]);
const reply = (data: unknown) =>
  Response.json({ data }, { headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  try {
    if (process.env.MCP_CONNECT_ENABLED !== "1")
      throw new TaskError("DISABLED", "站点未启用 MCP 接入。", 404);
    const { actor } = await identify(request, "tasks");
    const args = await readInput(request, input);
    if (args.method === "list") {
      const id = actor.studentId;
      const shared = args.scope === "shared";
      const files = await db.transaction(async tx => {
        await validActor(tx, actor);
        return tx.select({ id: taskFiles.id, title: taskFiles.name })
          .from(taskFiles)
          .where(and(knowledgeAccess(id, !shared), shared ? ne(taskFiles.creatorId, id) : undefined,
            sql`${taskFiles.name} ~* '[.](pdf|docx|xlsx|md|markdown|txt|csv)$'`))
          .orderBy(desc(taskFiles.createdAt), desc(taskFiles.id)).offset(args.offset).limit(21);
      });
      return reply({ scope: args.scope, documents: files.slice(0, 20),
        nextOffset: files.length > 20 ? args.offset + 20 : null });
    }

    const raw = await queryKnowledge(request, actor, {
      question: args.method === "citation" ? args.quote : args.question,
      files: "files" in args ? args.files : [args.file],
      local: args.method === "ask" || args.method === "compare",
    }, args);
    if (!("hits" in raw)) throw new TaskError("UNAVAILABLE", "请重新检索。", 503);
    const result: KnowledgeResult = raw;
    // Do not expose storage paths, raw files, task metadata, or model input.
    const hits = result.hits.map(({ file, title, source, location, locator, text }) =>
      ({ file, title, source, location, locator, text }));
    return reply({
      hits, skipped: result.skipped, semantic: result.semantic ?? false,
      answer: result.answer, comparison: result.comparison,
      ...(!result.answer && args.method === "ask" && {
        notice: "没有可核验的答案，仅返回匹配原文。请核对引文或改用关键词检索。",
      }),
    });
  } catch (error) {
    return taskError(error);
  }
}
