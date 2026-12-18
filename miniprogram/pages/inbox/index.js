const api=require('../../utils/api')
const {date,confirm}=require('../../utils/tasks')
Page({
  data:{items:[],unread:0,busy:false,onlyUnread:false,error:'',next:null,readCount:0},
  onLoad(){
    this.owner=api.viewer()
    this.rows=[]
    if(!this.owner || this.owner.guest) return wx.reLaunch({url:'/pages/index/index'})
    return this.refresh()
  },
  onUnload(){ this.closed=true },
  active(){ return !this.closed && this.owner && !this.owner.guest && this.owner===api.viewer() },
  onPullDownRefresh(){ return this.refresh() },
  async run(fn){
    if(!this.active() || this.data.busy) return
    this.setData({busy:true,error:''})
    try{ await fn() }
    catch(e){
      if(!this.active()) return
      if(e.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.setData({error:'操作未确认，请下拉刷新后重试'})
    }finally{
      if(this.active()) this.setData({busy:false})
      wx.stopPullDownRefresh()
    }
  },
  render(){
    const unread=this.rows.filter(m=>!m.readAt)
    this.setData({items:this.data.onlyUnread ? unread : this.rows, batch:Math.min(200,unread.length),readCount:this.rows.length-unread.length})
  },
  toggle(){
    this.setData({onlyUnread:!this.data.onlyUnread})
    this.render()
  },
  count(unread){
    this.owner.checkedAt=Date.now()
    this.owner.unread=unread
    this.setData({unread})
  },
  async load(before){
    const result=await api.inbox(before)
    if(!this.active()) return
    const rows=before ? this.rows.slice() : []
    const seen=new Set(rows.map(m=>m.id))
    for(const m of result.messages){
      if(!seen.has(m.id)) rows.push({...m,time:date(m.createdAt)})
    }
    this.rows=rows
    this.count(result.unread)
    this.setData({next:result.nextCursor})
    this.render()
  },
  refresh(){ return this.run(()=>this.load()) },
  more(){ if(this.data.next) return this.run(()=>this.load(this.data.next)) },
  open(e){
    const item=this.rows.find(m=>m.id===Number(e.currentTarget.dataset.id))
    if(!this.active() || this.data.busy || !item) return
    wx.navigateTo({url:'/pages/tasks/detail?id='+item.taskId+'&roundId='+item.roundId,
      fail:()=>wx.showToast({title:'无法打开，请返回任务列表查看',icon:'none'})})
  },
  mark(e){
    const id=Number(e.currentTarget.dataset.id)
    if(!Number.isSafeInteger(id) || id<0) return
    return this.run(async()=>{
      const ids=this.rows.filter(m=>!m.readAt && (!id || m.id===id)).slice(0,200).map(m=>m.id)
      if(!ids.length) return
      if(!id && !await confirm('标为已读','将已加载的 '+ids.length+' 条未读消息标为已读。')) return
      if(!this.active()) return
      await api.markRead(ids)
      if(!this.active()) return
      const read=new Set(ids)
      this.rows=this.rows.map(m=>read.has(m.id)?{...m,readAt:true}:m)
      this.count(Math.max(0,this.data.unread-ids.length))
      this.render()
    })
  },
  clearRead(){
    return this.run(async()=>{
      const ids=this.rows.filter(m=>m.readAt).map(m=>m.id)
      if(!ids.length || this.data.onlyUnread) return
      if(!await confirm('清理已读消息','仅删除已加载的 '+ids.length+' 条已读消息，网页端也会同步删除。不可恢复。任务、成果和附件保留。')) return
      if(!this.active()) return
      await api.clearRead(ids)
      if(!this.active()) return
      const removed=new Set(ids)
      this.rows=this.rows.filter(m=>!removed.has(m.id))
      this.render()
    })
  }
})
