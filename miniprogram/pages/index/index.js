const api = require('../../utils/api')
Page({
  data: {busy:false, error:''},
  async run(action) {
    if (this.data.busy) return
    this.setData({busy:true, error:''})
    try { await action() }
    catch (err) {
      this.setData({error:err.message || '加载失败，请重试'})
    } finally {
      this.setData({busy:false})
      wx.stopPullDownRefresh()
    }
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
        const self = guest ? -1 : member
        api.identify(guest ? null : members[member].id)
        const names = members.map((m,i) => m.name + (i === self ? '（我）' : m.studentNo ? ' · ' + m.studentNo.slice(-2) : ''))
        this.clearCredentials()
        const user = api.viewer()
        user.name = guest ? '游客' : members[member].name
        user.planner = {ids:members.map(m=>m.id), names, member}
        await new Promise((resolve,reject)=>wx.reLaunch({
          url:'/pages/schedule/index', success:resolve,
          fail:()=>reject(new Error('打开课表失败，请重试'))
        }))
      } catch (err) {
        await api.exit(guest).catch(() => {})
        throw err
      }
    })
  },
})
