const {test,afterEach} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const api = require('../miniprogram/utils/api')
const {parseAssistantResponse,historyFor,turnView,resultLink} = require('../miniprogram/utils/assistant')
const app = require('../miniprogram/app.json')

afterEach(() => {
  api.clear()
  delete global.wx
  delete global.Page
})

const event = dataset => ({currentTarget:{dataset}})
const mode = key => event({mode:key})
const body = {question:'我今天有什么课？',model:false,smart:false,detail:false,history:[],ephemeral:false}
const usage = {calls:1,callsLimit:60,tokens:42,tokensLimit:120000}
const lines = (...events) => events.map(e => JSON.stringify(e)).join('\r\n') + '\n'
const query = (page,value) => {
  page.input({detail:{value}})
  return page.send()
}
function pageFor(t, owner = {id:7,guest:false}) {
  const requests = [], login = []
  let spec
  global.wx = {reLaunch:({url})=>login.push(url), showToast(){}}
  global.Page = page => { spec = page }
  const file = require.resolve('../miniprogram/pages/assistant/index')
  delete require.cache[file]
  require(file)
  spec.setData = patch => Object.assign(spec.data,patch)
  const account = {owner}
  t.mock.method(api,'viewer',()=>account.owner)
  t.mock.method(api,'assistant', async payload => {
    requests.push(payload)
    return {text:'结果 ' + payload.question,conversationId:42,usage}
  })
  spec.onLoad()
  spec.onShow()
  return {p:spec,account,requests,login}
}

test('我的入口、助手路由和成员首屏的显示条件一致，匿名与游客不查询', t => {
  assert.ok(app.pages.includes('pages/assistant/index'))
  const template = fs.readFileSync(require.resolve('../miniprogram/pages/assistant/index.wxml'),'utf8')
  const {p,login} = pageFor(t)
  assert.equal(p.data.ready,true)
  assert.match(template,/wx:elif="\{\{ready\}\}"/)
  assert.ok(!login.length)
  for (const match of template.matchAll(/bind(?:tap|input)="(\w+)"/g)) assert.equal(typeof p[match[1]],'function',match[1])
  assert.equal(p.data.mode,'local')
  assert.equal(p.data.prompts.length,4)
})

for (const [label,viewer] of [['游客',{guest:true}],['未登录',null]]) {
  test(label + '从深链接访问助手只跳回登录一次',async t => {
    const {p,login,requests} = pageFor(t,viewer)
    assert.equal(p.data.ready,false)
    await query(p,'不应发出')
    assert.deepEqual(login,['/pages/index/index'])
    assert.deepEqual(requests,[])
  })
}

test('微信快捷登录后以本账号会话查询，回复含卡片、额度和会话编号',async()=>{
  const requests = []
  const data = lines({delta:'你好，'},{delta:'今天有课。'},
    {lead:'查询结果',card:{kind:'schedule',title:'今日课表',days:[]},followUps:['明天呢？'],sourceNote:'仅按当前课表查询'},
    {conversationId:12,title:'今日课表',usage},{done:true})
  global.wx = {
    login:opts=>opts.success({code:'synthetic'}),
    request(opts) {
      requests.push(opts)
      if (opts.url.endsWith('/auth/wechat')) return opts.success({statusCode:200,cookies:['better-auth.session_token=mock'],data:{studentId:7}})
      if (opts.url.endsWith('/conversations')) return opts.success({statusCode:200,data:{conversations:[{id:12}]}})
      if (opts.url.endsWith('/conversations/12')) return opts.success({statusCode:200,data:{conversation:{id:12},turns:[]}})
      opts.success({statusCode:200,data})
    },
  }
  api.identify((await api.wechat('login')).studentId)
  const reply = await api.assistant(body)
  const ask = requests[1]
  assert.equal(ask.url,'https://schedule.henubci.cn/api/assistant')
  assert.equal(ask.method,'POST')
  assert.deepEqual(ask.data,body)
  assert.equal(ask.header['X-HenuBCI-Assistant-Mode'],'task-confirm-v1')
  assert.equal(ask.header['Content-Type'],'application/json')
  assert.equal(ask.header.Origin,'https://schedule.henubci.cn')
  assert.equal(ask.dataType,'text')
  assert.ok(ask.timeout > 45000)
  assert.equal(reply.text,'你好，今天有课。')
  assert.equal(reply.lead,'查询结果')
  assert.equal(reply.card.title,'今日课表')
  assert.deepEqual(reply.followUps,['明天呢？'])
  assert.equal(reply.conversationId,12)
  assert.deepEqual(reply.usage,usage)
  assert.equal((await api.assistantChats()).conversations[0].id,12)
  assert.equal((await api.assistantChat(12)).conversation.id,12)
  assert.ok(requests.slice(1).every(req=>req.header.Cookie === 'better-auth.session_token=mock'))
  assert.ok(requests.slice(2).every(req=>req.method === 'GET'))
  await assert.rejects(api.assistantChat('../actions/1/confirm'))
  assert.equal(requests.length,4)
})

