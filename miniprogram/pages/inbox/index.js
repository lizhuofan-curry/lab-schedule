const withSharing = require('../../utils/share')
const api=require('../../utils/api')
const {date,confirm}=require('../../utils/tasks')
const feed=require('../../utils/inbox-feed')
const chunk=12
Page(withSharing({
  data:{batch:0,hasLocal:false,items:[],unread:0,busy:false,onlyUnread:false,error:'',next:null,readCount:0},
  onLoad(){
    this.owner=api.viewer()
    this.rows=[]
    if(!this.owner || this.owner.guest) return wx.reLaunch({url:'/pages/index/index'})
    return this.run(()=>this.load(),'refresh')
  },
  onShow(){
    if(this.active())return
    this.rows=this.filtered=[]
    this.setData({items:[],unread:0,batch:0,next:null,readCount:0,hasLocal:false,error:''})
    if(this.owner && !this.owner.guest)wx.reLaunch({url:'/pages/index/index'})
  },
  onUnload(){ this.closed=true },
  active(){ return !this.closed && this.owner && !this.owner.guest && this.owner===api.viewer() },
  onPullDownRefresh(){ return this.refresh() },
  async run(fn,mode="write"){
    if(!this.active() || this.data.busy || (this.data.needsCheck && mode!=='refresh')) return
    this.setData({busy:true,error:''})
    try{ await fn() }
    catch(e){
      if(!this.active()) return
      if(e && e.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.retryMore=mode==='more'
      const error=this.retryMore?'更早消息加载失败，点此重试':
        mode==='refresh' && this.rows.length?'刷新失败，保留上次消息，点此重试':
        this.rows.length?'操作结果未确认，请先刷新核对':'消息加载失败，点此重试'
      this.setData({error,needsCheck:mode==='write' || !!this.data.needsCheck})
    }finally{
      if(this.active()) this.setData({busy:false})
      wx.stopPullDownRefresh()
    }
  },
  updateRows(extra={},append=false){
    const unread=this.rows.filter(m=>!m.readAt)
    this.filtered=this.data.onlyUnread ? unread : this.rows
    const end=Math.min(this.limit || chunk,this.filtered.length)
    const patch={...extra,hasLocal:end<this.filtered.length,
      batch:Math.min(200,unread.length),readCount:this.rows.length-unread.length}
    // Only a cursor fetch preserves the entire visible prefix.
    if(append){
      for(let i=this.data.items.length;i<end;i++)patch['items['+i+']']=this.filtered[i]
    }else patch.items=this.filtered.slice(0,end)
    this.setData(patch)
  },
  onReachBottom(){
    if(!this.active() || this.data.busy || !this.data.hasLocal) return
    const start=this.data.items.length
    this.limit=Math.min(start+chunk,this.filtered.length)
    const patch={hasLocal:this.limit<this.filtered.length}
    for(let i=start;i<this.limit;i++) patch['items['+i+']']=this.filtered[i]
    this.setData(patch)
  },
  explore(e){
    if(!this.active() || this.data.busy)return
    const mode=e.currentTarget.dataset.mode
    wx.navigateTo({url:'/pages/inbox/explore?mode='+mode+'&unread='+(this.data.onlyUnread?1:0)})
  },
  toggle(){
    if(!this.active() || this.data.busy)return
    this.limit=chunk
    this.setData({onlyUnread:!this.data.onlyUnread})
    this.updateRows()
  },
  count(unread){
    this.owner.badgeEpoch=(this.owner.badgeEpoch||0)+1
    this.owner.badgeRetryAt=0
    this.owner.checkedAt=Date.now()
    this.owner.unread=unread
  },
  async load(before,force=false){
    const result=before?feed.page(await api.inbox(before),before,this.rows):await feed.firstPage(this.owner,force)
    if(!this.active()) return
    const rows=before ? this.rows.slice() : []
    for(const m of result.messages){
      rows.push({id:m.id,taskId:m.taskId,roundId:m.roundId,readAt:m.readAt,
        assignment:m.assignment,title:m.title,message:m.message,publisher:m.publisher,time:date(m.createdAt)})
    }
    this.rows=rows
    this.count(result.unread)
    this.limit=before ? this.data.items.length+chunk : chunk
    this.updateRows({next:result.nextCursor,unread:result.unread,needsCheck:false},!!before)
  },
  retry(){ return this.retryMore ? this.more() : this.refresh() },
  refresh(){ return this.run(()=>this.load(null,true),'refresh') },
  more(){ if(this.data.hasLocal) return this.onReachBottom(); if(this.data.next) return this.run(()=>this.load(this.data.next),'more') },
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
      feed.invalidate(this.owner)
      const receipt=await api.markRead(ids)
      if(receipt?.read!==true)throw Error('未收到已读回执')
      if(!this.active()) return
      const read=new Set(ids)
      this.rows=this.rows.map(m=>read.has(m.id)?{...m,readAt:true}:m)
      this.count(Math.max(0,this.data.unread-ids.length))
      if(this.data.onlyUnread){
        // Removing a row shifts the whole prefix. Rebuild a bounded first screen.
        if(this.limit>200)this.limit=chunk
        this.updateRows({unread:this.owner.unread})
      }else{
        this.filtered=this.rows
        const remaining=this.rows.filter(m=>!m.readAt).length
        const patch={unread:this.owner.unread,batch:Math.min(remaining,200),readCount:this.rows.length-remaining}
        this.data.items.forEach((item,i)=>{
          if(read.has(item.id))patch['items['+i+']']=this.rows[i]
        })
        this.setData(patch)
      }
    })
  },
  clearRead(){
    return this.run(async()=>{
      const ids=this.rows.filter(m=>m.readAt).slice(0,10000).map(m=>m.id)
      if(!ids.length || this.data.onlyUnread) return
      if(!await confirm('清理已读消息','仅删除已加载的前 '+ids.length+' 条已读消息，网页端也会同步删除。不可恢复。任务、成果和附件保留。')) return
      if(!this.active()) return
      feed.invalidate(this.owner)
      const receipt=await api.clearRead(ids)
      if(receipt?.deleted!==ids.length)throw Error('消息列表已变化')
      if(!this.active()) return
      const removed=new Set(ids)
      this.rows=this.rows.filter(m=>!removed.has(m.id))
      if(this.limit>200)this.limit=chunk
      this.updateRows()
    })
  }
}))
