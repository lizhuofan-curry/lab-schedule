const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const {weekView,weekCourses}=require('../miniprogram/utils/calendar')
const {readDay,matches}=require('../miniprogram/utils/free-week')
const api=require('../miniprogram/utils/api')
const semester={id:4,startDate:'2099-01-07',endDate:'2099-01-16',name:'模拟学期',weekCount:2}
const event=dataset=>({currentTarget:{dataset}})
function page(name){
  let p
  global.Page=spec=>{p=spec}
  const file=require.resolve('../miniprogram/pages/'+name)
  delete require.cache[file]
  require(file)
  p.setData=patch=>{
    for(const [key,value] of Object.entries(patch)){
      const item=/^items\[(\d+)\]$/.exec(key)
      if(item)p.data.items[Number(item[1])]=value
      else p.data[key]=value
    }
  }
  return p
}
let user
beforeEach(()=>{
  global.wx={showToast(){},pageScrollTo(){},stopPullDownRefresh(){}}
  const ids=Array.from({length:11},(_,i)=>i+1)
  user={id:1,checkedAt:Date.now(),planner:{member:0,week:1,selected:0,ids,names:ids.map(id=>'成员'+id)}}
  api.viewer=()=>user
  api.calendar=async()=>({semester,periods:[]})
})

