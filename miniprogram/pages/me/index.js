const withSharing = require('../../utils/share')
const overview=require('../../utils/overview')
const markTab = require('../../utils/mark-tab')
const api = require('../../utils/api')
const {confirm} = require('../../utils/tasks')
Page(withSharing({
  data:{metrics:overview.metrics(),overviewError:false,canRemind:false,guest:true,name:'',busy:false,panel:false,bound:false,notice:''},
  onShow(){
    const user=api.viewer()
    if(this.profileOwner!==user){
      this.profileOwner=user
      overview.forgetOverview.call(this)
      this.secret=''
      this.setData({metrics:overview.metrics(),overviewError:false,canRemind:false,guest:true,
        name:'',busy:false,panel:false,bound:false,notice:'',unread:0})
    }
    markTab(this)
    if (!user) return wx.reLaunch({url:'/pages/index/index'})
    this.setData({guest:user.guest,name:user.name,canRemind:false,reminderError:false})
    if(!user.guest) overview.showOverview.call(this,user)
    return this.checkReminders()
  },
  checkReminders(){
    const user=this.profileOwner
    if(!user || user!==api.viewer() || user.guest || typeof wx.requestSubscribeMessage !== 'function')return
    const stamp=this.settingsStamp=(this.settingsStamp || 0)+1
    this.setData({reminderError:false,checkingReminders:true})
    return api.reminders().then(result=>{
      if(user===api.viewer() && stamp===this.settingsStamp)
        this.setData({canRemind:!!(result.bind || result.options.length),checkingReminders:false})
    }).catch(()=>{
      if(user===api.viewer() && stamp===this.settingsStamp)
        this.setData({canRemind:false,reminderError:true,checkingReminders:false})
    })
  },
  showReminders(){
    if(this.data.canRemind && !this.data.guest) wx.navigateTo({url:'/pages/reminders/index'})
  },
  showInbox(){
    if(!this.data.guest) wx.navigateTo({url:'/pages/inbox/index',fail:()=>wx.showToast({title:'消息中心打开失败，请重试',icon:'none'})})
  },
  assistant(){
    if(!this.data.guest) wx.navigateTo({url:'/pages/assistant/index',fail:()=>wx.showToast({title:'AI 助手打开失败，请重试',icon:'none'})})
  },
  onHide(){ this.settingsStamp=(this.settingsStamp||0)+1; overview.forgetOverview.call(this); this.closePanel() },
  onUnload(){this.settingsStamp=(this.settingsStamp||0)+1;this.secret='';overview.forgetOverview.call(this)},
  workbench(e){
    const user=api.viewer()
    if(!user || user.guest) return
    const section=e.currentTarget.dataset.key || ''
    wx.navigateTo({url:'/pages/workbench/index?section='+section})
  },
  closePanel(){
    this.secret=''
    this.setData({panel:false,notice:''})
  },
  password(e){this.secret=e.detail.value},
  handleFailure(e){
    if(e.expired){
      api.clear()
      return wx.reLaunch({url:'/pages/index/index'})
    }
    this.setData({notice:e.message||'操作失败，请重新查看绑定状态'})
  },
  async manage(){
    if(this.data.busy || this.data.guest) return
    const user=api.viewer()
    if(this.data.panel) return this.closePanel()
    this.setData({busy:true,notice:''})
    try{
      const {bound,enabled}=await api.wechat('status')
      if(user!==api.viewer())return
      if(!enabled && !bound) throw new Error('微信登录尚未启用，学号登录仍可使用')
      this.setData({panel:true,bound})
    }catch(e){if(user===api.viewer())this.handleFailure(e)}
    finally{if(user===api.viewer())this.setData({busy:false})}
  },
  async changeLink(){
    if(this.data.busy || !this.data.panel || this.data.guest) return
    if(!this.secret) return this.setData({notice:'请输入当前 HenuBCI 账号密码'})
    const user=api.viewer()
    const remove=this.data.bound
    this.setData({busy:true,notice:''})
    try{
      const ok=await confirm(remove?'解除微信绑定？':'绑定当前微信？',remove?
        '将退出该账号的微信快捷登录会话，保留学号登录和所有业务数据。':
        '绑定后，当前微信可直接登录「'+user.name+'」的账号。请确认这是你本人的微信。')
      if(!ok || !this.data.panel || user!==api.viewer()) return
      const password=this.secret
      this.closePanel()
      const result=await api.wechat(remove?'unbind':'bind',password)
      if(user!==api.viewer()) return
      if(result.signedOut){
        api.clear()
        wx.reLaunch({url:'/pages/index/index'})
      }else this.setData({bound:result.bound,notice:remove?'已解绑，仍可使用学号登录':'绑定成功，下次可用微信快捷登录'})
    }catch(e){if(user===api.viewer())this.handleFailure(e)}
    finally{if(user===api.viewer())this.setData({busy:false})}
  },
  async logout(){
    if(this.data.busy) return
    this.setData({busy:true})
    const owner=api.viewer()
    if(!this.data.guest && !await confirm('退出登录？','未保存的工作草稿将丢失。已保存的记录不会受影响。')){
      if(owner===api.viewer()) this.setData({busy:false})
      return
    }
    if(owner!==api.viewer()) return
    try { await api.exit(this.data.guest) }
    catch { wx.showToast({title:'已在本机退出，服务端退出未确认',icon:'none'}) }
    if(!api.viewer()) wx.reLaunch({url:'/pages/index/index'})
  }
}))
