const withSharing = require('../../utils/share')
const api = require('../../utils/api')
const {historyFor, turnView, resultLink, quota} = require('../../utils/assistant')

const modes = [
  {key:'local', label:'仅查实验室', hint:'站内查询和任务草稿，不调用外部模型。'},
  {key:'smart', label:'智能选工具', hint:'可能向外部模型发送本次问题。查询结果留在站内。'},
  {key:'model', label:'通用问答', hint:'本次问题与通用问答上下文发给外部模型，请勿输入敏感信息。'},
]
const prompts = [
  {icon:'today', text:'今天有哪些课？'},
  {icon:'tomorrow', text:'明天的课程在哪里上？'},
  {icon:'task', text:'我正在执行哪些任务？'},
  {icon:'time', text:'怎么找大家的共同空闲？'},
]
const toolGroups = [
  {title:'课表与排期', items:[
    {label:'本周课表', quick:true, icon:'week', text:'本周的课表安排怎么样？'},
    {label:'我的课表', ...prompts[0]},
    {label:'找共同空闲', icon:'time', text:'今天小组有哪些共同空闲时间？'},
  ]},
  {title:'实验室协作', items:[
    {label:'实验室成员', icon:'group', text:'已注册的实验室成员有哪些？'},
    {label:'项目小组', quick:true, icon:'group', text:'我所在的项目小组有哪些成员？'},
    {label:'任务协作', ...prompts[2]},
    {label:'消息中心', quick:true, icon:'message', text:'我有哪些未读通知？'},
  ]},
  {title:'工作记录', items:[{label:'本周工作周报',icon:'report',text:'生成本周工作周报'}]},
]
const shortcuts = toolGroups.reduce((items,group) => items.concat(group.items.filter(item => item.quick)), [])
const blank = {menu:'',input:'', error:'', conversationId:0, turns:[], offset:0, earlier:false, anchor:'', mode:'local', hint:modes[0].hint, pending:'', partial:'', unsaved:false}

