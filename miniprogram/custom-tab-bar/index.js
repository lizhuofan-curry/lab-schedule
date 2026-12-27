const tabs = [
  { label:'课表', icon:'schedule', path:'pages/schedule/index' },
  { label:'空闲', icon:'free', path:'pages/free/index' },
  { label:'任务', icon:'tasks', path:'pages/tasks/list' },
  { label:'工作', icon:'work', path:'pages/work/index' },
  { label:'我的', icon:'me', path:'pages/me/index' }
]

Component({
  data: { tabs, current:'' },
  lifetimes: {
    ready() { this.syncRoute() }
  },
  pageLifetimes: {
    show() { this.syncRoute() }
  },
  methods: {
    syncRoute() {
      const stack = getCurrentPages()
      const page = stack[stack.length - 1]
      if (!page) return
      const sharePreview = !!page.sharePreview
      if (page.route !== this.data.current || sharePreview !== this.data.sharePreview) {
        this.setData({current:page.route,sharePreview})
      }
    },
    choose(event) {
      const tab = tabs[event.currentTarget.dataset.index]
      if (!tab || tab.path === this.data.current || this.switching) return
      this.switching = true
      wx.switchTab({
        url:'/' + tab.path,
        fail:()=>wx.showToast({title:'切换失败，请重试',icon:'none'}),
        complete:()=>{ this.switching = false }
      })
    }
  }
})
