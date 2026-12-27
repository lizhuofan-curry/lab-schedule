const api=require('./api')
const {clock,minutes}=require('./day-status')
const {availabilityCard}=require('./context-cards')

function matches(ranges,min){
  return min?ranges.filter(r=>r.durationMinutes>=min):ranges
}

// If a range already started, keep only complete upcoming periods. Breaks never count.
function upcoming(range,periods,minute){
  if(minutes(range.startTime)>=minute)return range
  const rest=periods.filter(p=>p.periodNo>=range.startPeriod && p.periodNo<=range.endPeriod && minutes(p.startTime)>=minute)
  if(!rest.length || rest.length!==range.endPeriod-rest[0].periodNo+1)return
  const durationMinutes=rest.reduce((sum,p)=>sum+minutes(p.endTime)-minutes(p.startTime),0)
  return {...range,startPeriod:rest[0].periodNo,startTime:rest[0].startTime.slice(0,5),
    durationMinutes,netMinutes:durationMinutes,elapsedMinutes:minutes(range.endTime)-minutes(rest[0].startTime)}
}
function recommend(days,periods,min,now=Date.now()){
  const {day,minute}=clock(now)
  // Once the first second elapses, this period is no longer fully available.
  const firstFullMinute=minute+(now%60000===0?0:1)
  const results=[]
  for(const entry of days){
    if(entry.iso<day)continue
    const ranges=entry.iso===day?entry.ranges.map(r=>upcoming(r,periods,firstFullMinute)).filter(Boolean):entry.ranges
    const best=matches(ranges,min).slice().sort((a,b)=>b.durationMinutes-a.durationMinutes || a.startPeriod-b.startPeriod)[0]
    if(best)results.push({...best,date:entry.date,iso:entry.iso,index:entry.index})
  }
  return results.sort((a,b)=>b.durationMinutes-a.durationMinutes || a.index-b.index).slice(0,3)
}
// Older servers expose unsplit ranges plus the source periods.
function fromPeriods(ranges,periods){
  const byNo=new Map(periods.map(p=>[p.periodNo,p]))
  const result=[]
  for(const range of ranges){
    let block
    const {startPeriod,endPeriod}=range
    if(!Number.isInteger(startPeriod)||!Number.isInteger(endPeriod)||startPeriod<1||
       endPeriod<startPeriod||endPeriod-startPeriod>=periods.length)throw Error('节次不完整，请刷新')
    for(let n=startPeriod;n<=endPeriod;n++){
      const p=byNo.get(n)
      const a=p&&minutes(p.startTime),b=p&&minutes(p.endTime)
      const gap=block?a-minutes(block.endTime):0
      if(!p||!(b>a)||gap<0)throw Error('节次时间异常，请刷新')
      if(!block||gap>20){
        block={startPeriod:n,startTime:p.startTime.slice(0,5),durationMinutes:0,timeBasis:'net'}
        result.push(block)
      }
      block.endPeriod=n
      block.endTime=p.endTime.slice(0,5)
      block.durationMinutes+=b-a
      block.netMinutes=block.durationMinutes
      block.elapsedMinutes=b-minutes(block.startTime)
    }
  }
  return result
}
function readDay(result,semester,week,index,iso,ids){
  if(!result || !Array.isArray(result.days) || !result.semester)
    throw Error('时段格式异常，请下拉刷新')
  if(ids && result.members!=null){
    const members=new Set(Array.isArray(result.members)?result.members.map(m=>m && m.id):[])
    if(members.size!==ids.length || result.members.length!==ids.length || !ids.every(id=>members.has(id)))
      throw Error('查询成员已变化，请重新选择')
  }
  const day=result.days[0]
  if(result.semester.id!==semester.id || !day || !Array.isArray(day.ranges) ||
    (day.date && day.date!==iso) || (day.weekday!=null && day.weekday!==index+1) || (day.week!=null && day.week!==week))
    throw Error('课表日期已变化，请下拉刷新')
  if(day.meetingRanges!==undefined){
    if(!Array.isArray(day.meetingRanges) || day.meetingRanges.some(r=>!r ||
      !Number.isInteger(r.durationMinutes) || r.durationMinutes<=0 ||
      (r.netMinutes!=null && r.netMinutes!==r.durationMinutes) ||
      !(minutes(r.endTime)-minutes(r.startTime)>=r.durationMinutes) ||
      (r.elapsedMinutes!=null && r.elapsedMinutes!==minutes(r.endTime)-minutes(r.startTime))))
      throw Error('时段格式异常，请下拉刷新')
    return day.meetingRanges
  }
  return Array.isArray(result.periods)?fromPeriods(day.ranges,result.periods):day.ranges
}
const methods={
  showSlots(patch={}){
    const ranges=matches(this.dayRanges,patch.minimum??this.data.minimum)
    this.setData({...patch,ranges,focus:availabilityCard(ranges,this.data.extra.length+1)})
  },
  inspectSlot(e){
    const slot=Number(e.currentTarget.dataset.slot)
    if(this.data.busy || this.hidden || this.user!==api.viewer() || !this.data.ranges[slot])return
    this.setData({focus:availabilityCard(this.data.ranges,this.data.extra.length+1,slot)})
  },
  copySlot(){
    if(this.data.focus?.kind!=='slots')return
    this.holdSlot({currentTarget:{dataset:{slot:this.data.focus.slot}}},true)
  },
  cancelWeek(){
    this.weekJob=null
    this.weekResults=null
    if(this.data.weekOpen)this.setData({weekOpen:false,weekLoading:false,weekError:'',suggestions:[]})
  },
  setMinimum(e){
    const minIndex=Number(e.detail.value)
    const minimum=this.data.durations[minIndex]
    if(!this.dayRanges || !this.data.durations.includes(minimum) || this.data.busy || this.user!==api.viewer())return
    this.showSlots({minimum,minIndex,
      suggestions:this.weekResults?recommend(this.weekResults,this.periods,minimum):[]})
  },
  async toggleWeek(){
    if(this.data.weekOpen && !this.data.weekError){
      this.cancelWeek()
      return this.scheduleClock()
    }
    const owner=this.user
    if(!owner || this.hidden || owner!==api.viewer() || this.data.busy || this.data.error || !this.semester)return
    const {member,extra,week,days,selected}=this.data
    const ids=[member,...extra].map(i=>this.ids[i])
    const job=this.weekJob={}
    const active=()=>job===this.weekJob && !this.hidden && owner===api.viewer()
    this.setData({weekOpen:true,weekLoading:true,weekError:'',suggestions:[]})
    this.scheduleClock()
    const today=clock().day
    const rows=days.map((d,index)=>({...d,index})).filter(d=>d.iso>=today && (!this.semester.endDate || d.iso<=this.semester.endDate))
    const queue=rows.slice()
    const worker=async()=>{
      while(active() && queue.length){
        const row=queue.shift()
        if(row.index===selected)row.ranges=this.dayRanges
        else {
          const reply=await api.free(ids,week,row.weekday)
          if(!active())return
          row.ranges=readDay(reply,this.semester,week,row.weekday-1,row.iso,ids)
        }
      }
    }
    try{
      await Promise.all([worker(),worker()])
      if(!active())return
      this.weekResults=rows
      this.setData({weekLoading:false,suggestions:recommend(rows,this.periods,this.data.minimum)})
    }catch(err){
      if(!active())return
      this.weekJob=null
      if(err.expired){
        api.clear()
        return wx.reLaunch({url:'/pages/index/index'})
      }
      this.setData({weekLoading:false,weekError:'本周数据不完整，点此重试'})
    }
  },
  chooseSlot(e){
    if(!this.weekResults || this.hidden || this.user!==api.viewer() || this.data.busy)return
    const selected=Number(e.currentTarget.dataset.index)
    const row=this.weekResults.find(d=>d.index===selected)
    if(!row)return
    this.dayRanges=row.ranges
    this.showSlots({selected})
    this.remember()
    this.cancelWeek()
    this.scheduleClock()
  },
  holdSlot(e,only=false){
    this.swipe=null
    const owner=this.user
    if(!owner || this.hidden || this.data.busy || this.data.error || owner!==api.viewer())return
    const {days,selected,extra,ranges,suggestions,minimum}=this.data
    const {weekly,slot}=e.currentTarget.dataset
    const rows=weekly?suggestions:ranges
    const pressed=rows[Number(slot)]
    if(!pressed || (weekly && !this.weekResults))return
    const copy=list=>{
      if(this.hidden || this.unloaded || this.data.busy || this.data.error ||
        owner!==api.viewer() || rows!==(weekly?this.data.suggestions:this.data.ranges))return
      const data=['共同空闲（'+(extra.length+1)+' 人，按课表计算）',
        ...list.map(r=>(r.iso || days[selected].iso)+' '+r.startTime+'–'+r.endTime+' · 净空闲 '+r.durationMinutes+' 分钟'+
          (r.elapsedMinutes>r.durationMinutes?' · 跨度 '+r.elapsedMinutes+' 分钟':''))].join('\n')
      wx.setClipboardData({data,fail:()=>wx.showToast({title:'复制失败，请重试',icon:'none'})})
    }
    if(only===true || rows.length===1)return copy([pressed])
    wx.showActionSheet({
      itemList:['复制此时段',weekly?'复制全部推荐时段':minimum?'复制当天筛选结果':'复制当天全部时段'],
      success:({tapIndex})=>{
        if(tapIndex===0)copy([pressed])
        if(tapIndex===1)copy(rows)
      }
    })
  }
}
module.exports={matches,recommend,readDay,methods}
