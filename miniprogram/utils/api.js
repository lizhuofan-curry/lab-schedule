const origin = 'https://schedule.henubci.cn'
let session = ''
let identity = null
function clear() { session = ''; identity = null }

function request(path, method = 'GET', data, binary) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: origin + '/api/' + path, method, data, timeout: binary ? 60000 : 15000,
      responseType: binary === true ? "arraybuffer" : "text",
      header: { ...(typeof binary === 'string' ? {'Content-Type':binary} : {}), Origin: origin, ...(session ? { Cookie: session } : {}) },
      success(res) {
        const code = res.statusCode
        if (code >= 200 && code < 300) return resolve(res)
        const login = path === 'auth/sign-in/username'
        const expired = code === 401 && !login
        let message = '请求失败，请稍后重试（' + code + '）'
        if (expired) message = '会话已失效，请重新进入'
        if (login && (code === 401 || code === 400)) message = '请核对学号和 HenuBCI 密码'
        if (code === 403) message = '访问被拒绝，请检查账号权限或联系管理员'
        if (code === 429) message = '操作频繁，请稍后重试'
        if (code === 422 && res.data && res.data.message) message = res.data.message
        if ((path.startsWith('task') || path.includes('/work')) && code >= 400 && code < 500 && res.data && res.data.message) message = res.data.message
        if (path === 'auth/wechat') {
          if (code === 404 || code === 405 || code === 503) message = '微信登录尚未启用，请使用学号登录'
          else if ([400,403,409].includes(code) && res.data && res.data.message) message = res.data.message
        }
        reject(Object.assign(new Error(message), { expired, status: code }))
      },
      fail(err) {
        reject(new Error(/domain list|合法域名/i.test(err.errMsg)
          ? '请在微信后台配置 request 合法域名 schedule.henubci.cn'
          : '无法连接 HenuBCI，请检查网络后重试'))
      }
    })
  })
}

// Only retain the current mini program's session in memory. Never store credentials.
async function enter(guest, username, password) {
  clear()
  const res = guest ? await request('guest-session', 'POST')
    : await request('auth/sign-in/username', 'POST', { username, password, rememberMe: false })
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
  if(action==='login'||action==='bind'){
    body.code=await new Promise((resolve,reject)=>{
      const fail=()=>reject(new Error('获取微信凭证失败，请重新尝试'))
      wx.login({timeout:8000,success:r=>r.code?resolve(r.code):fail(),fail})
    })
  }
  if(action!=='login' && owner!==identity) throw new Error('登录状态已变化，请重新进入')
  if(action==='bind'||action==='unbind') body.password=password
  const res=await request('auth/wechat','POST',body)
  if(action==='login'){
    if(!res.data || !Number.isSafeInteger(res.data.studentId)) throw new Error('微信登录失败，请使用学号登录')
    acceptSession(res,false)
  }
  return res.data
}
async function exit(guest) {
  try {
    if (session) await request(guest ? 'guest-session' : 'auth/sign-out', guest ? 'DELETE' : 'POST', guest ? undefined : {})
  } finally { clear() }
}
async function read(path, body) {
  const res = await request(path, body ? 'POST' : 'GET', body)
  if (!res.data || res.data.data == null) throw new Error('数据格式异常，请稍后重试')
  return res.data.data
}
module.exports = {
  enter, exit, clear, wechat,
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
