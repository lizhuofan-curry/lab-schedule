const withSharing = require('../../utils/share')
const api=require('../../utils/api')
const {run,key}=require('../../utils/tasks')
const {fs,multipart}=require('../../utils/files')
const importIssues=require('../../utils/import-issues')

// The current service previews the current semester only. Never submit a replacement here.
Page(withSharing({
  run(work){
    const ticket=this.ticket={}
    const valid=()=>this.active() && this.ticket===ticket
    return run.call(this,async()=>{
      this.problems=null
      try { await work(valid) }
      catch(e){ if(valid())throw e }
    })
  },
  data:{mode:'henu',busy:false,error:'',text:'',password:'',issues:[],checked:false},
  onLoad(options){
    this.taskOwner=api.viewer()
    this.id=Number(options.id)
    if(!this.active())return wx.reLaunch({url:'/pages/index/index'})
    this.setData({ready:true})
  },
  active(){
    return !this.unloaded && this.taskOwner && !this.taskOwner.guest &&
      this.taskOwner===api.viewer() && Number.isSafeInteger(this.id) && this.id>0
  },
  onShow(){
    this.hidden=false
    if(this.data.ready && !this.active()){
      this.ticket=this.problems=null
      this.password=this.text=''
      this.setData({ready:false,password:'',text:'',issues:[],error:'',checked:false,source:'',term:''})
      wx.reLaunch({url:'/pages/index/index'})
    }
  },
  onHide(){
    this.hidden=true
    this.password=''
    this.ticket=null
    if(this.data.ready)this.setData({password:'',...(this.data.busy?{error:'检查已中断，请重新检查'}:{})})
  },
  onUnload(){this.unloaded=true;this.problems=null;this.text='';this.password=''},
  changeMode(e){
    const mode=e.currentTarget.dataset.mode
    if(!this.active() || this.data.busy || mode===this.data.mode)return
    this.password=''
    this.text=''
    this.problems=null
    this.setData({mode,checked:false,password:'',text:'',error:'',issues:[]})
  },
  change(e){
    if(!this.active() || this.data.busy)return
    const value=e.detail.value
    if(this.data.mode==='henu')this.password=value
    else this.text=value
    if(this.data.checked || this.data.error)this.setData({checked:false,issues:[],error:''})
  },
  showPreview(p){
    if(!this.active())return
    if(!p || !p.semester || p.semester.id!==this.id || !Array.isArray(p.rows) || !Array.isArray(p.validCourses))
      throw Error('学期或数据已变化，请刷新课表后重试')
    if(p.rows.some(r=>!r || !Array.isArray(r.errors) || r.errors.some(s=>typeof s!=='string')) ||
       p.validCourses.some(c=>!c || typeof c.name!=='string' || !Array.isArray(c.weeks)))
      throw Error('检查结果不完整，请核对文件格式后重试')
    this.problems=importIssues(p)
    const source=p.context?p.context.academicYear+' · 学期 '+p.context.semesterCode:''
    this.setData({checked:true,term:p.semester.name,source,issues:this.problems.slice(0,6),
      issueCount:this.problems.length,total:p.validCourses.length})
  },
  moreIssues(){
    if(!this.active() || !this.problems)return
    const start=this.data.issues.length,patch={}
    this.problems.slice(start,start+12).forEach((value,i)=>{patch['issues['+(start+i)+']']=value})
    this.setData(patch)
  },
  check(){
    if(!this.active() || this.hidden || this.data.busy)return
    return this.run(async valid=>{
      this.setData({checked:false,issues:[]})
      if(this.data.mode==='henu'){
        if(!this.password)throw Error('请填写统一认证密码')
        this.setData({password:''})
        let members
        try {members=await api.members()}
        catch(err){this.password='';throw err}
        const password=this.password
        this.password=''
        if(!valid() || this.hidden || !password)return
        const self=members.find(m=>m.id===this.taskOwner.id)
        if(!self || !self.studentNo)throw Error('无法获取本人学号，请重新登录')
        const preview=await api.importHenu(self.studentNo,password)
        if(valid())this.showPreview(preview)
        return
      }
      if(!this.text || !this.text.trim())throw Error('请先粘贴带表头的课表')
      const preview=await api.importText(this.text)
      if(valid())this.showPreview(preview)
    })
  },
  file(){
    if(this.data.busy || !this.active() || this.data.mode!=='file')return
    wx.chooseMessageFile({count:1,type:'file',extension:['csv','xlsx'],success:r=>{
      if(!this.active() || this.data.busy || this.data.mode!=='file')return
      this.run(async valid=>{
        this.setData({checked:false,issues:[]})
        const f=r.tempFiles?.[0]
        if(!f || !f.size || f.size>2097152 || !/\.(csv|xlsx)$/i.test(f.name))throw Error('请选择 2 MB 以内的 XLSX 或 CSV 文件')
        const {data}=await fs('readFile',{filePath:f.path})
        if(!valid())return
        const boundary='HenuBCI'+key()
        const preview=await api.importFile(multipart(f.name,data,boundary),'multipart/form-data; boundary='+boundary)
        if(valid())this.showPreview(preview)
      })
    },fail:e=>{
      if(this.active() && this.data.mode==='file' && !/cancel/i.test(e?.errMsg))
        this.setData({error:'选择文件失败，请重试',checked:false,issues:[]})
    }})
  }
}))
