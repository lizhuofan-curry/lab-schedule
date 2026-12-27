// Run offline with node --test tests/wechat-inbox-preview.test.cjs
const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
let user,requests,paths,approve
function page(path){
  let spec
  global.Page=p=>{spec=p}
  const file=require.resolve('../miniprogram/pages/'+path)
  delete require.cache[file]
  require(file)
  return {...spec,data:{...spec.data},setData(p,done){
    for(const [key,value] of Object.entries(p)){
      const index=/^items\[(\d+)\]$/.exec(key)
      if(index)this.data.items[Number(index[1])]=value
      else this.data[key]=value
    }
    if(done)done()
  }}
}
const event=id=>({currentTarget:{dataset:{id}}})
const message=id=>({id,taskId:17,roundId:9,readAt:id===2?'yesterday':null})
beforeEach(()=>{
  user={id:42,guest:false}
  api.viewer=()=>user
  paths=new Map()
  requests=[]
  approve=true
  global.wx={env:{USER_DATA_PATH:'local'},stopPullDownRefresh(){},pageScrollTo(){},
    request(o){
      requests.push(o)
      const data=o.method==='GET'?{messages:o.url.includes('?')?[message(1)]:[message(3),message(2)],nextCursor:o.url.includes('?')?null:2,unread:2}:
        o.method==='DELETE'?{deleted:o.data.ids.length}:{read:true}
      o.success({statusCode:200,data:{data}})
    },
    showModal(o){o.success({confirm:approve})},
    getFileSystemManager:()=>({
      writeFile(o){paths.set(o.filePath,o.data);o.success({})},
      readFile(o){o.success({data:Buffer.from(paths.get(o.filePath)).subarray(0,o.length).toString()})},
      unlink(o){paths.delete(o.filePath);o.success({})}
    })
  }
})
test('打开和翻页只读，跳到来源轮次，取消清理不写入',async()=>{
  const p=page('inbox/index')
  await p.onLoad()
  let url
  wx.navigateTo=o=>{url=o.url}
  p.open(event(3))
  assert.equal(url,'/pages/tasks/detail?id=17&roundId=9')
  approve=false
  await p.clearRead()
  assert.deepEqual(requests.map(r=>r.method),['GET'])
  approve=true
  await p.clearRead()
  assert.equal(requests[1].method,'DELETE')
  assert.deepEqual(requests[1].data,{ids:[2],confirm:true})
  await p.more()
  assert.match(requests[2].url,/before=2$/)
  assert.deepEqual(p.data.items.map(m=>m.id),[3,1])
  p.toggle()
  await p.mark(event(1))
  assert.deepEqual(requests[3].data,{ids:[1]})
  assert.equal(user.unread,1)
  assert.equal(p.data.items.length,1)
  await p.mark(event(0))
  assert.deepEqual(requests[4].data,{ids:[3]})
  assert.equal(user.unread,0)
})
test('游客不获取消息，切换身份后禁止确认写入',async()=>{
  const p=page('inbox/index')
  wx.reLaunch=()=>{}
  user.guest=true
  await p.onLoad()
  assert.equal(requests.length,0)
  user={id:7}
  await p.onLoad()
  wx.showModal=o=>{user={id:8};o.success({confirm:true})}
  await p.clearRead()
  assert.equal(requests.length,1)
})
test('对应历史轮次与任务成果保留',async()=>{
  const p=page('tasks/detail')
  p.onLoad({id:17,roundId:9})
  api.task=async()=>({currentRound:2,rounds:[{id:9,number:1},{id:10,number:2}]})
  p.render=n=>{p.number=n}
  await p.fetchDetail()
  assert.equal(p.number,1)
  await p.fetchDetail()
  assert.equal(p.number,2)
})
async function preview(name,size=30){
  const p=page('tasks/preview')
  let receive
  p.getOpenerEventChannel=()=>({on:(_,fn)=>{receive=fn}})
  p.onLoad()
  await receive({id:'abc',name,size})
  return p
}
test('Word 打开失败后可重试，页面关闭清理临时文件',async()=>{
  api.file=async()=>Buffer.from('fake')
  wx.openDocument=o=>o.fail()
  const p=await preview('报告.DOCX')
  assert.ok(p.data.error)
  let kind
  wx.openDocument=o=>{kind=o.fileType;o.success()}
  await p.retry()
  assert.equal(kind,'docx')
  assert.equal(paths.size,1)
  p.onUnload()
  assert.equal(paths.size,0)
})
test('大 PDF 按需读取、翻页与无分页支持的回退',async()=>{
  let downloads=0
  api.file=async()=>{downloads++;return Buffer.from('pdf')}
  api.pdfPage=async()=>({header:{'X-PDF-Pages':'2'},data:new Uint8Array([255,216,1]).buffer})
  const p=await preview('报告.pdf',3*1024*1024)
  await p.first()
  await p.next()
  assert.equal(p.data.page,2)
  assert.equal(paths.size,1)
  assert.equal(downloads,0)
  api.pdfPage=async()=>({data:new Uint8Array([1]).buffer})
  await p.previous()
  assert.match(p.data.error,/原文件/)
  wx.openDocument=o=>o.success()
  await p.original()
  assert.equal(downloads,1)
  p.onUnload()
  assert.equal(paths.size,0)
})
test('纯文本只显示前 256 KB，切换账号不显示旧文件',async()=>{
  api.file=async()=>Buffer.alloc(300000,97)
  const p=await preview('test.md',300000)
  assert.equal(p.data.text.length,262144)
  assert.ok(p.data.partial)
  p.onUnload()
  api.file=async()=>{user={id:81};return Buffer.from('other')}
  const other=await preview('test.txt')
  assert.equal(other.data.text,'')
  assert.equal(paths.size,0)
})
test('快速切换五栏合并未读查询，游客不请求',async()=>{
  const markTab=require('../miniprogram/utils/mark-tab')
  const home={route:'pages/me/index',setData(data){this.unread=data.unread}}
  markTab({route:'pages/schedule/index'})
  markTab(home)
  await user.badgeRequest
  assert.equal(home.unread,2)
  markTab(home)
  user={guest:true}
  markTab(home)
  assert.equal(home.unread,0)
  assert.equal(requests.length,1)
})

