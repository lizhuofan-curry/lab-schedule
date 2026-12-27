const {parseAssistantResponse, assistantError, modelChunks} = require('./assistant')
const origin = 'https://schedule.henubci.cn'
let session = ''
let identity = null
let generation = 0
const pending = new Map()
function clear() {
  generation++
  pending.clear()
  session = ''
  identity = null
}
function checkLogin(stamp) {
  if (stamp !== generation) throw Object.assign(new Error('登录状态已变化，请重新进入'), {stale:true})
}

// Only retry safe queries. A failed write may already have reached the server.
async function request(path, method = 'GET', data, binary, observer) {
  const stamp = generation
  const deadline = Date.now() + 15000
  const query = !binary && (method === 'GET' ||
    (method === 'POST' && (path === 'availability/query' || path === 'notifications/search')))
  if (!query && method !== 'GET') pending.clear()
  try {
    for (let attempt=0; ; attempt++) {
      checkLogin(stamp)
      try {
        const remaining = deadline-Date.now()
        if (attempt && remaining<1000) throw new Error('连接超时，请检查网络后重试')
        const result = await send(path, method, data, binary, attempt ? Math.min(15000,remaining) : 15000, observer)
        checkLogin(stamp)
        return result
      } catch (err) {
        checkLogin(stamp)
        if (!query || attempt || deadline-Date.now()<1500 || !(err.transient || [502,503,504].includes(err.status))) throw err
        await new Promise(resolve => setTimeout(resolve, 350))
      }
    }
  } finally {
    if (stamp === generation && !query && method !== 'GET') pending.clear()
  }
}

function send(path, method, data, binary, timeout=15000, observer) {
  return new Promise((resolve, reject) => {
    const assistant = path === 'assistant'
    const chunks = assistant && data.model && observer?.preview && wx.canIUse?.('request.object.enableChunked')
      ? modelChunks(observer.preview) : null
    const task = wx.request({
      // Model generation can take up to 45s. A retry could reserve quota twice.
      url: origin + '/api/' + path, method, data, timeout: binary || assistant ? 60000 : timeout,
      responseType: binary === true ? "arraybuffer" : "text",
      ...(assistant ? { dataType:'text' } : {}),
      ...(chunks ? {enableChunked:true} : {}),
      header: {
        ...(typeof binary === 'string' ? {'Content-Type':binary} : {}),
        ...(assistant ? {'Content-Type':'application/json', Accept:'application/x-ndjson', 'X-HenuBCI-Assistant-Mode':'task-confirm-v1'} : {}),
        Origin: origin, ...(session ? { Cookie: session } : {}),
      },
      success(res) {
        if (chunks) res.data = chunks.finish(res.data)
        const code = res.statusCode
        if (code >= 200 && code < 300) return resolve(res)
        const login = path === 'auth/sign-in/username'
        const expired = code === 401 && !login
        let message = '请求失败，请稍后重试（' + code + '）'
        if (expired) message = '会话已失效，请重新进入'
        if (login && (code === 401 || code === 400)) message = '请核对学号和 HenuBCI 密码'
        if (code === 403) message = '访问被拒绝，请检查账号权限或联系管理员'
        if (code === 429) message = '操作频繁，请稍后重试'
        if (!expired && (assistant || path.startsWith('assistant/'))) message = assistantError(res.data) || message
        if (code === 422 && res.data && res.data.message) message = res.data.message
        if ((path.startsWith('task') || path.includes('/work')) && code >= 400 && code < 500 && res.data && res.data.message) message = res.data.message
        if (path === 'auth/wechat') {
          if (code === 404 || code === 405 || code === 503) message = '微信登录尚未启用，请使用学号登录'
          else if ([400,403,409].includes(code) && res.data && res.data.message) message = res.data.message
        }
        reject(Object.assign(new Error(message), { expired, status: code }))
      },
      fail(err) {
        const reason = (err && err.errMsg) || ''
        const domain = /domain list|合法域名/i.test(reason)
        const timeout = /time[ -]?out/i.test(reason)
        const message = domain ? '请在微信后台配置 request 合法域名 schedule.henubci.cn'
          : timeout ? '连接超时，请检查网络后重试'
          : '无法连接 HenuBCI，请检查网络后重试'
        reject(Object.assign(new Error(message), {
          transient: !domain && !timeout && /connection[ _-](reset|closed|aborted)|ECONNRESET|network[ _-]changed/i.test(reason)
        }))
      }
    })
    if (chunks && task?.onChunkReceived) task.onChunkReceived(chunks.receive)
    if (observer?.onTask) observer.onTask(task)
  })
}

