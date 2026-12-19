const taskReminders=require('../../utils/task-reminders')
const markTab = require('../../utils/mark-tab')
const api = require('../../utils/api')
const {run,row} = require('../../utils/tasks')
Page({
  ...taskReminders.methods,
  data:{shortcuts:[],quickBusy:'',busy:false,guest:true,error:'',items:[],filter:0,query:''},
  run,
  onShow(){
    markTab(this)
    this.refresh()
    const user=api.viewer()
    if (user && !user.guest && user.pendingTask) {
      const url=user.pendingTask
      delete user.pendingTask
      wx.navigateTo({url,fail:()=>wx.showToast({title:'请从任务列表查看',icon:'none'})})
    }
  },
  onUnload(){this.unloaded=true},
  onPullDownRefresh(){ this.refresh() },
  refresh(){
    this.run(async()=>{
      const {guest}=api.viewer()
      this.all=(await api.tasks()).map(row)
      this.setData({guest})
      this.filter()
      this.loadShortcuts(['assignment'])
    })
  },
  filter(){
    const {filter,query}=this.data
    this.setData({items:(this.all||[]).filter(t=>
      [true,t.status==='active',t.executing,t.mine][filter] &&
      (t.title+' '+t.publisher).toLowerCase().includes(query.trim().toLowerCase()))})
  },
  search(e){ this.setData({query:e.detail.value});this.filter() },
  select(e){ this.setData({filter:Number(e.currentTarget.dataset.i)});this.filter() },
  open(e){
    if(this.data.guest || this.data.busy) return
    wx.navigateTo({url:'/pages/tasks/detail?id='+e.currentTarget.dataset.id})
  },
  create(){ if(!this.data.guest && !this.data.busy) wx.navigateTo({url:'/pages/tasks/editor'}) }
})
