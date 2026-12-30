import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeFavorites, knowledgeFileLabels, knowledgeLabels, taskFiles } from "@/db/schema";
import { knowledgeAccess } from "@/lib/knowledge-access";
import { labelLimit, organizationInput } from "@/lib/knowledge-organization";
import { deleteLibraryFiles } from "@/lib/task-file-service";
import { memberFor, readInput, taskError } from "@/lib/task-http";
import { lockTaskGraph, type TaskTx } from "@/lib/task-lock";
import { TaskError, validActor } from "@/lib/task-service";

async function requireLabel(tx: TaskTx, student: number, kind: "folder" | "tag", id: number) {
  const where = and(eq(knowledgeLabels.id,id), eq(knowledgeLabels.kind,kind), eq(knowledgeLabels.studentId,student));
  const [row] = await tx.select({id:knowledgeLabels.id}).from(knowledgeLabels).where(where).for("update");
  if (!row) throw new TaskError("NOT_FOUND", "该分类不可用，请刷新文档列表。", 404);
  return where;
}

export async function POST(request: Request) {
  try {
    const actor = await memberFor(request,true);
    const studentId = actor.studentId;
    const input = await readInput(request,organizationInput);
    const headers = {"Cache-Control":"private, no-store"};
    if (input.action === "delete") {
      await deleteLibraryFiles(input.files, actor);
      return Response.json({ok:true}, {headers});
    }
    const data = await db.transaction(async tx => {
      await lockTaskGraph(tx);
      await validActor(tx,actor);
      if ("kind" in input) {
        const {kind} = input;
        const owned = and(eq(knowledgeLabels.studentId,studentId), eq(knowledgeLabels.kind,kind));
        if (input.action === "remove") {
          await tx.delete(knowledgeLabels).where(await requireLabel(tx,studentId,kind,input.id));
          return;
        }
        const [duplicate] = await tx.select({id:knowledgeLabels.id}).from(knowledgeLabels)
          .where(and(owned,sql`lower(${knowledgeLabels.name}) = lower(${input.name})`,
            input.action === "rename" ? ne(knowledgeLabels.id,input.id) : undefined)).limit(1);
        if (duplicate) throw new TaskError("DUPLICATE","已有同名分类，请换个名称。",409);
        if (input.action === "rename") {
          await tx.update(knowledgeLabels).set({name:input.name}).where(await requireLabel(tx,studentId,kind,input.id));
          return {id:input.id};
        }
        if (await tx.$count(knowledgeLabels,owned) >= labelLimit)
          throw new TaskError("LIMIT","文件夹和标签各最多 100 个，请先整理已有分类。",409);
        const [created] = await tx.insert(knowledgeLabels).values({studentId,kind,name:input.name})
          .returning({id:knowledgeLabels.id});
        return created;
      }

      // A shared document can have personal labels. Recheck every file under the
      // same lock as sharing, group membership, task binding and deletion.
      const {files} = input;
      const visible = await tx.select({id:taskFiles.id}).from(taskFiles)
        .where(and(inArray(taskFiles.id,files),knowledgeAccess(studentId),
          sql`${taskFiles.name} ~* '[.](pdf|docx|xlsx|md|markdown|txt|csv)$'`)).for("update");
      if (visible.length !== files.length)
        throw new TaskError("UNAVAILABLE","部分文档已移除或无权访问，未做更改。请刷新后重新选择。",404);
      if (input.action === "favorite") {
        if (input.value) await tx.insert(knowledgeFavorites).values(files.map(fileId=>({studentId,fileId}))).onConflictDoNothing();
        else await tx.delete(knowledgeFavorites).where(and(eq(knowledgeFavorites.studentId,studentId),
          inArray(knowledgeFavorites.fileId,files)));
        return;
      }
      const kind: "tag" | "folder" = input.action === "tag" ? "tag" : "folder";
      const labelId = input.action === "tag" ? input.tag : input.folder;
      if (labelId !== null) await requireLabel(tx,studentId,kind,labelId);
      if (input.action === "move" || !input.value) {
        await tx.delete(knowledgeFileLabels).where(and(eq(knowledgeFileLabels.studentId,studentId),
          eq(knowledgeFileLabels.kind,kind), inArray(knowledgeFileLabels.fileId,files),
          input.action === "tag" ? eq(knowledgeFileLabels.labelId,input.tag) : undefined));
      }
      if (labelId !== null && (input.action === "move" || input.value))
        await tx.insert(knowledgeFileLabels).values(files.map(fileId=>({studentId,fileId,kind,labelId}))).onConflictDoNothing();
    });
    return Response.json({ok:true,data}, {headers});
  } catch (error) { return taskError(error); }
}
