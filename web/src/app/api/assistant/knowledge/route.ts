import { knowledgeAccess } from "@/lib/knowledge-access";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { collabTasks as tasks, taskParticipants as people, taskRounds, taskFiles, taskSubmissions } from "@/db/schema";
import { knowledgePassages } from "@/lib/assistant-excerpts";
import { knowledgeChunks, locatorForLocation, rankSources, searchTerms, type Citation } from "@/lib/knowledge";
import { createAbuseGuard, extractClientIp } from "@/lib/assistant-model";
import { submissionStatusLabels } from "@/lib/task-rules";
import { compareDocuments, comparisonPlan } from "@/lib/knowledge-compare";
import { localConfig, localSearch, manageIndex } from "@/lib/knowledge-local";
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
  files:z.array(z.string().uuid()).min(1).max(4).optional(),
  index:z.enum(["inspect","rebuild"]).optional(),
  task:z.number().int().positive().safe().optional(),
});

// Snapshot the authorised sources, release the transaction before any file I/O.
async function sources(actor:CurrentMember, id?:number, selected:string[]=[],ownerOnly=false) {
  return db.transaction(async tx=>{
    await lockTaskGraph(tx);
    await validActor(tx,actor);
    if (selected.length) {
      const records = await tx.select({id:taskFiles.id,owner:taskFiles.creatorId,name:taskFiles.name,sha:taskFiles.sha256}).from(taskFiles)
        .where(and(inArray(taskFiles.id,selected),knowledgeAccess(actor.studentId,ownerOnly)));
      if (records.length!==selected.length) throw new TaskError("UNAVAILABLE","文档已关联、已清理或不可访问，请重新选择。",404);
      return selected.map(id=>{
        const record=records.find(r=>r.id===id)!;
        return {shared:record.owner!==actor.studentId,task:null,round:null,title:record.name,sha:record.sha,description:"",files:[record.id],results:[]};
      });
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
    const {question,task,file,files:selection,local,index} = await readInput(request,input);
    const selected=selection ?? (file?[file]:[]);
    const personal=selected.length>0;
    if ((file && selection) || (personal && task) || new Set(selected).size!==selected.length ||
      (index && (!local || selected.length!==1))) throw new TaskError("INVALID","请只选择一个文档来源。",400);
    const useLocal = !!(local && localConfig(process.env));
    const fields=selected.length>1?comparisonPlan(question).fields:[];
    const terms = fields.length?fields.map(f=>f.label):searchTerms(question);
    if (!terms.length) throw new TaskError("EMPTY","请补充要查的关键词。",400);
    if (busy) throw new TaskError("BUSY","正在检索其他文档，请稍后重试。",503);
    const permit = guard.acquire({studentId:actor.studentId,ip:extractClientIp(request.headers),model:false});
    if (!permit.ok) throw new TaskError("RATE_LIMIT",permit.message,429);
    busy = true;
    try {
      const docs = await sources(actor,task,selected,!!index);
      const rows:Citation[] = [];
      let files = 0, skipped = 0;
      const until = Date.now()+(selected.length>1?45000:5000);
      for (const doc of docs) {
        const privateId=personal?doc.files[0]:undefined;
        const ref = {file:privateId,task:doc.task,title:doc.title,round:doc.round};
        const parts = [{source:privateId ? ("shared" in doc && doc.shared ? "共享文档" : "个人文档") : "任务要求",body:doc.description,files:doc.files},
          ...doc.results.map(r=>({source:"成果 #"+r.id+" · 第 "+r.version+" 版 · "+submissionStatusLabels[r.status],body:r.body,files:r.files}))];
        if (!privateId) rows.push({...ref,source:"任务",location:"标题",text:doc.title});
        for (const {source,body,files:ids} of parts) {
          body.split(/\r?\n/).forEach((text,i)=>{
            for (const part of knowledgeChunks("第 "+(i+1)+" 行",text)) {
              if ((useLocal && rows.length<64) || terms.some(term=>part.text.normalize("NFKC").toLowerCase().includes(term)))
                rows.push({...ref,source,...part,locator:locatorForLocation(part.location)});
            }
          });
          for (const id of ids) {
            if (files>=4 || Date.now()>until || request.signal.aborted) { skipped++; continue; }
            files++;
            try {
              const {file,bytes} = await readVerifiedTaskFile(id,actor);
              if (file.taskId!==doc.task) { skipped++; continue; }
              const passages = await knowledgePassages(file.name,bytes,taskPdfText,index?[]:terms);
              if (!/\.(pdf|docx|xlsx|md|txt|markdown|csv)$/i.test(file.name)) skipped++;
              for (const passage of passages)
                rows.push({...ref,file:id,attachment:files,source:privateId ? source : source+" · "+file.name,...passage,locator:locatorForLocation(passage.location)});
            } catch { skipped++; }
          }
        }
      }
      const scope=String(actor.studentId);
      if(index){
        if(!rows.length || skipped) throw new TaskError("EMPTY","未能解析文档，请检查格式与内容。",422);
        let status;
        try { status=await manageIndex(rows,scope,request.signal,index); }
        catch { throw new TaskError("UNAVAILABLE","持久索引或本地模型未就绪，请检查服务配置。",503); }
        if(!isDeepStrictEqual(docs,await sources(actor,task,selected,!!index)))
          throw new TaskError("STALE","文档或权限已变化，请刷新。",409);
        return Response.json(status,{headers:{"Cache-Control":"private, no-store"}});
      }
      const hits = rankSources(rows,terms);
      const result = selected.length>1 ?
        await compareDocuments(question,docs.map(doc=>({id:doc.files[0],title:doc.title})),rows,request.signal,useLocal?scope:undefined)
        : useLocal ? await localSearch(question,rows,hits,request.signal,String(actor.studentId)) : {hits};
      if ((personal || files || useLocal) && !isDeepStrictEqual(docs,await sources(actor,task,selected,!!index)))
        throw new TaskError("STALE","文档或权限已变化，请重新检索。",409);
      return Response.json({...result,tasks:personal ? 0 : docs.length,files,skipped},{headers:{"Cache-Control":"private, no-store"}});
    } finally { busy = false; permit.release(); }
  } catch (error) { return taskError(error); }
}
