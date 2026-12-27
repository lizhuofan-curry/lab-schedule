const withSharing = require('../../utils/share')
const api=require('../../utils/api')
const {metrics,sections}=require('../../utils/overview')
const {date}=require('../../utils/tasks')
const hints={
  courses:'按北京时间显示今天的课程',
  todo:'包括未提交和退回待修改的任务',
  due:'未来 24 小时内截止的待完成任务',
  review:'你发布的任务中等待验收的最新成果'
}
Page(withSharing({
  data:{metrics:metrics(),section:'todo',rows:[],busy:false,error:'',day:'',more:false},
  onLoad(options={}){
    this.owner=api.viewer()
    if(!this.owner || this.owner.guest) return wx.reLaunch({url:'/pages/index/index'})
    const key=sections.find(([k])=>k===options.section) || sections.find(([k])=>this.owner.overview && this.owner.overview[k])
    this.setData({section:key?key[0]:'todo'})
  },
  onShow(){
    if(this.owner===api.viewer())return this.refresh()
    this.setData({rows:[],metrics:metrics(),more:false,day:'',error:''})
    wx.reLaunch({url:'/pages/index/index'})
  },
  onHide(){this.seq=(this.seq||0)+1},
  onUnload(){this.seq=(this.seq||0)+1},
  onPullDownRefresh(){return this.refresh()},
  select(e){
    this.setData({section:e.currentTarget.dataset.key})
    return this.refresh()
  },
  refresh(){return this.load(false)},
  retry(){if(!this.data.busy)return this.load(!!this.retryAppend)},
  more(){if(!this.data.busy && this.data.more)return this.load(true)},
  async load(append){
    const owner=this.owner
    if(!owner || owner.guest || owner!==api.viewer())return
    const seq=this.seq=(this.seq||0)+1
    const active=()=>seq===this.seq && owner===api.viewer()
    const key=this.data.section
    const offset=append?this.data.rows.length:0
    const keep=append || this.loadedSection===key
    if(!keep)this.loadedSection=null
    this.setData({busy:true,error:'',hint:hints[key],...(keep?{}:{rows:[],more:false})})
    try{
      const data=await api.workbench(key,offset)
      if(!active())return
      if(data.memberId!=null && data.memberId!==owner.id)throw Error('账号已变化')
      if(append && data.day!==this.data.day)return this.refresh()
      const rows=data.rows.map(r=>({...r,uid:key==='review'?r.submission_id:r.id,
        time:key==='courses'?(r.start && r.finish?r.start+' – '+r.finish:'第 '+r.start_period+'–'+r.end_period+' 节'):date(r.deadline)}))
      owner.overview={day:data.day,at:Date.now()}
      for(const [k] of sections)owner.overview[k]=data[k]
      const patch={metrics:metrics(data),day:data.day,more:rows.length>0 && offset+rows.length<data[key]}
      if(append) rows.forEach((r,i)=>{patch['rows['+(i+offset)+']']=r})
      else patch.rows=rows
      this.loadedSection=key
      this.setData(patch)
    }catch(e){
      if(!active())return
      if(e.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.retryAppend=append
      this.setData({error:e.status===404?'当前服务尚未开放工作台，其他功能可正常使用':this.data.rows.length?'更新失败，当前为上次结果，点击重试':'加载失败，点击重试'})
    }finally{
      if(active()){this.setData({busy:false});wx.stopPullDownRefresh()}
    }
  },
  open(e){
    if(this.owner!==api.viewer())return
    const {id,round,submission}=e.currentTarget.dataset
    const target=this.data.section==='review' && Number.isSafeInteger(submission) && submission>0
      ? '&submission='+submission : ''
    wx.navigateTo({url:'/pages/tasks/detail?id='+id+'&roundId='+round+target})
  }
}))
