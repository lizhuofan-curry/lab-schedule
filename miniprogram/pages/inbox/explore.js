const withSharing = require('../../utils/share')
const api=require('../../utils/api')
const feed=require('../../utils/inbox-feed')
const {date}=require('../../utils/tasks')
const labels={all:'全部',assignment:'指派',submission:'提交',review:'验收',other:'其他'}
Page(withSharing({
  data:{categories:Object.keys(labels).map(key=>({key,label:labels[key]})),category:'all',
    grouped:false,unread:false,keyword:'',taskId:0,rows:[],next:null,busy:false,error:''},
  onLoad(options){
    this.owner=api.viewer()
    if(!this.active())return wx.reLaunch({url:'/pages/index/index'})
    this.setData({grouped:options.mode==='group',unread:options.unread==='1'})
    return this.refresh()
  },
  active(){return !this.closed && this.owner && !this.owner.guest && this.owner===api.viewer()},
  onShow(){
    if(this.active())return
    clearTimeout(this.timer)
    this.setData({keyword:'',rows:[],next:null,taskId:0,taskTitle:'',error:''})
    if(this.owner && !this.owner.guest)wx.reLaunch({url:'/pages/index/index'})
  },
  onUnload(){this.closed=true;clearTimeout(this.timer)},
  onPullDownRefresh(){return this.refresh()},
  refresh(){clearTimeout(this.timer);return this.load(false)},
  retry(){return this.retryAppend ? this.more() : this.refresh()},
  more(){if(!this.data.busy && this.data.next)return this.load(true)},
  search(e){
    clearTimeout(this.timer)
    this.version=(this.version||0)+1
    this.setData({keyword:e.detail.value,taskId:0,rows:[],busy:true,error:'',next:null})
    this.timer=setTimeout(()=>this.refresh(),320)
  },
  filter(e){
    const {type,value}=e.currentTarget.dataset
    if(type==='category')this.setData({category:value,taskId:0})
    else if(type==='mode')this.setData({grouped:value==='group',taskId:0})
    else this.setData({unread:!this.data.unread,taskId:0})
    return this.refresh()
  },
  backToGroups(){
    this.setData({taskId:0})
    return this.refresh()
  },
  open(e){
    if(!this.active())return
    const row=this.data.rows.find(r=>r.id===Number(e.currentTarget.dataset.id))
    if(!row)return
    if(this.data.grouped && !this.data.taskId){
      this.setData({taskId:row.taskId,taskTitle:row.title})
      return this.refresh()
    }
    wx.navigateTo({url:'/pages/tasks/detail?id='+row.taskId+'&roundId='+row.roundId})
  },
  async load(append){
    if(!this.active())return
    const version=this.version=(this.version||0)+1
    const valid=()=>this.active() && this.version===version
    const {category,keyword,unread,grouped,taskId,next}=this.data
    const query={category,keyword:keyword.trim(),unread,grouped:grouped && !taskId}
    if(taskId)query.taskId=taskId
    if(append)query.before=next
    this.setData({busy:true,error:'',...(append?{}:{rows:[],next:null})})
    try{
      const reply=await api.searchInbox(query)
      if(!valid())return
      const result=feed.page(reply,query.before,this.data.rows,query.grouped,true)
      const patch={next:result.nextCursor}
      let offset=this.data.rows.length
      for(const row of result.messages){
        patch['rows['+offset+']']={...row,time:date(row.createdAt),label:labels[row.category]||''}
        offset++
      }
      this.setData(patch)
    }catch(e){
      if(!valid())return
      if(e.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.retryAppend=append
      this.setData({error:e.status===404?'当前服务暂未开放检索，可返回查看原消息列表':'查询失败，点此重试'})
    }finally{
      if(valid()){this.setData({busy:false});wx.stopPullDownRefresh()}
    }
  }
}))
