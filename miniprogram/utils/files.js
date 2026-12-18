const api=require('./api')
const {key}=require('./tasks')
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
async function upload(files){
  const viewer=api.viewer()
  const ids=[]
  for(const file of files){
    if(!file.id){
      const boundary='HenuBCI'+key()
      const {data}=await fs('readFile',{filePath:file.path})
      if(viewer!==api.viewer()) throw new Error("登录状态已变化，请重新进入")
      const result=await api.attach(multipart(file.name,data,boundary),'multipart/form-data; boundary='+boundary)
      file.id=result.id
    }
    ids.push(file.id)
  }
  return ids
}
const fileMethods={
  chooseFile(){
    if(this.data.busy) return
    if(this.data.uploads.length+(this.data.existing||[]).length>=5) return wx.showToast({title:'最多 5 个附件',icon:'none'})
    wx.chooseMessageFile({count:1,type:'all',success:res=>{
      if(this.data.busy) return
      const f=res.tempFiles[0]
      if(!f.size||f.size>10485760||! /\.(pdf|txt|md|markdown|png|jpe?g|docx?|xlsx?|pptx?|csv)$/i.test(f.name))
        return wx.showToast({title:'请选择 10 MB 内的文档或图片',icon:'none'})
      if(!this.data.uploads.some(a=>a.path===f.path))
        this.setData({uploads:this.data.uploads.concat({name:f.name,path:f.path})})
    }})
  },
  removeFile(e){
    if(!this.data.busy) this.setData({uploads:this.data.uploads.filter((f,i)=>i!==Number(e.currentTarget.dataset.i))})
  },
  openFile(e){
    if(this.data.busy || this.opening || !api.viewer() || api.viewer().guest) return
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
module.exports={fileMethods,upload,fs}
