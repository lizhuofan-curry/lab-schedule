const withSharing = require('../../utils/share')
const taskCalendar=require('../../utils/task-calendar')
const taskReminders=require('../../utils/task-reminders')
const markTab = require('../../utils/mark-tab')
const api = require('../../utils/api')
const {run,row} = require('../../utils/tasks')
const {taskCards}=require('../../utils/context-cards')
Page(withSharing({
  ...taskReminders.methods,
  ...taskCalendar.methods,
  data:{calendar:false,day:'',lessons:[],shortcuts:[],quickBusy:'',busy:false,guest:true,error:'',items:[],filter:0,query:''},
  run,
  onShow(){
    this.hidden=false
    markTab(this)
    if(this.listOwner!==api.viewer()){
      this.listOwner=api.viewer()
      this.visibleRows=[]
      this.all=[]
      this.searchIndex=null
      this.termRequest=this.termOwner=this.weekCache=this.reminderOwner=null
      this.calendarStamp=(this.calendarStamp||0)+1
      this.setData({days:[],prefix:'',courseState:'',busy:false,quickBusy:'',checkReminder:false,error:''})
      this.setData({calendar:false,guest:true,filter:0,query:'',day:'',items:[],matched:0,hasMore:false,lessons:[],shortcuts:[]})
    }
    this.refresh()
    const user=api.viewer()
    if (user && !user.guest && user.pendingTask) {
      const url=user.pendingTask
      delete user.pendingTask
      wx.navigateTo({url,fail:()=>wx.showToast({title:'请从任务列表查看',icon:'none'})})
    }
  },
  onHide(){this.hidden=true;clearTimeout(this.searchTimer);this.calendarStamp=(this.calendarStamp||0)+1;this.priorityJob=null},
  onUnload(){clearTimeout(this.searchTimer);this.unloaded=true},
  onPullDownRefresh(){ this.refresh() },
  refresh(){
    return this.run(async()=>{
      const owner=api.viewer()
      const {guest}=owner
      this.termRequest=null
      this.weekCache=null
      this.priorityJob=null
      this.setData({priorities:[]})
      if(this.data.calendar)this.loadCourses()
      const rows=await api.tasks()
      if(this.unloaded || owner!==api.viewer())return
      this.all=rows.map(row)
      this.searchIndex=null
      this.setData({guest})
      this.filter()
      if(!guest)this.loadPriorities(owner)
      this.loadShortcuts(['assignment'])
    })
  },
  async loadPriorities(owner){
    if(!owner || owner!==api.viewer() || owner.guest || this.hidden || this.unloaded)return
    const job=this.priorityJob={}
    try{
      const summary=await api.workbench()
      if(!this.unloaded && job===this.priorityJob && owner===api.viewer() && !owner.guest)
        this.setData({priorities:taskCards(summary,owner.id)})
    }catch(_){ /* An optional summary must never block the task list. */ }
  },
  openPriority(e){
    const key=e.currentTarget.dataset.key
    if(this.listOwner!==api.viewer() || this.data.guest || this.data.busy ||
      !this.data.priorities?.some(card=>card.key===key))return
    wx.navigateTo({url:'/pages/workbench/index?section='+key})
  },
  filter(){
    clearTimeout(this.searchTimer)
    const {filter,query}=this.data
    const needle=query.trim().toLowerCase()
    const all=this.all||[]
    if(needle && !this.searchIndex)this.searchIndex=all.map(t=>(t.title+' '+t.publisher).toLowerCase())
    const items=!filter && !needle?all:all.filter((t,i)=>
      (!filter || (filter===1?t.status==='active':filter===2?t.executing:t.mine)) &&
      (!needle || this.searchIndex[i].includes(needle)))
    const view=this.data.calendar ? taskCalendar.calendarRows(items,this.data.day) : {items}
    this.visibleRows=view.items
    this.setData({...view,matched:view.items.length,items:view.items.slice(0,24),hasMore:view.items.length>24})
  },
  onReachBottom(){
    if(!this.data.hasMore || this.data.busy || this.listOwner!==api.viewer())return
    const start=this.data.items.length
    const end=Math.min(start+24,this.visibleRows.length)
    const patch={hasMore:end<this.visibleRows.length}
    for(let i=start;i<end;i++)patch['items['+i+']']=this.visibleRows[i]
    this.setData(patch)
  },
  search(e){
    clearTimeout(this.searchTimer)
    const query=e.detail.value
    this.setData({query})
    if(!query.trim() || e.type==='confirm')return this.filter()
    this.searchTimer=setTimeout(()=>{
      if(!this.unloaded && this.listOwner===api.viewer())this.filter()
    },180)
  },
  select(e){ this.setData({filter:Number(e.currentTarget.dataset.i)});this.filter() },
  open(e){
    if(this.data.guest || this.data.busy) return
    wx.navigateTo({url:'/pages/tasks/detail?id='+e.currentTarget.dataset.id})
  },
  create(){ if(!this.data.guest && !this.data.busy) wx.navigateTo({url:'/pages/tasks/editor'}) }
}))
