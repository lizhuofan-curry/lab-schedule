const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
function page(path){
  let spec
  global.Page=p=>{spec=p}
  const file=require.resolve('../miniprogram/pages/'+path)
  delete require.cache[file]
  require(file)
  return {...spec,data:{...spec.data},setData(p){Object.assign(this.data,p)}}
}
let user,calls,inbox
const options=['assignment','delivery','review','deadline'].map(kind=>({kind,template:'mock-'+kind,active:false}))
const tap=kind=>inbox.changeReminder({currentTarget:{dataset:{kind}}})
beforeEach(async()=>{
  user={id:7,guest:false,checkedAt:Date.now()}
  calls=[]
  api.viewer=()=>user
  api.inbox=async()=>({messages:[],unread:0})
  api.reminders=async body=>{
    if(!body)return {options}
    calls.push(body)
    return {ok:true}
  }
  global.wx={stopPullDownRefresh(){},showToast(){},
    login({success}){success({code:'mock'})},
    requestSubscribeMessage({tmplIds,success}){
      assert.equal(tmplIds.length,1)
      success({[tmplIds[0]]:'accept'})
    }}
  inbox=page('reminders/index')
  await inbox.onLoad()
  await inbox.onShow()
})
test('四项均可单独授权一次，取消不再次请求授权',async()=>{
  assert.equal(inbox.data.reminders.length,4)
  for(const {kind,template} of options){
    const saved=wx.requestSubscribeMessage
    await tap(kind)
    assert.deepEqual(calls.pop(),{action:'subscribe',kind,template,code:'mock'})
    wx.requestSubscribeMessage=()=>assert.fail()
    await tap(kind)
    assert.deepEqual(calls.pop(),{action:'cancel',kind})
    wx.requestSubscribeMessage=saved
  }
})
test('拒绝、授权失败、切换身份不保存，不影响站内消息',async()=>{
  wx.requestSubscribeMessage=o=>o.success({'mock-review':'reject'})
  await tap('review')
  wx.requestSubscribeMessage=o=>o.fail()
  await tap('assignment')
  wx.requestSubscribeMessage=o=>{user={id:9};o.success({'mock-review':'accept'})}
  await tap('review')
  assert.deepEqual(calls,[])
  assert.equal(inbox.data.error,'')
})
test('防止连续点击，未绑定、旧后端、游客都不能订阅',async()=>{
  await Promise.all([tap('delivery'),tap('delivery')])
  assert.equal(calls.length,1)
  api.reminders=async()=>({options:[],bind:true})
  await inbox.onShow()
  assert.equal(inbox.data.needsBind,true)
  api.reminders=async()=>{throw Error('404')}
  await inbox.onShow()
  assert.equal(inbox.data.reminders.length,0)
  assert.equal(inbox.data.needsBind,false)
  user.guest=true
  await tap('review')
  assert.equal(calls.length,1)
})
test('微信提醒链接仅接受有效任务和轮次，导航只消费一次',()=>{
  const paths=[]
  wx.navigateTo=wx.reLaunch=({url})=>paths.push(url)
  const login=page('index/index')
  login.onLoad({task:'2&other=1',round:'8'})
  assert.deepEqual(paths,[])
  login.onLoad({task:'2',round:'8'})
  const list=page('tasks/list')
  list.refresh=()=>{}
  list.onShow()
  list.onShow()
  assert.deepEqual(paths,['/pages/tasks/list','/pages/tasks/detail?id=2&roundId=8'])
})
test('冷启动登录成功后回到任务，游客仍进课表',async()=>{
  for(const guest of [true,false]){
    const login=page('index/index')
    user=null
    api.enter=async()=>{}
    api.members=async()=>[{studentNo:'a',id:1,name:'mock'}]
    api.identify=()=>{user={guest}}
    let target
    wx.reLaunch=({url,success})=>{target=url;success()}
    login.onLoad({task:'3',round:'9'})
    login.run=fn=>{login.result=fn()}
    login.enter(guest,'a','mock')
    await login.result
    assert.equal(target,guest?'/pages/schedule/index':'/pages/tasks/list')
    assert.equal(user.pendingTask,guest?undefined:'/pages/tasks/detail?id=3&roundId=9')
  }
})

test('我的页面分别进入消息中心和微信提醒，旧服务异常仍可查看消息',async()=>{
  const me=page('me/index')
  const paths=[]
  wx.navigateTo=o=>paths.push(o.url)
  await me.onShow()
  me.showInbox()
  me.showReminders()
  api.reminders=async()=>{throw Error('offline')}
  await me.onShow()
  me.showReminders()
  me.showInbox()
  assert.deepEqual(paths,['/pages/inbox/index','/pages/reminders/index','/pages/inbox/index'])
})

