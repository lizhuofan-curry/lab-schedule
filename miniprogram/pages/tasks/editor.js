const withSharing = require('../../utils/share')
const protect=require('../../utils/drafts')
const {verify}=require('../../utils/verify')
const api=require('../../utils/api')
const {run,confirm,save,date}=require('../../utils/tasks')
const {fileMethods,upload}=require('../../utils/files')
Page(withSharing({
  verify,
  ...fileMethods,run,
  data:{busy:false,ready:false,blocked:false,error:'',editing:false,roster:false,title:'',description:'',day:'',time:'23:59',capacity:'',
    announcement:true,shared:true,members:[],groups:[],uploads:[],existing:[]},
  onLoad(options){
    this.loadOptions=options
    this.taskOwner=api.viewer()
    return this.run(async()=>{
      if(api.viewer().guest) throw new Error('请先登录成员账号')
      if(options.id){
        this.id=Number(options.id)
        const t=await api.task(this.id)
        if(this.unloaded || this.taskOwner!==api.viewer())return
        if(t.publisherId!==api.viewer().id || t.status!=='active') throw new Error('仅发布者可编辑进行中的任务')
        const r=t.rounds.find(r=>r.number===t.currentRound)
        const due=date(r.deadline)
        wx.setNavigationBarTitle({title:'编辑任务'})
        if(options.roster==='1'){
          this.original=t.members.filter(m=>m.roundId===r.id && m.active)
          const direct=r.kind==='announcement'?this.original.map(m=>m.studentId):r.directIds
          const {members,groups}=await api.options()
          if(this.unloaded || this.taskOwner!==api.viewer())return
          if(direct.some(id=>!members.some(m=>m.id===id)) || r.groupIds.some(id=>!groups.some(g=>g.id===id))
             || r.personalAssignments.some(a=>!direct.includes(a.studentId)))
            throw new Error('名单中有不可选成员或小组，请在网页版核对')
          this.setData({roster:true,members:members.map(m=>({...m,selected:direct.includes(m.id),
            name:m.name+(m.studentNoSuffix?' · '+m.studentNoSuffix:''),
            job:(r.personalAssignments.find(a=>a.studentId===m.id)||{}).description||''})),
            groups:groups.map(g=>({...g,selected:r.groupIds.includes(g.id)}))})
          wx.setNavigationBarTitle({title:'调整执行名单'})
        }
        this.revision=t.revision
        this.initialDue=r.deadline
        this.setData({editing:true,title:r.title,description:r.description,announcement:r.kind==='announcement',
          day:due.slice(0,10),time:due.slice(11)||'23:59',capacity:r.capacity?String(r.capacity):'',
          existing:r.fileIds.map(id=>t.files.find(f=>f.id===id)||{id,name:'原附件'})})
      } else {
        const {members,groups}=await api.options()
        if(this.unloaded || this.taskOwner!==api.viewer())return
        this.setData({members:members.map(m=>({...m,name:m.name+(m.studentNoSuffix?' · '+m.studentNoSuffix:'')})),groups})
      }
      this.setData({ready:true})
    })
  },
  onShow(){this.checkTaskOwner()},
  retryLoad(){if(!this.data.ready && this.checkTaskOwner())return this.onLoad(this.loadOptions)},
  input(e){
    if(this.data.busy || this.data.blocked)return
    this.setData({[e.currentTarget.dataset.field]:e.detail.value})
    protect(this)
  },
  job(e){
    if(this.data.busy || this.data.blocked)return
    protect(this)
    this.setData({['members['+e.currentTarget.dataset.i+'].job']:e.detail.value})},
  mode(e){
    if(this.data.busy || this.data.blocked)return
    protect(this)
    this.setData({[e.currentTarget.dataset.field]:e.currentTarget.dataset.value==='yes'})},
  clearDay(){
    if(this.data.busy || this.data.blocked)return
    protect(this)
    this.setData({day:''})},
  toggle(e){
    if(this.data.busy || this.data.blocked)return
    protect(this)
    const {field,i}=e.currentTarget.dataset
    this.setData({[field+'['+i+'].selected']:!this.data[field][i].selected})
  },
  publish(){
    if(this.data.blocked||!this.data.ready) return
    return this.run(async()=>{
      const v=this.data
      const title=v.title.trim(), description=v.description.trim()
      if(!title||!description) throw new Error('请填写标题和任务要求')
      const capacity=v.announcement && v.capacity ? Number(v.capacity) : null
      if(capacity!==null && (!Number.isInteger(capacity)||capacity<1||capacity>1000)) throw new Error('人数上限为 1 至 1000')
      const due=v.day?v.day+' '+v.time:''
      const deadline=due && due===date(this.initialDue) ? this.initialDue : due ? v.day+'T'+v.time+':00+08:00' : null
      const body={title,description,deadline,capacity,fileIds:v.existing.map(f=>f.id)}
      let summary='保留原分工、执行名单和已有附件。'
      if(v.editing && !v.roster) Object.assign(body,{action:'edit',expectedRevision:this.revision})
      else {
        const members=v.members.filter(m=>m.selected)
        const groups=v.announcement?[]:v.groups.filter(g=>g.selected)
        if(!v.announcement&&!members.length&&!groups.length) throw new Error('请指定成员或小组')
        Object.assign(body,{kind:v.announcement?'announcement':'assigned',delivery:v.shared?'shared':'individual',
          directIds:members.map(m=>m.id),groupIds:groups.map(g=>g.id)})
        body.personalAssignments=members.filter(m=>m.job && m.job.trim()).map(m=>({studentId:m.id,description:m.job.trim()}))
        const selected=new Set(body.directIds)
        for(const g of groups) for(const m of g.members) selected.add(m.id)
        if(!v.announcement && !selected.size) throw new Error('请选择可执行的注册成员')
        if(capacity && selected.size>capacity) throw new Error('选中成员已超过人数上限')
        summary=(v.announcement?'公告':'指定')+' · '+selected.size+' 位执行成员 · '+body.personalAssignments.length+' 份个人分工'
        if(v.roster){
          const removed=this.original.filter(m=>!selected.has(m.studentId))
          if(removed.length && !await confirm('确认移出 '+removed.length+' 人',removed.map(m=>m.name).join('、')+' 将失去本轮执行权限，原成果保留为历史。')) return
          const result=await confirm('保存执行名单',title+'\n'+summary+'。变更会同步到网页版并通知相关成员。')
          if(!result || this.unloaded || this.taskOwner!==api.viewer())return
          await save(this,this.id,{action:'targets',expectedRevision:this.revision,directIds:body.directIds,
            groupIds:body.groupIds,personalAssignments:body.personalAssignments,capacity})
          if(this.unloaded || this.taskOwner!==api.viewer())return
          protect(this,false)
          this.setData({blocked:true})
          wx.navigateBack()
          return
        }
        summary+=' · '+(v.shared?'共同交付':'分别交付')
      }
      if(!await confirm(v.editing?'保存修改':'发布任务',title+'\n'+summary+'\n'+(due||'无截止时间')+' · 新附件 '+v.uploads.length+' 个')) return
      if(this.unloaded || this.taskOwner!==api.viewer())return
      const viewer=api.viewer()
      body.fileIds.push(...await upload(v.uploads,this))
      if(this.unloaded || viewer!==api.viewer()) return
      const result=await save(this,this.id,body)
      if(this.unloaded || viewer!==api.viewer())return
      protect(this,false)
      this.setData({blocked:true})
      wx.showToast({title:v.editing?'已保存':'已发布'})
      if(v.editing) wx.navigateBack()
      else wx.redirectTo({url:'/pages/tasks/detail?id='+result.id})
    })
  }
}))