test('角标和打开消息中心复用请求，下拉强制更新，已读后不复用旧列表',async()=>{
  const markTab=require('../miniprogram/utils/mark-tab')
  markTab({route:'pages/schedule/index'})
  const p=page('inbox/index')
  await p.onLoad()
  await user.badgeRequest
  assert.equal(requests.length,1)
  await page('inbox/index').onLoad()
  assert.equal(requests.length,1)
  await p.onPullDownRefresh()
  assert.equal(requests.length,2)
  await p.mark(event(3))
  await page('inbox/index').onLoad()
  assert.deepEqual(requests.map(r=>r.method),['GET','GET','POST','GET'])
  user={id:81,guest:false}
  await page('inbox/index').onLoad()
  assert.equal(requests.length,5)
})

test('200 条消息首屏只传 12 条，触底追加，筛选、翻页和任务跳转正常',async()=>{
  const p=page('inbox/index')
  const updates=[]
  p.setData=function(patch){
    updates.push(patch)
    for(const [key,value] of Object.entries(patch)){
      const index=/^items\[(\d+)\]$/.exec(key)
      if(index)this.data.items[Number(index[1])]=value
      else this.data[key]=value
    }
  }
  wx.request=o=>{
    requests.push(o)
    const more=o.url.includes('?before=2')
    const messages=more?[message(1)]:Array.from({length:200},(_,i)=>message(201-i))
    o.success({statusCode:200,data:{data:{messages,unread:200,nextCursor:more?null:2}}})
  }
  await p.onLoad()
  assert.equal(p.data.items.length,12)
  assert.equal(p.data.readCount,1)
  p.onReachBottom()
  assert.equal(p.data.items.length,24)
  assert.equal(updates.at(-1).items,undefined)
  p.toggle()
  assert.equal(p.data.items.length,12)
  for(let i=0;i<20 && p.data.hasLocal;i++)await p.more()
  assert.equal(requests.length,1)
  assert.equal(p.data.items.length,199)
  const start=updates.length
  await p.more()
  const appended=updates.slice(start)
  assert.equal(appended.some(patch=>'items' in patch),false)
  assert.ok(Buffer.byteLength(JSON.stringify(appended))<Buffer.byteLength(JSON.stringify(p.data.items))/10)
  assert.equal(requests.length,2)
  assert.equal(p.data.items.length,200)
  assert.equal(p.data.items.at(-1).id,1)
  let opened
  wx.navigateTo=o=>{opened=o.url}
  p.open(event(1))
  assert.equal(opened,'/pages/tasks/detail?id=17&roundId=9')
})

test('消息中心不依赖订阅接口，网络故障后可重新加载',async()=>{
  const p=page('inbox/index')
  let fail,reminderCalls=0
  const request=wx.request
  wx.requestSubscribeMessage=()=>{}
  wx.request=o=>{
    if(o.url.includes('wechat-reminders')) reminderCalls++
    fail=o.fail
  }
  const pending=p.onLoad()
  if(p.onShow) await p.onShow()
  assert.equal(p.data.busy,true)
  assert.equal(reminderCalls,0)
  fail({errMsg:'timeout'})
  await pending
  assert.match(p.data.error,/重试/)
  assert.equal(p.data.busy,false)
  wx.request=request
  await p.onPullDownRefresh()
  assert.equal(p.data.items.length,2)
  assert.equal(p.data.error,'')
  assert.ok(requests.every(r=>r.url.endsWith('/notifications')))
})
