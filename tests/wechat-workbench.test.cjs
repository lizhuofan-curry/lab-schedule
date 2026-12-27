const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const api=require('../miniprogram/utils/api')
const calendar=require('../miniprogram/utils/task-calendar')
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function page(path){
  let spec
  global.Page=p=>{spec=p}
  const file=require.resolve('../miniprogram/pages/'+path)
  delete require.cache[file]
  require(file)
  return {...spec,data:{...spec.data},setData(p){
    for(const [key,value] of Object.entries(p)){
      const match=key.match(/^rows\[(\d+)\]$/)
      if(match)this.data.rows[+match[1]]=value
      else this.data[key]=value
    }
  }}
}
const event=dataset=>({currentTarget:{dataset}})
const result={day:calendar.today(),todo:1,courses:2,due:0,review:3,rows:[]}
let user,urls
beforeEach(()=>{
  user={id:4,guest:false,name:'测试',checkedAt:Date.now(),planner:{member:2}}
  api.viewer=()=>user
  urls=[]
  global.wx={navigateTo:o=>urls.push(o.url),reLaunch:o=>urls.push(o.url),stopPullDownRefresh(){}}
})
test('空闲、任务和工作只从底栏直达，我的保留消息、提醒和个人概览',()=>{
  const markup=readFileSync(require.resolve('../miniprogram/pages/me/index.wxml'),'utf8')
  assert.doesNotMatch(markup,/任务协作|工作记录|共同空闲|bindtap="open"/)
  const tabs=require('../miniprogram/app.json').tabBar.list
  for(const path of ['pages/free/index','pages/tasks/list','pages/work/index']){
    assert.equal(tabs.filter(tab=>tab.pagePath===path).length,1)
    assert.ok(!markup.includes(path))
  }
  const me=page('me/index')
  for(const action of ['workbench','showInbox','showReminders','manage','logout']){
    assert.ok(markup.includes('bindtap="'+action+'"'))
    assert.equal(typeof me[action],'function')
  }
  me.setData({guest:false,canRemind:true})
  me.showInbox()
  me.showReminders()
  me.setData({guest:true})
  me.showInbox()
  me.showReminders()
  assert.deepEqual(urls,['/pages/inbox/index','/pages/reminders/index'])
})
test('我的先渲染、快速离开不查询、再进入复用概览，切换用户不泄漏',async()=>{
  const p=page('me/index')
  let calls=0
  api.workbench=async()=>{calls++;return result}
  p.onShow()
  assert.equal(p.data.name,user.name)
  assert.equal(calls,0)
  p.onHide()
  await wait(180)
  assert.equal(calls,0)
  p.onShow()
  await wait(180)
  assert.equal(p.data.metrics[3].value,3)
  p.onShow()
  assert.equal(calls,1)
  p.workbench(event({key:'due'}))
  assert.deepEqual(urls,['/pages/workbench/index?section=due'])
  user={id:8,guest:true}
  p.onShow()
  p.workbench(event({}))
  assert.equal(urls.length,1)
  p.onHide()
})
test('工作台隔离慢响应、正确跳转当前轮次，游客不读取',async()=>{
  let finish
  api.workbench=section=>section==='todo'?new Promise(r=>{finish=r}):Promise.resolve({...result,rows:[{id:5,round_id:7,submission_id:1}]})
  const p=page('workbench/index')
  p.onLoad({section:'todo'})
  const old=p.onShow()
  await p.select(event({key:'review'}))
  finish(result)
  await old
  assert.equal(p.data.rows[0].id,5)
  p.open(event({id:5,round:7}))
  assert.equal(urls[0],'/pages/tasks/detail?id=5&roundId=7')
  user.guest=true
  api.workbench=()=>assert.fail()
  p.onLoad({})
  await p.onShow()
  assert.equal(urls.at(-1),'/pages/index/index')
})
test('月历按北京时间跨年、闰月、周一开头，保留无截止任务在列表中',()=>{
  const {row}=require('../miniprogram/utils/tasks')
  assert.equal(calendar.month('2026-12-31',1).prefix,'2027-01')
  assert.equal(calendar.month('2024-02-13').days.at(-1).n,29)
  assert.equal(calendar.month('2026-12-01').days[1].n,1)
  const tasks=[row({id:1}),row({id:2,deadline:'2026-12-31T16:30Z'})]
  const v=calendar.calendarRows(tasks,'2027-01-01')
  assert.equal(v.items.length,1)
  assert.equal(v.items[0].id,2)
  assert.equal(v.days.find(d=>d.n===1).count,1)
  assert.equal(tasks.length,2)
})
test('课表仅在日历加载，同周复用、跨周重取、学期外不误用、保留原课表选择',async()=>{
  let n=0
  api.calendar=async id=>{
    assert.equal(id,4)
    return {semester:{id:11,startDate:'2026-12-07',endDate:'2026-12-20',weekCount:2},periods:[]}
  }
  api.schedule=async(id,term,week)=>{
    n++
    return {courses:[{weekday:2,startPeriod:1,endPeriod:2,name:'第'+week+'周'}]}
  }
  const p=page('tasks/list')
  p.data.day='2026-12-07'
  await p.loadCourses()
  assert.equal(n,0)
  p.data.calendar=true
  await p.loadCourses()
  p.data.day='2026-12-08'
  await p.loadCourses()
  assert.equal(n,1)
  assert.equal(p.data.lessons[0].name,'第1周')
  p.data.day='2026-12-15'
  await p.loadCourses()
  assert.equal(p.data.lessons[0].name,'第2周')
  p.data.day='2026-12-22'
  await p.loadCourses()
  assert.equal(n,2)
  assert.equal(p.data.lessons.length,0)
  assert.deepEqual(user.planner,{member:2})
})
test('检索按任务下钻、分页、跳转指定轮次，不改已读状态',async()=>{
  const calls=[]
  api.markRead=api.clearRead=()=>assert.fail()
  api.searchInbox=async q=>{
    calls.push(q)
    return {messages:[{id:q.before?2:6,taskId:4,title:'任务',roundId:q.before?2:3}],nextCursor:q.before?null:6}
  }
  const p=page('inbox/explore')
  await p.onLoad({mode:'group',unread:'1'})
  await p.open(event({id:6}))
  assert.equal(calls[1].taskId,4)
  assert.equal(calls[1].grouped,false)
  assert.equal(calls[1].unread,true)
  await p.more()
  assert.equal(calls[2].before,6)
  assert.equal(p.data.rows.length,2)
  p.open(event({id:2}))
  assert.equal(urls[0],'/pages/tasks/detail?id=4&roundId=2')
  await p.filter(event({type:'category',value:'review'}))
  assert.equal(calls[3].category,'review')
  assert.equal(calls[3].grouped,true)
})
test('消息检索防抖、旧请求不能覆盖搜索结果、失败可重试',async()=>{
  let resolve,calls=0
  api.searchInbox=q=>{
    calls++
    if(!q.keyword)return new Promise(r=>{resolve=r})
    return Promise.resolve({messages:[{id:3,title:q.keyword}],nextCursor:null})
  }
  const p=page('inbox/explore')
  const first=p.onLoad({})
  for(const value of ['A','AB','ABC'])p.search({detail:{value}})
  await wait(360)
  resolve({messages:[]})
  await first
  assert.equal(calls,2)
  assert.equal(p.data.rows[0].title,'ABC')
  api.searchInbox=async()=>{throw Error('offline')}
  await p.refresh()
  assert.ok(p.data.error)
  assert.equal(p.data.busy,false)
})
