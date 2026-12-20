const dayMs = 86400000
function beijing(now) { return new Date(now + 8 * 3600000) }
function weekView(term, requested, now = Date.now()) {
  const today = beijing(now)
  const start = Date.parse(term.startDate + 'T00:00:00Z')
  const current = Math.floor((today.getTime() - start) / (7 * dayMs)) + 1
  const week = Math.max(1, Math.min(requested || current, term.weekCount))
  const days = '一二三四五六日'.split('').map((label, index) => {
    const d = new Date(start + ((week - 1) * 7 + index) * dayMs)
    const day = d.getUTCDate()
    const isToday = d.toISOString().slice(0, 10) === today.toISOString().slice(0, 10)
    return { iso:d.toISOString().slice(0,10), label: isToday ? '今' : label, day, date: (d.getUTCMonth() + 1) + '月' + day + '日' }
  })
  return { week, days, current, selected: week === current ? (today.getUTCDay() + 6) % 7 : 0 }
}
function lessons(courses, periods, selected) {
  const times = {}
  periods.forEach(p => { times[p.periodNo] = p })
  return courses.filter(c => c.weekday === selected + 1)
    .sort((a,b) => a.startPeriod - b.startPeriod).map(c => ({
      id: c.id, name: c.name,
      time: times[c.startPeriod] ? times[c.startPeriod].startTime.slice(0,5) : '第' + c.startPeriod + '节',
      end: times[c.endPeriod] ? times[c.endPeriod].endTime.slice(0,5) : '第' + c.endPeriod + '节',
      room: [c.location || '地点待定', c.teacher].filter(Boolean).join(' · ')
    }))
}
module.exports = { weekView, lessons }
