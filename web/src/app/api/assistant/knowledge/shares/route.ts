import { documentQuery } from "@/lib/knowledge-organization";
import { listDocuments } from "@/lib/knowledge-list";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupMembers, knowledgeShares, taskFiles } from "@/db/schema";
import { knowledgeAccess } from "@/lib/knowledge-access";
import { memberFor, readInput, readQuery, taskError } from "@/lib/task-http";
import { lockTaskGraph } from "@/lib/task-lock";
import { TaskError, validActor } from "@/lib/task-service";

const rule=z.strictObject({
  file:z.string().uuid(),
  audience:z.enum(["private","group","lab"]),
  group:z.number().int().positive().safe().optional(),
}).refine(v=>(v.audience==="group")===(v.group!==undefined));
const headers={"Cache-Control":"private, no-store"};

export async function GET(request:Request){
  try{
    const actor=await memberFor(request);
    const query = readQuery(request, documentQuery);
    const data = await db.transaction(async tx => {
      await validActor(tx,actor);
      return listDocuments(tx, actor.studentId, query);
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    return Response.json({data},{headers});
  }catch(e){return taskError(e);}
}

export async function POST(request:Request){
  try{
    const actor=await memberFor(request,true);
    const {file,audience,group}=await readInput(request,rule);
    await db.transaction(async tx=>{
      await lockTaskGraph(tx);
      await validActor(tx,actor);
      const [row]=await tx.select({name:taskFiles.name}).from(taskFiles)
        .where(and(eq(taskFiles.id,file),knowledgeAccess(actor.studentId,true))).for("update");
      if(!row || !/\.(pdf|docx|xlsx|md|markdown|txt|csv)$/i.test(row.name))
        throw new TaskError("UNAVAILABLE","文档不存在或不能共享。",404);
      if(group!==undefined){
        const [member]=await tx.select({id:groupMembers.id}).from(groupMembers)
          .where(and(eq(groupMembers.groupId,group),eq(groupMembers.studentId,actor.studentId))).for("share");
        if(!member) throw new TaskError("UNAVAILABLE","请选择本人所在小组。",404);
      }
      await tx.delete(knowledgeShares).where(eq(knowledgeShares.fileId,file));
      if(audience!=="private") await tx.insert(knowledgeShares).values({fileId:file,audience,groupId:group});
    });
    return Response.json({ok:true},{headers});
  }catch(e){return taskError(e);}
}
