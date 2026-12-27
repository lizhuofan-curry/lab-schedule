// Generate a small view model from the current page only. Actions are local,
// predefined controls. No user content is interpreted as markup or routes.
const {clock,minutes}=require('./day-status')

function courseCard(rows,days,selected,now=Date.now()){
  const day=days[selected]
  if(!day || day.outside)return null
  const today=clock(now)
  const current=day.iso===today.day
  const active=rows.find(r=>r.current)
  const next=rows.find(r=>r.next)
  const first=active || next || (!current && rows[0])
  if(!first){
    const index=days.findIndex((d,i)=>i>selected && !d.outside && d.count>0)
    if(index<0 && !rows.length)return null
    return {kind:'quiet',label:day.date || day.iso,title:rows.length?'今天的课已结束':'当天没有排课',
      index,caption:index<0?'本周后续没有排课':'下一次有课在 '+days[index].date,action:index>=0?'查看课表':''}
  }
  const start=minutes(first.time),end=minutes(first.end)
  const progress=active && end>start?Math.max(0,Math.min(100,Math.floor(100*(today.minute-start)/(end-start)))):null
  return {kind:active?'live':'first',title:first.name,label:active?'正在上课':next?'接下来':'当天第一节',
    badge:active?'还剩 '+(end-today.minute)+' 分钟':next && start-today.minute<60?first.status:first.period,
    caption:first.time+' – '+first.end+'  ·  '+first.room,progress,
    follow:active && next?'下一节  '+next.time+'  '+next.name:''}
}
function availabilityCard(rows,count,selected){
  const options=rows.map((r,slot)=>({slot,start:minutes(r.startTime),end:minutes(r.endTime),
    title:r.startTime+' – '+r.endTime,net:r.durationMinutes,span:r.elapsedMinutes}))
    .filter(r=>r.start>=0 && r.end>r.start && r.end<=1440 && r.net>0)
  if(!options.length)return null
  const best=options.reduce((a,b)=>b.net>a.net?b:a)
  const focus=options.find(r=>r.slot===selected) || best
  const peak=best.net
  return {kind:'slots',label:count+' 人 · '+options.length+' 个时段',title:focus.title,
    badge:focus.net===peak?'净时长最长':'已选时段',slot:focus.slot,
    caption:'净空闲 '+focus.net+' 分钟'+(focus.span>focus.net?'  ·  含课间共 '+focus.span+' 分钟':''),
    bars:options.map(r=>({slot:r.slot,label:r.title.slice(0,5),net:r.net,width:Math.round(100*r.net/peak)}))}
}
function taskCards(summary,memberId){
  if(!summary || !memberId || (summary.memberId!=null && summary.memberId!==memberId))return []
  const cards=[]
  const add=(key,title,label,unit)=>{
    const value=summary[key]
    if(Number.isSafeInteger(value) && value>0)cards.push({key,title,label,unit,value})
  }
  add('due','即将截止','未来 24 小时','项')
  add('review','待我验收','最新成果','份')
  if(!cards.length)add('todo','待我提交','含退回修改','项')
  return cards
}
function workSummary(items){
  const groups=[['active','进行中'],['paused','暂停'],['completed','已完成']]
  return groups.map(([key,label])=>{
    const count=items.filter(row=>row.status===key).length
    return {key,label,count,share:items.length?100*count/items.length:0}
  }).filter(item=>item.count)
}
module.exports={courseCard,availabilityCard,taskCards,workSummary}