test('小程序任务草稿只在本人点击确认或取消后更新状态', async t => {
  const {p} = pageFor(t)
  const card = id => ({kind:'action_draft',title:'布置任务',status:'pending',draftId:id,
    fields:[{label:'执行人',value:'交付同学'}]})
  p.records = [{q:'布置任务',model:false,status:'ok',reply:{text:'',card:card(31)}}]
  p.setData(p.latest())
  t.mock.method(api,'assistantActionConfirm',async id=>({card:{...card(id),status:'confirmed'}}))
  await p.confirmDraft(event({index:0}))
  assert.equal(p.records[0].reply.card.status,'confirmed')
  assert.equal(p.data.turns[0].actionPending,false)
  p.records.push({q:'再布置任务',model:false,status:'ok',reply:{text:'',card:card(32)}})
  t.mock.method(api,'assistantActionCancel',async id=>({card:{...card(id),status:'cancelled'}}))
  await p.cancelDraft(event({index:1}))
  assert.equal(p.records[1].reply.card.status,'cancelled')
  assert.equal(p.data.turns.at(-1).actionPending,false)
})

test('模型未配置、限流、登录失效与代理故障不自动重试，保留可处理的原因', async () => {
  let count = 0
  for (const [statusCode,data,expected] of [
    [503,lines({error:'通用问答暂未配置'}),/未配置/],
    [429,{error:'今日模型额度已用完'},/额度已用完/],
    [401,'',/会话已失效/],[502,'<html>oops</html>',/502/],
  ]) {
    global.wx = {request(opts){count++;opts.success({statusCode,data})}}
    await assert.rejects(api.assistant({...body,model:true}),expected)
  }
  assert.equal(count,4)
})

test('中断、损坏、空回答或流内错误不能被当成成功，通用回答不能带业务卡和链接',()=>{
  for(const value of ['',lines({delta:'仅一半'}),'bad\n'+lines({done:true}),lines({done:true}),lines(null,{done:true})])
    assert.throws(()=>parseAssistantResponse(value))
  assert.throws(()=>parseAssistantResponse(lines({delta:'片段'},{error:'模型超时'})),/模型超时/)
  const reply = parseAssistantResponse(lines({delta:'纯文本',card:{kind:'tasks'},href:'/tasks',followUps:['不能透传'],usage:{calls:4}},{done:true}),true)
  assert.deepEqual(reply,{text:'纯文本',followUps:[]})
})

test('仅查实验室和智能选工具复用站内上下文，通用模型只能获得通用问答，最后六轮封顶', async t => {
  const {p,requests} = pageFor(t)
  await query(p,'内部课表')
  assert.equal(requests[0].smart,false)
  assert.equal(requests[0].model,false)
  p.chooseMode(mode('smart'))
  await query(p,'内部任务')
  assert.equal(requests[1].smart,true)
  assert.equal(requests[1].conversationId,42)
  assert.equal(requests[1].history[0].q,'内部课表')
  p.chooseMode(mode('model'))
  p.toggleDetail()
  for(let i=0;i<8;i++) await query(p,'外部'+i)
  assert.deepEqual(requests[2].history,[])
  assert.equal(requests[2].model,true)
  assert.equal(requests[2].smart,false)
  assert.equal(requests[2].detail,true)
  assert.doesNotMatch(JSON.stringify(requests.slice(2)),/内部/)
  assert.deepEqual(requests.at(-1).history.map(t=>t.q),['外部1','外部2','外部3','外部4','外部5','外部6'])
  assert.deepEqual(p.data.quota,usage)
  p.older()
  assert.equal(p.data.turns[0].q,'内部课表')
  p.recent()
  assert.equal(p.data.turns.at(-1).text,'结果 外部7')
  p.chooseMode(mode('local'))
  await query(p,'还有哪些？')
  assert.equal(requests.at(-1).history.length,2)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/外部/)
  p.newChat()
  await query(p,'新的问题')
  assert.deepEqual(requests.at(-1).history,[])
  assert.equal(requests.at(-1).conversationId,undefined)
})

