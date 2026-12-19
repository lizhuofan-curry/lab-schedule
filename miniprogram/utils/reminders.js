const api = require('./api')
const labels = {
  assignment: ['任务指派', '下一条设有截止时间的新指派'],
  delivery: ['任务交付', '你发布的任务有新成果待验收'],
  review: ['验收结果', '你提交的成果有了验收结果'],
  deadline: ['即将截止', '24 小时内最近的一项待交任务']
}

function choices(options) {
  return options.filter(o=>Object.prototype.hasOwnProperty.call(labels,o.kind)).map(o=>({
    ...o, title:labels[o.kind][0], hint:o.kind==='assignment' && !o.requiresDeadline?'下一条新指派':labels[o.kind][1]
  }))
}

// Called directly by a tap. Each accepted template needs its own single-use login code.
async function subscribe(items, valid) {
  const accepted = await new Promise((resolve,reject)=>wx.requestSubscribeMessage({
    tmplIds:items.map(o=>o.template),success:resolve,fail:reject
  }))
  const saved=[]
  let failed=false
  for (const {kind,template} of items) {
    if (!valid()) break
    if (accepted[template]!=='accept') continue
    try {
      const code=await new Promise((resolve,reject)=>wx.login({
        timeout:8000,success:r=>r.code?resolve(r.code):reject(),fail:reject
      }))
      if (!valid()) break
      const result=await api.reminders({kind,template,code,action:'subscribe'})
      if (result.ok) saved.push(kind)
      else failed=true
    } catch (_) { failed=true }
  }
  return {saved,failed}
}

function feedback({saved,failed},count) {
  const title=failed ? '部分状态未确认，请查看微信提醒'
    : !saved.length ? '未订阅，站内消息照常接收'
    : count===1 ? '已订阅一次' : '已订阅 '+saved.length+' 项'
  wx.showToast({title,icon:'none'})
}
module.exports={subscribe,choices,feedback}
