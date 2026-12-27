const api=require('./api')
const sections=[
  ['courses','今日课程','次'],['todo','待完成','项'],['due','即将截止','项'],['review','待我验收','份']
]
function metrics(data){
  return sections.map(([key,label,unit])=>({key,label,unit,value:data?data[key]:'—'}))
}
function forgetOverview(){
  clearTimeout(this.overviewTimer)
  this.overviewVersion=(this.overviewVersion||0)+1
}
function showOverview(owner){
  forgetOverview.call(this)
  const version=this.overviewVersion
  const current=()=>owner===api.viewer() && version===this.overviewVersion
  const day=new Date(Date.now()+28800000).toISOString().slice(0,10)
  const cached=owner.overview
  if(cached && cached.day===day && Date.now()-cached.at<15000){
    this.setData({metrics:metrics(cached),overviewError:false})
    return
  }
  this.setData({metrics:metrics(),overviewError:false})
  // Give the existing profile and inbox controls the first render.
  this.overviewTimer=setTimeout(async()=>{
    if(!current()) return
    try{
      if(!owner.overviewRequest){
        const pending=api.workbench().finally(()=>{
          if(owner.overviewRequest===pending) owner.overviewRequest=null
        })
        owner.overviewRequest=pending
      }
      const result=await owner.overviewRequest
      if(!current() || !result) return
      if(result.memberId!=null && result.memberId!==owner.id)throw Error('账号已变化')
      owner.overview={...result,at:Date.now()}
      this.setData({metrics:metrics(result)})
    }catch(e){
      if(current()) this.setData({overviewError:true})
    }
  },160)
}
module.exports={metrics,sections,showOverview,forgetOverview}
