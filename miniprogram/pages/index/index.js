const api = require('../../utils/api')
const { weekView, lessons } = require('../../utils/calendar')
const initial = () => ({
  inside:false, busy:false, error:'', guest:false, tab:0, names:[], member:0,
  days:[], selected:0, week:0, total:0, lessons:[], ranges:[], extra:[], term:'', current:0
})

Page({
  data: initial(),
  async run(action) {
    if (this.data.busy) return
    this.setData({busy:true, error:''})
    try { await action() }
    catch (err) {
      if (err.expired) this.reset()
      this.setData({error:err.message || '加载失败，请重试'})
    } finally {
      this.setData({busy:false})
      wx.stopPullDownRefresh()
    }
  },
  openWork() {
    if (this.data.busy || !this.data.inside || this.data.guest) return
    wx.navigateTo({ url:'/pages/work/index' })
  },
  openTasks() {
    if (this.data.busy || !this.data.inside) return
    wx.navigateTo({ url:'/pages/tasks/list' })
  },
  onShow() {
    if (this.data.inside && !api.viewer()) this.reset()
  },
  typeUsername(e) { this.username = e.detail.value },
  typePassword(e) { this.password = e.detail.value },
  clearCredentials() { this.username = this.password = '' },
  onUnload() { this.clearCredentials() },
  login() {
    this.enter(false, (this.username || '').trim(), this.password)
  },
  visit() { this.enter(true) },
  enter(guest, username, password) {
    this.run(async () => {
      if (!guest && (!username || !password)) throw new Error('请输入学号和密码')
      await api.enter(guest, username, password)
      try {
        const members = await api.members()
        const member = guest ? 0 : members.findIndex(m => m.studentNo && m.studentNo.toLowerCase() === username.toLowerCase())
        if (!members.length || member < 0) throw new Error('找不到可用成员，请联系管理员')
        this.ids = members.map(m => m.id)
        this.self = guest ? -1 : member
        api.identify(guest ? null : members[member].id)
        const names = members.map((m,i) => m.name + (i === this.self ? '（我）' : m.studentNo ? ' · ' + m.studentNo.slice(-2) : ''))
        this.clearCredentials()
        this.setData({inside:true, guest, names, member})
      } catch (err) {
        await api.exit(guest).catch(() => {})
        throw err
      }
      await this.load()
    })
  },
  reset() {
    this.semester = null
    this.ids = this.courses = this.periods = []
    this.setData(initial())
  },
  logout() {
    this.run(async () => {
      try { await api.exit(this.data.guest) }
      catch { wx.showToast({title:'已在本机退出，服务端退出未确认', icon:'none'}) }
      this.reset()
    })
  },
  async load(requested, selected) {
    this.courses = []
    this.setData({lessons:[], ranges:[]})
    const id = this.ids[this.data.member]
    if (!this.semester) {
      const { semester, periods } = await api.calendar(id)
      this.periods = periods
      this.semester = semester
    }
    const semester = this.semester
    const week = weekView(semester, requested)
    this.setData({...week, total:semester.weekCount, term:semester.name,
      selected:selected == null ? week.selected : selected})
    if (this.data.tab === 1) {
      const ids = [id, ...this.data.extra.map(i => this.ids[i])]
      const free = await api.free(ids, week.week, this.data.selected + 1)
      if (free.semester.id !== semester.id) throw new Error('学期已变化，请刷新')
      this.setData({ranges:free.days[0].ranges})
      return
    }
    const result = await api.schedule(id, semester.id, week.week)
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
    if (this.data.inside) this.refresh()
    else wx.stopPullDownRefresh()
  },
  switchTab(e) {
    const tab = Number(e.currentTarget.dataset.tab)
    if (tab !== this.data.tab) this.run(async () => {
      this.setData({tab})
      await this.load(this.data.week, this.data.selected)
    })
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
    else this.showDay(selected)
  },
  showDay(selected) {
    this.setData({selected, lessons:lessons(this.courses, this.periods, selected)})
  }
})
