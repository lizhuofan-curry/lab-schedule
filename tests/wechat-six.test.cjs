const {test,beforeEach}=require('node:test')
const assert=require('node:assert/strict')
const api=require('../miniprogram/utils/api')
const {save}=require('../miniprogram/utils/tasks')
const {upload}=require('../miniprogram/utils/files')
const markTab=require('../miniprogram/utils/mark-tab')
let owner,alerts
const event=(dataset,value)=>({currentTarget:{dataset},detail:{value}})
function page(route){
  let p
  global.Page=spec=>{p=spec}
  const file=require.resolve('../miniprogram/pages/'+route)
  delete require.cache[file]
  require(file)
  p.setData=patch=>Object.assign(p.data,structuredClone(patch))
  p.taskOwner=owner
  return p
}
beforeEach(()=>{
  alerts=[]
  owner={id:6}
  api.viewer=()=>owner
  global.wx={showToast(){},stopPullDownRefresh(){},pageScrollTo(){},
    enableAlertBeforeUnload(){alerts.push(true)},disableAlertBeforeUnload(){alerts.push(false)},
    showModal(o){o.success({confirm:true})},
    getFileSystemManager:()=>({readFile(o){o.success({data:new ArrayBuffer(5)})}})}
})
test('成果和意见仅在有草稿时拦截离开，切换验收对象先确认',async()=>{
  const p=page('tasks/detail')
  p.data.uploads=[]
  p.input(event({field:'body'},'草稿'))
  p.input(event({field:'body'},'草稿2'))
  p.input(event({field:'body'},''))
  await p.feedback(event({id:1}))
  p.input(event({field:'reason'},'修改摘要'))
  wx.showModal=o=>o.success({confirm:false})
  await p.feedback(event({id:2}))
  assert.equal(p.data.reason,'修改摘要')
  assert.equal(p.data.reviewId,1)
  wx.showModal=o=>o.success({confirm:true})
  await p.feedback(event({id:2}))
  assert.equal(p.data.reason,'')
  assert.deepEqual(alerts,[true,false,true,false])
})
test('编辑发布成功解除保护，取消发布保留文本',async()=>{
  const p=page('tasks/editor')
  p.data.ready=true
  p.input(event({field:'title'},'模拟'))
  p.input(event({field:'description'},'新任务'))
  let writes=0
  api.saveTask=async()=>{writes++;return {id:2}}
  wx.redirectTo=()=>{}
  wx.showModal=o=>o.success({confirm:false})
  await p.publish()
  assert.equal(p.data.description,'新任务')
  assert.equal(writes,0)
  wx.showModal=o=>o.success({confirm:true})
  await p.publish()
  assert.equal(writes,1)
  assert.deepEqual(alerts,[true,false])
})
test('多文件中断后单独重试，复用已有附件且不代为提交',async()=>{
  const p=page('tasks/detail')
  const files=['a','b','c'].map(path=>({name:path+'.pdf',path}))
  let calls=0
  api.attach=async()=>{if(++calls===2)throw new Error('超时');return {id:'id'+calls}}
  await assert.rejects(upload(files,p),/附件未完成/)
  assert.equal(p.data.uploaded,1)
  assert.match(p.data.uploads[1].failure,/超时/)
  await assert.rejects(upload(p.data.uploads,p),/重试/)
  assert.equal(calls,2)
  await p.retryFile(event({i:1}))
  assert.equal(calls,3)
  assert.equal(p.data.uploaded,2)
  assert.deepEqual(await upload(p.data.uploads,p),['id1','id3','id4'])
  p.removeFile(event({i:0}))
  assert.equal(p.data.uploaded,2)
})
test('读取附件期间切换账号不上传，迟到的回调不覆盖页面',async()=>{
  const p=page('tasks/editor')
  let calls=0
  api.attach=async()=>{calls++}
  wx.getFileSystemManager=()=>({readFile(o){owner={id:7};o.success({data:new ArrayBuffer(2)})}})
  await assert.rejects(upload([{path:'x',name:'x.txt'}],p))
  assert.equal(calls,0)
})
test('红点失败保留旧数，短时防抖，合并请求且不覆盖较新已读',async t=>{
  let now=100000,calls=0
  t.mock.method(Date,'now',()=>now)
  owner.unread=8
  const p=page('inbox/index')
  p.owner=owner
  api.inbox=async()=>{calls++;throw new Error('失败')}
  markTab(p)
  await owner.badgeRequest
  markTab(p)
  assert.equal(calls,1)
  assert.equal(owner.unread,8)
  now+=3001
  let release
  api.inbox=()=>new Promise(resolve=>{calls++;release=resolve})
  markTab(p)
  markTab(p)
  assert.equal(calls,2)
  p.count(0)
  release({messages:[],unread:8})
  await owner.badgeRequest
  assert.equal(owner.unread,0)
  now+=14999
  markTab(p)
  assert.equal(calls,2)
  now+=1
  markTab(p)
  release({messages:[],unread:3})
  await owner.badgeRequest
  assert.equal(owner.unread,3)
})
test('缺回执时仅同轮次、本人且请求标识相同的成果可确认，禁止重复提交',async()=>{
  const p=page('tasks/detail')
  p.id=3
  Object.assign(p.data,{body:'演示',uploads:[],d:{title:'模拟',number:1,roundId:10,version:0}})
  let writes=0,key
  api.saveTask=async(id,b)=>{writes++;key=b.requestKey;return {}}
  await p.action(event({action:'submit'}))
  assert.ok(p.data.canCheck && p.data.blocked && key)
  assert.equal(p.data.body,'演示')
  const row={authorId:6,roundId:10,version:1,requestKey:key}
  api.task=async()=>({submissions:[{...row,authorId:7},{...row,roundId:11},{...row,requestKey:'另一条'}]})
  await p.verify()
  assert.match(p.data.checkNote,/未找到/)
  api.task=async()=>({submissions:[row]})
  await p.verify()
  assert.match(p.data.confirmedNote,/成功/)
  assert.equal(p.data.body,'')
  assert.equal(p.data.canCheck,false)
  await p.action(event({action:'submit'}))
  assert.equal(writes,1)
})
test('新建任务同名只提示，切换账号不回填核对结果',async()=>{
  const p=page('tasks/editor')
  api.saveTask=async()=>{throw new Error('断网')}
  await assert.rejects(save(p,null,{title:'任务'}))
  api.tasks=async()=>[{mine:true,title:'任务'},{mine:false,title:'任务'}]
  await p.verify()
  assert.match(p.data.checkNote,/1 条同名/)
  api.tasks=async()=>{owner={id:9};return []}
  await p.verify()
  assert.equal(p.data.checkNote,'')
})
test('工作记录超时保留草稿，只读核对本人历史首页',async()=>{
  const p=page('work/index')
  p.user=owner
  p.data.own=true
  p.edit()
  p.input(event({field:'title'},'模拟工作'))
  p.input(event({field:'description'},'记录'))
  api.createWork=async()=>{throw new Error('断网')}
  await p.write(false)
  assert.equal(p.data.blocked,true)
  api.workList=async(id,scope,cursor)=>{
    assert.deepEqual([id,scope,cursor],[6,'all',null])
    return {records:[{...p.data.draft,studentId:6}]}
  }
  await p.verify()
  assert.match(p.data.checkNote,/相同内容/)
  assert.equal(p.data.draft.description,'记录')
})
test('验收核对必须匹配轮次、成果和退回原因，冲突时不自动重写',async()=>{
  const p=page('tasks/detail')
  const cmd={action:'review',decision:'return',submissionId:4,roundId:2,reason:'补充摘要'}
  let writes=0
  api.saveTask=async()=>{writes++;throw Object.assign(new Error('冲突'),{status:409})}
  await assert.rejects(save(p,5,cmd),/冲突/)
  const row={roundId:2,id:4,status:'returned',feedback:'另一条意见'}
  api.task=async()=>({submissions:[row]})
  await p.verify()
  assert.match(p.data.checkNote,/未找到/)
  row.feedback=cmd.reason
  await p.verify()
  assert.match(p.data.checkNote,/一致/)
  assert.equal(writes,1)
})
test('编辑页首次加载失败可重试，重试成功后不能覆盖正在编辑的字段',async()=>{
  const p=page('tasks/editor')
  let loads=0
  api.options=async()=>{if(++loads===1)throw new Error('断网');return {members:[],groups:[]}}
  await p.onLoad({})
  assert.equal(p.data.error,'断网')
  await p.retryLoad()
  assert.equal(p.data.ready,true)
  assert.equal(p.data.error,'')
  p.input(event({field:'title'},'模拟草稿'))
  await p.retryLoad()
  assert.equal(loads,2)
  assert.equal(p.data.title,'模拟草稿')
})
