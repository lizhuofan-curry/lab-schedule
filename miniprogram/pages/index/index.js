const withSharing = require('../../utils/share')
const api = require('../../utils/api')
Page(withSharing({
  data: {busy:false, error:''},
  onLoad(options={}) {
    if (options.from === 'share') {
      // A shared card can only resume the recipient's own session.
      const viewer = api.viewer()
      if (viewer && viewer.planner) wx.reLaunch({url:'/pages/schedule/index'})
      return
    }
    const valid = x=>/^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x))
    if (!valid(options.task) || !valid(options.round)) return
    this.target = '/pages/tasks/detail?id='+options.task+'&roundId='+options.round
    const user=api.viewer()
    if (user && !user.guest) {
      user.pendingTask=this.target
      wx.reLaunch({url:'/pages/tasks/list'})
    }
  },
  async run(action) {
    if (this.data.busy) return
    this.setData({busy:true, error:''})
    try { await action() }
    catch (err) {
      if(!this.unloaded && !err.stale)this.setData({error:err.message || '加载失败，请重试'})
    } finally {
      if(!this.unloaded){
        this.setData({busy:false})
        wx.stopPullDownRefresh()
      }
    }
  },
  typeUsername(e) { this.username = e.detail.value },
  typePassword(e) { this.password = e.detail.value },
  clearCredentials() { this.username = this.password = '' },
  onUnload() { this.unloaded=true;this.clearCredentials() },
  login() {
    this.enter(false, (this.username || '').trim(), this.password)
  },
  visit() { this.enter(true) },
  quickLogin() { this.enter(false, null, null, true) },
  enter(guest, username, password, quick=false) {
    this.run(async () => {
      if (!quick && !guest && (!username || !password)) throw new Error('请输入学号和密码')
      let studentId
      if (quick) studentId = (await api.wechat('login')).studentId
      else await api.enter(guest, username, password)
      const stamp=api.generation()
      try {
        if(this.unloaded)throw Error('登录已中断')
        const members = await api.members()
        if(stamp!==api.generation())return
        if(this.unloaded)throw Error('登录已中断')
        const member = guest ? 0 : members.findIndex(m => quick ? m.id === studentId : m.studentNo && m.studentNo.toLowerCase() === username.toLowerCase())
        if (!members.length || member < 0) throw new Error('找不到可用成员，请联系管理员')
        const self = guest ? -1 : member
        api.identify(guest ? null : members[member].id)
        const names = members.map((m,i) => m.name + (i === self ? '（我）' : m.studentNo ? ' · ' + m.studentNo.slice(-2) : ''))
        this.clearCredentials()
        const user = api.viewer()
        user.name = guest ? '游客' : members[member].name
        user.planner = {ids:members.map(m=>m.id), names, member}
        if (!guest && this.target) user.pendingTask=this.target
        await new Promise((resolve,reject)=>wx.reLaunch({
          url:user.pendingTask?'/pages/tasks/list':'/pages/schedule/index', success:resolve,
          fail:()=>reject(new Error('打开课表失败，请重试'))
        }))
      } catch (err) {
        if(stamp===api.generation()) await api.exit(guest).catch(() => {})
        throw err
      }
    })
  },
}))
