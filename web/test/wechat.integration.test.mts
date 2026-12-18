import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {loadEnvFile} from "node:process";
import {migrate} from "drizzle-orm/postgres-js/migrator";
import {eq} from "drizzle-orm";
loadEnvFile(".env");
const origin="http://localhost:3017";
const port=process.env.WX_TEST_PORT || "5433";
if(!process.env.POSTGRES_PASSWORD || !/^\d+$/.test(port)) throw Error("Missing test DB");
process.env.DATABASE_URL=`postgresql://schedule:${encodeURIComponent(process.env.POSTGRES_PASSWORD)}@127.0.0.1:${port}/schedule_test`;
process.env.BETTER_AUTH_URL=origin;
process.env.AUTH_DISABLE_RATE_LIMIT="1";
process.env.WECHAT_MINI_APP_ID=randomUUID();
delete process.env.WECHAT_MINI_APP_SECRET;
const {db,sqlClient}=await import("@/db");
const {students}=await import("@/db/schema");
const {auth}=await import("@/lib/auth");
const {getCurrentMember}=await import("@/lib/server-auth");
const post=(body:object,cookie="",path="wechat",source=origin)=>auth.handler(new Request(origin+"/api/auth/"+path,{
 method:"POST",headers:{origin:source,"content-type":"application/json",cookie},body:JSON.stringify(body)
}));
const cookieOf=(r:Response)=>r.headers.get("set-cookie")!.split(";")[0];
const member=(cookie:string)=>getCurrentMember(new Headers({cookie}));
test("微信绑定、冲突、禁用、快捷登录与独立会话撤销",async t=>{
 t.after(()=>sqlClient.end());
 await migrate(db,{migrationsFolder:"drizzle"});
 const password=randomUUID();
 async function signup(){
   const username="wx"+randomUUID().slice(0,12);
   const res=await post({name:"测试",username,email:username+"@members.local",password},"","sign-up/email");
   assert.equal(res.status,200);
   return cookieOf(res);
 }
 const a=await signup(), b=await signup();
 const owner=(await member(a))!;
 const login={action:"login",code:"one"};
 const bind={action:"bind",code:"one",password};
 assert.equal((await post(login)).status,503);
 process.env.WECHAT_MINI_APP_SECRET=randomUUID();
 t.mock.method(globalThis,"fetch",async (url:string)=>{
   const u=new URL(url);
   assert.equal(u.origin,"https://api.weixin.qq.com");
   const code=u.searchParams.get("js_code");
   return Response.json(code==="invalid"?{errcode:40029}:{openid:"fake-"+code,session_key:"fake-key"});
 });
 assert.equal((await post(login)).status,403);
 assert.equal((await post(bind,"bci_guest_access=1")).status,401);
 assert.equal((await post(bind,a,"wechat","https://invalid.example")).status,403);
 assert.equal((await post({...bind,password:"wrong"},a)).status,403);
 assert.equal((await post({...bind,code:"invalid"},a)).status,400);
 assert.equal((await post(bind,a)).status,200);
 assert.equal((await post(bind,b)).status,409);
 assert.equal((await post({...bind,code:"two"},a)).status,409);
 assert.deepEqual(await (await post({action:"status"},a)).json(),{bound:true,enabled:true});
 const res=await post(login);
 assert.equal(res.status,200);
 assert.deepEqual(await res.json(),{studentId:owner.studentId});
 const wxCookie=cookieOf(res);
 assert.deepEqual(await member(wxCookie),owner);
 await db.update(students).set({enabled:false}).where(eq(students.id,owner.studentId));
 assert.equal((await post(login)).status,403);
 await db.update(students).set({enabled:true}).where(eq(students.id,owner.studentId));
 assert.equal((await post({action:"unbind",password:"wrong"},a)).status,403);
 assert.deepEqual(await (await post({action:"unbind",password},wxCookie)).json(),{bound:false,signedOut:true});
 assert.equal(await member(wxCookie),null);
 assert.deepEqual(await member(a),owner);
 assert.equal((await post(login)).status,403);
});
