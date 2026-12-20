const {clock,withStatus}=require('./day-status')
const freeWeek=require('./free-week')
const choices = require('./choices')
const markTab = require('./mark-tab')
const api = require('./api')
const { weekView, lessons } = require('./calendar')
const { run } = require('./tasks')

// Each native tab owns its results. Only share the selection within this login.
module.exports = function planner(tab) {
  return {
    data: {
      busy:false, error:'', tab, names:[], member:0, days:[], selected:0, week:0,
      minIndex:0,minimum:0, durations:[0,30,60,90,120], suggestions:[], weekOpen:false,
      total:0, lessons:[], ranges:[], extra:[], term:'', current:0
    },
    run,
    ...choices,
    ...freeWeek.methods,
    manage(){
      if(!this.data.ownTerm || this.data.busy || !this.semester || this.user!==api.viewer())return
      wx.navigateTo({url:'/pages/schedule/manage?id='+this.semester.id})
    },
    onHide() {
      this.hidden=true
      this.swipe=null
      clearTimeout(this.minuteTimer)
      this.cancelWeek()
      this.closeChoices()
    },
    onUnload(){this.unloaded=true;this.onHide()},
    startSwipe(e){
      this.swipe=!this.data.busy && !this.data.choice && e.touches.length===1 ? e.touches[0] : null
    },
    endSwipe(e){
      const start=this.swipe
      this.swipe=null
      if(!start || e.touches.length || this.data.busy || this.data.choice || this.user!==api.viewer())return
      const end=e.changedTouches[0]
      const dx=end.clientX-start.clientX,dy=end.clientY-start.clientY
      if(Math.abs(dx)<48 || Math.abs(dx)<Math.abs(dy)*1.6)return
      return this.goDay(this.data.selected+(dx<0?1:-1))
    },
    goDay(index){
      const {week,total,selected,busy,days,choice,error}=this.data
      if(!days.length || busy || choice || index===selected || this.user!==api.viewer())return
      const target=week+Math.floor(index/7)
      if(target<1 || target>total)return
      const day=(index+7)%7
      if(tab || target!==week || error)return this.run(()=>this.load(target,day))
      this.showDay(day)
      this.remember()
    },
    updateClock(){
      clearTimeout(this.minuteTimer)
      if(this.hidden || this.user!==api.viewer() || !this.data.days.length)return
      const {week,days,selected}=this.data
      const today=clock().day
      const newDay=this.clockDay!==today
      if(newDay){
        this.clockDay=today
        const view=weekView(this.semester,week)
        this.setData({days:view.days,current:view.current})
      }
      if(!tab && (newDay || days[selected].iso===today) && this.courses.length){
        const rows=withStatus(lessons(this.courses,this.periods,selected),days[selected].iso)
        if(rows.some((r,i)=>r.status!==this.data.lessons[i]?.status))this.setData({lessons:rows})
      }
      if(tab && this.weekResults)this.setData({suggestions:freeWeek.recommend(this.weekResults,this.periods,this.data.minimum)})
      this.scheduleClock()
    },
    scheduleClock(){
      clearTimeout(this.minuteTimer)
      if(this.hidden || !this.data.days.length)return
      const {days,selected}=this.data
      const now=Date.now()
      const live=tab?this.data.weekOpen:days[selected].iso===clock(now).day && this.courses.length
      const interval=live?60000:86400000
      this.minuteTimer=setTimeout(()=>this.updateClock(),interval-(now+28800000)%interval+20)
      if(this.minuteTimer && this.minuteTimer.unref)this.minuteTimer.unref()
    },
    onShow() {
      markTab(this)
      this.hidden = false
      const user = api.viewer()
      if (!user || !user.planner) return wx.reLaunch({url:'/pages/index/index'})
      if (this.user && this.user!==user) {
        this.cancelWeek()
        this.dayRanges=[]
        this.semester=this.periods=null
        this.setData({choice:null,ownTerm:false})
        this.pending=false
        this.courses=[]
        this.setData({minIndex:0,minimum:0,extra:[],days:[],term:'',week:0,selected:0,total:0,current:0,
          busy:false,error:'',lessons:[],ranges:[]})
      }
      this.user = user
      this.ids = user.planner.ids
      const {names,member}=user.planner
      const {week,selected}=user.planner
      const extra = this.data.extra.filter(i=>i!==member)
      const changed = this.data.member!==member || this.data.week!==week || this.data.selected!==selected
      this.setData({...(this.names===names?{}:{names}),member,extra,ownTerm:!tab && !user.guest && this.ids[member]===user.id})
      this.names=names
      if (this.data.busy) {
        const choice=this.requested
        this.pending=!choice || choice.member!==member || choice.week!==week || choice.selected!==selected
        return
      }
      if (changed || this.pending || !this.semester || this.data.error) return this.run(()=>this.load(week,selected))
      this.updateClock()
    },
    async load(requested,selected) {
      const owner=this.user
      this.pending = false
      await this.query(requested,selected)
      while (this.pending && !this.hidden && api.viewer()===owner) {
        this.pending = false
        const choice = this.user.planner
        await this.query(choice.week,choice.selected)
      }
    },
    remember() {
      const {member,week,selected} = this.data
      Object.assign(this.user.planner,{member,week,selected})
    },
    async query(requested, selected) {
      const owner=this.user
      this.cancelWeek()
      this.dayRanges=[]
      clearTimeout(this.minuteTimer)
      this.courses = []
      this.requested={member:this.data.member,week:requested,selected}
      Object.assign(owner.planner,this.requested)
      this.setData({lessons:[], ranges:[]})
      const id = this.ids[this.data.member]
      if (!this.semester) {
        const { semester, periods } = await api.calendar(id)
        if (this.unloaded || api.viewer()!==owner || this.pending) return
        this.periods = periods
        this.semester = semester
      }
      const semester = this.semester
      const week = weekView(semester, requested)
      this.clockDay=clock().day
      this.setData({...week, total:semester.weekCount, term:semester.name,
        selected:selected == null ? week.selected : selected})
      this.requested={member:this.data.member,week:week.week,selected:this.data.selected}
      if (!this.hidden) this.remember()
      if (this.data.tab === 1) {
        const ids = [id, ...this.data.extra.map(i => this.ids[i])]
        const free = await api.free(ids, week.week, this.data.selected + 1)
        if (this.unloaded || owner!==api.viewer() || this.pending) return
        this.dayRanges=freeWeek.readDay(free,semester,week.week,this.data.selected,week.days[this.data.selected].iso)
        this.setData({ranges:freeWeek.matches(this.dayRanges,this.data.minimum)})
        this.scheduleClock()
        return
      }
      const result = await api.schedule(id, semester.id, week.week)
      if (this.unloaded || owner!==api.viewer() || this.pending) return
      this.courses = result.courses
      this.showDay(this.data.selected)
    },
    refresh() {
      this.run(() => {
        this.semester = null
        return this.load(this.data.week, this.data.selected)
      })
    },
    onPullDownRefresh() {
      this.refresh()
    },
    choose(e) {
      return this.run(async () => {
        const member=Number(e.detail.value)
        this.setData({member,extra:[],ownTerm:!tab && !this.user.guest && this.ids[member]===this.user.id})
        await this.load(this.data.week, this.data.selected)
      })
    },
    removeExtra(e) { this.toggleExtra(Number(e.currentTarget.dataset.value)) },
    toggleExtra(index) {
      if (this.data.busy || index === this.data.member) return
      const extra = this.data.extra
      if (!extra.includes(index) && extra.length >= 99) return wx.showToast({title:'最多选择100人', icon:'none'})
      this.setData({extra:extra.includes(index) ? extra.filter(i => i !== index) : extra.concat(index)})
      this.run(() => this.load(this.data.week, this.data.selected))
    },
    move(e) {
      const step = Number(e.currentTarget.dataset.step)
      this.run(() => step ? this.load(this.data.week + step, this.data.selected) : this.load())
    },
    selectDay(e) {
      return this.goDay(Number(e.currentTarget.dataset.index))
    },
    showDay(selected) {
      const rows=lessons(this.courses,this.periods,selected)
      const list=withStatus(rows,this.data.days[selected].iso)
      this.setData({selected,lessons:list})
      this.scheduleClock()
    }
  }
}
