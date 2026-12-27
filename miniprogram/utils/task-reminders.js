const api=require('./api')
const {subjectKey}=require('./tasks')
const {choices,subscribe,feedback}=require('./reminders')

// A grant covers the next matching event across the account, never a particular task.
function suggestions(task,number,user) {
  if(task.currentRound!==number || task.status!=='active') return []
  const round=task.rounds.find(r=>r.number===number)
  const kinds=[]
  const own=task.members.find(m=>m.roundId===round.id && m.active && m.studentId===user)
  if(own){
    const key=subjectKey(round,own)
    const latest=task.submissions.filter(s=>s.roundId===round.id && s.subjectKey===key)
      .reduce((last,s)=>!last || s.version>last.version?s:last,null)
    if(latest && latest.status==='pending'){
      if(latest.authorId===user) kinds.push('review')
    } else if((!latest || latest.status==='returned') && Date.parse(round.deadline)>Date.now()){
      kinds.push('deadline')
    }
  }
  if(task.publisherId===user) kinds.push('delivery')
  return kinds
}

const methods={
  async loadShortcuts(kinds){
    const owner=this.reminderOwner=api.viewer()
    const stamp=this.shortcutStamp=(this.shortcutStamp||0)+1
    this.setData({shortcuts:[],checkReminder:false})
    if(!owner || owner.guest || !kinds.length || typeof wx.requestSubscribeMessage!=='function') return
    try {
      const {options,bind}=await api.reminders()
      if(bind || this.unloaded || owner!==api.viewer() || stamp!==this.shortcutStamp) return
      const available=choices(options)
      this.setData({shortcuts:kinds.map(k=>available.find(o=>o.kind===k && !o.active)).filter(Boolean)})
    } catch (_) { /* Optional controls stay hidden when the service is unavailable. */ }
  },
  async quickSubscribe(e){
    const owner=this.reminderOwner
    const valid=()=>!this.unloaded && owner && owner===api.viewer() && !owner.guest
    if(!valid() || this.data.quickBusy || this.data.busy || this.data.blocked) return
    const item=this.data.shortcuts.find(o=>o.kind===e.currentTarget.dataset.kind)
    if(!item) return
    this.setData({quickBusy:item.kind})
    try {
      const result=await subscribe([item],valid)
      if(!valid()) return
      if(result.failed)this.setData({shortcuts:[],checkReminder:true})
      else if(result.saved.length){
        this.setData({shortcuts:this.data.shortcuts.filter(o=>o.kind!==item.kind)})
      }
      feedback(result,1)
    } catch (_) {
      if(valid())this.setData({shortcuts:[],checkReminder:true})
    } finally {
      if(valid())this.setData({quickBusy:''})
    }
  },
  checkReminderState(){
    if(!this.unloaded && this.reminderOwner===api.viewer() && this.data.checkReminder)
      wx.navigateTo({url:'/pages/reminders/index'})
  }
}
module.exports={suggestions,methods}