// Only retain the current mini program's session in memory. Never store credentials.
async function enter(guest, username, password) {
  clear()
  const stamp = generation
  const res = guest ? await request('guest-session', 'POST')
    : await request('auth/sign-in/username', 'POST', { username, password, rememberMe: false })
  checkLogin(stamp)
  acceptSession(res,guest)
}
function acceptSession(res,guest) {
  const headers = res.header || {}
  const raw = [].concat(res.cookies || [], headers['Set-Cookie'] || headers['set-cookie'] || []).join(',')
  const match = guest ? raw.match(/(?:^|,\s*)(bci_guest_access=1)(?=;|,|$)/)
    : raw.match(/(?:^|,\s*)((?:__Secure-)?better-auth\.session_token=[^;,\s]+)/)
  if (!match) throw new Error('未收到登录凭据，请重试或联系管理员')
  session = match[1]
}
async function wechat(action,password) {
  const owner=identity
  const body={action}
  if(action==='login') clear()
  else if(!owner || owner.guest) throw new Error('请先使用学号登录')
  const stamp = generation
  if(action==='login'||action==='bind'){
    body.code=await new Promise((resolve,reject)=>{
      const fail=()=>reject(new Error('获取微信凭证失败，请重新尝试'))
      wx.login({timeout:8000,success:r=>r.code?resolve(r.code):fail(),fail})
    })
  }
  checkLogin(stamp)
  if(action!=='login' && owner!==identity) throw new Error('登录状态已变化，请重新进入')
  if(action==='bind'||action==='unbind') body.password=password
  const res=await request('auth/wechat','POST',body)
  checkLogin(stamp)
  if(action==='login'){
    if(!res.data || !Number.isSafeInteger(res.data.studentId)) throw new Error('微信登录失败，请使用学号登录')
    acceptSession(res,false)
  }
  return res.data
}
async function exit(guest) {
  const loggedIn = !!session
  // Capture the old Cookie synchronously, then detach the local account immediately.
  const result = loggedIn && send(guest ? 'guest-session' : 'auth/sign-out',
    guest ? 'DELETE' : 'POST', guest ? undefined : {})
  clear()
  if (result) await result
}

async function fetchData(path, body) {
  const stamp = generation
  const res = await request(path, body ? 'POST' : 'GET', body)
  checkLogin(stamp)
  if (!res.data || res.data.data == null) throw new Error('数据格式异常，请稍后重试')
  return res.data.data
}

// Share only identical in-flight reads. Never keep results, credentials or writes.
function read(path, body) {
  if (!identity || (body && path !== 'availability/query' && path !== 'notifications/search')) return fetchData(path, body)
  const key = body ? path + JSON.stringify(body) : path
  if (pending.has(key)) return pending.get(key)
  const flight = fetchData(path, body).finally(() => {
    if (pending.get(key) === flight) pending.delete(key)
  })
  pending.set(key, flight)
  return flight
}
module.exports = {
  enter, exit, clear, wechat,
  generation: () => generation,
  identify(id) {
    if (session) identity = {id, guest: session === 'bci_guest_access=1'}
  },
  viewer: () => identity,
  reminders: body => read('wechat-reminders',body),
  searchInbox: filters => read('notifications/search',filters),
  inbox: before => read('notifications'+(before?'?before='+before:'')),
  markRead: ids => read('notifications',{ids}),
  clearRead: async ids => (await request('notifications','DELETE',{ids,confirm:true})).data.data,
  pdfPage: (id,page) => request('task-files/'+encodeURIComponent(id)+'?preview=1&page='+page,'GET',undefined,true),
  file: async id => (await request('task-files/'+id,'GET',undefined,true)).data,
  attach: async (data,type) => (await request('task-files','POST',data,type)).data.data,
  workbench: (section='summary',offset=0) => read('my/workbench?section='+encodeURIComponent(section)+'&offset='+offset),
  assistant: async (body,observer) => {
    const res = await request('assistant','POST',body,false,observer)
    const local = Object.entries(res.header || {}).some(([k,v]) =>
      k.toLowerCase() === 'x-henubci-response-mode' && v === 'local')
    const reply = parseAssistantResponse(res.data,body.model && !local)
    if (local) reply.local = true
    return reply
  },
  assistantAction: async id => (await request('assistant/actions/'+encodeURIComponent(id))).data,
  assistantActionConfirm: async (id, edits={},scope) => (await request('assistant/actions/'+encodeURIComponent(id)+'/confirm','POST',{edits,...(scope ? {scope} : {})})).data,
  assistantActionCancel: async (id,scope) => (await request('assistant/actions/'+encodeURIComponent(id)+'/cancel','POST',scope ? {scope} : {})).data,
  assistantChats: async () => (await request('assistant/conversations')).data,
  assistantChat: async id => {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('请选择有效的对话')
    return (await request('assistant/conversations/' + id)).data
  },
  importText: text => read('my/schedule-import/text-preview',{text}),
  importFile: async (body,type) => (await request('my/schedule-import/preview','POST',body,type)).data.data,
  importHenu: (studentId,password) => read('my/henu-sync',{studentId,password}),
  tasks: () => read('tasks'),
  task: id => read('tasks/' + id),
  options: () => read('task-options'),
  saveTask: (id, body) => read(id == null ? 'tasks' : 'tasks/' + id, body),
  workList: (id, scope, cursor) => read('students/'+id+'/work?scope='+scope+
    (cursor ? '&cursor='+encodeURIComponent(cursor) : '')),
  createWork: fields => read('my/work',fields),
  updateWork: async (id, fields) => (await request('my/work/'+id,'PUT',fields)).data.data,
  deleteWork: async (id, expectedRevision) => (await request('my/work/'+id,'DELETE',{expectedRevision})).data.data,
  members: () => read('students'),
  // The existing read-only availability query also provides the live teaching calendar.
  calendar: id => read('availability/query', { weekday: 1, studentIds: [id] }),
  schedule: (id, semester, week) => read('students/' + id + '/schedule?semester=' + semester + '&week=' + week),
  free: (studentIds, week, weekday) => read('availability/query', { studentIds, week, weekday })
}
