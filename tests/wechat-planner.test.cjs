const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const {withStatus}=require('../miniprogram/utils/day-status')
const {recommend}=require('../miniprogram/utils/free-week')
const importIssues=require('../miniprogram/utils/import-issues')
const term={id:7,name:'模拟学期',weekCount:2,startDate:'2099-01-05',endDate:'2099-01-18'}
const periods=[['08:00','08:45'],['08:55','09:40'],['10:00','10:45']].map(([startTime,endTime],i)=>({periodNo:i+1,startTime,endTime}))
const range={startTime:'08:00',endTime:'10:45',startPeriod:1,endPeriod:3,durationMinutes:135}
const input=value=>({detail:{value}})
const event=dataset=>({currentTarget:{dataset}})
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function page(path){
  let p
  global.Page=spec=>{p=spec}
  const file=require.resolve('../miniprogram/pages/'+path)
  delete require.cache[file]
  require(file)
  p.setData=patch=>Object.assign(p.data,patch)
  return p
}
function swipe(p,dx,dy=0){
  p.startSwipe({touches:[{clientX:120,clientY:20}]})
  return p.endSwipe({touches:[],changedTouches:[{clientX:120+dx,clientY:20+dy}]})
}
let owner,copies
beforeEach(()=>{
  copies=[]
  global.wx={showToast(){},stopPullDownRefresh(){},setClipboardData:o=>copies.push(o.data)}
  owner={id:1,checkedAt:Date.now(),planner:{member:0,selected:0,week:1,ids:[1,2],names:['模拟甲','模拟乙']}}
  api.viewer=()=>owner
  api.calendar=async()=>({semester:term,periods})
  api.schedule=async()=>({courses:[]})
  api.free=async(ids,week,weekday)=>({semester:term,days:[{week,weekday,ranges:[range]}]})
})
test('北京时间跨日、整点、课间和最后一节结束，只标记最近的下一节',()=>{
  const rows=periods.map(p=>({time:p.startTime,end:p.endTime}))
  const view=t=>withStatus(rows,'2027-01-01',Date.parse(t+'Z')).map(r=>r.status)
  assert.deepEqual(view('2026-12-31T15:59'),[undefined,undefined,undefined])
  assert.deepEqual(view('2026-12-31T23:35'),['25 分钟后',undefined,undefined])
  assert.deepEqual(view('2027-01-01T00:00'),['上课中','55 分钟后',undefined])
  assert.deepEqual(view('2027-01-01T00:45'),['已结束','10 分钟后',undefined])
  assert.deepEqual(view('2027-01-01T02:45'),Array(3).fill('已结束'))
})
test('滑动忽略纵向、短滑和首末越界，同周零请求，跨周同步选择',async()=>{
  const p=page('schedule/index')
  let calls=0
  api.schedule=async()=>{calls++;return {courses:[]}}
  await p.onShow()
  swipe(p,70);swipe(p,-15);swipe(p,-55,60)
  assert.equal(p.data.selected,0)
  swipe(p,-90)
  assert.equal(owner.planner.selected,1)
  p.goDay(6)
  assert.equal(calls,1)
  await swipe(p,-90)
  assert.deepEqual([owner.planner.week,owner.planner.selected,calls],[2,0,2])
  p.goDay(6);swipe(p,-90)
  assert.equal(calls,2)
  p.goDay(0);await swipe(p,70)
  assert.deepEqual([p.data.week,p.data.selected],[1,6])
  p.onHide()
})
test('搜索成员保留真实索引，空结果可恢复，切换至他人后不展示导入检查',async()=>{
  const p=page('schedule/index')
  owner.planner.names=Array.from({length:12},(_,i)=>'示例'+i)
  owner.planner.ids=owner.planner.names.map((_,i)=>i+1)
  await p.onShow()
  p.openMembers(event({}))
  p.searchMembers(input('无匹配'))
  assert.equal(p.data.choice.options.length,0)
  p.searchMembers(input(''))
  assert.equal(p.data.choice.options.length,12)
  p.searchMembers(input(' 例10 '))
  await p.chooseOption(event({index:0}))
  assert.equal(owner.planner.member,10)
  assert.equal(p.data.ownTerm,false)
  p.onHide()
})
test('只计算未来完整节次，不计休息时间，不拼接非连续区间，不包含过去日期',()=>{
  const days=['2026-12-31','2027-01-01','2027-01-02'].map((iso,index)=>({iso,index,ranges:[range]}))
  const now=Date.parse('2027-01-01T00:05Z')
  const slots=recommend(days,periods,90,now)
  assert.deepEqual(slots.map(r=>r.durationMinutes),[135,90])
  assert.equal(slots[1].startTime,'08:55')
  assert.equal(recommend(days,periods,120,now).length,1)
  const half={...range,durationMinutes:45}
  assert.deepEqual(recommend([{...days[2],ranges:[half,half]}],periods,60,now),[])
})
test('多成员按需推荐，最多两个并发，过滤不查网络，复制仅含日期时间和人数',async()=>{
  const p=page('free/index')
  p.data.extra=[1]
  let calls=0,active=0,peak=0
  const original=api.free
  api.free=async(...args)=>{
    assert.deepEqual(args[0],[1,2])
    calls++;peak=Math.max(peak,++active)
    await wait(2)
    active--
    const reply=await original(...args)
    if(args[2]===1)reply.days[0].ranges=[{...range,durationMinutes:45}]
    return reply
  }
  await p.onShow()
  p.holdSlot(event({slot:0}))
  assert.match(copies[0],/2 人.*\n2099-01-05/)
  assert.ok(!copies[0].includes('模拟'))
  p.setMinimum(input('2'))
  assert.deepEqual(p.data.ranges,[])
  assert.equal(calls,1)
  await p.toggleWeek()
  assert.equal(calls,7)
  assert.equal(peak,2)
  assert.deepEqual(p.data.suggestions.map(r=>r.index),[1,2,3])
  p.setMinimum(input('0'))
  assert.equal(p.data.ranges.length,1)
  assert.equal(calls,7)
  wx.showActionSheet=o=>o.success({tapIndex:1})
  p.holdSlot(event({weekly:'yes',slot:1}))
  assert.equal(copies[1].split('\n').length,4)
  p.chooseSlot(event({index:2}))
  assert.equal(p.data.weekOpen,false)
  assert.equal(owner.planner.selected,2)
  assert.equal(calls,7)
  owner={id:9}
  p.holdSlot(event({slot:0}))
  assert.equal(copies.length,2)
  p.onHide()
})
test('推荐缺日拒绝排名，失败可重试，隐藏页面后慢响应停止追加',async()=>{
  const p=page('free/index')
  await p.onShow()
  const original=api.free
  api.free=async()=>{throw Error('模拟网络中断')}
  await p.toggleWeek()
  assert.match(p.data.weekError,/重试/)
  assert.deepEqual(p.data.suggestions,[])
  assert.equal(p.data.ranges.length,1)
  api.free=original
  await p.toggleWeek()
  assert.equal(p.data.suggestions.length,3)
  p.cancelWeek()
  let calls=0
  api.free=async(...args)=>{calls++;await wait(10);return original(...args)}
  const job=p.toggleWeek()
  p.onHide()
  await job
  assert.equal(calls,2)
  assert.equal(p.data.weekOpen,false)
  assert.deepEqual(p.data.suggestions,[])
})
test('单双周、跨星期、相邻节次互不误判，冲突和重复只展示一次，保留服务端错误',()=>{
  const a={name:'甲',weekday:1,startPeriod:1,endPeriod:3,weeks:[1,3,5]}
  const b={...a,name:'乙',startPeriod:3,endPeriod:4,weeks:[2,3,4]}
  const check=(a,b)=>importIssues({rows:[],validCourses:[a,b]})
  for(const alt of [{weeks:[2,4]},{weekday:2},{startPeriod:4}])assert.deepEqual(check(a,{...b,...alt}),[])
  assert.match(check(a,a)[0],/重复/)
  const issues=importIssues({validCourses:[],rows:[
    {course:a,rowNumber:2,errors:['与第 3 行时间冲突']},
    {course:b,rowNumber:3,errors:['与第 2 门课程时间冲突','其他错误']}
  ]})
  assert.equal(issues.length,2)
  assert.match(issues[0],/甲.*乙.*时间冲突.*第 3 周.*周一第 3 节/)
  assert.match(issues[1],/其他错误/)
})
test('预览二次校验拦截遗漏冲突，不打开确认也不写入，分批展示问题',async()=>{
  const p=page('schedule/manage')
  await p.onLoad({id:7})
  const course={name:'甲',weekday:1,startPeriod:1,endPeriod:3,weeks:[1,3,5]}
  let attempts=0
  wx.showModal=()=>{attempts++}
  api.confirmImport=()=>{attempts++}
  p.showPreview({semester:term,changes:[],revision:1,rows:[],validCourses:Array(8).fill(course),errorCount:0})
  assert.equal(p.data.issues.length,6)
  assert.equal(p.data.issueCount,28)
  p.moreIssues()
  assert.equal(p.data['issues[17]'],p.problems[17])
  assert.equal(p.save,undefined)
  assert.throws(()=>p.showPreview({semester:{id:9}}),/学期/)
  assert.equal(attempts,0)
})
test('搜索连续输入只筛一次，清空与确认即时生效，离开后不刷新',async()=>{
  const p=page('tasks/list')
  p.listOwner=owner
  p.all=[{title:'Hello',publisher:'甲'},{title:'Hi',publisher:'乙'}]
  let calls=0
  const filter=p.filter
  p.filter=()=>{calls++;filter.call(p)}
  for(const s of ['h','he','hel'])p.search(input(s))
  assert.equal(calls,0)
  await wait(210)
  assert.equal(calls,1)
  assert.equal(p.data.items.length,1)
  p.search(input(''))
  assert.equal(p.data.items.length,2)
  p.search({...input('乙'),type:'confirm'})
  assert.equal(p.data.items[0].title,'Hi')
  p.search(input('甲'));p.onHide()
  await wait(210)
  assert.equal(calls,3)
})
test('不同日期、学期的结果不混入周推荐，改选成员后旧请求无法回写',async()=>{
  const p=page('free/index')
  await p.onShow()
  const original=api.free
  for(const wrong of [{date:'2026-01-01'},{week:2},{weekday:0}]){
    api.free=async()=>({semester:term,days:[{ranges:[range],...wrong}]})
    await p.toggleWeek()
    assert.match(p.data.weekError,/重试/)
  }
  api.free=async(...args)=>{await wait(10);return original(...args)}
  const job=p.toggleWeek()
  await p.choose(input(1))
  await job
  assert.equal(p.data.member,1)
  assert.equal(p.data.weekOpen,false)
  assert.deepEqual(p.data.suggestions,[])
  p.onHide()
})
test('相同标签页及未读数不重复跨层更新，变化时同步一次',()=>{
  const markTab=require('../miniprogram/utils/mark-tab')
  const log=[]
  const bar={data:{current:'pages/me/index',unread:0},setData:patch=>log.push(patch)}
  const p={route:bar.data.current,data:{unread:0},getTabBar:()=>bar,setData:patch=>log.push(patch)}
  markTab(p)
  assert.deepEqual(log,[])
  owner.unread=3
  markTab(p)
  assert.deepEqual(log,[{unread:3},{unread:3}])
})
test('长按复制当前卡片或筛选结果，取消、页面切换和过期菜单不会写剪贴板',async()=>{
  const p=page('free/index')
  const short={...range,durationMinutes:45}
  const late={...range,startTime:'14:00',endTime:'16:45'}
  api.free=async()=>({semester:term,days:[{ranges:[short,range,late]}]})
  await p.onShow()
  let menu
  wx.showActionSheet=o=>{menu=o}
  p.setMinimum(input('2'))
  p.holdSlot(event({slot:1}))
  assert.deepEqual(menu.itemList,['复制此时段','复制当天筛选结果'])
  assert.equal(copies.length,0)
  menu.success({tapIndex:0})
  assert.match(copies[0],/14:00/)
  assert.doesNotMatch(copies[0],/08:00/)
  p.holdSlot(event({slot:0}))
  menu.success({tapIndex:1})
  assert.equal(copies[1].split('\n').length,3)
  assert.doesNotMatch(copies[1],/净空闲 45 分钟/)
  p.holdSlot(event({slot:0}))
  p.setMinimum(input('0'))
  menu.success({tapIndex:1})
  p.holdSlot(event({slot:0}))
  p.onHide()
  menu.success({tapIndex:0})
  assert.equal(copies.length,2)
  const view=require('node:fs').readFileSync(require.resolve('../miniprogram/utils/planner.wxml'),'utf8')
  assert.equal(view.match(/catchlongpress="holdSlot"/g).length,2)
  assert.doesNotMatch(view,/复制当天|复制全部|copyFree/)
})
test('导入检查只允许本人，使用当前学期预览，切号丢弃迟到结果',async()=>{
  const p=page('schedule/manage')
  let login=0,calls=0
  wx.reLaunch=()=>login++
  owner.guest=true
  p.onLoad({id:'7'})
  assert.equal(login,1)
  assert.ok(!p.data.ready)
  owner.guest=false
  const m=page('schedule/manage')
  m.onLoad({id:'7'})
  api.members=async()=>[{id:2,studentNo:'other'},{id:1,studentNo:'self'}]
  api.importHenu=async(id,secret)=>{
    calls++
    assert.equal(id,'self')
    assert.equal(secret,'mock')
    return {semester:term,validCourses:[],rows:[]}
  }
  m.change(input('mock'))
  await m.check()
  assert.equal(m.password,'')
  assert.ok(m.data.checked)
  m.change(input('mock'))
  const result=m.check()
  owner={id:2}
  await result
  assert.equal(calls,1)
  assert.ok(!m.data.checked)
  m.onShow()
  assert.ok(!m.data.ready)
})
test('粘贴与文件只走预览，超限不读文件，切换方式清空上次结果',async()=>{
  const p=page('schedule/manage')
  p.onLoad({id:'7'})
  const preview={semester:term,validCourses:[],rows:[]}
  p.changeMode(event({mode:'text'}))
  p.change(input('测试课表'))
  api.importText=async text=>{assert.equal(text,'测试课表');return preview}
  await p.check()
  assert.ok(p.data.checked)
  p.changeMode(event({mode:'file'}))
  assert.ok(!p.data.checked)
  let reads=0,size=2097153
  wx.chooseMessageFile=o=>o.success({tempFiles:[{path:'mock',name:'课程.csv',size}]})
  wx.getFileSystemManager=()=>({readFile:o=>{reads++;o.success({data:new ArrayBuffer(8)})}})
  api.importFile=async(body,type)=>{
    assert.match(type,/^multipart\/form-data; boundary=HenuBCI/)
    assert.match(Buffer.from(body).toString(),/filename="课程.csv"/)
    return preview
  }
  p.file()
  await wait(0)
  assert.match(p.data.error,/2 MB/)
  assert.equal(reads,0)
  size=8
  p.file()
  await wait(0)
  assert.equal(reads,1)
  assert.ok(p.data.checked)
})
test('获取本人学号时离开页面，重新显示也不继续教务认证',async()=>{
  const p=page('schedule/manage')
  p.onLoad({id:7})
  api.members=async()=>[{id:1,studentNo:'self'}]
  let calls=0
  api.importHenu=async()=>calls++
  p.change(input('mock'))
  const job=p.check()
  p.onHide()
  p.onShow()
  await job
  assert.equal(p.password,'')
  assert.equal(calls,0)
})

