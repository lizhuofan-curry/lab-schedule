const markTab = require('../../utils/mark-tab')
const api = require('../../utils/api')
const {confirm} = require('../../utils/tasks')
Page({
  data:{guest:true,name:'',busy:false},
  onShow(){
    markTab(this)
    const user=api.viewer()
    if (!user) return wx.reLaunch({url:'/pages/index/index'})
    this.setData({guest:user.guest,name:user.name})
  },
  open(e){
    wx.switchTab({url:e.currentTarget.dataset.url})
  },
  async logout(){
    if(this.data.busy) return
    this.setData({busy:true})
    if(!this.data.guest && !await confirm('退出登录？','未保存的工作草稿将丢失。已保存的记录不会受影响。')){
      this.setData({busy:false})
      return
    }
    try { await api.exit(this.data.guest) }
    catch { wx.showToast({title:'已在本机退出，服务端退出未确认',icon:'none'}) }
    wx.reLaunch({url:'/pages/index/index'})
  }
})
