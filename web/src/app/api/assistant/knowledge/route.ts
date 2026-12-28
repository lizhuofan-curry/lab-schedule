import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { collabTasks as tasks, taskParticipants as people, taskRounds, taskFiles, taskSubmissions } from "@/db/schema";
import { attachmentPassages, type Passage } from "@/lib/assistant-excerpts";
import { rankSources, searchTerms, type Citation } from "@/lib/knowledge";
import { createAbuseGuard, extractClientIp } from "@/lib/assistant-model";
import { submissionStatusLabels } from "@/lib/task-rules";
import { localConfig, localSearch } from "@/lib/knowledge-local";
import { state } from "@/lib/mcp-planning";
import type { CurrentMember } from "@/lib/server-auth";
import { readVerifiedTaskFile } from "@/lib/task-file-service";
import { memberFor, readInput, taskError } from "@/lib/task-http";
import { lockTaskGraph } from "@/lib/task-lock";
import { taskPdfText } from "@/lib/task-pdf-preview";
import { TaskError, validActor } from "@/lib/task-service";

const input = z.strictObject({
  question:z.string().trim().min(1,"请输入关键词").max(120,"问题请限制在 120 字以内"),
  local:z.boolean().optional(), file:z.string().uuid().optional(),
  task:z.number().int().positive().safe().optional(),
});

// Snapshot the authorised sources, release the transaction before any file I/O.
async function sources(actor:CurrentMember, id?:number, file?:string) {
  return db.transaction(async tx=>{
    await lockTaskGraph(tx);
    await validActor(tx,actor);
    if (file) {
      const [record] = await tx.select({id:taskFiles.id,name:taskFiles.name,sha:taskFiles.sha256}).from(taskFiles)
        .where(and(eq(taskFiles.id,file),eq(taskFiles.creatorId,actor.studentId),
          isNull(taskFiles.taskId),isNull(taskFiles.deletingAt)));
      if (!record) throw new TaskError("UNAVAILABLE","文档已关联、已清理或不可访问，请重新选择。",404);
      return [{task:null,round:null,title:record.name,sha:record.sha,description:"",files:[record.id],results:[]}];
    }
    const mine = eq(people.studentId,actor.studentId);
    const rows = await tx.select({id:tasks.id}).from(tasks)
      .innerJoin(taskRounds,and(eq(taskRounds.taskId,tasks.id),eq(taskRounds.number,tasks.currentRound)))
      .leftJoin(people,and(eq(people.roundId,taskRounds.id),mine,eq(people.active,true)))
      .where(and(or(mine,eq(tasks.publisherId,actor.studentId)),id ? eq(tasks.id,id) : undefined))
      .orderBy(desc(tasks.updatedAt),desc(tasks.id)).limit(8);
    const docs = [];
    for (const row of rows) {
      const {task,round,actions,own,latest,active} = await state(tx,actor,row.id);
      const owner = task.publisherId===actor.studentId;
      if (!actions.rosterCurrent || (!owner && !active.some(p=>p.studentId===actor.studentId))) continue;
      const visible = owner ? latest : own ? [own] : [];
      const results = visible.length ? await tx.select({
        id:taskSubmissions.id, version:taskSubmissions.version, body:taskSubmissions.body,
        files:taskSubmissions.fileIds, status:taskSubmissions.status,
      }).from(taskSubmissions).where(inArray(taskSubmissions.id,visible.map(v=>v.id)))
        .orderBy(desc(taskSubmissions.id)).limit(8) : [];
      docs.push({task:task.id,title:round.title,round:round.number,revision:task.revision,
        description:round.description,files:round.fileIds,results});
    }
    return docs;
  });
}

const guard = createAbuseGuard();
let busy = false;
export async function POST(request:Request) {
  try {
    const actor = await memberFor(request,true);
    const {question,task,file:privateId,local} = await readInput(request,input);
    if (privateId && task) throw new TaskError("INVALID","请只选择一个文档来源。",400);
    const useLocal = !!(local && localConfig(process.env));
    const terms = searchTerms(question);
    if (!terms.length) throw new TaskError("EMPTY","请补充要查的关键词。",400);
    if (busy) throw new TaskError("BUSY","正在检索其他文档，请稍后重试。",503);
    const permit = guard.acquire({studentId:actor.studentId,ip:extractClientIp(request.headers),model:false});
    if (!permit.ok) throw new TaskError("RATE_LIMIT",permit.message,429);
    busy = true;
    try {
      const docs = await sources(actor,task,privateId);
      const rows:Citation[] = [];
      let files = 0, skipped = 0;
      const until = Date.now()+5000;
      for (const doc of docs) {
        const ref = {file:privateId,task:doc.task,title:doc.title,round:doc.round};
        const parts = [{source:privateId ? "个人文档" : "任务要求",body:doc.description,files:doc.files},
          ...doc.results.map(r=>({source:"成果 #"+r.id+" · 第 "+r.version+" 版 · "+submissionStatusLabels[r.status],body:r.body,files:r.files}))];
        if (!privateId) rows.push({...ref,source:"任务",location:"标题",text:doc.title});
        for (const {source,body,files:ids} of parts) {
          body.split(/\r?\n/).forEach((text,i)=>{
            if (text.trim() && ((useLocal && rows.length<64) || terms.some(term=>text.normalize("NFKC").toLowerCase().includes(term)))) rows.push({...ref,source,location:"第 "+(i+1)+" 行",text});
          });
          for (const id of ids) {
            if (files>=4 || Date.now()>until || request.signal.aborted) { skipped++; continue; }
            files++;
            try {
              const {file,bytes} = await readVerifiedTaskFile(id,actor);
              if (file.taskId!==doc.task || (privateId && file.creatorId!==actor.studentId)) { skipped++; continue; }
              const samples:Passage[] = [];
              const passages = await attachmentPassages(file.name,bytes,taskPdfText,terms,
                useLocal && rows.length<64 ? samples : undefined);
              if (!/\.(pdf|docx|xlsx|md|txt|markdown|csv)$/i.test(file.name)) skipped++;
              for (const item of samples)
                if (!passages.some(p=>p.location===item.location)) passages.push(item);
              for (const passage of passages)
                rows.push({...ref,attachment:files,source:privateId ? source : source+" · "+file.name,...passage});
            } catch { skipped++; }
          }
        }
      }
      const hits = rankSources(rows,terms);
      const result = useLocal ? await localSearch(question,rows,hits,request.signal) : {hits};
      if ((files || useLocal) && !isDeepStrictEqual(docs,await sources(actor,task,privateId)))
        throw new TaskError("STALE","文档或权限已变化，请重新检索。",409);
      return Response.json({...result,tasks:privateId ? 0 : docs.length,files,skipped},{headers:{"Cache-Control":"private, no-store"}});
    } finally { busy = false; permit.release(); }
  } catch (error) { return taskError(error); }
}
