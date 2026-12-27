const withSharing = require('../../utils/share')
const choices = require('../../utils/choices')
const protect=require('../../utils/drafts')
const {verify,pending}=require('../../utils/verify')
const markTab = require('../../utils/mark-tab')
const api = require('../../utils/api')
const {workSummary}=require('../../utils/context-cards')
const { date, confirm, run } = require('../../utils/tasks')
const labels = { active:'进行中', paused:'暂停', completed:'已完成' }
const blank = () => ({title:'',description:'',status:'active'})

Page(withSharing({
  ...choices,
  onHide(){this.closeChoices()},
  verify,
  data:{
    guest:false,busy:false,error:'',names:[],member:0,own:false,scope:'recent',items:[],
    hasNext:false,page:1,selected:null,draft:null,blocked:false,canCheck:false,checkNote:"",
    statuses:Object.keys(labels).map(value=>({value,label:labels[value]}))
  },
  run,
  signIn(){ wx.switchTab({url:'/pages/me/index'}) },
  onShow(){
    markTab(this)
    if(this.user!==api.viewer()) return this.onLoad()
  },
  onLoad(){
    const user=api.viewer()
    if(this.user!==user){
      protect(this,false)
      this.pendingCheck=null
      this.user=user
      this.ids=null
      this.records=[]
      this.stack=[]
      this.next=null
      this.setData({choice:null,guest:!user || user.guest,busy:false,error:'',names:[],member:0,own:false,
        scope:'recent',items:[],progress:[],hasNext:false,page:1,selected:null,draft:null,blocked:false,canCheck:false,checkNote:""})
    }
    if(!user) return wx.reLaunch({url:'/pages/index/index'})
    if(user.guest) return
    return this.run(async()=>{
      if(!user.id) throw new Error('请登录成员账号后查看工作记录')
      const others=(await api.members()).filter(m=>m.registered && m.id!==user.id)
      if(this.gone || user!==api.viewer())return
      this.ids=[user.id,...others.map(m=>m.id)]
      this.setData({names:['我的记录',...others.map(m=>m.name+(m.studentNo?' · '+m.studentNo.slice(-2):''))],own:true})
      await this.load(0,'recent',[null])
    })
  },
  async load(member,scope,stack){
    const owner=this.user
    const id=this.ids[member]
    if(!id || owner!==api.viewer())return
    const own=id===this.user.id
    if(!own) scope='recent'
    const page=await api.workList(id,scope,stack[stack.length-1])
    if(this.gone || owner!==api.viewer()) return
    if(!page || !Array.isArray(page.records) || (page.scope!=null && page.scope!==scope) ||
       page.records.some(r=>!r || (r.studentId!=null && r.studentId!==id) || typeof r.description!=='string'))
      throw Error('工作记录与当前成员或筛选范围不符，请刷新')
    this.pendingCheck=null
    this.stack=stack
    this.next=page.nextCursor
    // Keep just one page in memory. Render full descriptions only on demand.
    this.records=page.records
    const items=page.records.map(r=>({
      id:r.id,title:r.title,status:r.status,label:labels[r.status],
      summary:r.description.slice(0,90),time:date(r.completedAt||r.updatedAt)
    }))
    this.setData({member,scope,own,items,progress:workSummary(items),hasNext:!!this.next,page:stack.length,
      selected:null,draft:null,blocked:false,canCheck:false,checkNote:""})
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  onUnload(){ this.gone=true; this.records=[] },
  refresh(){
    if(!this.ids) return this.onLoad()
    this.run(()=>this.load(this.data.member,this.data.scope,[null]))
  },
  onPullDownRefresh(){
    if(this.data.guest || this.data.draft || this.data.selected || this.data.busy) return wx.stopPullDownRefresh()
    this.refresh()
  },
  choose(e){return this.run(()=>this.load(Number(e.detail.value),'recent',[null]))},
  scope(e){this.run(()=>this.load(this.data.member,e.currentTarget.dataset.scope,[null]))},
  nextPage(){if(this.next) this.run(()=>this.load(this.data.member,this.data.scope,this.stack.concat(this.next)))},
  prevPage(){if(this.stack.length>1) this.run(()=>this.load(this.data.member,this.data.scope,this.stack.slice(0,-1)))},
  open(e){
    if(this.data.busy || this.data.blocked) return
    const r=this.records.find(v=>v.id===Number(e.currentTarget.dataset.id))
    if(!r) return
    this.setData({selected:{...r,label:labels[r.status],created:date(r.createdAt),
      updated:date(r.updatedAt),completed:date(r.completedAt)},error:''})
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  edit(){
    if(!this.data.own || this.data.busy || this.data.blocked) return
    const r=this.data.selected
    this.setData({draft:r?{title:r.title,description:r.description,status:r.status}:blank(),error:''})
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  input(e){
    if(this.data.busy || this.data.blocked) return
    protect(this)
    this.setData({draft:{...this.data.draft,[e.currentTarget.dataset.field]:e.detail.value}})
  },
  status(e){
    if(this.data.busy || this.data.blocked)return
    protect(this)
    this.setData({draft:{...this.data.draft,status:e.currentTarget.dataset.status}})
  },
  async back(){
    if(this.data.busy) return
    const owner=this.user
    const {draft,selected,blocked}=this.data
    if(draft && (draft.title||draft.description) && !await confirm('放弃编辑？','尚未保存的文字将丢失。')) return
    if(owner!==api.viewer())return
    protect(this,false)
    this.pendingCheck=null
    this.setData({canCheck:false,draft:null,selected:draft&&!blocked?selected:null,error:''})
    if(blocked) this.refresh()
  },
  save(){this.write(false)},
  remove(){this.write(true)},
  write(deleting){
    if(!this.data.own || this.data.blocked || this.user!==api.viewer()) return
    const owner=this.user
    return this.run(async()=>{
      const {selected:r,draft}=this.data
      if(r && r.studentId!==this.user.id) throw new Error('只能管理自己的工作记录')
      if(deleting && !r) return
      const fields=deleting?null:{title:draft.title.trim(),description:draft.description.trim(),status:draft.status}
      if(fields && (!fields.title||!fields.description)) throw new Error('请填写工作标题和说明')
      const title=deleting?'删除这条工作记录？':r?'保存修改？':'新增工作记录？'
      const message=deleting?'「'+r.title+'」将同步从网页版删除，无法撤销。不会删除课程和任务。':
        '「'+fields.title+'」 · '+labels[fields.status]+'\n同步到网页版。其他成员可查看进行中、暂停及近 7 天完成的记录。'
      if(!await confirm(title,message) || this.gone || api.viewer()!==owner) return
      let saved
      try {
        if(deleting) saved=await api.deleteWork(r.id,r.revision)
        else if(r) saved=await api.updateWork(r.id,{...fields,expectedRevision:r.revision})
        else saved=await api.createWork(fields)
        if(!saved || !saved.id) throw new Error('缺少保存回执')
      } catch(e){
        if(this.gone || owner!==api.viewer())return
        if(e.expired)throw e
        if(e.status===405) throw new Error('当前服务器尚未启用小程序编辑，请先在网页版修改')
        if(e.status===409||e.status===404||!e.status||e.status>=500) pending(this,{owner,id:r && r.id,body:fields,work:true})
        if(!e.status||e.status>=500) throw new Error('结果未确认，请先核对提交结果，避免重复操作')
        throw e
      }
      if(this.gone || owner!==api.viewer()) return
      protect(this,false)
      this.records=[]
      this.setData({selected:null,draft:null,items:[],hasNext:false,page:1,blocked:true})
      wx.showToast({title:deleting?'已删除':'已保存'})
      await this.load(0,this.data.scope,[null])
    })
  }
}))