test('临时对话不带旧编号和旧问题，退出后恢复先前上下文，站内追问不透传组名',async t=>{
  const {p,requests}=pageFor(t)
  await query(p,'普通问题')
  p.toggleTemporary()
  await query(p,'临时内容')
  await query(p,'继续')
  assert.equal(requests[1].ephemeral,true)
  assert.deepEqual(requests[1].history,[])
  assert.equal(requests[2].conversationId,undefined)
  assert.equal(p.data.conversationId,0)
  p.toggleTemporary()
  assert.equal(p.data.turns[0].q,'普通问题')
  p.chooseMode(mode('smart'))
  await p.prompt(event({text:'内部组明天共同空闲',local:true}))
  assert.equal(requests[3].smart,false)
  assert.equal(requests[3].model,false)
  assert.equal(requests[3].conversationId,42)
  assert.doesNotMatch(JSON.stringify(requests[3]),/临时内容/)
  p.chooseMode(mode('model'))
  await p.prompt(event({text:'内部组',local:true}))
  assert.equal(requests.length,4)
})

test('超时后保留原问题和模式，双击不重复记费，点击重试才重发',async t=>{
  const {p}=pageFor(t)
  let reject
  api.assistant.mock.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail}))
  p.chooseMode(mode('model'))
  const pending = query(p,'测试问题')
  p.chooseMode(mode('local'))
  await p.send()
  p.newChat()
  assert.equal(p.data.busy,true)
  assert.equal(api.assistant.mock.callCount(),1)
  reject(new Error('连接超时'))
  await pending
  assert.equal(p.data.input,'测试问题')
  assert.equal(p.data.error,'连接超时')
  assert.equal(p.data.mode,'model')
  assert.equal(p.data.turns.length,0)
  await p.send()
  assert.equal(api.assistant.mock.callCount(),2)
  assert.equal(p.data.turns[0].text,'结果 测试问题')
  assert.equal(p.data.error,'')
})

test('读取网页历史后可继续本人对话，旧草稿不带确认、编辑、复制入口',async t=>{
  const {p,requests}=pageFor(t)
  t.mock.method(api,'assistantChats',async()=>({conversations:[{id:15,title:'上次',pinned:true}],usage}))
  t.mock.method(api,'assistantChat',async id=>({conversation:{id},turns:[
    {q:'我今天有什么课？',status:'ok',model:false,reply:{text:'站内内容'}},
    {q:'布置一项任务',status:'ok',model:false,reply:{text:'草稿',card:{kind:'action_draft',editable:{title:'不应显示'}}}},
    {q:'什么是递归？',status:'ok',model:true,reply:{text:'通用内容'}},
  ]}))
  await p.history()
  assert.equal(p.data.chats[0].pinned,true)
  await p.restore(event({id:19}))
  assert.equal(api.assistantChat.mock.callCount(),0)
  await p.restore(event({id:15}))
  assert.equal(p.data.historyOpen,false)
  assert.match(p.data.turns[1].text,/网页版/)
  assert.equal(p.data.turns[1].copyLabel,undefined)
  assert.doesNotMatch(JSON.stringify(p.data),/不应显示/)
  assert.deepEqual(historyFor(p.records,false),[{q:'我今天有什么课？',text:'站内内容'}])
  p.chooseMode(mode('model'))
  await query(p,'举例')
  assert.equal(requests[0].conversationId,15)
  assert.deepEqual(requests[0].history,[{q:'什么是递归？',text:'通用内容'}])
})

test('关闭历史、账号切换或页面退出后丢弃迟到结果',async t=>{
  const {p,account,login}=pageFor(t)
  let finish
  t.mock.method(api,'assistantChats',()=>new Promise(resolve=>{finish=resolve}))
  const pending = p.history()
  p.closeHistory()
  finish({conversations:[{id:1,title:'旧历史'}]})
  await pending
  assert.deepEqual(p.data.chats,[])
  api.assistant.mock.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
  const turn = query(p,'旧问题')
  account.owner = {id:9}
  finish({text:'旧账号答案'})
  await turn
  assert.equal(p.data.turns.length,0)
  p.onShow()
  assert.equal(p.data.ready,false)
  assert.equal(p.data.pending,'')
  assert.equal(login.length,1)
})

