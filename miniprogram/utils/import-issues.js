// A full replacement only needs checks within the incoming timetable.
// The server can omit conflicted courses from validCourses, so inspect rows first.
function importIssues(preview){
  const issues=[]
  let omitted=0
  const rows=preview.rows.some(r=>r.course)?preview.rows:
    preview.validCourses.map((course,i)=>({course,rowNumber:i+1}))
  const byDay=new Map(), explained=new Set()
  for(const {course:b,rowNumber:j} of rows){
    if(!b || !Array.isArray(b.weeks))continue
    const prior=byDay.get(b.weekday)||[]
    for(const {course:a,rowNumber:i} of prior){
      const start=Math.max(a.startPeriod,b.startPeriod),end=Math.min(a.endPeriod,b.endPeriod)
      if(start>end)continue
      const weeks=a.weeks.filter(w=>b.weeks.includes(w))
      if(!weeks.length)continue
      const same=a.name.trim()===b.name.trim() && a.startPeriod===b.startPeriod && a.endPeriod===b.endPeriod &&
        weeks.length===a.weeks.length && weeks.length===b.weeks.length
      explained.add(i+'-'+j)
      explained.add(j+'-'+i)
      if(issues.length>=200){omitted++;continue}
      const when='周'+'一二三四五六日'[a.weekday-1]+'第 '+(start===end?start:start+'–'+end)+' 节'
      const kind=same?'重复':'时间冲突'
      issues.push('第 '+i+' 行「'+a.name+'」与第 '+j+' 行「'+b.name+'」'+kind+' · 第 '+weeks.join('、')+' 周，'+when)
    }
    prior.push({course:b,rowNumber:j})
    byDay.set(b.weekday,prior)
  }
  if(omitted)issues.push('另有 '+omitted+' 组重叠或重复，请检查原课表后再预览')
  for(const r of preview.rows){
    const errors=r.errors.filter(message=>{
      const pair=/^与第 (\d+) (?:行|门课程)(时间冲突|重复)$/.exec(message)
      return !pair || !explained.has(r.rowNumber+'-'+pair[1])
    })
    if(errors.length)issues.push('第 '+r.rowNumber+' 行 · '+errors.join('，'))
  }
  if(!issues.length && preview.errorCount)issues.push('课表校验未通过，请检查原文件后重新预览')
  return issues
}
module.exports=importIssues
