const protect=require('./drafts')
const api=require('./api')
const {key,confirm}=require('./tasks')
function bytes(text){
  const encoded=encodeURIComponent(text)
  const out=[]
  for(let i=0;i<encoded.length;i++){
    if(encoded[i]==='%'){out.push(parseInt(encoded.slice(i+1,i+3),16));i+=2}
    else out.push(encoded.charCodeAt(i))
  }
  return new Uint8Array(out)
}
function multipart(name,buffer,boundary){
  const safe=name.replace(/[\x00-\x1f"\\/]/g,'_')
  const pre=bytes('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="'+safe+'"\r\nContent-Type: application/octet-stream\r\n\r\n')
  const end=bytes('\r\n--'+boundary+'--\r\n')
  const form=new Uint8Array(pre.length+buffer.byteLength+end.length)
  form.set(pre);form.set(new Uint8Array(buffer),pre.length);form.set(end,pre.length+buffer.byteLength)
  return form.buffer
}
function fs(method,opts){
  return new Promise((resolve,reject)=>wx.getFileSystemManager()[method]({...opts,success:resolve,
    fail:()=>reject(new Error('文件读写失败，请检查存储空间或重新选择文件'))}))
}
function sync(page,files){
  page.setData({uploads:files.slice(),uploaded:files.filter(f=>f.id).length})
}
async function upload(files,page,only){
  const viewer=api.viewer()
  const current=()=>viewer && !viewer.guest && viewer===api.viewer() && viewer===page.taskOwner && !page.unloaded
  if(only==null && files.some(f=>f.failure))throw new Error('请先重试或移除失败的附件')
  for(const [i,file] of files.entries()){
    if(file.id || (only!=null && only!==i))continue
    if(!current())throw new Error('请重新进入任务')
    try{
      file.failure=''
      file.uncertain=false
      file.state='读取中'
      sync(page,files)
      const boundary='HenuBCI'+key()
      const {data}=await fs('readFile',{filePath:file.path})
      if(!current())throw new Error('请重新进入任务')
      file.state='上传中'
      sync(page,files)
      const result=await api.attach(multipart(file.name,data,boundary),'multipart/form-data; boundary='+boundary)
      if(!current())throw new Error('请重新进入任务')
      if(!result || !result.id)throw new Error('未收到附件回执')
      file.id=result.id
      file.state='上传完成'
      sync(page,files)
    }catch(e){
      if(!current() || e.expired)throw e
      file.uncertain=file.state==='上传中' && (!e.status || e.status>=500 || e.status===408)
      file.failure=(e.message||'上传失败')+(file.uncertain?'，上传结果未确认。其他成功的附件已保留。':'')
      file.state='未完成'
      sync(page,files)
      throw new Error('附件未完成，请查看文件下方提示')
    }
  }
  return files.map(f=>f.id)
}
const fileMethods={
  checkTaskOwner(){
    if(this.taskOwner && this.taskOwner===api.viewer() && !this.taskOwner.guest && !this.unloaded)return true
    protect(this,false)
    this.task=this.pendingCheck=this.original=null
    this.setData({d:null,ready:false,blocked:true,body:'',links:'',reason:'',title:'',description:'',
      members:[],groups:[],uploads:[],existing:[],shortcuts:[],rounds:[],checkNote:'',confirmedNote:'',error:''})
    wx.reLaunch({url:'/pages/index/index'})
    return false
  },
  retryFile(e){
    const i=Number(e.currentTarget.dataset.i)
    const files=this.data.uploads
    if(this.data.blocked || !files[i] || !files[i].failure || this.taskOwner!==api.viewer())return
    return this.run(async()=>{
      if(files[i].uncertain && !await confirm('重新上传这一份？',
        '「'+files[i].name+'」可能已上传，但没有收到回执。继续可能产生一份未关联的副本，不会自动提交任务。'))return
      if(this.unloaded || this.taskOwner!==api.viewer() || this.data.blocked)return
      await upload(files,this,i)
      if(!this.unloaded && this.taskOwner===api.viewer())wx.showToast({title:'附件已上传，请继续提交',icon:'none'})
    })
  },
  chooseFile(){
    if(this.data.busy || this.data.blocked || this.unloaded || this.picking || this.taskOwner!==api.viewer()) return
    if(this.data.uploads.length+(this.data.existing||[]).length>=5) return wx.showToast({title:'最多 5 个附件',icon:'none'})
    this.picking=true
    wx.chooseMessageFile({count:1,type:'all',success:res=>{
      if(this.data.busy || this.data.blocked || this.unloaded || this.taskOwner!==api.viewer()) return
      const f=res.tempFiles?.[0]
      if(!f?.path||!f.size||f.size>10485760||! /\.(pdf|txt|md|markdown|png|jpe?g|docx?|xlsx?|pptx?|csv)$/i.test(f.name))
        return wx.showToast({title:'请选择 10 MB 内的文档或图片',icon:'none'})
      if(!this.data.uploads.some(a=>a.path===f.path)){
        protect(this)
        this.setData({uploads:this.data.uploads.concat({name:f.name,path:f.path})})
      }
    },fail:err=>{
      if(!this.unloaded && this.taskOwner===api.viewer() && !/cancel/i.test(err?.errMsg))
        wx.showToast({title:'未能读取文件，请重新选择',icon:'none'})
    },complete:()=>{this.picking=false}})
  },
  removeFile(e){
    if(this.data.busy || this.data.blocked)return
    sync(this,this.data.uploads.filter((f,i)=>i!==Number(e.currentTarget.dataset.i)))
    if(this.hasDraft)protect(this,this.hasDraft())
  },
  openFile(e){
    if(this.data.busy || this.opening || !api.viewer() || api.viewer().guest || this.taskOwner!==api.viewer()) return
    const file=this.task.files.find(x=>x.id===e.currentTarget.dataset.id)
    if(!file) return wx.showToast({title:'请刷新任务后重试',icon:'none'})
    this.opening=true
    const owner=api.viewer()
    wx.navigateTo({
      url:'/pages/tasks/preview',
      success:res=>{
        if(api.viewer()===owner) res.eventChannel.emit('attachment',file)
      },
      fail:()=>wx.showToast({title:'无法打开，请重试',icon:'none'}),
      complete:()=>{this.opening=false}
    })
  },
  onUnload(){ this.unloaded=true }
}
module.exports={fileMethods,upload,fs,multipart}
