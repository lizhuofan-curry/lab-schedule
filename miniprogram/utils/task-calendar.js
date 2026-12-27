const api=require('./api')
const {lessons,weekCourses}=require('./calendar')
const dayMs=86400000
function today(){return new Date(Date.now()+28800000).toISOString().slice(0,10)}
function month(day,step=0){
  const current=new Date(day+'T00:00:00Z')
  const first=Date.UTC(current.getUTCFullYear(),current.getUTCMonth()+step,1)
  const count=new Date(Date.UTC(current.getUTCFullYear(),current.getUTCMonth()+step+1,0)).getUTCDate()
  const prefix=new Date(first).toISOString().slice(0,7)
  const blanks=(new Date(first).getUTCDay()+6)%7
  const days=Array.from({length:blanks+count},(_,i)=>{
    const n=i-blanks+1
    return {n:n>0?n:'',key:n>0?prefix+'-'+String(n).padStart(2,'0'):'blank'+i}
  })
  return {prefix,days}
}
function calendarRows(rows,day){
  const counts={}
  const tasks=[]
  for(const task of rows){
    const key=task.deadline.slice(0,10)
    if(!key)continue
    counts[key]=(counts[key]||0)+1
    if(key===day)tasks.push(task)
  }
  const {prefix,days}=month(day)
  return {prefix,days:days.map(d=>({...d,count:counts[d.key]||0})),
    items:tasks.sort((a,b)=>a.deadline.localeCompare(b.deadline))}
}
async function loadCourses(){
  const owner=api.viewer(), day=this.data.day
  const stamp=this.calendarStamp=(this.calendarStamp||0)+1
  if(!owner || owner.guest || !this.data.calendar)return
  const valid=()=>!this.unloaded && stamp===this.calendarStamp && owner===api.viewer() && this.data.calendar
  this.setData({lessons:[],courseState:'正在读取本人课表…'})
  try{
    if(!this.termRequest || this.termOwner!==owner){
      this.termOwner=owner
      this.termRequest=api.calendar(owner.id)
    }
    const {semester,periods}=await this.termRequest
    if(!valid())return
    const stampDay=Date.parse(day+'T00:00:00Z')
    const week=Math.floor((stampDay-Date.parse(semester.startDate+'T00:00:00Z'))/(7*dayMs))+1
    if(week<1 || week>semester.weekCount || day>semester.endDate)return this.setData({courseState:'不在当前教学时间内'})
    const key=semester.id+'-'+week
    if(!this.weekCache || this.weekCache.key!==key || this.weekCache.owner!==owner){
      this.weekCache={owner,key,request:api.schedule(owner.id,semester.id,week)}
    }
    const result=await this.weekCache.request
    if(!valid())return
    const list=lessons(weekCourses(result,owner.id,semester,week),periods,(new Date(stampDay).getUTCDay()+6)%7)
    this.setData({lessons:list,courseState:list.length?'':'当天没有课程'})
  }catch(_){
    if(valid()){
      this.termRequest=null
      this.weekCache=null
      this.setData({courseState:'课表暂不可用，下拉重试'})
    }
  }
}
const methods={
  viewMode(e){
    const calendar=e.currentTarget.dataset.mode==='calendar'
    if(this.data.guest || calendar===this.data.calendar)return
    this.setData({calendar,day:this.data.day||today(),today:today()})
    this.filter()
    if(calendar)return this.loadCourses()
    this.calendarStamp=(this.calendarStamp||0)+1
  },
  chooseDate(e){
    const {day,step}=e.currentTarget.dataset
    const target=step!=null?month(this.data.day,Number(step)).prefix+'-01':day
    if(!target || target.startsWith('blank'))return
    this.setData({day:target,today:today()})
    this.filter()
    return this.loadCourses()
  },
  loadCourses
}
module.exports={methods,calendarRows,month,today}
