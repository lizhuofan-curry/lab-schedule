import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { taskFiles } from "@/db/schema";

// Apply the same live membership predicate to the list, search and original.
// A group share expires for readers if either party leaves the group.
export function knowledgeAccess(studentId:number, ownerOnly=false){
  const owner=eq(taskFiles.creatorId,studentId);
  return and(isNull(taskFiles.taskId),isNull(taskFiles.deletingAt),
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
