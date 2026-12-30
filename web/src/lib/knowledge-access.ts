import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { taskFiles } from "@/db/schema";

// An immutable older file stays downloadable by its owner. Only the newest
// remaining unbound file can appear in search, organization or sharing.
export function currentVersion() {
  return sql`not exists (
    select 1 from knowledge_versions v
    join knowledge_versions later on later.series_id=v.series_id and later.version>v.version
    join task_files f on f.id=later.file_id
    where v.file_id=${taskFiles.id} and f.task_id is null and f.deleting_at is null
  )`;
}

// Apply the same live membership predicate to the list, search and original.
// A group share expires for readers if either party leaves the group.
export function knowledgeAccess(studentId:number, ownerOnly=false){
  const owner=eq(taskFiles.creatorId,studentId);
  return and(isNull(taskFiles.taskId),isNull(taskFiles.deletingAt),currentVersion(),
    ownerOnly ? owner : or(owner,sql`exists (
      select 1 from knowledge_shares ks
      join students uploader on uploader.id = ${taskFiles.creatorId} and uploader.enabled
      where ks.file_id = ${taskFiles.id} and (
        ks.audience = 'lab' or (ks.audience = 'group'
          and exists (select 1 from group_members gm where gm.group_id=ks.group_id and gm.student_id=${studentId})
          and exists (select 1 from group_members gm where gm.group_id=ks.group_id and gm.student_id=uploader.id)
        )
      )
    )`));
}
