// The site uses NDJSON. Only finished replies can be saved as context.
function assistantError(data) {
  try {
    const error = (typeof data === 'string' ? JSON.parse(data) : data).error
    if (typeof error === 'string' && error.trim()) return error.slice(0, 240)
  } catch { /* A proxy error may be HTML. Use the generic HTTP message. */ }
  return ''
}

function quota(value) {
  return value && ['calls','callsLimit','tokens','tokensLimit'].every(key =>
    Number.isSafeInteger(value[key]) && value[key] >= 0) ? value : null
}

// A chunk may end inside a Chinese character or emoji. Decode only complete
// NDJSON lines, without assuming TextDecoder exists in the WeChat runtime.
// Partial text is for display only. The final parser still requires "done".
function modelChunks(preview) {
  let encoded = '', raw = '', text = '', broken = false, last = 0
  function flushLine() {
    const line = decodeURIComponent(encoded)
    encoded = ''
    raw += line + '\n'
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (typeof event.delta === 'string') text += event.delta
  }
  function receive({data}) {
    if (broken) return
    try {
      const bytes = new Uint8Array(data)
      for (const byte of bytes) {
        if (byte === 10) flushLine()
        else encoded += '%' + byte.toString(16).padStart(2,'0')
      }
    } catch {
      broken = true
      return
    }
    if (text && Date.now() - last >= 80) {
      last = Date.now()
      preview(text)
    }
  }
  function finish(fallback) {
    if (!broken && encoded) {
      try { flushLine() } catch { broken = true }
    }
    return broken || !raw ? fallback : raw
  }
  return {receive,finish}
}

function parseAssistantResponse(raw, model) {
  const reply = {text:'', followUps:[]}
  const interrupted = '回答未完整接收，请检查网络后重试'
  if (typeof raw !== 'string') throw new Error(assistantError(raw) || interrupted)
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { throw new Error(interrupted) }
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error(interrupted)
    if (typeof event.error === 'string') throw new Error(assistantError(event) || interrupted)
    if (typeof event.delta === 'string') reply.text += event.delta
    if (!model) {
      for (const key of ['lead','href','label','sourceNote']) {
        if (typeof event[key] === 'string') reply[key] = event[key]
      }
      if (event.card && typeof event.card === 'object') reply.card = event.card
      if (Array.isArray(event.followUps)) reply.followUps = event.followUps
    }
    if (quota(event.usage)) reply.usage = event.usage
    if (Number.isSafeInteger(event.conversationId) && event.conversationId > 0) reply.conversationId = event.conversationId
    if (event.done === true) {
      if (!reply.text.trim() && !reply.card) throw new Error('没有收到回答，请重新提问')
      return reply
    }
  }
  throw new Error(interrupted)
}

// Never pass a lab result to general chat, including after loading web history.
function historyFor(turns, model) {
  return turns.filter(t => t.model === model && t.status === 'ok' && t.reply.text &&
    t.reply.card?.kind !== 'action_draft').slice(-6)
    .map(t => ({q:t.q, text:t.reply.text.slice(0, 20000)}))
}

// Never interpolate paths or parameters supplied by a reply into a mini-program URL.
const links = {
  '/dashboard': {tab:true,url:'/pages/schedule/index',label:'课表总览'},
  '/my-schedule': {tab:true,url:'/pages/schedule/index',label:'打开课表'},
  '/availability': {tab:true,url:'/pages/free/index',label:'对比空闲'},
  '/tasks': {tab:true,url:'/pages/tasks/list',label:'查看任务'},
  '/notifications': {tab:false,url:'/pages/inbox/index',label:'消息中心'},
}

function resultLink(href) {
  return typeof href === 'string' && href.startsWith('/') && links[href] || null
}

function list(items) {
  return Array.isArray(items) ? items.filter(item => item && typeof item === 'object') : []
}

