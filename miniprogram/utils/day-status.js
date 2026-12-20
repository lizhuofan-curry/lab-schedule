// All teaching dates and clocks are Beijing time, independent of the device zone.
function clock(now=Date.now()){
  const local=new Date(now+8*3600000)
  return {day:local.toISOString().slice(0,10),minute:local.getUTCHours()*60+local.getUTCMinutes()}
}
function minutes(text){
  if(!/^\d\d:\d\d/.test(text))return NaN
  return Number(text.slice(0,2))*60+Number(text.slice(3,5))
}
function withStatus(rows,date,now=Date.now()){
  const {day,minute}=clock(now)
  if(day!==date)return rows
  let next=false
  return rows.map(row=>{
    const start=minutes(row.time),end=minutes(row.end)
    if(!(end>start))return row
    if(minute>=end)return {...row,status:'已结束'}
    if(minute>=start)return {...row,status:'上课中',current:true}
    if(next)return row
    next=true
    const left=start-minute
    return {...row,status:left<60?left+' 分钟后':'下一节',next:true}
  })
}
module.exports={clock,minutes,withStatus}
