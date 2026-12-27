// Local JS + serialized view patches only. Synthetic data, no network or device timings.
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const owner={id:42}
api.viewer=()=>owner
global.wx={pageScrollTo(){},stopPullDownRefresh(){}}
const count=5000
const rows=Array.from({length:count},(_,i)=>({
  id:i+1,taskId:i+1,roundId:1,title:'模拟任务'+(i+1),publisher:'模拟成员',
  message:'模拟消息'.repeat(30),description:'模拟工作记录'.repeat(200),
  status:'active',deadline:'2026-12-20T05:00:00Z',updatedAt:'2026-12-19T10:00:00Z',
  createdAt:'2026-12-19T10:00:00Z',readAt:null
}))
function page(route){
  let p,peak=0
  global.Page=spec=>{p=spec}
  require('../miniprogram/pages/'+route)
  const start=performance.now()
  p.setData=patch=>{
    const size=Buffer.byteLength(JSON.stringify(patch))
    peak=Math.max(peak,size)
    assert.ok(size<128*1024,'超出模拟用例的单次传输预算 '+size)
    for(const [key,v] of Object.entries(patch)){
      const m=/^items\[(\d+)\]$/.exec(key)
      if(m)p.data.items[+m[1]]=v
      else p.data[key]=v
    }
  }
  p.report=()=>console.log(route,{rows:count,peakBytes:peak,jsMs:+(performance.now()-start).toFixed(1)})
  return p
}
async function main(){
  const t=page('tasks/list')
  t.listOwner=owner
  t.run=fn=>fn()
  t.loadShortcuts=()=>{}
  api.tasks=async()=>rows
  await t.refresh()
  assert.equal(t.data.items.length,24)
  for(let i=0;t.data.hasMore && i<250;i++)t.onReachBottom()
  assert.deepEqual(t.data.items.map(r=>r.id),rows.map(r=>r.id))
  t.search({type:'confirm',detail:{value:'模拟任务5000'}})
  assert.deepEqual(t.data.items.map(r=>r.id),[5000])
  Object.assign(t.data,{query:'',calendar:true,day:'2026-12-20'})
  t.filter()
  assert.equal(t.data.days.find(d=>d.key===t.data.day).count,count)
  assert.equal(t.data.items.length,24)
  t.report()
  const inbox=page('inbox/index')
  const descending=rows.slice().reverse()
  api.inbox=async(before=count+1)=>{
    const offset=count+1-before
    const messages=descending.slice(offset,offset+200)
    return {messages,unread:count,nextCursor:messages.length===200?messages.at(-1).id:null}
  }
  await inbox.onLoad()
  assert.equal(inbox.data.items.length,12)
  for(let i=0;i<500 && (inbox.data.hasLocal || inbox.data.next);i++)await inbox.more()
  assert.deepEqual(inbox.data.items.map(r=>r.id),descending.map(r=>r.id))
  api.markRead=async ids=>{assert.deepEqual(ids,[1]);return {read:true}}
  await inbox.mark({currentTarget:{dataset:{id:1}}})
  assert.equal(inbox.data.items[count-1].readAt,true)
  inbox.toggle()
  assert.equal(inbox.data.items.length,12)
  inbox.report()
  const w=page('work/index')
  api.workList=async(id,scope,cursor)=>({records:rows.slice(cursor||0,(cursor||0)+50),nextCursor:(cursor||0)+50<count?(cursor||0)+50:null})
  w.user=owner
  w.ids=[owner.id]
  const seen=[]
  for(let i=0;i<count;i+=50){
    await w.load(0,'all',i?w.stack.concat(w.next):[null])
    assert.equal(w.records.length,50)
    assert.ok(w.data.items.every(r=>r.summary.length===90 && !r.description))
    seen.push(...w.data.items.map(r=>r.id))
  }
  assert.deepEqual(seen,rows.map(r=>r.id))
  assert.equal(w.data.hasNext,false)
  w.report()
}
main().catch(e=>{console.error(e);process.exitCode=1})
