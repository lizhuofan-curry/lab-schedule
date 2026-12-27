// Fully offline. Hold callbacks until each race can be reproduced deterministically.
const {test,beforeEach,afterEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const {confirm}=require('../miniprogram/utils/tasks')
const tick=()=>new Promise(resolve=>setImmediate(resolve))
let calls
function page(name){
  let spec
  global.Page=p=>{spec=p}
  const path=require.resolve('../miniprogram/pages/'+name)
  delete require.cache[path]
  require(path)
  return {...spec,data:structuredClone(spec.data),setData(patch){
    for(const [key,value] of Object.entries(patch)){
      const m=/^(items|rows)\[(\d+)\]$/.exec(key)
      if(m)this.data[m[1]][+m[2]]=value
      else this.data[key]=value
    }
  }}
}
function ok(req,value){req.success({statusCode:200,data:{data:value}})}
function token(req,id){req.success({statusCode:200,cookies:['better-auth.session_token=test'+id]})}
async function login(id){
  const request=api.enter(false,'demo','mock')
  token(calls.pop(),id)
  await request
  api.identify(id)
  Object.assign(api.viewer(),{name:'模拟成员'+id,checkedAt:Date.now()})
}
beforeEach(async()=>{
  calls=[]
  global.wx={request:req=>calls.push(req),stopPullDownRefresh(){},pageScrollTo(){},showToast(){}}
  await login(1)
})
afterEach(()=>{api.clear();delete global.wx;delete global.Page})

test('相同请求只发一次，已完成、不同成员和不同页的查询独立',async()=>{
  const first=api.members()
  assert.equal(api.members(),first)
  const term=api.calendar(1)
  assert.equal(api.calendar(1),term)
  const other=api.calendar(2)
  const pages=[api.workbench('todo',0),api.workbench('todo',20)]
  assert.equal(calls.length,5)
  calls.forEach((req,i)=>ok(req,i))
  assert.deepEqual(await Promise.all([first,term,other,...pages]),[0,1,2,3,4])
  const fresh=api.members()
  assert.equal(calls.length,6)
  ok(calls[5],[])
  await fresh
})

test('临时网关故障只读重试一次，持续故障退出并允许手动重试',async()=>{
  let n=0
  wx.request=req=>{n++;req.success({statusCode:503})}
  await assert.rejects(api.tasks(),{status:503})
  assert.equal(n,2)
  wx.request=req=>{n++;if(n===3)req.fail({errMsg:'connection reset'});else ok(req,[])}
  assert.deepEqual(await api.tasks(),[])
  assert.equal(n,4)
})

test('超时、断网、拒绝访问、限流和格式异常均释放请求',async()=>{
  for(const [reply,expected] of [
    [o=>o.fail({errMsg:'timeout'}),/超时/],
    [o=>o.fail({errMsg:'network unavailable'}),/网络/],
    [o=>o.success({statusCode:401}),{expired:true}],
    [o=>o.success({statusCode:403}),{status:403}],
    [o=>o.success({statusCode:429}),{status:429}],
    [o=>o.success({statusCode:200,data:{}}),/格式/]
  ]){
    const flight=api.tasks()
    assert.equal(calls.length,1)
    reply(calls.pop())
    await assert.rejects(flight,expected)
  }
})

test('任务、工作、消息、订阅、附件等写入失败不自动重放',async()=>{
  let n=0
  wx.request=req=>{n++;req.success({statusCode:502})}
  const actions=[()=>api.saveTask(null,{}),()=>api.createWork({}),()=>api.updateWork(1,{}),
    ()=>api.deleteWork(1,2),()=>api.markRead([1]),()=>api.clearRead([1]),
    ()=>api.reminders({action:'cancel'}),()=>api.attach(new ArrayBuffer(1),'mock')]
  for(const action of actions)await assert.rejects(action(),{status:502})
  assert.equal(n,actions.length)
})

test('重试等待期间重新登录同一账号，旧请求不重发',async()=>{
  const first=api.tasks()
  calls[0].success({statusCode:504})
  await tick()
  await login(1)
  await assert.rejects(first,{stale:true})
  assert.equal(calls.length,1)
})

test('旧登录、旧退出及过期回包不能操作新会话',async()=>{
  const old=api.enter(false,'demo','mock')
  await login(2)
  token(calls.shift(),1)
  await assert.rejects(old,{stale:true})
  const oldRead=api.members()
  const leaving=api.exit(false)
  assert.equal(api.viewer(),null)
  assert.match(calls[1].header.Cookie,/test2$/)
  await login(3)
  calls.shift().success({statusCode:401})
  await assert.rejects(oldRead,{stale:true})
  ok(calls.shift(),{})
  await leaving
  assert.equal(api.viewer().id,3)
  const fresh=api.members()
  assert.match(calls[0].header.Cookie,/test3$/)
  ok(calls[0],[])
  await fresh
})

test('切换身份后废弃微信登录凭证和旧确认框',async()=>{
  let modal,wxCode
  wx.showModal=o=>{modal=o}
  wx.login=o=>{wxCode=o}
  const consent=confirm('测试','模拟操作')
  const quick=api.wechat('login')
  await login(2)
  modal.success({confirm:true})
  wxCode.success({code:'mock'})
  assert.equal(await consent,false)
  await assert.rejects(quick,{stale:true})
  assert.equal(calls.length,0)
})

test('工作页切换账号立即移除草稿和成员信息，旧回包不能解除新请求忙碌状态',async()=>{
  const p=page('work/index')
  const old=p.onLoad()
  p.setData({draft:{title:'草稿'},names:['旧成员'],selected:{id:1},items:[{id:2}]})
  await login(2)
  const fresh=p.onShow()
  assert.equal(p.data.draft,null)
  assert.equal(p.data.selected,null)
  assert.deepEqual(p.data.names,[])
  assert.deepEqual(p.data.items,[])
  ok(calls.shift(),[{id:1,name:'旧成员'}])
  await old
  assert.equal(p.data.busy,true)
  ok(calls.shift(),[])
  await tick()
  assert.match(calls[0].url,/students\/2\/work/)
  ok(calls.shift(),{records:[]})
  await fresh
  assert.equal(p.data.busy,false)
  p.setData({draft:{title:'同一会话'}})
  p.onShow()
  assert.equal(p.data.draft.title,'同一会话')
})

test('刷新失败保留工作台内容，切分类时不显示上一分类的内容',async()=>{
  const p=page('workbench/index')
  p.onLoad({section:'todo'})
  const load=p.onShow()
  ok(calls.shift(),{day:'2026-01-01',todo:1,rows:[{id:1,title:'模拟任务'}]})
  await load
  const refresh=p.refresh()
  calls.shift().fail({errMsg:'timeout'})
  await refresh
  assert.equal(p.data.rows.length,1)
  assert.match(p.data.error,/上次/)
  const select=p.select({currentTarget:{dataset:{key:'review'}}})
  assert.deepEqual(p.data.rows,[])
  ok(calls.shift(),{day:'2026-01-01',review:0,rows:[]})
  await select
  assert.equal(p.data.error,'')
})

test('消息翻页失败从原游标继续，重复点击不加发请求',async()=>{
  const p=page('inbox/index')
  const first=p.onLoad()
  ok(calls.shift(),{messages:[{id:10}],unread:2,nextCursor:10})
  await first
  const more=p.more()
  calls.shift().fail({errMsg:'timeout'})
  await more
  assert.equal(p.data.items.length,1)
  const retry=p.retry()
  p.retry()
  assert.equal(calls.length,1)
  assert.match(calls[0].url,/before=10$/)
  ok(calls.shift(),{messages:[{id:9}],unread:2,nextCursor:null})
  await retry
  assert.deepEqual(p.data.items.map(m=>m.id),[10,9])
})

test('课表快速切回不重复请求，换号后清空旧学期和共同空闲选择',{timeout:3000},async()=>{
  const p=page('schedule/index')
  const select=id=>{api.viewer().planner={ids:[id],names:['模拟'+id],member:0,week:1,selected:0}}
  select(1)
  const first=p.onShow()
  p.onHide()
  p.onShow()
  ok(calls.shift(),{semester:{id:7,name:'旧学期',startDate:'2026-01-05',weekCount:10},periods:[]})
  await tick()
  ok(calls.shift(),{courses:[{id:1,weekday:1,name:'模拟课程'}]})
  await first
  assert.equal(calls.length,0)
  assert.equal(p.data.lessons.length,1)
  p.setData({extra:[2],ranges:[{startPeriod:2}]})
  await login(2)
  select(2)
  const second=p.onShow()
  assert.deepEqual(p.data.lessons,[])
  assert.deepEqual(p.data.extra,[])
  assert.deepEqual(p.data.ranges,[])
  assert.equal(p.data.term,'')
  assert.deepEqual(calls[0].data.studentIds,[2])
  calls.shift().fail({errMsg:'network unavailable'})
  await second
  assert.match(p.data.error,/网络/)
  assert.equal(p.data.busy,false)
})

test('个人页换到游客时隐藏绑定结果、概览和未读数',async()=>{
  const p=page('me/index')
  p.onShow()
  p.setData({bound:true,panel:true,unread:5,metrics:[{value:5}],notice:'旧提示'})
  p.secret='模拟输入'
  const guest=api.enter(true)
  calls.shift().success({statusCode:200,cookies:['bci_guest_access=1']})
  await guest
  api.identify(null)
  api.viewer().name='游客'
  p.onShow()
  assert.equal(p.data.unread,0)
  assert.equal(p.secret,'')
  assert.equal(p.data.notice,'')
  assert.ok(!p.data.bound && !p.data.panel && p.data.guest && !p.data.canRemind)
  assert.ok(p.data.metrics.every(m=>m.value==='—'))
  assert.equal(calls.length,0)
})

test('只读检索重试保留条件，翻页成功不覆盖之前的结果',async()=>{
  const p=page('inbox/explore')
  const first=p.onLoad({mode:'list'})
  ok(calls.shift(),{messages:[{id:4}],nextCursor:4})
  await first
  const next=p.more()
  const query=calls[0].data
  calls.shift().fail({errMsg:'timeout'})
  await next
  assert.deepEqual(p.data.rows.map(m=>m.id),[4])
  const retry=p.retry()
  assert.deepEqual(calls[0].data,query)
  ok(calls.shift(),{messages:[{id:3}],nextCursor:null})
  await retry
  assert.deepEqual(p.data.rows.map(m=>m.id),[4,3])
})

test('共同空闲保留成员、周次和星期，慢响应不能覆盖切换后的选项',{timeout:3000},async()=>{
  const p=page('free/index')
  const planner=api.viewer().planner={ids:[11,22,33],names:['甲','乙','丙'],member:0,week:1,selected:0}
  const first=p.onShow()
  const calendar=calls.shift()
  assert.equal(calendar.method,'POST')
  assert.deepEqual(calendar.data,{studentIds:[11],weekday:1})
  ok(calendar,{semester:{id:7,name:'模拟学期',startDate:'2026-01-05',weekCount:10},periods:[]})
  await tick()
  const old=calls.shift()
  assert.deepEqual(old.data,{studentIds:[11],week:1,weekday:1})
  p.onHide()
  Object.assign(planner,{member:1,week:2,selected:4})
  p.setData({extra:[2]})
  p.onShow()
  ok(old,{semester:{id:7},days:[{ranges:[{startPeriod:1}]}]})
  await tick()
  assert.deepEqual(p.data.ranges,[])
  const newest=calls.shift()
  assert.equal(newest.method,'POST')
  assert.deepEqual(newest.data,{studentIds:[22,33],week:2,weekday:5})
  ok(newest,{semester:{id:7},days:[{ranges:[{startPeriod:5}]}]})
  await first
  assert.deepEqual(p.data.ranges,[{startPeriod:5}])
  assert.equal(calls.length,0)
})

test('弱网只读重试沿用原始请求体和剩余超时预算',async()=>{
  const sent=[]
  wx.request=o=>{
    sent.push(o)
    if(sent.length===1)o.success({statusCode:502})
    else ok(o,{days:[]})
  }
  await api.free([1,2],3,4)
  assert.equal(sent.length,2)
  assert.equal(sent[1].method,'POST')
  assert.deepEqual(sent[1].data,{studentIds:[1,2],week:3,weekday:4})
  assert.ok(sent[1].timeout>0 && sent[1].timeout<sent[0].timeout)
})

test('微信网络切换时只读搜索合并并重试一次，写请求不重试',async()=>{
  let reads=0,writes=0
  wx.request=req=>{
    if(req.url.endsWith('/search')){
      if(++reads===1)return req.fail({errMsg:'request:fail net::ERR_NETWORK_CHANGED'})
      return ok(req,{messages:[]})
    }
    writes++
    req.fail({errMsg:'request:fail net::ERR_CONNECTION_RESET'})
  }
  const a=api.searchInbox({keyword:'演示'})
  assert.equal(a,api.searchInbox({keyword:'演示'}))
  assert.deepEqual(await a,{messages:[]})
  await assert.rejects(api.markRead([42]),/网络/)
  assert.deepEqual([reads,writes],[2,1])
})
test('消息分页去重，游标不前进时保留原页，重试不跳页',async()=>{
  const p=page('inbox/index')
  const first=p.onLoad()
  ok(calls.pop(),{messages:[{id:4},{id:4}],nextCursor:4,unread:3})
  await first
  const more=p.more()
  ok(calls.pop(),{messages:[{id:3}],nextCursor:4,unread:3})
  await more
  assert.match(p.data.error,/重试/)
  assert.deepEqual(p.data.items.map(m=>m.id),[4])
  const again=p.retry()
  const request=calls.pop()
  assert.match(request.url,/before=4$/)
  ok(request,{messages:[{id:4},{id:3},{id:3},{id:2}],nextCursor:null,unread:3})
  await again
  assert.deepEqual(p.data.items.map(m=>m.id),[4,3,2])
  assert.equal(p.data.next,null)
})
test('清理或已读缺回执先重新拉取，不能再次写入，切号不展示旧消息',async()=>{
  const p=page('inbox/index')
  const first=p.onLoad()
  ok(calls.pop(),{messages:[{id:3,title:'成员一'}],unread:1})
  await first
  const event={currentTarget:{dataset:{id:3}}}
  const mark=p.mark(event)
  ok(calls.pop(),{})
  await mark
  assert.equal(p.data.needsCheck,true)
  assert.equal(p.data.unread,1)
  await p.mark(event)
  assert.equal(calls.length,0)
  const retry=p.retry()
  assert.equal(calls[0].method,'GET')
  ok(calls.pop(),{messages:[{id:3,readAt:'now'}],unread:0})
  await retry
  assert.equal(p.data.needsCheck,false)
  wx.showModal=o=>o.success({confirm:true})
  const remove=p.clearRead()
  await tick()
  ok(calls.pop(),{deleted:0})
  await remove
  assert.equal(p.data.needsCheck,true)
  wx.reLaunch=()=>{}
  await login(2)
  p.onShow()
  assert.deepEqual(p.data.items,[])
  assert.equal(p.rows.length,0)
})
test('按任务分组检索在同一页和翻页间均去重，退出清空关键词',async()=>{
  const p=page('inbox/explore')
  const first=p.onLoad({mode:'group'})
  ok(calls.pop(),{messages:[{id:7,taskId:2},{id:6,taskId:2}],nextCursor:6})
  await first
  const more=p.more()
  ok(calls.pop(),{messages:[{id:5,taskId:2},{id:3,taskId:1}],nextCursor:null})
  await more
  assert.deepEqual(p.data.rows.map(m=>m.taskId),[2,1])
  p.search({detail:{value:'私有搜索'}})
  wx.reLaunch=()=>{}
  await login(2)
  p.onShow()
  assert.equal(p.data.keyword,'')
  assert.deepEqual(p.data.rows,[])
})
test('切换账号后编辑器、详情、工作台与本地预览丢弃旧视图',async()=>{
  const editor=page('tasks/editor')
  const job=editor.onLoad({})
  const req=calls.pop()
  const detail=page('tasks/detail')
  detail.onLoad({id:9})
  detail.data.body='未发布'
  detail.data.d={title:'旧任务'}
  const bench=page('workbench/index')
  bench.onLoad({})
  bench.data.rows=[{id:7}]
  const preview=page('tasks/preview')
  preview.owner=api.viewer()
  preview.data.text='临时正文'
  let navigations=0
  wx.reLaunch=()=>navigations++
  await login(2)
  ok(req,{members:[{id:1}],groups:[]})
  await job
  for(const p of [editor,detail,bench,preview])p.onShow()
  assert.equal(navigations,4)
  assert.deepEqual(editor.data.members,[])
  assert.equal(editor.data.ready,false)
  assert.equal(detail.data.d,null)
  assert.equal(detail.data.body,'')
  assert.equal(preview.data.text,'')
  assert.deepEqual(bench.data.rows,[])
  assert.equal(calls.length,0)
})
test('工作台的动态入口只接收当前身份的统计，游客不读取也不跳转',async()=>{
  const p=page('tasks/list')
  p.listOwner=api.viewer()
  p.data.guest=false
  const first=p.loadPriorities(p.listOwner)
  ok(calls.pop(),{memberId:2,review:4})
  await first
  assert.deepEqual(p.data.priorities,[])
  const next=p.loadPriorities(p.listOwner)
  ok(calls.pop(),{memberId:1,due:2,review:1,todo:5})
  await next
  assert.deepEqual(p.data.priorities.map(o=>o.key),['due','review'])
  const paths=[]
  wx.navigateTo=o=>paths.push(o.url)
  const event={currentTarget:{dataset:{key:'review'}}}
  p.openPriority(event)
  p.openPriority({currentTarget:{dataset:{key:'unknown'}}})
  const req=api.enter(true)
  calls.pop().success({statusCode:200,cookies:['bci_guest_access=1']})
  await req
  api.identify(null)
  p.openPriority(event)
  const refresh=p.refresh()
  ok(calls.pop(),[])
  await refresh
  assert.equal(calls.length,0)
  assert.deepEqual(paths,['/pages/workbench/index?section=review'])
  assert.deepEqual(p.data.priorities,[])
})