Page(withSharing({
  data:{
    ...blank, ready:false, busy:false, detail:false, ephemeral:false, modes, prompts, shortcuts, toolGroups, quota:null,
    historyOpen:false, drawerTab:'history', loading:false, chats:[], historyError:'',
  },
  onLoad() {
    this.owner = api.viewer()
    this.stamp = api.generation()
    this.records = []
    this.ticket = 0
    if (!this.current()) return this.leave()
    this.setData({ready:true})
  },
  current() {
    return !this.closed && this.owner && !this.owner.guest &&
      this.owner === api.viewer() && this.stamp === api.generation()
  },
  onShow() {
    if (!this.current() && !this.closed) this.leave()
  },
  onUnload() {
    this.closed = true
    this.task?.abort?.()
    this.task = null
    this.records = this.saved = this.owner = null
  },
  leave() {
    if (this.closed) return
    this.setData({...blank,ready:false,chats:[],quota:null})
    this.onUnload()
    wx.reLaunch({url:'/pages/index/index'})
  },
  handleError(err, key) {
    if (!this.current()) return
    if (err.expired) {
      api.clear()
      return this.leave()
    }
    this.setData({[key]:err.message || '连接中断，请稍后重试',loading:false,busy:false})
  },
  input(e) {
    if (!this.data.busy) this.setData({input:e.detail.value,error:''})
  },
  openMenu(e) {
    if (this.data.busy || this.data.historyOpen) return
    const menu = e.currentTarget.dataset.menu
    if (menu === 'mode' || menu === 'detail') this.setData({menu})
  },
  closeMenu() {
    this.setData({menu:''})
  },
  chooseMode(e) {
    if (this.data.busy) return
    const option = modes.find(item => item.key === e.currentTarget.dataset.mode)
    if (option) this.setData({mode:option.key,hint:option.hint,menu:'',error:''})
  },
  toggleDetail(e) {
    if (this.data.busy) return
    const detail = e ? e.currentTarget.dataset.detail === 'full' : !this.data.detail
    this.setData({detail,menu:''})
  },
  newChat() {
    if (this.data.busy) return
    if (this.data.historyOpen) this.closeHistory()
    this.records = []
    this.setData(blank)
  },
  toggleTemporary() {
    if (!this.current() || this.data.busy) return
    if (this.data.historyOpen) this.closeHistory()
    if (!this.data.ephemeral) {
      const {input,conversationId,unsaved} = this.data
      this.saved = {records:this.records, input, conversationId, unsaved}
      this.records = []
      this.setData({...blank,ephemeral:true})
    } else {
      const {records,...data} = this.saved
      this.saved = null
      this.records = records
      this.setData({...blank,...data,ephemeral:false,...this.latest()})
    }
  },

  // Keep raw replies in memory for copying and history, out of the view layer.
  // Paginate long web conversations so one setData never contains all 40 replies.
  latest(end = this.records.length) {
    const offset = Math.max(0, end - 6)
    const turns = this.records.slice(offset,end).map((t,i) => turnView(t,offset+i))
    return {turns,offset,earlier:end < this.records.length,anchor:turns.length ? 'turn-' + (end-1) : ''}
  },
  older() {
    if (this.data.offset && !this.data.busy) this.setData(this.latest(this.data.offset))
  },
  recent() {
    if (!this.data.busy) this.setData(this.latest())
  },
  openDrawer() {
    return this.data.ephemeral ? this.tools() : this.history()
  },
  tools() {
    if (!this.current() || this.data.busy) return
    ++this.ticket
    this.setData({historyOpen:true,drawerTab:'tools',menu:'',loading:false,chats:[],historyError:''})
  },
  useTool(e) {
    if (!this.current() || this.data.busy || !this.data.historyOpen || this.data.drawerTab !== 'tools') return
    const {group,index} = e.currentTarget.dataset
    const tool = toolGroups[group]?.items?.[index]
    if (!tool?.text) return
    this.closeHistory()
    if (this.data.input.trim()) return wx.showToast({title:'请先发送或清空输入框',icon:'none'})
    this.setData({mode:'local',hint:modes[0].hint})
    return this.ask(tool.text,'local')
  },
  backToSchedule() {
    if (this.current() && !this.data.busy) wx.switchTab({url:'/pages/schedule/index'})
  },
  async history() {
    if (!this.current() || this.data.busy || this.data.ephemeral || this.data.loading) return
    const ticket = ++this.ticket
    this.setData({historyOpen:true,drawerTab:'history',menu:'',loading:true,chats:[],historyError:''})
    try {
      const result = await api.assistantChats()
      if (!this.current() || ticket !== this.ticket) return
      if (!Array.isArray(result?.conversations)) throw new Error('无法读取对话列表，请重试')
      const chats = result.conversations.filter(c => Number.isSafeInteger(c?.id) && c.id > 0)
        .map(c => ({id:c.id,title:c.title || '新对话',pinned:!!c.pinned}))
      this.setData({chats,quota:quota(result.usage) || this.data.quota,loading:false})
    } catch (err) {
      if (ticket === this.ticket) this.handleError(err,'historyError')
    }
  },
  closeHistory() {
    ++this.ticket
    this.setData({historyOpen:false,historyError:'',loading:false,chats:[]})
  },
  async restore(e) {
    if (!this.current() || this.data.loading || this.data.ephemeral || !this.data.historyOpen || this.data.drawerTab !== 'history') return
    const id = Number(e.currentTarget.dataset.id)
    if (!this.data.chats.some(c => c.id === id)) return
    const ticket = ++this.ticket
    this.setData({loading:true,historyError:''})
    try {
      const chat = await api.assistantChat(id)
      if (!this.current() || ticket !== this.ticket) return
      if (chat?.conversation?.id !== id || !Array.isArray(chat.turns)) throw new Error('无法读取对话，请刷新后重试')
      this.records = chat.turns.filter(t => t?.status === 'ok' && typeof t.model === 'boolean' &&
        typeof t.q === 'string' && typeof t.reply?.text === 'string').slice(-40)
      this.setData({...blank,conversationId:id,historyOpen:false,chats:[],loading:false,...this.latest()})
    } catch (err) {
      if (ticket === this.ticket) this.handleError(err,'historyError')
    }
  },
  expand(e) {
    const pos = Number(e.currentTarget.dataset.pos)
    const turns = this.data.turns.slice()
    if (!turns[pos]?.card) return
    turns[pos] = {...turns[pos],expanded:!turns[pos].expanded}
    this.setData({turns})
  },
  openLink(e) {
    if (!this.current() || this.data.busy) return
    const item = this.records[e.currentTarget.dataset.index]
    const link = item && !item.model && resultLink(item.reply.href)
    if (!link) return
    const options = {url:link.url,fail:()=>wx.showToast({title:'页面暂不可用，请稍后重试',icon:'none'})}
    if (link.tab) wx.switchTab(options)
    else wx.navigateTo(options)
  },
  copy(e) {
    if (!this.current()) return
    const item = this.records[e.currentTarget.dataset.index]
    if (!item || item.reply.card?.kind === 'action_draft') return
    const {text,card} = item.reply
    const extra = card?.kind === 'report' ? card.markdown : card?.kind === 'availability' ? card.copyNotice : ''
    wx.setClipboardData({data:extra || text,fail:()=>wx.showToast({title:'复制失败，请长按文字复制',icon:'none'})})
  },
  draftInput(e) {
    if (!this.current() || this.data.busy) return
    const item = this.records[Number(e.currentTarget.dataset.index)]
    if (item?.reply?.card?.status === 'pending') item.draftText = e.detail.value
  },
  confirmDraft(e) { return this.decide(e,true) },
  cancelDraft(e) { return this.decide(e,false) },
  async decide(e,confirm) {
    if (!this.current() || this.data.busy) return
    const index = Number(e.currentTarget.dataset.index)
    const item = this.records[index]
    if (!item || item.model) return
    const view = turnView(item,index)
    if (!view.actionPending) return
    const id = view.actionId
    const description = view.description.trim()
    if (confirm && view.editLabel && !description)
      return this.setData({error:'请先填写' + view.editLabel})
    this.setData({busy:true,error:''})
    try {
      const result = confirm ? await api.assistantActionConfirm(id,view.editLabel ? {description} : {}) :
        await api.assistantActionCancel(id)
      if (!this.current()) return
      if (result?.card?.draftId !== id || result.card.actionKind !== item.reply.card.actionKind ||
          result.card.status !== (confirm ? 'confirmed' : 'cancelled'))
        throw new Error('回执异常，请重新打开历史或查看任务核对结果')
      delete item.draftText
      item.reply = {card:result.card,text:result.card.result?.summary || ''}
      this.setData({...this.latest(),busy:false})
    } catch (err) {
      if (this.current()) this.handleError(err,'error')
    }
  },
  prompt(e) {
    if (this.data.busy || this.data.mode === 'model') return
    const question = e.currentTarget.dataset.text
    if (!question) return
    if (question === '填写任务信息' && !this.data.input.trim()) {
      return this.setData({input:'给【成员姓名】发布任务：【任务名称】，明天18:00截止'})
    }
    if (this.data.input.trim()) return wx.showToast({title:'请先发送或清空输入框',icon:'none'})
    // Generated follow-ups may contain lab member or group names. Keep them on site.
    return this.ask(question, e.currentTarget.dataset.local ? 'local' : this.data.mode)
  },
  send() {
    return this.ask(this.data.input, this.data.mode)
  },
  stop() {
    if (!this.current() || !this.data.busy || !this.data.pending) return
    ++this.ticket
    this.task?.abort?.()
    this.task = null
    this.setData({busy:false,pending:'',partial:'',input:this.data.pending,
      mode:this.pendingMode,hint:modes.find(m => m.key === this.pendingMode).hint,
      error:'已停止接收。请求可能已计入额度，请先核对再重试。'})
  },
  async ask(value, mode) {
    if (!this.current()) return this.leave()
    const question = value.trim()
    if (!question || this.data.busy || this.data.historyOpen) return
    if (question.length > 2000) return wx.showToast({title:'问题请控制在 2000 字以内',icon:'none'})
    const model = mode === 'model'
    const ticket = ++this.ticket
    this.pendingMode = mode
    const {detail,conversationId,ephemeral} = this.data
    const body = {question,model,smart:mode === 'smart',detail,ephemeral,history:historyFor(this.records,model)}
    if (!ephemeral && conversationId) body.conversationId = conversationId
    this.setData({...this.latest(),input:'',busy:true,error:'',pending:question,anchor:'pending'})
    try {
      const reply = await api.assistant(body,{
        onTask:task => { this.task = task },
        preview:partial => {
          if (this.current() && this.data.busy && ticket === this.ticket) this.setData({partial})
        },
      })
      if (!this.current() || ticket !== this.ticket) return
      this.records = this.records.slice(-39).concat({q:question,model:model && !reply.local,reply,status:'ok'})
      this.setData({...this.latest(),pending:'',partial:'',busy:false,
        conversationId:ephemeral ? 0 : reply.conversationId || conversationId,
        unsaved:this.data.unsaved || (!ephemeral && !reply.conversationId),
        quota:reply.usage || this.data.quota})
    } catch (err) {
      if (!this.current() || ticket !== this.ticket) return
      // A retry is always explicit, including after a timeout. Preserve the original mode.
      const option = modes.find(item => item.key === mode)
      this.setData({pending:'',partial:'',input:question,mode,hint:option.hint})
      this.handleError(err,'error')
    } finally {
      if (ticket === this.ticket) this.task = null
    }
  },
}))
