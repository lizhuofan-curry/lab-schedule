const markTab = require('./mark-tab')
const api = require('./api')
const { weekView, lessons } = require('./calendar')
const { run } = require('./tasks')

// Each native tab owns its results. Only share the selection within this login.
module.exports = function planner(tab) {
  return {
    data: {
      busy:false, error:'', tab, names:[], member:0, days:[], selected:0, week:0,
      total:0, lessons:[], ranges:[], extra:[], term:'', current:0
    },
    run,
    onHide() { this.hidden = true },
    onShow() {
      markTab(this)
      this.hidden = false
      const user = api.viewer()
      if (!user || !user.planner) return wx.reLaunch({url:'/pages/index/index'})
      if (this.user && this.user!==user) {
        this.semester=this.periods=null
        this.pending=false
        this.courses=[]
        this.setData({extra:[],days:[],term:'',week:0,selected:0,total:0,current:0,
          busy:false,error:'',lessons:[],ranges:[]})
      }
      this.user = user
      this.ids = user.planner.ids
      const {names, member, week, selected} = user.planner
      const extra = this.data.extra.filter(i=>i!==member)
      const changed = this.data.member!==member || this.data.week!==week || this.data.selected!==selected
      this.setData({names, member, extra})
      if (this.data.busy) {
        const choice=this.requested
        this.pending=!choice || choice.member!==member || choice.week!==week || choice.selected!==selected
        return
      }
      if (changed || this.pending || !this.semester || this.data.error) return this.run(()=>this.load(week,selected))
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
      this.courses = []
      this.requested={member:this.data.member,week:requested,selected}
      Object.assign(owner.planner,this.requested)
      this.setData({lessons:[], ranges:[]})
      const id = this.ids[this.data.member]
      if (!this.semester) {
        const { semester, periods } = await api.calendar(id)
        if (api.viewer()!==owner || this.pending) return
        this.periods = periods
        this.semester = semester
      }
      const semester = this.semester
      const week = weekView(semester, requested)
      this.setData({...week, total:semester.weekCount, term:semester.name,
        selected:selected == null ? week.selected : selected})
      this.requested={member:this.data.member,week:week.week,selected:this.data.selected}
      if (!this.hidden) this.remember()
      if (this.data.tab === 1) {
        const ids = [id, ...this.data.extra.map(i => this.ids[i])]
        const free = await api.free(ids, week.week, this.data.selected + 1)
        if (owner!==api.viewer() || this.pending) return
        if (free.semester.id !== semester.id) throw new Error('学期已变化，请刷新')
        this.setData({ranges:free.days[0].ranges})
        return
      }
      const result = await api.schedule(id, semester.id, week.week)
      if (owner!==api.viewer() || this.pending) return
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
      this.run(async () => {
        this.setData({member:Number(e.detail.value), extra:[]})
        await this.load(this.data.week, this.data.selected)
      })
    },
    removeExtra(e) { this.toggleExtra(Number(e.currentTarget.dataset.value)) },
    pickExtra(e) { this.toggleExtra(Number(e.detail.value)) },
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
      if (this.data.busy) return
      const selected = Number(e.currentTarget.dataset.index)
      if (this.data.tab === 1) this.run(() => this.load(this.data.week, selected))
      else { this.showDay(selected); this.remember() }
    },
    showDay(selected) {
      this.setData({selected, lessons:lessons(this.courses, this.periods, selected)})
    }
  }
}
