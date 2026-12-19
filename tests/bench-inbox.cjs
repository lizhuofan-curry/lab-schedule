// Run with node tests/bench-inbox.cjs [mini-program directory]. No network or production data.
const assert = require('node:assert/strict')
const path = require('node:path')
const base = path.resolve(process.argv[2] || path.join(__dirname,'../miniprogram'))
const api = require(path.join(base,'utils/api'))
const owner = {id:1}
api.viewer = () => owner
global.wx = {stopPullDownRefresh(){}}
let page
global.Page = p => { page = p }
require(path.join(base,'pages/inbox/index.js'))
const messages = Array.from({length:400},(_,i)=>({
  id:400-i,taskId:i+1,roundId:1,title:'模拟任务'+i,publisher:'测试成员',
  createdAt:'2026-12-19T08:00:00Z',message:'模拟消息内容'.repeat(12),readAt:null
}))
api.inbox = async before => ({
  messages: before ? messages.slice(200) : messages.slice(0,200),
  unread:400,nextCursor:before?null:201
})
async function run(){
  let bytes = 0
  const p = {...page, data:{...page.data,items:[]},setData(patch){
    bytes += Buffer.byteLength(JSON.stringify(patch))
    for(const [k,v] of Object.entries(patch)){
      const m = /^items\[(\d+)\]$/.exec(k)
      if(m)this.data.items[+m[1]]=v
      else this.data[k]=v
    }
  }}
  delete owner.inboxFeed
  const start = performance.now()
  await p.onLoad()
  const ms = performance.now()-start
  assert.equal(p.data.items.length,12)
  const firstBytes = bytes
  while(p.data.hasLocal)p.onReachBottom()
  assert.equal(p.data.items.length,200)
  bytes=0
  await p.more()
  assert.deepEqual(p.data.items.map(m=>m.id),messages.slice(0,212).map(m=>m.id))
  return {ms,firstBytes,appendBytes:bytes}
}
async function main(){
  const times=[]
  let result
  for(let i=0;i<110;i++){
    result=await run()
    if(i>=10)times.push(result.ms)
  }
  times.sort((a,b)=>a-b)
  console.log({firstBytes:result.firstBytes,appendBytes:result.appendBytes,logicP95ms:times[94]})
}
main().catch(e=>{console.error(e);process.exitCode=1})
