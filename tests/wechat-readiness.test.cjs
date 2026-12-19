const test=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const {date}=require('../miniprogram/utils/tasks')

test('无效历史日期不阻断消息和任务列表',()=>{
  assert.equal(date('invalid'),'')
  assert.equal(date('2026-01-01T16:00:00Z'),'2026-01-02 00:00')
})

test('提醒并发读取仅限同一会话，写入、失败和账号变化后重新读取',async()=>{
  const queries=[]
  global.wx={request(o){
    if(o.url.endsWith('/username'))return o.success({statusCode:200,cookies:['better-auth.session_token=mock']})
    queries.push(o)
  }}
  const login=async id=>{await api.enter(false,'mock','mock');api.identify(id)}
  const finish=i=>queries[i].success({statusCode:200,data:{data:{options:[]}}})
  await login(1)
  const first=api.reminders()
  assert.equal(api.reminders(),first)
  const write=api.reminders({action:'cancel',kind:'review'})
  assert.equal(queries[1].method,'POST')
  finish(1)
  await write
  const next=api.reminders()
  finish(0)
  await first
  assert.equal(api.reminders(),next)
  await login(2)
  const last=api.reminders()
  assert.notEqual(last,next)
  finish(2)
  await assert.rejects(next,{stale:true})
  queries[3].fail({})
  await assert.rejects(last)
  const retry=api.reminders()
  finish(4)
  await retry
  assert.equal(queries.length,5)
  api.clear()
})
