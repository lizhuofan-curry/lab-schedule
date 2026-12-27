const withSharing = require('../../utils/share')
const protect=require('../../utils/drafts')
const {verify}=require('../../utils/verify')
const taskReminders=require('../../utils/task-reminders')
const {fileMethods,upload}=require('../../utils/files')
const api = require('../../utils/api')
const {detail,key,run,confirm,save} = require('../../utils/tasks')
const actions = {
  claim:['领取任务','你将加入本轮执行名单。'],
  close:['关闭领取','关闭后其他成员不能再领取，可能触发自动完成。'],
  complete:['标记完成','即使还有未验收的成果，本轮也会结束。'],
  cancel:['撤销任务','本轮将停止接收成果，历史记录会保留。'],
  reopen:['重新开启','沿用执行名单和任务要求，新一轮不设截止时间。公告任务会开放领取。'],
  submit:['提交成果','将生成新版本，旧版本保留。共同交付时，新版本会替代团队当前版本。'],
  approve:['通过验收','通过后该成果不能再重提，可能触发任务完成。'],
  return:['退回成果','执行成员将收到退回原因。']
}
Page(withSharing({
  verify,
  ...taskReminders.methods,
  data:{shortcuts:[],quickBusy:'',busy:false,blocked:false,error:'',d:null,rounds:[],body:'',links:'',reviewId:0,reason:''},
  ...fileMethods,run,
  onLoad(options){
    this.taskOwner=api.viewer()
    this.id=Number(options.id); this.targetRound=Number(options.roundId)
    this.targetSubmission=Number(options.submission)
  },
  onShow(){
    if(!this.checkTaskOwner())return
    // Returning from the file chooser or the background must not reset the draft.
    if (!this.task || this.returningFromEditor) {
      this.returningFromEditor=false
      this.refresh()
    }
  },
  hasDraft(){
    const {body,links,reason,uploads}=this.data
    return !!(body || links || reason || (uploads && uploads.length))
  },
  onPullDownRefresh(){
    if (this.hasDraft()) {
      wx.stopPullDownRefresh()
      return wx.showToast({title:'请先处理当前草稿',icon:'none'})
    }
    this.refresh()
  },
  refresh(){this.run(()=>this.fetchDetail())},
  async fetchDetail(){
    if(api.viewer().guest || !Number.isSafeInteger(this.id) || this.id<=0) throw new Error('请从成员任务列表进入')
    const t=await api.task(this.id)
    if(this.unloaded || this.taskOwner!==api.viewer())return
    this.pendingCheck=null
    this.task=t
    this.setData({canCheck:false,confirmedNote:'',checkNote:'',rounds:t.rounds.map(r=>'第 '+r.number+' 轮'+(r.number===t.currentRound?' · 当前':'')),blocked:false})
    const target=t.rounds.find(r=>r.id===this.targetRound)
    this.targetRound=null
    this.render(target ? target.number : t.currentRound)
  },
  render(number){
    const d=detail(this.task,number,api.viewer().id)
    const target=d.submissions.find(s=>s.review && s.id===this.targetSubmission)
    this.setData({roundIndex:this.task.rounds.findIndex(r=>r.number===number),d,body:'',links:'',reviewId:0,
      reason:'',uploaded:0,uploads:[],onlyReview:!!target,focusId:target?target.id:0,
      reviewNotice:this.targetSubmission && !target?'这份成果的状态已变化，请核对最新记录。':''})
    this.targetSubmission=null
    if(target && wx.pageScrollTo && wx.nextTick)wx.nextTick(()=>{
      if(!this.unloaded && this.taskOwner===api.viewer() && this.data.focusId===target.id)
        wx.pageScrollTo({selector:'#submission-'+target.id,duration:200})
    })
    this.loadShortcuts(taskReminders.suggestions(this.task,number,api.viewer().id))
  },
  toggleReview(){
    if(this.taskOwner!==api.viewer() || this.data.busy || !this.data.d?.reviewCount)return
    this.setData({onlyReview:!this.data.onlyReview})
  },
  switchRound(e){
    if(this.data.busy) return
    if(this.hasDraft())
      return wx.showToast({title:'请先处理当前草稿',icon:'none'})
    this.render(this.task.rounds[Number(e.detail.value)].number)
  },
  input(e){
    if(this.data.busy || this.data.blocked)return
    this.setData({[e.currentTarget.dataset.field]:e.detail.value})
    protect(this,this.hasDraft())
  },
  roster(){ this.openEditor(true) },
  edit(){ this.openEditor(false) },
  openEditor(roster){
    if(this.data.busy || this.data.blocked) return
    if(this.hasDraft()) return wx.showToast({title:'请先处理当前草稿',icon:'none'})
    this.returningFromEditor=true
    wx.navigateTo({url:'/pages/tasks/editor?id='+this.id+(roster?'&roster=1':'')})
  },
  copy(e){wx.setClipboardData({data:e.currentTarget.dataset.url})},
  async feedback(e){
    const id=Number(e.currentTarget.dataset.id)
    if(this.data.busy || this.data.blocked || this.data.reviewId===id)return
    if(this.data.reason && !await confirm('切换验收对象？','当前退回意见将丢失。'))return
    if(this.unloaded || this.data.busy || this.taskOwner!==api.viewer())return
    this.setData({reviewId:id,reason:''})
    protect(this,this.hasDraft())
  },
  action(e){
    if(this.data.blocked) return
    const {action,id}=e.currentTarget.dataset
    return this.run(async()=>{
      const {d,body,links,reason}=this.data
      const [title,notice]=actions[action]
      let command={action,expectedRevision:d.revision}
      let extra=''
      if(this.hasDraft() && action!=='submit' && action!=='return') throw new Error('请先处理当前草稿')
      if(action==='return' && (body||links||this.data.uploads.length)) throw new Error('请先处理成果草稿')
      if(action==='submit' && reason) throw new Error('请先处理验收反馈')
      if(action==='claim') command={action}
      if(action==='complete') command.confirm=true
      if(action==='reopen') Object.assign(command,{claimsOpen:d.announcement,deadline:null})
      if(action==='approve'||action==='return'){
        const sub=d.submissions.find(s=>s.id===Number(id)&&s.review)
        if(!sub) throw new Error('请刷新后验收最新成果')
        if(action==='return' && this.data.reviewId!==sub.id)throw new Error('请重新选择验收对象')
        if(action==='return'&&!reason.trim()) throw new Error('请填写退回原因')
        extra=(d.shared?'团队共同成果 · ':'个人成果 · ')+sub.name+' · 第 '+sub.version+' 版\n'
        command={action:'review',roundId:d.roundId,submissionId:sub.id,decision:action,reason:action==='return'?reason.trim():''}
      }
      if(action==='submit'){
        const urls=links.split(/\s+/).filter(Boolean)
        if(!body.trim()&&!urls.length&&!this.data.uploads.length) throw new Error('请填写成果或链接')
        if(urls.length>20||urls.some(u=>!/^https?:\/\/\S+$/i.test(u))) throw new Error('最多 20 个 HTTP 或 HTTPS 链接')
        command={action,body:body.trim(),links:urls,roundId:d.roundId,expectedVersion:d.version,requestKey:key(),fileIds:[]}
      }
      if(!await confirm(title,d.title+' · 第 '+d.number+' 轮\n'+extra+notice)) return
      if(this.unloaded || this.taskOwner!==api.viewer())return
      const viewer=api.viewer()
      if(action==='submit') command.fileIds=await upload(this.data.uploads,this)
      if(this.unloaded || viewer!==api.viewer()) return
      await save(this,this.id,command)
      if(this.unloaded || viewer!==api.viewer())return
      protect(this,false)
      this.setData({blocked:true,body:'',links:'',reason:'',uploaded:0,uploads:[]})
      wx.showToast({title:'操作成功'})
      await this.fetchDetail()
    })
  }
}))
