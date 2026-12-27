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
    {label:'布置任务', icon:'task', compose:true},
    {label:'消息中心', quick:true, icon:'message', text:'我有哪些未读通知？'},
  ]},
  {title:'工作记录', items:[{label:'本周工作周报',icon:'report',text:'生成本周工作周报'}]},
  {title:'外部接入', items:[{label:'AI 接入中心',guide:true,icon:'group',text:'怎么把课表接入 AI 客户端？'}]},
]
const shortcuts = toolGroups.reduce((items,group) => items.concat(group.items.filter(item => item.quick)), [])
const blank = {activeTask:0,composing:false, taskFocus:false, menu:'',input:'', error:'', conversationId:0, turns:[], offset:0, earlier:false, anchor:'', mode:'local', hint:modes[0].hint, pending:'', partial:'', unsaved:false}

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
    this.unloaded = true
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
    this.thread = null
    this.setData(blank)
  },
  toggleTemporary() {
    if (!this.current() || this.data.busy) return
    if (this.data.historyOpen) this.closeHistory()
    if (!this.data.ephemeral) {
      const {input,conversationId,unsaved} = this.data
      this.saved = {records:this.records, input, conversationId, unsaved, composing:this.data.composing}
      this.thread = null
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
    const chat = this.pendingTask()?.reply.card.taskChat
    return {turns,offset,activeTask:chat?.count > 1 ? chat.selected : 0,earlier:end < this.records.length,anchor:turns.length ? 'turn-' + (end-1) : ''}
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
    if (tool?.compose) return this.beginTask()
    if (!tool?.text) return
    this.closeHistory()
    if (!tool.guide && this.data.input.trim()) return wx.showToast({title:'请先发送或清空输入框',icon:'none'})
    this.setData({mode:'local',hint:modes[0].hint})
    return this.ask(tool.text,'local',undefined,true)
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
      this.setData({...blank,composing:!!this.pendingTask(),conversationId:id,historyOpen:false,chats:[],loading:false,...this.latest()})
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
  chooseClient(e) {
    const pos = Number(e.currentTarget.dataset.pos)
    const turns = this.data.turns.slice()
    const turn = turns[pos]
    const guide = turn?.options?.[Number(e.detail.value)]
    if (!guide) return
    const card = this.records[turn.index]?.reply.card
    if (card?.kind !== 'connection') return
    card.selected = guide.name
    turns[pos] = {...turn, guide,guideIndex:Number(e.detail.value)}
    this.setData({turns})
  },
  copyClientLink(e) {
    if (!this.current()) return
    const name = this.data.turns[Number(e.currentTarget.dataset.pos)]?.guide?.name
    if (name) wx.setClipboardData({data:'https://schedule.henubci.cn/ai-connect?client='+encodeURIComponent(name)})
  },
  openLink(e) {
    if (!this.current() || this.data.busy) return
    const item = this.records[e.currentTarget.dataset.index]
    const receipt = item?.reply?.card
    if (receipt?.taskChat && receipt.status === 'confirmed' && !item.model) {
      const id = receipt.result?.recordId
      if (Number.isSafeInteger(id) && id>0) return wx.navigateTo({url:'/pages/tasks/detail?id='+id})
      return wx.switchTab({url:'/pages/tasks/list'})
    }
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
  pendingTask() {
    return this.records.slice().reverse().find(t => t.reply.card?.taskChat && t.reply.card.status === 'pending')
  },
  beginTask() {
    if (!this.current() || this.data.busy) return
    if (this.data.historyOpen) this.closeHistory()
    const pending = this.pendingTask()
    this.setData({...this.latest(), composing:true, taskFocus:true, mode:'local',hint:modes[0].hint,
      anchor:pending ? 'turn-'+this.records.indexOf(pending) : '', error:''})
  },
  pauseTask() {
    if (!this.data.busy) this.setData({composing:false,taskFocus:false})
  },
  blurTask() { this.setData({taskFocus:false}) },
  chooseTaskFile() {
    if (!this.current() || this.data.busy || !this.data.composing) return
    const ticket = ++this.ticket
    this.setData({busy:true,error:''})
    wx.chooseMessageFile({count:1,type:'file',success:async result => {
      if (!this.current() || ticket !== this.ticket) return
      try {
        const f = result.tempFiles[0]
        if (!f?.size || f.size > 10*1024*1024) throw new Error('文件须非空且不超过 10 MB')
        const {upload} = require('../../utils/files')
        this.taskOwner = this.owner
        const [id] = await upload([{path:f.path,name:f.name}],this)
        if (!this.current() || ticket !== this.ticket) return
        this.setData({busy:false,uploads:[]})
        await this.ask('添加任务附件','local',id)
      } catch (err) {
        if (this.current() && ticket === this.ticket) {
          this.setData({uploads:[]})
          this.handleError(err,'error')
        }
      }
    },fail:err => {
      if (this.current() && ticket === this.ticket)
        this.setData({busy:false,error:/cancel/.test(err.errMsg) ? '' : '选取文件失败，请重试'})
    }})
  },
  confirmDraft(e) { return this.decide(e,true) },
  cancelDraft(e) { return this.decide(e,false) },
  checkDraft(e) { return this.decide(e,null) },
  async decide(e,confirm) {
    if (!this.current() || this.data.busy) return
    const index = Number(e.currentTarget.dataset.index)
    const item = this.records[index]
    if (!item || item.model) return
    const view = turnView(item,index)
    if (confirm === null ? !view.needsCheck : (!view.actionPending || (confirm && view.incomplete))) return
    const scope = view.taskChat ? (this.data.ephemeral ? 't:'+this.thread : 'c:'+this.data.conversationId) : undefined
    const id = view.actionId
    const description = view.description.trim()
    if (confirm && view.editLabel && !description)
      return this.setData({error:'请先填写' + view.editLabel})
    this.setData({busy:true,error:''})
    const matches = card => card?.draftId === id && card.actionKind === item.reply.card.actionKind
    let card
    try {
      if (confirm !== null) {
        const result = confirm ? await api.assistantActionConfirm(id,view.editLabel ? {description} : {},scope) :
          await api.assistantActionCancel(id,scope)
        if (!this.current()) return
        if (matches(result?.card) && result.card.status === (confirm ? 'confirmed' : 'cancelled'))
          card = result.card
      }
    } catch (err) {
      if (!this.current()) return
      if (err.expired || [400,403,422,429].includes(err.status)) return this.handleError(err,'error')
    }
    // The write may already have succeeded. Only read the receipt, never replay the POST.
    if (!card) {
      item.needsCheck = true
      try {
        card = (await api.assistantAction(id))?.card
        if (!this.current()) return
        if (!matches(card) || !['pending','confirmed','cancelled','expired'].includes(card.status))
          throw new Error('回执异常')
      } catch (err) {
        if (!this.current()) return
        if (err.expired) return this.handleError(err,'error')
        return this.setData({...this.latest(),busy:false,error:'暂时无法核对结果，请恢复网络后点「核对结果」。'})
      }
    }
    delete item.needsCheck
    if (card.status === 'pending')
      return this.setData({...this.latest(),busy:false,error:'草稿仍待确认，请核对后再操作。'})
    delete item.draftText
    item.reply = {card,text:card.result?.summary || ''}
    this.setData({...this.latest(),busy:false,...(view.taskChat ? {composing:!!this.pendingTask()} : {})})
  },
  prompt(e) {
    if (this.data.busy || this.data.mode === 'model') return
    const question = e.currentTarget.dataset.text
    if (!question) return
    if (question === '填写任务信息') return this.beginTask()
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
    this.setData({busy:false,pending:'',partial:'',input:this.data.input || this.data.pending,
      mode:this.pendingMode,hint:modes.find(m => m.key === this.pendingMode).hint,
      error:'已停止接收。请求可能已计入额度，请先核对再重试。'})
  },
  async ask(value, mode, attachment, queryOnly=false) {
    if (!this.current()) return this.leave()
    const question = value.trim()
    if (!question || this.data.busy || this.data.historyOpen) return
    if (question.length > 2000) return wx.showToast({title:'问题请控制在 2000 字以内',icon:'none'})
    const create = /(?:布置|创建|发布|下发|分派|安排|新建|指派|派发|发起|分配|发|建).*(?:任务|作业|待办)/.test(question) &&
      !/不要|不想|先别|别给|暂不|怎么|哪些|如何|是否|[？?]|发布了/.test(question)
    const task = !queryOnly && (create || this.data.composing || attachment)
    const previous = task && this.pendingTask()
    const originalInput = this.data.input
    if (task) mode = 'local'
    const model = mode === 'model'
    const ticket = ++this.ticket
    this.pendingMode = mode
    const {detail,conversationId,ephemeral} = this.data
    const body = {question,model,smart:mode === 'smart',detail,ephemeral,history:historyFor(this.records,model)}
    if (task) {
      if (ephemeral && !this.thread) this.thread = require('../../utils/tasks').key()
      body.taskChat = {compose:true}
      if (previous) body.taskChat.previous = previous.reply.card.draftId
      if (ephemeral) body.taskChat.thread = this.thread
      if (attachment) body.taskChat.attachment = attachment
      body.history = []
      this.setData({mode:'local',hint:modes[0].hint})
    }
    if (!ephemeral && conversationId) body.conversationId = conversationId
    this.setData({...this.latest(),input:attachment || queryOnly ? originalInput : '',busy:true,error:'',pending:question,anchor:'pending'})
    try {
      const reply = await api.assistant(body,{
        onTask:task => { this.task = task },
        preview:partial => {
          if (this.current() && this.data.busy && ticket === this.ticket) this.setData({partial})
        },
      })
      if (!this.current() || ticket !== this.ticket) return
      if (reply.card?.taskChat) {
        if (previous && previous.reply.card.draftId === reply.card.taskChat.previous)
          previous.reply = {text:'已更新任务草稿。'}
        this.setData({composing:true})
      }
      this.records = this.records.slice(-39).concat({q:question,model:model && !reply.local,reply,status:'ok'})
      this.setData({...this.latest(),pending:'',partial:'',busy:false,
        conversationId:ephemeral ? 0 : reply.conversationId || conversationId,
        unsaved:this.data.unsaved || (!ephemeral && !reply.conversationId),
        quota:reply.usage || this.data.quota})
    } catch (err) {
      if (!this.current() || ticket !== this.ticket) return
      // A retry is always explicit, including after a timeout. Preserve the original mode.
      const option = modes.find(item => item.key === mode)
      this.setData({pending:'',partial:'',input:attachment || queryOnly ? originalInput : question,mode,hint:option.hint})
      this.handleError(err,'error')
    } finally {
      if (ticket === this.ticket) this.task = null
    }
  },
}))