function cardView(card) {
  if (!card || typeof card.title !== 'string') return null
  const rows = []
  let insight = ''
  const items = list(card.items)
  switch (card.kind) {
    case 'delivery':
    case 'action_draft': {
      for (const field of list(card.fields)) {
        if (typeof field.label === 'string' && typeof field.value === 'string')
          rows.push({title:field.label, note:field.value,
            lines:card.taskChat && field.label === 'README' ? field.value.split('\n').filter(Boolean).map(line => ({
              heading:/^#{1,6} /.test(line), text:line.replace(/^#{1,6} /,'').replace(/^- \[ \] /,'☐ ').replace(/^- /,'• ')
            })) : null})
      }
      if (card.kind === 'delivery') break
      insight = card.status === 'pending' ? '请核对下面内容。确认后才会执行，草稿 15 分钟内有效。' :
        card.status === 'confirmed' ? card.result?.summary || '已执行。' : card.status === 'expired' ? '草稿已过期，未执行。' :
        card.status === 'cancelled' ? '草稿已取消，未执行。' : '这条旧草稿请在网页版继续确认。'
      break
    }
    case 'schedule':
    case 'availability': {
      if (!Array.isArray(card.days)) return null
      const schedule = card.kind === 'schedule'
      let first, best
      for (const day of list(card.days)) {
        const when = [day.date, day.weekdayLabel].filter(Boolean).join(' ')
        const entries = list(schedule ? day.courses : day.slots)
        if (!entries.length) rows.push({title:when, note:day.emptyReason || (day.inSemester ? '暂无记录' : '不在当前学期内')})
        for (const [index, entry] of entries.entries()) {
          const group = !index && (!schedule || card.days.length > 1) ? when : ''
          if (schedule) {
            if (!first) first = {when,entry}
            rows.push({group, title:entry.name, tag:entry.periodLabel,
              note:[entry.timeRange,entry.location,entry.teacher].filter(Boolean).join(' · ')})
          } else {
            const title = entry.startTime + '–' + entry.endTime
            rows.push({group, title, tag:'净 ' + entry.netMinutes + ' 分钟', note:entry.periodLabel || ''})
            if (!best || best.minutes < entry.netMinutes) best = {when, title, minutes:entry.netMinutes}
          }
        }
      }
      if (first) {
        const c = first.entry
        insight = '第一节是《' + c.name + '》，' + (card.days.length > 1 ? first.when + ' ' : '') +
          (c.timeRange ? c.timeRange.split('–')[0] + ' 开始' : c.periodLabel) +
          (c.location ? '，在' + c.location + '上课。' : '，课表中没有注明教室。')
      }
      if (best) insight = '最长的时段是 ' + best.when + ' ' + best.title + '，净空闲 ' + best.minutes + ' 分钟。约组会前请再确认大家的其他安排。'
      break
    }
    case 'tasks': {
      for (const item of items) rows.push({title:item.title, tag:item.status, urgent:!!item.urgent,
        note:[item.roleOrProgress,item.deadline && item.deadline + ' 截止'].filter(Boolean).join(' · ')})
      const overdue = items.filter(item => item.status === '已逾期').length
      const first = items.find(item => item.deadline)
      if (overdue) insight = '上面有 ' + overdue + ' 项已逾期，建议先核对进度。'
      else if (first) insight = '可以先处理「' + first.title + '」，截止时间是 ' + first.deadline + '。'
      break
    }
    case 'groups':
      for (const group of list(card.groups)) {
        rows.push({title:group.name,tag:group.memberCount + ' 人',
          note:list(group.members).map(m => m.name + (m.isLeader ? '（组长）' : '')).join('、')})
      }
      if (rows.length && card.title !== '实验室成员') insight = '想约组会，可以接着问「' + rows[0].title + '明天下午什么时候有空？」'
      break
    case 'notifications':
      for (const item of items) rows.push({title:item.title})
      if (rows.length) insight = '这里查看不会标为已读，点「消息中心」可以查看详情。'
      break
    case 'report': {
      for (const item of items) rows.push({title:item.title,tag:item.statusLabel})
      const count = status => items.filter(item => item.status === status).length
      if (items.length) insight = '上面的记录中，已完成 ' + count('completed') + ' 项，进行中 ' + count('active') + ' 项，暂停 ' + count('paused') + ' 项。'
      break
    }
    default: return null
  }
  if (!rows.length) return null
  return {kind:card.kind,title:card.title,subtitle:card.periodLabel || card.subtitle || '',badge:card.badge || '',
    rows:rows.map((row,id) => ({...row,id})),insight}
}

function turnView(turn, index) {
  const {q,model,reply} = turn
  const view = {index,q,model}
  if (reply.card?.kind === 'action_draft') {
    const card = cardView(reply.card)
    if (reply.card.taskChat?.replaced) return {...view,text:'已更新任务草稿。'}
    const taskChat = !!reply.card.taskChat
    const legacy = !card ? '这条旧草稿请在网页版继续确认。' : ''
    return {...view, card, taskChat,
      linkLabel:taskChat && reply.card.status==='confirmed' ? '查看任务' : '',
      incomplete:!!reply.card.taskChat?.incomplete,
      followUps:taskChat && reply.card.status === 'pending' ? (reply.followUps || []).slice(0,3) : [],
      text:taskChat && reply.card.status === 'pending' ? reply.text : card?.insight || legacy || reply.text, lead:reply.lead || '',
      needsCheck:!!turn.needsCheck,
      actionPending:Boolean(!turn.needsCheck && card && reply.card.status === 'pending' && Number.isSafeInteger(reply.card.draftId) && reply.card.draftId > 0),
      actionId:reply.card.draftId, editLabel:reply.card.actionKind === 'submit_result' ? '本次汇报' :
        reply.card.actionKind === 'return_result' ? '退回原因' : '',
      description:turn.draftText ?? reply.card.editable?.description ?? '',
      copyLabel:undefined, source:reply.sourceNote || ''}
  }
  if (!model && reply.card?.kind === 'connection' && Array.isArray(reply.card.options)) {
    const options = reply.card.options.filter(o => o && typeof o.name === 'string')
    if (options.length) {
      const guideIndex = Math.max(0,options.findIndex(o=>o.name===reply.card.selected))
      return {...view, options, guideIndex, guide:options[guideIndex],
        clientNames:options.map(o=>o.name==='DSH'?'DeepSeek Harness（DSH）':o.name),
        lead:reply.card.subtitle, text:reply.text}
    }
  }
  if (model) return {...view,text:reply.text,copyLabel:'复制'}
  const card = cardView(reply.card)
  const link = resultLink(reply.href)
  const copyLabel = reply.card?.kind === 'report' && reply.card.markdown ? '复制周报' :
    reply.card?.kind === 'availability' && reply.card.copyNotice ? '复制时段' : '复制'
  const suggestions = Array.isArray(reply.followUps) ? reply.followUps.filter(q => typeof q === 'string' && q.trim() && q.length <= 2000) : []
  return {...view, lead:card ? reply.lead || '' : '', card, text:card?.insight || reply.text,
    copyLabel, linkLabel:link?.label || '', source:reply.sourceNote || '',
    followUps:[...new Set(suggestions)].slice(0,3)}
}

module.exports = {parseAssistantResponse, assistantError, resultLink, historyFor, turnView, quota, modelChunks}
