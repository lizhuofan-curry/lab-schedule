const dayMs = 86400000
function beijing(now) { return new Date(now + 8 * 3600000) }
function weekView(term, requested, now = Date.now()) {
  const today = beijing(now)
  const start = Date.parse(term.startDate + 'T00:00:00Z')
  const todayIso=today.toISOString().slice(0,10)
  const elapsed=Math.floor((today.getTime()-start)/dayMs)
  const current = term.endDate && todayIso>term.endDate ? term.weekCount+1 : Math.floor(elapsed/7)+1
  const week = Math.max(1, Math.min(requested || current, term.weekCount))
  // The server counts seven-day blocks from startDate, even for a midweek start.
  const days = Array.from({length:7}, (_, index) => {
    const d = new Date(start + ((week - 1) * 7 + index) * dayMs)
    const day = d.getUTCDate()
    const iso=d.toISOString().slice(0,10)
    const weekday=d.getUTCDay() || 7
    return {iso, weekday, label:iso===todayIso?'今':'一二三四五六日'[weekday-1], day,
      outside:!!term.endDate && iso>term.endDate, date:(d.getUTCMonth()+1)+'月'+day+'日'}
  })
  return {week,days,current,selected:week===current?elapsed%7:0}
}
function weekCourses(result,id,semester,week) {
  if (!result || !Array.isArray(result.courses) || (result.member && result.member.id!==id) ||
      result.courses.some(c=>!c || (c.semesterId!=null && c.semesterId!==semester.id) ||
        (c.weeks!=null && (!Array.isArray(c.weeks) || !c.weeks.includes(week)))))
    throw Error('成员或教学周已变化，请下拉刷新')
  return result.courses
}
function lessons(courses, periods, selected) {
  const times = {}
  periods.forEach(p => { times[p.periodNo] = p })
  return courses.filter(c => c.weekday === selected + 1)
    .sort((a,b) => a.startPeriod - b.startPeriod).map(c => ({
      id: c.id, name: c.name,
      period: c.endPeriod===c.startPeriod?'第 '+c.startPeriod+' 节':'第 '+c.startPeriod+'–'+c.endPeriod+' 节',
      time: times[c.startPeriod] ? times[c.startPeriod].startTime.slice(0,5) : '第' + c.startPeriod + '节',
      end: times[c.endPeriod] ? times[c.endPeriod].endTime.slice(0,5) : '第' + c.endPeriod + '节',
      room: [c.location || '地点待定', c.teacher].filter(Boolean).join(' · ')
    }))
}
module.exports = { weekView, lessons, weekCourses }
