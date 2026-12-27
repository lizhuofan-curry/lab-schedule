const {clock,withStatus}=require('./day-status')
const {courseCard}=require('./context-cards')
const freeWeek=require('./free-week')
const choices = require('./choices')
const markTab = require('./mark-tab')
const api = require('./api')
const { weekView, lessons, weekCourses } = require('./calendar')
const { run } = require('./tasks')

function withCounts(days,courses){
  const counts=Array(8).fill(0)
  for(const course of courses)counts[course.weekday]++
  return days.map(day=>({...day,count:day.outside?0:counts[day.weekday]}))
}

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
      if(!days.length || busy || choice || !Number.isInteger(index) || index < -1 || index > 7 ||
        index===selected || this.user!==api.viewer())return
      const target=week+Math.floor(index/7)
      if(target<1 || target>total)return
      const day=(index+7)%7
      if(target===week && days[day].outside)return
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
        this.setData({days:tab?view.days:withCounts(view.days,this.courses),current:view.current})
      }
      if(!tab && (newDay || days[selected].iso===today) && !this.data.error && !this.data.busy){
        const now=Date.now()
        const rows=withStatus(lessons(this.courses,this.periods,days[selected].weekday-1),days[selected].iso,now)
        const focus=courseCard(rows,this.data.days,selected,now)
        if(rows.some((r,i)=>r.status!==this.data.lessons[i]?.status))this.setData({lessons:rows,focus})
        else if(newDay || focus?.kind==='live')this.setData({focus})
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
        this.closeChoices()
        this.dayRanges=[]
        this.semester=this.periods=null
        this.setData({choice:null,ownTerm:false})
        this.pending=false
        this.courses=[]
        this.setData({minIndex:0,minimum:0,extra:[],days:[],term:'',week:0,selected:0,total:0,current:0,
          busy:false,error:'',lessons:[],ranges:[],focus:null})
      }
      this.user = user
      this.ids = user.planner.ids
      const {names,member}=user.planner
      const {week,selected}=user.planner
      const extra = this.data.extra.filter(i=>i!==member)
      const changed = this.data.member!==member || this.data.week!==week || this.data.selected!==selected
      this.setData({
        greeting:!tab && !user.guest ? user.name || '' : '',
        ...(this.names===names?{}:{names}),member,extra,
        ownTerm:!tab && !user.guest && this.ids[member]===user.id,
      })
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
      this.setData({lessons:[], ranges:[],weekLessons:0,focus:null})
      const id = this.ids[this.data.member]
      if (!this.semester) {
        const { semester, periods } = await api.calendar(id)
        if (this.unloaded || api.viewer()!==owner || this.pending) return
        if(!semester || !Number.isInteger(semester.weekCount) || semester.weekCount<1 ||
          !Number.isFinite(Date.parse(semester.startDate)) || !Array.isArray(periods))
          throw Error('学期数据不完整，请下拉刷新')
        this.periods = periods
        this.semester = semester
      }
      const semester = this.semester
      const week = weekView(semester, requested)
      this.clockDay=clock().day
      const last=week.days.filter(d=>!d.outside).length-1
      if(last<0)throw Error('这一周已超出学期，请刷新课表')
      this.setData({...week, lastDate:week.days[last].date, total:semester.weekCount, term:semester.name,
        selected:Number.isInteger(selected)?Math.max(0,Math.min(selected,last)):week.selected})
      this.requested={member:this.data.member,week:week.week,selected:this.data.selected}
      if (!this.hidden) this.remember()
      if (this.data.tab === 1) {
        const ids = [id, ...this.data.extra.map(i => this.ids[i])]
        const day=week.days[this.data.selected]
        const free = await api.free(ids, week.week, day.weekday)
        if (this.unloaded || owner!==api.viewer() || this.pending) return
        this.dayRanges=freeWeek.readDay(free,semester,week.week,day.weekday-1,day.iso,ids)
        this.showSlots()
        this.scheduleClock()
        return
      }
      const result = await api.schedule(id, semester.id, week.week)
      if (this.unloaded || owner!==api.viewer() || this.pending) return
      this.courses = weekCourses(result,id,semester,week.week)
      const days=withCounts(week.days,this.courses)
      this.setData({days,weekLessons:days.reduce((sum,d)=>sum+d.count,0)})
      this.showDay(this.data.selected)
    },
    refresh() {
      return this.run(() => {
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
      return this.applyExtra(extra.includes(index) ? extra.filter(i => i !== index) : extra.concat(index))
    },
    applyExtra(extra){
      if(this.data.busy || this.hidden || this.user!==api.viewer() || !tab ||
        extra.length>99 || extra.some(i=>!this.ids[i] || i===this.data.member))return
      this.setData({extra})
      return this.run(() => this.load(this.data.week, this.data.selected))
    },
    move(e) {
      const step = Number(e.currentTarget.dataset.step)
      if(step && (this.data.week+step<1 || this.data.week+step>this.data.total))return
      return this.run(() => step ? this.load(this.data.week + step, this.data.selected) : this.load())
    },
    selectDay(e) {
      return this.goDay(Number(e.currentTarget.dataset.index))
    },
    showDay(selected) {
      const rows=lessons(this.courses,this.periods,this.data.days[selected].weekday-1)
      const now=Date.now()
      const list=withStatus(rows,this.data.days[selected].iso,now)
      this.setData({selected,lessons:list,focus:courseCard(list,this.data.days,selected,now)})
      this.scheduleClock()
    }
  }
}
