import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupMembers, groups, knowledgeShares, taskFiles, students } from "@/db/schema";
import { knowledgeAccess } from "@/lib/knowledge-access";
import { memberFor, readInput, taskError } from "@/lib/task-http";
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
    const id=actor.studentId;
    const query=new URL(request.url).searchParams;
    const shared=query.get("scope")==="shared";
    const offset=Number(query.get("offset")??0);
    if(!Number.isSafeInteger(offset)||offset<0||offset>1000000) throw new TaskError("INVALID","分页参数无效。",400);
    const data=await db.transaction(async tx=>{
      await validActor(tx,actor);
      const mine=await tx.select({id:groups.id,name:groups.name}).from(groups)
        .innerJoin(groupMembers,eq(groups.id,groupMembers.groupId))
        .where(eq(groupMembers.studentId,id)).orderBy(groups.name);
      const files=await tx.select({id:taskFiles.id,name:taskFiles.name,owner:students.name,
        audience:knowledgeShares.audience,group:knowledgeShares.groupId}).from(taskFiles)
        .innerJoin(students,eq(taskFiles.creatorId,students.id))
        .leftJoin(knowledgeShares,eq(knowledgeShares.fileId,taskFiles.id))
        .where(and(knowledgeAccess(id,!shared),shared?ne(taskFiles.creatorId,id):undefined,
          sql`${taskFiles.name} ~* '[.](pdf|docx|xlsx|md|markdown|txt|csv)$'`))
        .orderBy(desc(taskFiles.createdAt),desc(taskFiles.id)).offset(offset).limit(51);
      return {groups:mine,files:files.slice(0,50),hasMore:files.length>50};
    });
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
