const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const {courseCard,availabilityCard,taskCards,workSummary}=require('../miniprogram/utils/context-cards')
const {withStatus}=require('../miniprogram/utils/day-status')
const {upload}=require('../miniprogram/utils/files')
const event=dataset=>({currentTarget:{dataset}})
let user
function page(route){
  let p
  global.Page=spec=>{p=spec}
  const file=require.resolve('../miniprogram/pages/'+route)
  delete require.cache[file]
  require(file)
  p.setData=patch=>Object.assign(p.data,structuredClone(patch))
  return p
}
beforeEach(()=>{
  user={id:7,guest:false,checkedAt:Date.now()}
  api.viewer=()=>user
  global.wx={stopPullDownRefresh(){},showToast(){},reLaunch(){}}
})

test('课前、上课、课间、结束和无课卡片使用北京时间，排除学期外的日期',()=>{
  const days=[{iso:'2027-03-08',count:2},{iso:'2027-03-09',count:0},
    {iso:'2027-03-10',date:'3月10日',count:1},{iso:'2027-03-11',count:1,outside:true}]
  const rows=[{time:'08:00',end:'08:45',name:'课程 A',room:'楼一',period:'第 1 节'},
    {time:'09:00',end:'09:45',name:'课程 B',room:'楼二',period:'第 2 节'}]
  const at=t=>{
    const now=Date.parse('2027-03-08T'+t+':00+08:00')
    return courseCard(withStatus(rows,days[0].iso,now),days,0,now)
  }
  assert.equal(at('07:45').badge,'15 分钟后')
  assert.equal(at('08:00').progress,0)
  assert.equal(at('08:30').progress,66)
  assert.match(at('08:30').follow,/课程 B/)
  assert.equal(at('08:45').title,'课程 B')
  assert.equal(at('09:45').index,2)
  assert.equal(courseCard([],days,1).index,2)
  assert.equal(courseCard([],days,2),null)
  assert.equal(courseCard([],days,3),null)
})
test('点选净时长、复制当前时段、筛选和切号均以当前数据为准',()=>{
  const slots=[{startTime:'08:00',endTime:'08:45',durationMinutes:45},
    {startTime:'10:00',endTime:'11:40',durationMinutes:90,elapsedMinutes:100}]
  assert.equal(availabilityCard([],1),null)
  const p=page('free/index')
  p.user=user
  p.dayRanges=slots
  p.data.days=[{iso:'2027-03-08'}]
  p.data.extra=[1,2]
  p.showSlots()
  assert.deepEqual(p.data.focus.bars.map(v=>v.width),[50,100])
  assert.equal(p.data.focus.slot,1)
  assert.match(p.data.focus.caption,/含课间共 100 分钟/)
  const copied=[]
  wx.setClipboardData=o=>copied.push(o.data)
  p.inspectSlot(event({slot:0}))
  assert.equal(p.data.focus.slot,0)
  assert.equal(copied.length,0)
  p.copySlot()
  assert.match(copied[0],/3 人.*\n2027-03-08 08:00–08:45/)
  assert.doesNotMatch(copied[0],/10:00/)
  p.setMinimum({detail:{value:3}})
  assert.equal(p.data.focus.bars.length,1)
  assert.equal(p.data.focus.slot,0)
  p.copySlot()
  assert.match(copied[1],/跨度 100 分钟/)
  user={id:8}
  p.copySlot()
  assert.equal(copied.length,2)
})
test('任务卡按工作台生成，非本人、空数据和非法数字不渲染；工作分布只按本页',()=>{
  assert.deepEqual(taskCards({memberId:2,review:3},1),[])
  assert.deepEqual(taskCards({todo:-2,review:'9'},1),[])
  assert.deepEqual(taskCards({due:0,todo:2},1).map(c=>c.key),['todo'])
  assert.deepEqual(taskCards({review:1,due:2,todo:4},1).map(c=>c.key),['due','review'])
  assert.deepEqual(workSummary([]),[])
  assert.deepEqual(workSummary([{status:'completed'},{status:'paused'}]).map(c=>c.share),[50,50])
})
test('附件回执丢失需再次确认，取消不上传，重传只复用其他成功项且不提交任务',async()=>{
  const p=page('tasks/detail')
  p.onLoad({id:3})
  wx.getFileSystemManager=()=>({readFile:o=>o.success({data:new ArrayBuffer(2)})})
  let attempts=0
  api.attach=async()=>{
    attempts++
    if(attempts===1)throw Object.assign(Error('网关超时'),{status:504})
    return {id:'confirmed'}
  }
  api.saveTask=()=>assert.fail('不得自动提交')
  const files=[{id:'previous'},{name:'demo.md',path:'test'}]
  await assert.rejects(upload(files,p),/附件未完成/)
  assert.equal(p.data.uploads[1].uncertain,true)
  wx.showModal=o=>o.success({confirm:false})
  await p.retryFile(event({i:1}))
  assert.equal(attempts,1)
  wx.showModal=o=>o.success({confirm:true})
  await Promise.all([p.retryFile(event({i:1})),p.retryFile(event({i:1}))])
  assert.equal(attempts,2)
  assert.deepEqual(p.data.uploads.map(f=>f.id),['previous','confirmed'])
  assert.equal(p.data.uploads[1].uncertain,false)
})
test('导入检查中断时清空教务密码，丢弃迟到响应，粘贴重试只预览',async()=>{
  const p=page('schedule/manage')
  p.onLoad({id:7})
  const preview={semester:{id:7,name:'模拟'},validCourses:[],rows:[]}
  let complete
  api.members=async()=>[{id:7,studentNo:'demo'}]
  api.importHenu=()=>new Promise(resolve=>{complete=resolve})
  p.change({detail:{value:'demo'}})
  const pending=p.check()
  await new Promise(resolve=>setImmediate(resolve))
  p.onHide()
  p.onShow()
  complete(preview)
  await pending
  assert.equal(p.password,'')
  assert.equal(p.data.checked,false)
  assert.match(p.data.error,/中断/)
  p.changeMode(event({mode:'text'}))
  p.change({detail:{value:'模拟课程'}})
  api.importText=async()=>({...preview,rows:[{}]})
  await p.check()
  assert.match(p.data.error,/不完整/)
  api.importText=async text=>{assert.equal(text,'模拟课程');return preview}
  await p.check()
  assert.equal(p.data.checked,true)
  user={id:8}
  p.onShow()
  assert.equal(p.text,'')
  assert.equal(p.data.checked,false)
})
test('提醒设置读取失败可重新检查，取消回执不明时锁定写入直至读取成功',async()=>{
  const me=page('me/index')
  wx.requestSubscribeMessage=()=>assert.fail()
  api.reminders=async()=>{throw Error('offline')}
  await me.onShow()
  assert.equal(me.data.reminderError,true)
  let writes=0
  api.reminders=async body=>{
    if(body){writes++;throw Error('offline')}
    return {options:[{kind:'delivery',template:'demo',active:!writes}]}
  }
  await me.checkReminders()
  assert.equal(me.data.canRemind,true)
  me.onHide()
  const p=page('reminders/index')
  p.onLoad()
  await p.onShow()
  await p.changeReminder(event({kind:'delivery'}))
  assert.equal(p.data.needsCheck,true)
  await p.changeReminder(event({kind:'delivery'}))
  assert.equal(writes,1)
  await p.loadReminders()
  assert.equal(p.data.needsCheck,false)
  assert.equal(p.data.reminders[0].active,false)
  assert.equal(writes,1)
})
