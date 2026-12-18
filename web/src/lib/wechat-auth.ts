import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { db } from "@/db";
import { sessions, students, wechatBindings as links, wechatSessions as logins } from "@/db/schema";

const code = z.string().min(1).max(256);
const password = z.string().min(1).max(128);
const body = z.discriminatedUnion("action", [
  z.object({action:z.literal("login"), code}).strict(),
  z.object({action:z.literal("status")}).strict(),
  z.object({action:z.literal("bind"), code, password}).strict(),
  z.object({action:z.literal("unbind"), password}).strict(),
]);

async function exchange(jsCode: string) {
  const appid = process.env.WECHAT_MINI_APP_ID;
  const secret = process.env.WECHAT_MINI_APP_SECRET;
  if (!appid || !secret) throw new APIError("SERVICE_UNAVAILABLE",{message:"微信登录尚未启用，请使用学号登录"});
  const params = new URLSearchParams({appid,secret,js_code:jsCode,grant_type:"authorization_code"});
  try {
    const res = await fetch("https://api.weixin.qq.com/sns/jscode2session?"+params, {
      cache:"no-store", redirect:"error", signal:AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (data.errcode || typeof data.openid!=="string" || !data.openid.trim()) throw new Error();
    return createHash("sha256").update(appid+":"+data.openid).digest("hex");
  } catch {
    throw new APIError("BAD_REQUEST",{message:"微信验证失败，请重新操作"});
  }
}

export const wechatAuth = {
  id:"henubci-wechat",
  endpoints:{
    wechat: createAuthEndpoint("/wechat",{method:"POST",body},async ctx=>{
      ctx.setHeader("Cache-Control","no-store");
      const origin = ctx.headers?.get("origin");
      if (!origin || origin!==new URL(ctx.context.baseURL).origin)
        throw new APIError("FORBIDDEN",{message:"请求来源无效"});
      const input=ctx.body;
      const adapter=ctx.context.internalAdapter;
      if(input.action==="login"){
        const identity=await exchange(input.code);
        const [link]=await db.select().from(links).where(eq(links.identity,identity));
        const unavailable=()=>new APIError("FORBIDDEN",{message:"微信未绑定或账号不可用，请使用学号登录后在「我的」中绑定"});
        if(!link) throw unavailable();
        const user=await adapter.findUserById(link.userId);
        if(!user) throw unavailable();
        const session=await adapter.createSession(user.id,true);
        if(!session) throw new APIError("INTERNAL_SERVER_ERROR");
        try {
          // Serialize issuance with unlinking before returning a signed cookie.
          const member=await db.transaction(async tx=>{
            const [row]=await tx.select({id:students.id,no:students.studentNo}).from(links)
              .innerJoin(students,eq(students.userId,links.userId))
              .where(and(eq(links.identity,identity),eq(links.userId,user.id),eq(students.enabled,true))).for("update");
            if(!row?.no) throw unavailable();
            await tx.insert(logins).values({sessionId:session.id,userId:user.id});
            return row.id;
          });
          await setSessionCookie(ctx,{session,user},true);
          return ctx.json({studentId:member});
        }catch(error){
          await adapter.deleteSession(session.token);
          throw error;
        }
      }
      const current=await getSessionFromCtx(ctx);
      if(!current) throw new APIError("UNAUTHORIZED",{message:"请先登录"});
      const userId=current.user.id;
      const [member]=await db.select({id:students.id}).from(students)
        .where(and(eq(students.userId,userId),eq(students.enabled,true)));
      if(!member) throw new APIError("FORBIDDEN",{message:"账号不可用"});
      if(input.action==="status"){
        const [row]=await db.select({id:links.userId}).from(links).where(eq(links.userId,userId));
        return ctx.json({bound:!!row,enabled:!!(process.env.WECHAT_MINI_APP_ID && process.env.WECHAT_MINI_APP_SECRET)});
      }
      const account=await adapter.findCredentialAccount(userId);
      if(!account?.password || !await ctx.context.password.verify({hash:account.password,password:input.password}))
        throw new APIError("FORBIDDEN",{message:"请检查原账号密码"});
      if(input.action==="bind"){
        const identity=await exchange(input.code);
        const [added]=await db.insert(links).values({identity,userId}).onConflictDoNothing().returning({id:links.userId});
        if(!added) throw new APIError("CONFLICT",{message:"微信或账号已有绑定，请先解除原绑定"});
        return ctx.json({bound:true});
      }
      const signedOut=await db.transaction(async tx=>{
        await tx.delete(links).where(eq(links.userId,userId));
        const revoked=await tx.delete(sessions).where(and(eq(sessions.userId,userId),
          inArray(sessions.id,tx.select({id:logins.sessionId}).from(logins).where(eq(logins.userId,userId)))))
          .returning({id:sessions.id});
        return revoked.some(s=>s.id===current.session.id);
      });
      return ctx.json({bound:false,signedOut});
    }),
  },
};