test('会话过期清空页面及登录状态，不重发问题',async t=>{
  const {p,login}=pageFor(t)
  const stamp = api.generation()
  api.assistant.mock.mockImplementationOnce(async()=>{throw Object.assign(Error('失效'),{expired:true})})
  await query(p,'消息')
  assert.equal(api.generation(),stamp+1)
  assert.equal(p.data.ready,false)
  assert.equal(p.data.input,'')
  assert.equal(login.length,1)
})

test('结果按钮只允许固定小程序页面，消息中心不是底栏标签',async t=>{
  const {p}=pageFor(t)
  for (const bad of ['/tasks/22','//example.com','/tasks?member=3','/notifications#fragment','/assistant','/ai-connect','/\\attacker','/foo','__proto__'])
    assert.equal(resultLink(bad),null)
  const calls = []
  wx.navigateTo = opts=>calls.push(['page',opts.url])
  wx.switchTab = opts=>calls.push(['tab',opts.url])
  for (const href of ['/notifications','/tasks','/availability','/my-schedule']) {
    api.assistant.mock.mockImplementationOnce(async()=>({text:'回答',href}))
    await query(p,'问题')
    assert.equal(calls.length,p.records.length-1)
    p.openLink(event({index:p.records.length-1}))
  }
  assert.deepEqual(calls.map(c=>c[0]),['page','tab','tab','tab'])
  assert.equal(calls[0][1],'/pages/inbox/index')
  for(const [kind,url] of calls) {
    assert.ok(app.pages.includes(url.slice(1)))
    assert.equal(app.tabBar.list.some(t=>t.pagePath===url.slice(1)),kind==='tab')
  }
})

test('六类卡片展示快照，按净时长比较空闲，保留非教学日，未知类型回退到正文',()=>{
  const view = (kind,fields) => turnView({model:false,q:'问题',reply:{text:'原文',card:{kind,title:'标题',...fields}}},0)
  const schedule = view('schedule',{days:[{date:'今天',inSemester:false,courses:[]},{date:'明天',courses:[{name:'算法',location:'综合楼',periodLabel:'第 3 节'}]}]})
  assert.match(schedule.card.rows[0].note,/不在当前学期/)
  assert.match(schedule.text,/明天.*第 3 节.*综合楼/)
  const free = view('availability',{days:[{date:'周一',slots:[
    {startTime:'09:00',endTime:'11:00',netMinutes:70},{startTime:'14:00',endTime:'15:30',netMinutes:90}]}]})
  assert.match(free.text,/14:00.*净空闲 90/)
  assert.equal(free.card.rows[0].title,'09:00–11:00')
  assert.match(view('tasks',{items:[{title:'任务',status:'已逾期'}]}).text,/1 项已逾期/)
  assert.match(view('groups',{groups:[{name:'小组',members:[{name:'甲',isLeader:true}],memberCount:1}]}).card.rows[0].note,/甲（组长）/)
  assert.match(view('report',{items:[{title:'周报',status:'active'}]}).text,/进行中 1/)
  assert.match(view('notifications',{items:[{title:'消息'}]}).text,/不会标为已读/)
  assert.equal(view('unknown',{}).text,'原文')
})

test('通用问答跨分块还原汉字和表情，无分块时单次请求兼容完整正文',async () => {
  const output = lines({delta:'回答😊'},{delta:'\n百分号 %'},{usage},{done:true})
  const received = []
  let calls = 0
  global.wx = {
    canIUse: () => true,
    request(opts) {
      calls++
      const handle = {onChunkReceived(cb){handle.receive = cb}}
      queueMicrotask(() => {
        if (opts.enableChunked) {
          for (const byte of new TextEncoder().encode(output)) handle.receive({data:Uint8Array.of(byte).buffer})
          opts.success({statusCode:200,data:''})
        } else opts.success({statusCode:200,data:output})
      })
      return handle
    },
  }
  const observer = {preview:text=>received.push(text)}
  const streamed = await api.assistant({...body,model:true},observer)
  assert.equal(received[0],'回答😊')
  assert.equal(streamed.text,'回答😊\n百分号 %')
  assert.deepEqual(streamed.usage,usage)
  wx.canIUse = () => false
  assert.deepEqual(await api.assistant({...body,model:true},observer),streamed)
  assert.equal(calls,2)
})

