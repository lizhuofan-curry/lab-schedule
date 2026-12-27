const withSharing = require('../../utils/share')
const api=require('../../utils/api')
const {key}=require('../../utils/tasks')
const {fs}=require('../../utils/files')
function discard(filePath){
  if(filePath) return fs('unlink',{filePath}).catch(()=>{})
}
Page(withSharing({
  data:{name:'',stage:'',error:'请从任务详情打开附件',page:0,total:0,image:'',text:'',pdf:false},
  onLoad(){
    this.owner=api.viewer()
    if(!this.owner || this.owner.guest) return
    this.getOpenerEventChannel().on('attachment',file=>{
      if(!this.active() || this.file) return
      this.file=file
      const ext=file.name.split('.').pop().toLowerCase()
      const size=file.size>=1048576 ? (file.size/1048576).toFixed(1)+' MB' : Math.ceil(file.size/1024)+' KB'
      this.setData({name:file.name,ext,kind:ext.toUpperCase(),size:file.size?size:'',pdf:ext==='pdf',error:''})
      // Let a large PDF open one page at a time without first fetching the full document.
      if(ext==='pdf' && file.size>=2*1024*1024) return
      return this.original()
    })
  },
  active(){return !this.closed && this.owner && !this.owner.guest && this.owner===api.viewer()},
  onShow(){
    if(this.active())return
    this.file=null
    this.setData({name:'',stage:'',image:'',text:'',page:0,total:0,pdf:false,error:'请重新进入任务'})
    wx.reLaunch({url:'/pages/index/index'})
  },
  onUnload(){
    this.closed=true
    discard(this.local)
    discard(this.sheet)
  },
  async write(data,ext){
    const filePath=wx.env.USER_DATA_PATH+'/task-'+key()+'.'+ext
    try{
      await fs('writeFile',{filePath,data})
      if(this.active()) return filePath
    }catch(e){
      await discard(filePath)
      throw e
    }
    await discard(filePath)
  },
  async run(page,work){
    if(!this.active() || this.data.stage || !this.file) return
    this.retryPage=page
    this.setData({stage:page?'正在加载第 '+page+' 页':'正在读取附件',error:''})
    try{await work()}
    catch(e){
      if(!this.active()) return
      if(e.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.setData({error:e.message || '预览失败，请重试或在网页端打开'})
    }finally{
      if(this.active()) this.setData({stage:''})
    }
  },
  retry(){return this.retryPage ? this.sheetAt(this.retryPage) : this.original()},
  original(){
    return this.run(0,async()=>{
      const {ext}=this.data
      if(!/^(pdf|png|jpe?g|docx?|xlsx?|pptx?|txt|md|markdown|csv)$/.test(ext))
        throw new Error('请在网页端下载此格式')
      if(!this.local){
        this.setData({stage:'正在下载原文件'})
        const data=await api.file(this.file.id)
        if(!this.active()) return
        if(!data || !data.byteLength) throw new Error('附件为空，请刷新任务后重试')
        this.setData({stage:'正在准备预览'})
        this.bytes=data.byteLength
        this.local=await this.write(data,ext)
        if(!this.active()) return
      }
      if(/^(txt|md|markdown|csv)$/.test(ext)){
        const path=this.local
        const {data}=await fs('readFile',{filePath:path,encoding:'utf8',position:0,length:Math.min(this.bytes,262144)})
        if(this.active()) this.setData({text:data,partial:this.bytes>262144})
      }else if(/^(png|jpe?g)$/.test(ext)){
        this.setData({image:this.local})
        this.zoom()
      }else{
        this.setData({stage:'正在打开微信文档查看器'})
        await new Promise((resolve,reject)=>wx.openDocument({
          filePath:this.local,fileType:ext,success:resolve,
          fail:()=>reject(new Error(this.data.pdf?'微信未能打开，请尝试逐页阅读':'微信未能打开，请重试或在网页端下载'))
        }))
      }
    })
  },
  first(){return this.sheetAt(1)},
  previous(){return this.sheetAt(this.data.page-1)},
  next(){return this.sheetAt(this.data.page+1)},
  sheetAt(page){
    if(page<1 || (this.data.total && page>this.data.total)) return
    return this.run(page,async()=>{
      const res=await api.pdfPage(this.file.id,page)
      if(!this.active()) return
      const headers=res.header || {}
      const field=Object.keys(headers).find(k=>k.toLowerCase()==='x-pdf-pages')
      const total=Number(headers[field])
      const bytes=new Uint8Array(res.data)
      if(!Number.isSafeInteger(total) || total<page || bytes[0]!==255 || bytes[1]!==216)
        throw new Error('逐页阅读暂不可用，请打开原文件')
      const image=await this.write(res.data,'jpg')
      if(!this.active()) return
      const prev=this.sheet
      this.sheet=image
      this.setData({image,page,total},()=>discard(prev))
      wx.pageScrollTo({scrollTop:0,duration:0})
    })
  },
  zoom(){
    if(this.active() && this.data.image) wx.previewImage({urls:[this.data.image],fail:()=>wx.showToast({title:'请在页面内查看',icon:'none'})})
  }
}))