test('组会优先使用新版分段，空集合不能退回旧接口，老站保留原数据',()=>{
  const {readDay}=require('../miniprogram/utils/free-week')
  const value={semester:term,days:[{ranges:[range],meetingRanges:[]}]}
  assert.deepEqual(readDay(value,term,1,0,term.startDate),[])
  delete value.days[0].meetingRanges
  assert.deepEqual(readDay(value,term,1,0,term.startDate),[range])
  const current={...range,netMinutes:135,elapsedMinutes:165}
  const picked=recommend([{iso:'2027-01-01',index:0,ranges:[current]}],periods,90,Date.parse('2027-01-01T00:10:00Z'))
  assert.equal(picked[0].netMinutes,90)
  assert.equal(picked[0].elapsedMinutes,110)
})

test('北京时间刚好开课可用，开课后一秒不再算完整节次',()=>{
  const days=[{iso:'2027-01-01',index:0,ranges:[range]}]
  const start=Date.parse('2027-01-01T00:00:00Z')
  assert.equal(recommend(days,periods,90,start)[0].durationMinutes,135)
  assert.equal(recommend(days,periods,90,start+1000)[0].durationMinutes,90)
})

test('老站按原始节次断开午休，缺失节次不能生成错误推荐',()=>{
  const {readDay,matches}=require('../miniprogram/utils/free-week')
  const raw={semester:term,periods:[periods[0],{...periods[1],startTime:'13:00',endTime:'13:45'}],
    days:[{ranges:[{startPeriod:1,endPeriod:2,durationMinutes:90}]}]}
  const slots=readDay(raw,term,1,0,term.startDate)
  assert.deepEqual(slots.map(r=>r.durationMinutes),[45,45])
  assert.deepEqual(matches(slots,90),[])
  raw.periods.pop()
  assert.throws(()=>readDay(raw,term,1,0,term.startDate))
})