test('停止生成后忽略旧分块和迟到的成功响应，下一轮不会包含残缺上下文',async t=>{
  const {p,requests} = pageFor(t)
  let finish, notify, stopped = 0
  api.assistant.mock.mockImplementationOnce((_,observer) => {
    observer.onTask({abort(){stopped++}})
    notify = observer.preview
    return new Promise(resolve=>{finish=resolve})
  })
  p.chooseMode(mode('model'))
  const running = query(p,'第一轮')
  notify('片段')
  assert.equal(p.data.partial,'片段')
  p.stop()
  assert.equal(stopped,1)
  assert.equal(p.data.partial,'')
  assert.equal(p.data.input,'第一轮')
  assert.equal(p.data.busy,false)
  await query(p,'第二轮')
  notify('旧片段')
  finish({text:'旧结果'})
  await running
  assert.deepEqual(requests[0].history,[])
  assert.equal(p.data.turns.length,1)
  assert.equal(p.data.turns[0].q,'第二轮')
  assert.doesNotMatch(JSON.stringify(p.data),/旧片段|旧结果/)
})

test('卡片展开、复制周报和时段使用原快照，退出后拒绝旧页面复制',async t=>{
  const {p}=pageFor(t)
  const copied=[]
  wx.setClipboardData=({data})=>copied.push(data)
  const report = {kind:'report',title:'周报',markdown:'## 本周',items:Array.from({length:5},(_,i)=>({title:'条目'+i,status:'active',statusLabel:'进行中'}))}
  api.assistant.mock.mockImplementationOnce(async()=>({text:'报告',card:report}))
  await query(p,'周报')
  p.expand(event({pos:0}))
  assert.equal(p.data.turns[0].expanded,true)
  p.copy(event({index:0}))
  api.assistant.mock.mockImplementationOnce(async()=>({text:'时段',card:{kind:'availability',title:'空闲',days:[],copyNotice:'模拟可用时段'}}))
  await query(p,'空闲')
  p.copy(event({index:1}))
  p.onUnload()
  p.copy(event({index:1}))
  assert.deepEqual(copied,['## 本周','模拟可用时段'])
})

test('侧栏工具仅走站内查询，切换时丢弃迟到历史，输入草稿不会被覆盖',async t=>{
  const {p,requests}=pageFor(t)
  let release
  t.mock.method(api,'assistantChats',()=>new Promise(resolve=>{release=resolve}))
  const loading = p.openDrawer()
  assert.equal(p.data.loading,true)
  p.tools()
  release({conversations:[{id:3,title:'刚才的对话'}]})
  await loading
  assert.equal(p.data.drawerTab,'tools')
  assert.equal(p.data.loading,false)
  assert.deepEqual(p.data.chats,[])
  assert.equal(p.data.toolGroups.flatMap(g=>g.items).length,10)
  p.chooseMode(mode('model'))
  await p.useTool(event({group:1,index:0}))
  assert.equal(p.data.historyOpen,false)
  assert.equal(p.data.mode,'local')
  assert.equal(requests[0].question,'已注册的实验室成员有哪些？')
  assert.equal(requests[0].model,false)
  assert.equal(requests[0].smart,false)
  p.input({detail:{value:'还没问完'}})
  p.tools()
  await p.useTool(event({group:0,index:1}))
  assert.equal(p.data.input,'还没问完')
  assert.equal(requests.length,1)
  p.tools()
  p.newChat()
  assert.equal(p.data.historyOpen,false)
  assert.equal(p.data.conversationId,0)
})

test('临时对话的侧栏只显示工具，退出后恢复原会话，关闭临时页不会读取历史',async t=>{
  const {p,requests}=pageFor(t)
  t.mock.method(api,'assistantChats',()=>assert.fail('temporary mode must not load saved chats'))
  await query(p,'普通问题')
  p.toggleTemporary()
  p.openDrawer()
  await p.history()
  assert.equal(p.data.drawerTab,'tools')
  await p.useTool(event({group:2,index:0}))
  assert.equal(requests[1].ephemeral,true)
  assert.equal(requests[1].conversationId,undefined)
  p.openDrawer()
  p.toggleTemporary()
  assert.equal(p.data.historyOpen,false)
  assert.equal(p.data.ephemeral,false)
  assert.equal(p.data.turns[0].q,'普通问题')
})

