const api=require('./api')
const uncertain='未找到确切回执，请核对最新记录，勿重复提交。'
async function check({owner,id,body,work}){
  if(work){
    const {records}=await api.workList(owner.id,'all',null)
    const match=records.find(r=>(!id || r.id===id) && r.studentId===owner.id &&
      (!body || (r.title===body.title && r.description===body.description && r.status===body.status)))
    if(!match)return '仅检查本人历史首页。'+uncertain
    if(!body)return '历史首页仍有这条记录，请返回刷新。'
    return id?'这条记录的内容和状态与草稿一致。':'历史首页有相同内容，请核对是否为本次新增。'
  }
  if(!id){
    const matches=(await api.tasks()).filter(t=>t.mine && t.title===body.title)
    return matches.length?'本人有 '+matches.length+' 条同名任务，请返回列表核对详情。':uncertain
  }
  const t=await api.task(id)
  if(body.action==='submit'){
    const found=t.submissions.find(s=>s.roundId===body.roundId && s.authorId===owner.id &&
      body.requestKey && s.requestKey===body.requestKey)
    return found?{note:'已核实本次成果提交成功，第 '+found.version+' 版。',confirmed:true}:uncertain
  }
  if(body.action==='review'){
    const s=t.submissions.find(s=>s.roundId===body.roundId && s.id===body.submissionId)
    if(s && (body.decision==='approve'?s.status==='approved':
      s.status==='returned' && s.feedback===body.reason))return '该成果的验收结果与本次操作一致。'
    return uncertain
  }
  const round=t.rounds.find(r=>r.number===t.currentRound)
  if(body.action==='edit' && round && round.title===body.title && round.description===body.description &&
    round.capacity===body.capacity && Number(new Date(round.deadline))===Number(new Date(body.deadline)) &&
    JSON.stringify(round.fileIds)===JSON.stringify(body.fileIds))return '当前任务内容与草稿一致，请返回列表查看。'
  const state={active:'进行中',completed:'已完成',cancelled:'已撤销'}[t.status]||'未知'
  const joined=round && t.members.some(m=>m.roundId===round.id && m.active && m.studentId===owner.id)
  return '当前第 '+t.currentRound+' 轮 · '+state+' · '+(joined?'本人在执行名单':'本人不在执行名单')+
    (round && round.kind==='announcement'?(round.claimsOpen?' · 领取开放':' · 领取关闭'):'')+'。请返回列表核对详情。'
}
function pending(page,operation){
  page.pendingCheck=operation
  page.setData({blocked:true,canCheck:true,checkNote:''})
}
function verify(){
  const op=this.pendingCheck
  if(!op || op.owner!==api.viewer())return
  return this.run(async()=>{
    this.setData({checkNote:''})
    const result=await check(op)
    if(this.pendingCheck===op && op.owner===api.viewer() && !this.gone && !this.unloaded){
      if(result.confirmed){
        op.owner.overview=null
        op.owner.overviewRequest=null
        require('./drafts')(this,false)
        this.pendingCheck=null
        this.setData({canCheck:false,body:'',links:'',uploads:[],uploaded:0,confirmedNote:result.note})
      }else this.setData({checkNote:result})
    }
  })
}
module.exports={pending,verify}