test('批量订阅按三项加一项分组，每项单独登录，已订阅的不再申请',async()=>{
  const groups=[]
  wx.requestSubscribeMessage=({tmplIds,success})=>{
    groups.push(tmplIds)
    success(Object.fromEntries(tmplIds.map(id=>[id,'accept'])))
  }
  let n=0
  wx.login=({success})=>success({code:String(++n)})
  await Promise.all([tap('group'),tap('group')])
  assert.deepEqual(inbox.data.pending.map(o=>o.kind),['delivery'])
  await tap('group')
  await tap('group')
  assert.deepEqual(groups,[['mock-assignment','mock-deadline','mock-review'],['mock-delivery']])
  assert.deepEqual(calls.map(c=>c.code),['1','2','3','4'])
  assert.ok(calls.every(c=>c.action==='subscribe'))
})
test('批量部分拒绝或登记失败时继续处理其他项，只确认成功的项',async()=>{
  wx.requestSubscribeMessage=o=>o.success({'mock-assignment':'accept','mock-deadline':'reject','mock-review':'accept'})
  api.reminders=async body=>{
    calls.push(body.kind)
    if(body.kind==='assignment')throw Error('timeout')
    return {ok:true}
  }
  await tap('group')
  assert.deepEqual(calls,['assignment','review'])
  assert.deepEqual(inbox.data.reminders.filter(o=>o.active).map(o=>o.kind),['review'])
  assert.equal(inbox.data.reminderBusy,'')
})
test('任务按当前轮次、交付状态和本人角色提供订阅',()=>{
  const {suggestions}=require('../miniprogram/utils/task-reminders')
  const task={status:'active',currentRound:2,publisherId:9,rounds:[{number:2,id:8,delivery:'shared',deadline:new Date(Date.now()+3600000).toISOString()}],
    members:[{roundId:8,active:true,studentId:7}],submissions:[]}
  assert.deepEqual(suggestions(task,1,7),[])
  assert.deepEqual(suggestions(task,2,9),['delivery'])
  assert.deepEqual(suggestions(task,2,7),['deadline'])
  task.submissions.push({roundId:8,subjectKey:'shared',version:1,authorId:7,status:'pending'})
  assert.deepEqual(suggestions(task,2,7),['review'])
  task.submissions.push({roundId:8,subjectKey:'shared',version:2,authorId:8,status:'pending'})
  assert.deepEqual(suggestions(task,2,7),[])
  task.status='completed'
  assert.deepEqual(suggestions(task,2,9),[])
})
test('详情页拒绝、成功、重复点击均不写任务或清空草稿',async()=>{
  const p=page('tasks/detail')
  p.setData({body:'草稿',links:'https://example.org',uploads:[{name:'文件'}]})
  await p.loadShortcuts(['review'])
  const click=()=>p.quickSubscribe({currentTarget:{dataset:{kind:'review'}}})
  const orig=wx.requestSubscribeMessage
  wx.requestSubscribeMessage=o=>o.success({'mock-review':'reject'})
  await click()
  assert.equal(calls.length,0)
  wx.requestSubscribeMessage=orig
  await Promise.all([click(),click()])
  assert.equal(calls.length,1)
  assert.deepEqual(p.data.shortcuts,[])
  assert.equal(p.data.body,'草稿')
  assert.equal(p.data.uploads[0].name,'文件')
  assert.equal(p.data.links,'https://example.org')
})
test('任务页忽略过期查询、已订阅项和不可用服务，账号切换不登记',async()=>{
  const p=page('tasks/list')
  let finish
  api.reminders=()=>new Promise(resolve=>{finish=resolve})
  const stale=p.loadShortcuts(['assignment'])
  api.reminders=async()=>({options:options.map(o=>({...o,active:true}))})
  await p.loadShortcuts(['assignment'])
  finish({options})
  await stale
  assert.deepEqual(p.data.shortcuts,[])
  api.reminders=async()=>{throw Error('offline')}
  await p.loadShortcuts(['assignment'])
  assert.equal(p.data.error,'')
  api.reminders=async body=>body?calls.push(body):{options}
  await p.loadShortcuts(['assignment'])
  wx.login=o=>{user={id:99};o.success({code:'mock'})}
  await p.quickSubscribe({currentTarget:{dataset:{kind:'assignment'}}})
  assert.deepEqual(calls,[])
})
