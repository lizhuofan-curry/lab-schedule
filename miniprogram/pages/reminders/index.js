const withSharing = require('../../utils/share')
const api = require('../../utils/api')
const {choices,subscribe,feedback}=require('../../utils/reminders')

function summary(reminders) {
  const pending=['assignment','deadline','review','delivery']
    .map(kind=>reminders.find(o=>o.kind===kind && !o.active)).filter(Boolean).slice(0,3)
  return {reminders,pending,groupTitle:pending.map(o=>o.title).join('、')}
}

Page(withSharing({
  data:{...summary([]),needsBind:false,reminderBusy:'',loading:true,error:''},
  onLoad(){
    this.owner=api.viewer()
    if(!this.owner || this.owner.guest) wx.reLaunch({url:'/pages/index/index'})
  },
  onUnload(){ this.closed=true },
  active(){ return !this.closed && this.owner && !this.owner.guest && this.owner===api.viewer() },
  async onPullDownRefresh(){
    try { await this.loadReminders() } finally { wx.stopPullDownRefresh() }
  },
  onShow(){
    if(this.active())return this.loadReminders()
    this.setData({...summary([]),needsBind:false,reminderBusy:'',loading:false,error:'请重新登录'})
    if(this.owner && !this.owner.guest)wx.reLaunch({url:'/pages/index/index'})
  },
  async loadReminders() {
    if (!this.active() || this.data.reminderBusy) return
    if (typeof wx.requestSubscribeMessage !== 'function') return this.setData({loading:false,error:'请升级微信后再试'})
    const stamp = this.reminderStamp = (this.reminderStamp || 0) + 1
    this.setData({loading:true})
    try {
      const {options,bind} = await api.reminders()
      if (!this.active() || stamp !== this.reminderStamp) return
      this.setData({...summary(bind?[]:choices(options)),needsBind:!!bind,loading:false,error:'',needsCheck:false})
    } catch (_) {
      // An older backend or a disabled service must not break the inbox.
      if (this.active() && stamp === this.reminderStamp) this.setData({...summary([]),needsBind:false,loading:false,error:'提醒设置暂时不可用，请下拉重试'})
    }
  },
  async changeReminder(e) {
    if (!this.active() || this.data.reminderBusy || this.data.needsCheck || this.data.loading) return
    const kind=e.currentTarget.dataset.kind
    const items=kind==='group'?this.data.pending:this.data.reminders.filter(o=>o.kind===kind)
    if (!items.length || this.data.needsBind) return
    this.reminderStamp++
    this.setData({reminderBusy:kind})
    try {
      if (items[0].active) {
        const result=await api.reminders({kind,action:'cancel'})
        if (!this.active()) return
        if (!result.ok) throw new Error()
        this.setData(summary(this.data.reminders.map(o=>o.kind===kind?{...o,active:false}:o)))
        wx.showToast({title:'已取消提醒',icon:'none'})
      } else {
        const result=await subscribe(items,()=>this.active())
        if (!this.active()) return
        this.setData({...summary(this.data.reminders.map(o=>result.saved.includes(o.kind)?{...o,active:true}:o)),
          needsCheck:result.failed})
        feedback(result,items.length)
      }
    } catch (_) {
      if(this.active())this.setData({needsCheck:true})
    } finally {
      if (this.active()) this.setData({reminderBusy:''})
    }
  }
}))