test('底栏选项可取消，切换不立即发送，点击发送才使用新模式',async t=>{
  const {p,requests}=pageFor(t)
  p.input({detail:{value:'什么是递归'}})
  p.openMenu(event({menu:'mode'}))
  assert.equal(p.data.menu,'mode')
  p.closeMenu()
  assert.equal(p.data.mode,'local')
  assert.equal(p.data.input,'什么是递归')
  p.openMenu(event({menu:'mode'}))
  p.chooseMode(mode('model'))
  assert.equal(p.data.menu,'')
  assert.match(p.data.hint,/外部模型/)
  p.openMenu(event({menu:'detail'}))
  p.toggleDetail(event({detail:'full'}))
  assert.equal(p.data.menu,'')
  assert.equal(requests.length,0)
  await p.send()
  assert.equal(requests[0].model,true)
  assert.equal(requests[0].detail,true)
})

test('通用问答按本站响应头展示成果和草稿，下一轮通用聊天不带任务资料',async t=>{
  const real = api.assistant
  const {p,requests}=pageFor(t)
  p.chooseMode(mode('model'))
  const fields = [{label:'验收意见',value:'补充附件'}]
  const card = {kind:'delivery',title:'模拟工作',fields}
  const answer = async payload => {
    global.wx.request = opts => opts.success({statusCode:200,header:{'X-HenuBCI-Response-Mode':'local'},
      data:lines({delta:'站内回复',card},{done:true})})
    return real(payload)
  }
  api.assistant.mock.mockImplementationOnce(answer)
  await query(p,'查看任务 #3 的成果')
  assert.equal(p.data.turns[0].card.rows[0].note,'补充附件')
  Object.assign(card,{kind:'action_draft',actionKind:'submit_result',status:'pending',draftId:51,editable:{description:''}})
  api.assistant.mock.mockImplementationOnce(answer)
  await query(p,'提交任务 #3')
  assert.equal(p.data.turns[1].actionPending,true)
  const tap = event({index:1})
  t.mock.method(api,'assistantActionConfirm',async(id,edits)=>{
    assert.equal(id,51)
    assert.equal(edits.description,'已补充')
    return {card:{...card,status:'confirmed',result:{summary:'交付完成'}}}
  })
  await p.confirmDraft(tap)
  assert.equal(api.assistantActionConfirm.mock.callCount(),0)
  p.draftInput({...tap,detail:{value:'已补充'}})
  await Promise.all([p.confirmDraft(tap),p.confirmDraft(tap)])
  assert.equal(api.assistantActionConfirm.mock.callCount(),1)
  assert.equal(p.data.turns[1].text,'交付完成')
  await query(p,'通用问题')
  assert.deepEqual(requests.at(-1).history,[])
})

