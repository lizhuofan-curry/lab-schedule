const api = require('./api')
const statuses = {active:'进行中',completed:'已完成',cancelled:'已撤销'}
const reviews = {pending:'待验收',approved:'已通过',returned:'已退回'}
function date(value) {
  if(!value)return ''
  const shifted=new Date(Date.parse(value)+28800000)
  return Number.isFinite(shifted.getTime()) ? shifted.toISOString().slice(0,16).replace('T',' ') : ''
}
function row(t) {
  return { id:t.id, title:t.title, publisher:t.publisher, status:t.status, label:statuses[t.status],
    type:t.kind === 'announcement' ? '公告' : '指定', deadline:date(t.deadline),
    late:t.status === 'active' && !!t.deadline && Date.parse(t.deadline)<Date.now(),
    mine:!!t.mine, executing:!!t.executing,
    delivery:t.delivery==='shared'?'共同交付':t.delivery==='individual'?'分别交付':'' }
}
function subjectKey(round,member){
  return round.delivery==='shared'?'shared':'member:'+member.studentId+':'+member.generation
}
function detail(t, number, user) {
  const r = t.rounds.find(x=>x.number===number)
  if(!r)throw Error('任务轮次已变化，请刷新后重试')
  const active = t.members.filter(m=>m.roundId===r.id && m.active)
  const subject = m=>subjectKey(r,m)
  const subjects=new Set(active.map(subject))
  const own = active.find(m=>m.studentId===user)
  const current = t.currentRound===number
  const ongoing = current && t.status==='active'
  const publisher = t.publisherId===user
  const announcement = r.kind==='announcement'
  const submissions = t.submissions.filter(s=>s.roundId===r.id)
  const latest = new Map()
  for (const s of submissions) {
    const prior = latest.get(s.subjectKey)
    if (!prior || prior.version<s.version) latest.set(s.subjectKey,s)
  }
  const mine = own && latest.get(subject(own))
  const reviewable=s=>publisher && ongoing && latest.get(s.subjectKey)===s &&
    subjects.has(s.subjectKey) && s.status==='pending'
  const files = ids=>(ids||[]).map(id=>t.files.find(f=>f.id===id)).filter(Boolean).map(f=>({...f,format:f.name.split(".").pop().toUpperCase()}))
  return {
    id:t.id, title:r.title, description:r.description, publisher:t.publisher,
    label:current ? statuses[t.status] : '历史轮次', deadline:date(r.deadline), startsAt:date(r.startsAt), number,
    shared:r.delivery==='shared', announcement, current, ongoing, manage:ongoing && publisher,
    reopen:current && !ongoing && publisher, revision:t.revision, roundId:r.id,
    claimsOpen:announcement && r.claimsOpen, capacity:r.capacity,
    claim:ongoing && announcement && r.claimsOpen && !own && (!r.capacity || active.length<r.capacity),
    submit:!!(ongoing && (!r.startsAt || Date.parse(r.startsAt)<=Date.now()) && own && (!mine || mine.status!=='approved')),
    version:mine ? mine.version : 0, files:files(r.fileIds),
    excluded:ongoing ? t.targetExclusions.map(x=>x.name+'（'+x.reason+'）').join('、') : '',
    people:active.map(m=>{
      const last = latest.get(subject(m))
      const job = (r.personalAssignments||[]).find(a=>a.studentId===m.studentId)
      return {id:m.studentId,name:m.name+(m===own?'（我）':''),job:job ? job.description:'',
        progress:last ? reviews[last.status]:'未提交'}
    }),
    reviewCount:submissions.filter(reviewable).length,
    submissions:submissions.map(s=>{
      const newest=latest.get(s.subjectKey)===s
      const valid=subjects.has(s.subjectKey)
      return {id:s.id, name:s.authorName, version:s.version, date:date(s.createdAt),
        review:reviewable(s),
        status:reviews[s.status]+(!newest?' · 历史版':!valid?' · 历史成员':''),
        body:s.body,links:s.links,files:files(s.fileIds),feedback:s.feedback}
    })
  }
}
// A submission key only deduplicates retries. Authorization is always server-side.
function key() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{
    const n=Math.floor(Math.random()*16)
    return (c==='x'?n:(n&3)|8).toString(16)
  })
}
function confirm(title, content) {
  const owner=api.viewer()
  return new Promise(resolve=>wx.showModal({title,content,confirmText:'确认',
    success:r=>resolve(owner===api.viewer() && r.confirm),fail:()=>resolve(false)}))
}
async function run(work) {
  if (this.data.busy || this.unloaded || (this.taskOwner && this.taskOwner!==api.viewer())) return
  const owner = api.viewer()
  this.setData({busy:true,error:''})
  try {
    if (!api.viewer()) throw Object.assign(new Error('请重新登录'),{expired:true})
    await work()
  } catch(e) {
    if (owner !== api.viewer() || this.unloaded || this.gone) return
    if (e.expired) {
      api.clear()
      wx.reLaunch({url:'/pages/index/index'})
      return
    }
    this.setData({error:e.message || '加载失败，请重试'})
    wx.showToast({title:e.message || '加载失败，请重试',icon:'none'})
  } finally {
    if(owner===api.viewer() && !this.unloaded && !this.gone) this.setData({busy:false})
    wx.stopPullDownRefresh()
  }
}
async function save(page,id,body) {
  const user=api.viewer()
  if(page.unloaded || (page.taskOwner && user!==page.taskOwner))throw Error('账号已切换，请重新进入任务')
  try {
    const result=await api.saveTask(id,body)
    if(!result || !result.id || (id && result.id!==id))throw new Error('缺少保存回执')
    if(user){user.overview=null;user.overviewRequest=null}
    return result
  }
  catch(e) {
    if(user!==api.viewer() || page.unloaded || e.expired) throw e
    if (!e.status || e.status>=500 || e.status===409) {
      require('./verify').pending(page,{owner:user,id,body})
      if (e.status!==409) throw new Error('操作结果未确认，请先核对，勿重复提交')
    }
    throw e
  }
}
module.exports={date,row,detail,key,confirm,run,save,subjectKey}