test('北京时间周中开学，跨周滑动、课程标记和末周截止日一致',async()=>{
  const view=t=>weekView(semester,0,Date.parse('2099-01-'+t+'Z'))
  assert.deepEqual(view('13T15:59').days.map(d=>d.weekday),[3,4,5,6,7,1,2])
  assert.equal(view('13T15:59').selected,6)
  assert.equal(view('13T16:00').week,2)
  assert.equal(view('16T16:00').current,3)
  const p=page('schedule/index')
  api.schedule=async(id,semesterId,week)=>({member:{id},courses:[{id:1,name:'示例',semesterId,
    weeks:[week],weekday:3,startPeriod:1,endPeriod:2}]})
  await p.onShow()
  assert.equal(p.data.lessons[0].period,'第 1–2 节')
  assert.equal(p.data.days[0].count,1)
  p.goDay(6)
  assert.equal(p.data.lessons.length,0)
  await p.goDay(7)
  assert.equal(p.data.lessons.length,1)
  assert.equal(p.data.lastDate,'1月16日')
  p.goDay(2)
  p.goDay(3)
  assert.equal(p.data.selected,2)
  p.onUnload()
})
test('拒绝成员、学期、教学周与当前选择不一致的课表和时段',()=>{
  for(const invalid of [{member:{id:2}},{courses:[{semesterId:9}]},{courses:[{weeks:[2]}]}])
    assert.throws(()=>weekCourses({courses:[],...invalid},1,semester,1),/成员或教学周/)
  const data={semester,days:[{weekday:3,ranges:[]}]}
  for(const members of [[{id:1},{id:3}],[{id:1},{id:2},{id:1}]])
    assert.throws(()=>readDay({...data,members},semester,1,2,semester.startDate,[1,2]),/查询成员/)
  data.days[0].meetingRanges=[{startTime:'08:00',endTime:'09:40',durationMinutes:90,elapsedMinutes:90}]
  assert.throws(()=>readDay(data,semester,1,2,semester.startDate),/时段格式/)
})
test('多人勾选跨搜索保留，取消不查询，确认只查一次，短周不请求学期外日期',async()=>{
  const p=page('free/index')
  const calls=[]
  user.planner.week=2
  api.free=async(ids,week,weekday)=>{
    calls.push({ids,week,weekday})
    return {semester,members:ids.map(id=>({id})),days:[{week,weekday,ranges:[]}]}
  }
  await p.onShow()
  p.openMembers(event({mode:'extra'}))
  p.chooseOption(event({index:0}))
  p.closeChoices()
  assert.deepEqual(p.data.extra,[])
  p.openMembers(event({mode:'extra'}))
  p.chooseOption(event({index:0}))
  p.searchMembers({detail:{value:'成员11'}})
  p.chooseOption(event({index:0,memberIndex:1}))
  assert.equal(p.data.choice.count,2)
  p.chooseOption(event({index:0,memberIndex:10}))
  assert.equal(p.data.choice.count,3)
  assert.equal(calls.length,1)
  await p.applyChoices()
  assert.deepEqual(calls[1],{ids:[1,2,11],week:2,weekday:3})
  await p.toggleWeek()
  assert.deepEqual(calls.slice(1).map(r=>r.weekday).sort(),[3,4,5])
  p.onUnload()
})
test('旧接口按网页组会合同计算净时长和跨度，20 分钟课间可跨越',()=>{
  const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
  for(const {gap,minimum,net,elapsed} of require('../contracts/meeting-v1.json')){
    const periods=[480,525+gap].map((t,i)=>({periodNo:i+1,startTime:time(t),endTime:time(t+45)}))
    const days=[{ranges:[{startPeriod:1,endPeriod:2}]}]
    const ranges=matches(readDay({semester,days,periods},semester,1,2,semester.startDate),minimum)
    assert.deepEqual(ranges.map(r=>r.netMinutes),net)
    assert.deepEqual(ranges.map(r=>r.elapsedMinutes),elapsed)
  }
})
test('工作台按轮次和交付主体定位待验收成果，过期版本和已退出成员无操作入口',async()=>{
  const bench=page('workbench/index')
  let url
  wx.navigateTo=o=>{url=o.url}
  bench.onLoad({section:'review'})
  bench.open(event({id:7,round:9,submission:32}))
  assert.equal(url,'/pages/tasks/detail?id=7&roundId=9&submission=32')
  for(const delivery of ['shared','individual']){
    const subjectKey=delivery==='shared'?'shared':'member:2:1'
    const t={id:7,currentRound:1,publisherId:1,status:'active',targetExclusions:[],files:[],
      rounds:[{id:9,number:1,delivery}],members:[{studentId:2,generation:1,roundId:9,active:true}],
      submissions:[2,1].map(version=>({roundId:9,id:30+version,version,subjectKey,status:'pending'}))}
    api.task=async()=>t
    const p=page('tasks/detail')
    p.onLoad({id:7,roundId:9,submission:32})
    await p.fetchDetail()
    assert.equal(p.data.focusId,32)
    assert.equal(p.data.d.reviewCount,1)
    p.targetSubmission=31
    p.render(1)
    assert.equal(p.data.onlyReview,false)
    assert.match(p.data.reviewNotice,/状态已变化/)
    t.members[0].active=false
    p.targetSubmission=32
    p.render(1)
    assert.equal(p.data.d.reviewCount,0)
    assert.equal(p.data.focusId,0)
  }
})
test('任务搜索显示完整匹配数，列表按 24 条加载',()=>{
  const p=page('tasks/list')
  p.all=Array.from({length:33},(_,id)=>({id,title:'课题'+id,publisher:'甲'}))
  p.listOwner=user
  p.data.query='课题'
  p.filter()
  assert.equal(p.data.matched,33)
  assert.equal(p.data.items.length,24)
  p.onReachBottom()
  assert.equal(p.data.items.length,33)
})
test('工作记录按成员隔离，查看他人只能请求近期，拒绝错页且保留旧页',async()=>{
  const p=page('work/index')
  p.user=user
  p.ids=[1,2]
  api.workList=async(id,scope)=>({scope,records:[{id:1,studentId:id,description:'示例'}]})
  await p.load(1,'all',[null])
  assert.equal(p.data.scope,'recent')
  assert.equal(p.data.own,false)
  p.edit()
  assert.equal(p.data.draft,null)
  api.workList=async()=>({scope:'recent',records:[{studentId:1,description:'不能覆盖'}]})
  await assert.rejects(p.load(1,'recent',[null]),/当前成员/)
  assert.equal(p.data.items[0].summary,'示例')
})
