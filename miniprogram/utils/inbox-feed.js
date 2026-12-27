const api = require('./api')
// Validate a whole page before changing either visible rows or the retry cursor.
function page(result,before,existing,grouped=false,search=false){
  if(!result || !Array.isArray(result.messages) ||
     (!search && (!Number.isSafeInteger(result.unread) || result.unread<0)))
    throw Error('消息格式异常')
  const next=result.nextCursor
  if(next!=null && (!Number.isSafeInteger(next) || next<=0 || (before!=null && next>=before) ||
    next!==result.messages[result.messages.length-1]?.id))
    throw Error('消息页码异常')
  const key=row=>grouped?row.taskId:row.id
  const known=new Set(existing.map(key))
  const messages=[]
  for(const row of result.messages){
    if(!row || !Number.isSafeInteger(row.id) || row.id<=0 || !Number.isSafeInteger(key(row)) || key(row)<=0)
      throw Error('消息标识异常')
    if(known.has(key(row)))continue
    known.add(key(row))
    messages.push(row)
  }
  return {messages,nextCursor:next??null,unread:result.unread}
}
// Keep one short-lived first page per login, never in device storage.
// Login objects are discarded by api.clear().
function firstPage(owner, force = false) {
  const old = owner.inboxFeed
  if (old && (old.pending || (!force && Date.now() < old.until))) return old.request
  const entry = {pending:true}
  owner.inboxFeed=entry
  entry.request = api.inbox().then(result=>{
    const first=page(result,null,[])
    entry.pending = false
    entry.until = Date.now() + 5000
    return first
  }).catch(error=>{
    if (owner.inboxFeed === entry) delete owner.inboxFeed
    throw error
  })
  return entry.request
}
module.exports = {firstPage, page, invalidate(owner){delete owner.inboxFeed}}
