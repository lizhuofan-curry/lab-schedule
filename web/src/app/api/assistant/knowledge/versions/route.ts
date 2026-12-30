import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { knowledgeVersions, taskFiles } from "@/db/schema";
import { createAbuseGuard, extractClientIp } from "@/lib/assistant-model";
import { knowledgeAccess } from "@/lib/knowledge-access";
import { compareRevisions, revisionPassages, summarizeRevision, type RevisionReport } from "@/lib/knowledge-revision-analysis";
import type { CurrentMember } from "@/lib/server-auth";
import { readVerifiedTaskFile, uploadTaskFile } from "@/lib/task-file-service";
import { memberFor, readInput, readQuery, readUpload, taskError } from "@/lib/task-http";
import { lockTaskGraph } from "@/lib/task-lock";
import { taskPdfText } from "@/lib/task-pdf-preview";
import { TaskError, validActor } from "@/lib/task-service";

const id=z.uuid().toLowerCase();
const base=z.strictObject({previous:id});
const command=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("read"),file:id,from:id.optional(),to:id.optional()}),
  z.strictObject({action:z.literal("restore"),file:id,source:id,confirm:z.literal(true)}),
]);
const headers={"Cache-Control":"private, no-store"};
const guard=createAbuseGuard({ipPerMinute:40});
let analyzing=false;
const unavailable=()=>new TaskError("UNAVAILABLE","文档或版本不可用，请刷新文档列表。",404);

export async function PUT(request:Request) {
  try {
    const actor=await memberFor(request,true);
    const revision=readQuery(request,base);
    const data=await uploadTaskFile(await readUpload(request),actor,revision);
    return Response.json({data},{status:201,headers});
  } catch(error){return taskError(error);}
}

async function snapshot(actor:CurrentMember,file:string) {
  return db.transaction(async tx=>{
    await lockTaskGraph(tx);
    await validActor(tx,actor);
    const fields={id:taskFiles.id,name:taskFiles.name,size:taskFiles.size,created:taskFiles.createdAt,version:knowledgeVersions.version};
    const [head]=await tx.select({...fields,series:knowledgeVersions.seriesId,creator:taskFiles.creatorId})
      .from(taskFiles).leftJoin(knowledgeVersions,eq(knowledgeVersions.fileId,taskFiles.id))
      .where(and(eq(taskFiles.id,file),knowledgeAccess(actor.studentId)));
    if (!head || !/\.(pdf|docx|xlsx|md|markdown|txt|csv)$/i.test(head.name)) throw unavailable();
    const owner=head.creator===actor.studentId;
    const rows=owner && head.series ? await tx.select(fields).from(taskFiles)
      .innerJoin(knowledgeVersions,eq(knowledgeVersions.fileId,taskFiles.id))
      .where(and(eq(knowledgeVersions.seriesId,head.series),eq(taskFiles.creatorId,actor.studentId),
        isNull(taskFiles.deletingAt),isNull(taskFiles.taskId)))
      .orderBy(desc(knowledgeVersions.version)).limit(100) : [head];
    return {owner,versions:rows.map(({id,name,size,created,version})=>({id,name,size,created:created.toISOString(),version:version??1}))};
  });
}

export async function POST(request:Request) {
  try {
    const actor=await memberFor(request,true);
    const input=await readInput(request,command);
    const {file}=input;
    const state=await snapshot(actor,file);
    const {versions,owner}=state;
    const find=(id:string)=>{
      const version=versions.find(v=>v.id===id);
      if (!version) throw unavailable();
      return version;
    };
    if (input.action==="restore") {
      if (!owner || input.source===file) throw unavailable();
      const old=find(input.source);
      const {bytes}=await readVerifiedTaskFile(old.id,actor);
      const data=await uploadTaskFile(new File([new Uint8Array(bytes)],old.name),actor,{previous:file,source:old.id});
      return Response.json({data},{status:201,headers});
    }
    const selected=find(input.to??file);
    const prior=input.from?find(input.from):undefined;
    if (prior?.id===selected.id) throw new TaskError("INVALID","请选择两个不同版本。");
    if (analyzing) throw new TaskError("BUSY","正在分析其他文档，请稍后重试。",503);
    const permit=guard.acquire({studentId:actor.studentId,ip:extractClientIp(request.headers),model:false});
    if (!permit.ok) throw new TaskError("RATE_LIMIT",permit.message,429);
    analyzing=true;
    try {
      const warnings:string[]=[];
      const analyze=async (v:typeof selected)=>{
        const {bytes}=await readVerifiedTaskFile(v.id,actor);
        try {
          const {blocks,partial}=await revisionPassages(v.name,bytes,taskPdfText);
          if (!blocks.length) warnings.push("V"+v.version+" 未提取到正文，请核对原文。");
          else if (partial) warnings.push("V"+v.version+" 仅覆盖部分正文，请核对原文。");
          return blocks;
        } catch {
          warnings.push("V"+v.version+" 解析失败，请下载原文或重新导出文件。");
          return [];
        }
      };
      const current=await analyze(selected);
      const result:RevisionReport={versions,selected:selected.id,summary:[],warnings};
      if (prior && current.length) {
        const previous=await analyze(prior);
        if (previous.length) result.comparison={from:prior.id,to:selected.id,...compareRevisions(previous,current)};
      }
      result.summary=summarizeRevision(current,result.comparison?.changes);
      if (!isDeepStrictEqual(state,await snapshot(actor,file)))
        throw new TaskError("STALE","版本或权限已变化，请刷新重试。",409);
      return Response.json({data:result},{headers});
    } finally { analyzing=false;permit.release(); }
  } catch(error){return taskError(error);}
}