test('布置任务保留输入，附件只传站内编号，未填完不能确认，断网后只读核对',async t => {
  const {p,requests} = pageFor(t)
  p.input({detail:{value:'给视觉组布置一个任务，提交报告'}})
  p.tools()
  await p.useTool(event({group:1,index:3}))
  assert.equal(p.data.composing,true)
  assert.equal(requests.length,0)
  assert.match(p.data.input,/视觉组/)
  const files = require('../miniprogram/utils/files')
  t.mock.method(files,'upload',async()=>['file-id'])
  const card = {kind:'action_draft',actionKind:'create_task',title:'待发布任务',status:'pending',
    fields:[{label:'README',value:'## 要求\n- [ ] 检查'}]}
  let latest
  api.assistant.mock.mockImplementation(async body => {
    const previous = latest?.draftId
    requests.push(body)
    latest = {...card,draftId:requests.length,taskChat:{incomplete:!previous,previous,
      count:requests.length>=3?2:1,selected:requests.length>=3?2:1}}
    return {text:'任务草稿',card:latest,conversationId:42}
  })
  t.mock.method(api,'assistantActionConfirm',async()=>{throw new Error('超时')})
  t.mock.method(api,'assistantAction',async()=>({card:{...latest,status:'confirmed',result:{summary:'已发布两项任务'}}}))
  api.assistantAction.mock.mockImplementationOnce(async()=>{throw new Error('断网')})
  await p.send()
  assert.equal(p.data.turns[0].card.rows[0].lines[1].text,'☐ 检查')
  await p.confirmDraft(event({index:0}))
  assert.equal(api.assistantActionConfirm.mock.callCount(),0)
  await query(p,'下周五截止')
  await query(p,'再加一个任务：整理代码')
  assert.equal(p.data.activeTask,2)
  p.input({detail:{value:'README 补充使用步骤'}})
  let picked
  wx.chooseMessageFile = ({success})=>{picked=success({tempFiles:[{path:'dummy',name:'表.txt',size:9}]})}
  p.chooseTaskFile()
  await picked
  assert.equal(p.data.input,'README 补充使用步骤')
  assert.deepEqual(requests.at(-1).taskChat,{compose:true,previous:3,attachment:'file-id'})
  await p.send()
  assert.ok(requests.every(b=>!b.model && !b.smart && !b.history.length))
  assert.equal(requests.at(-1).taskChat.previous,4)
  assert.equal(p.data.turns.filter(turn=>turn.actionPending).length,1)
  const click = event({index:4})
  await Promise.all([p.confirmDraft(click),p.confirmDraft(click)])
  assert.deepEqual(api.assistantActionConfirm.mock.calls[0].arguments,[5,{},'c:42'])
  assert.equal(p.data.turns.at(-1).needsCheck,true)
  await p.confirmDraft(click)
  await p.checkDraft(click)
  assert.equal(api.assistantActionConfirm.mock.callCount(),1)
  assert.equal(api.assistantAction.mock.callCount(),2)
  assert.equal(p.data.turns.at(-1).text,'已发布两项任务')
  assert.equal(p.data.composing,false)
})

test('AI 接入在小程序内切换客户端，复制该客户端专属配置链接',async t => {
  const {p} = pageFor(t)
  const options = ['Codex','反重力'].map(name=>({name,setup:'添加'+name,auth:'授权',verify:'验证',problem:'排错'}))
  api.assistant.mock.mockImplementationOnce(async body=>{
    assert.equal(body.model,false)
    assert.equal(body.taskChat,undefined)
    return {text:'指南',card:{kind:'connection',selected:'Codex',options},conversationId:42}
  })
  p.input({detail:{value:'保留未发出的任务'}})
  p.tools()
  await p.useTool(event({group:3,index:0}))
  assert.equal(p.data.input,'保留未发出的任务')
  assert.equal(p.data.turns[0].guide.name,'Codex')
  p.chooseClient({...event({pos:0}),detail:{value:'1'}})
  assert.equal(p.data.turns[0].guide.setup,'添加反重力')
  p.recent()
  assert.equal(p.data.turns[0].guideIndex,1)
  let link
  wx.setClipboardData = ({data})=>{link=data}
  p.copyClientLink(event({pos:0}))
  assert.equal(decodeURIComponent(link),'https://schedule.henubci.cn/ai-connect?client=反重力')
})

test('错名只点选当前草稿的候选，选人不触发发布',async t=>{
  const {p,requests} = pageFor(t)
  t.mock.method(api,'assistantActionConfirm',async()=>assert.fail('选人不能发布'))
  api.assistant.mock.mockImplementation(async body=>{
    requests.push(body)
    const first = !body.taskChat.previous
    return {conversationId:42,lead:first?'你指的是「林嘉鹏」吗？':'',text:'请补充任务信息',
      followUps:first?['选林嘉鹏','不是']:[],card:{
        kind:'action_draft',actionKind:'create_task',draftId:requests.length,status:'pending',title:'补充任务信息',
        fields:[{label:'执行人',value:first?'待核对姓名':'林嘉鹏'}],
        taskChat:{incomplete:true,previous:body.taskChat.previous,count:1,selected:1}
      }}
  })
  await query(p,'布置任务给林嘉棚')
  const turn = p.data.turns[0]
  assert.match(turn.lead,/你指的是/)
  assert.equal(turn.incomplete,true)
  await p.prompt(event({local:true,text:turn.followUps[0]}))
  assert.equal(requests[1].taskChat.previous,1)
  assert.equal(requests[1].question,'选林嘉鹏')
  assert.equal(requests[1].model,false)
  assert.equal(requests[1].smart,false)
  assert.equal(api.assistantActionConfirm.mock.callCount(),0)
})
