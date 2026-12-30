import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import { groupMembers, groups, knowledgeFavorites, knowledgeFileLabels, knowledgeLabels, knowledgeVersions,
  knowledgeShares, students, taskFiles } from "@/db/schema";
import { knowledgeAccess } from "./knowledge-access";
import { batchLimit, type documentQuery, type LibraryDocument } from "./knowledge-organization";
import type { TaskTx } from "./task-lock";

export async function listDocuments(tx: TaskTx, id: number, query: z.output<typeof documentQuery>) {
  const shared = query.scope === "shared";
  const mine = await tx.select({id:groups.id,name:groups.name}).from(groups)
    .innerJoin(groupMembers,eq(groups.id,groupMembers.groupId))
    .where(eq(groupMembers.studentId,id)).orderBy(groups.name);
  const labels = await tx.select({id: knowledgeLabels.id, name: knowledgeLabels.name, kind: knowledgeLabels.kind})
    .from(knowledgeLabels).where(eq(knowledgeLabels.studentId, id)).orderBy(knowledgeLabels.name, knowledgeLabels.id);
  const documents = (ids?:string[]) => tx.select({
    id: taskFiles.id, name: taskFiles.name, owner: students.name, audience: knowledgeShares.audience,
    version: sql<number>`coalesce(${knowledgeVersions.version},1)`,
    group: knowledgeShares.groupId, folder: knowledgeFileLabels.labelId,
    favorite: sql<boolean>`${knowledgeFavorites.fileId} is not null`,
  }).from(taskFiles)
    .innerJoin(students,eq(taskFiles.creatorId,students.id))
    .leftJoin(knowledgeVersions,eq(knowledgeVersions.fileId,taskFiles.id))
    .leftJoin(knowledgeShares,eq(knowledgeShares.fileId,taskFiles.id))
    .leftJoin(knowledgeFileLabels, and(eq(knowledgeFileLabels.studentId,id),
      eq(knowledgeFileLabels.fileId,taskFiles.id), eq(knowledgeFileLabels.kind,"folder")))
    .leftJoin(knowledgeFavorites, and(eq(knowledgeFavorites.studentId,id), eq(knowledgeFavorites.fileId,taskFiles.id)))
    .where(and(knowledgeAccess(id,!shared), shared ? ne(taskFiles.creatorId,id) : undefined,
      ids ? inArray(taskFiles.id,ids) : undefined,
      sql`${taskFiles.name} ~* '[.](pdf|docx|xlsx|md|markdown|txt|csv)$'`,
      query.q ? sql`strpos(lower(${taskFiles.name}), lower(${query.q})) > 0` : undefined,
      query.type ? sql`${taskFiles.name} ~* ${query.type==="MD" ? "[.](md|markdown)$" : "[.]"+query.type+"$"}` : undefined,
      query.folder === "none" ? isNull(knowledgeFileLabels.labelId)
        : query.folder ? eq(knowledgeFileLabels.labelId,query.folder) : undefined,
      query.favorite ? isNotNull(knowledgeFavorites.fileId) : undefined,
      query.tag ? inArray(taskFiles.id, tx.select({fileId: knowledgeFileLabels.fileId}).from(knowledgeFileLabels)
        .where(and(eq(knowledgeFileLabels.studentId,id), eq(knowledgeFileLabels.kind,"tag"),
          eq(knowledgeFileLabels.labelId,query.tag)))) : undefined,
    )).orderBy(desc(taskFiles.createdAt),desc(taskFiles.id)).offset(ids ? 0 : query.offset ?? 0).limit(batchLimit+1);
  const files = await documents();
  // Earlier selections must pass the same live access and filter checks as the current page.
  const current = files.slice(0,batchLimit);
  const otherIds = query.pin?.filter(id => !current.some(file=>file.id===id));
  const pinned = otherIds?.length ? await documents(otherIds) : [];
  const page: LibraryDocument[] = [...current,...pinned].map(file => ({...file, tags: []}));
  if (page.length) {
    const tags = await tx.select({file:knowledgeFileLabels.fileId, tag:knowledgeFileLabels.labelId})
      .from(knowledgeFileLabels).where(and(eq(knowledgeFileLabels.studentId,id),
        eq(knowledgeFileLabels.kind,"tag"), inArray(knowledgeFileLabels.fileId,page.map(f=>f.id))))
      .orderBy(knowledgeFileLabels.labelId);
    const byId = new Map(page.map(file=>[file.id,file]));
    for (const {file,tag} of tags) byId.get(file)?.tags.push(tag);
  }
  return {groups: mine, labels, files: page.slice(0,current.length), pinned: page.slice(current.length), hasMore: files.length > batchLimit};
}
