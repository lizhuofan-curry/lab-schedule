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
    this.run(async()=>{
      const f=this.task.files.find(x=>x.id===e.currentTarget.dataset.id)
      if(!f) throw new Error('找不到附件，请刷新')
      const ext=f.name.split('.').pop().toLowerCase()
      if(!/^(pdf|png|jpe?g|docx?|xlsx?|pptx?)$/.test(ext)) throw new Error('此格式请在网页版查看')
      const data=await api.file(f.id)
      const filePath=wx.env.USER_DATA_PATH+'/task-'+key()+'.'+ext
      await fs('writeFile',{filePath,data})
      if(this.unloaded) return fs('unlink',{filePath})
      this.tempPaths=(this.tempPaths||[]).concat(filePath)
      await new Promise((resolve,reject)=>{
        const callbacks={success:resolve,fail:()=>reject(new Error('预览失败，请使用网页版'))}
        if(/^(png|jpe?g)$/.test(ext)) wx.previewImage({urls:[filePath],...callbacks})
        else wx.openDocument({filePath,...callbacks})
      })
    })
  },
  onUnload(){
    this.unloaded=true
    for(const filePath of this.tempPaths||[]) fs('unlink',{filePath}).catch(()=>{})
  }
}
module.exports={fileMethods,upload}
