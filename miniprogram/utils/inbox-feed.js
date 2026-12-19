const api = require('./api')
// Keep one short-lived first page per login, never in device storage.
// Login objects are discarded by api.clear().
function firstPage(owner, force = false) {
  const old = owner.inboxFeed
  if (old && (old.pending || (!force && Date.now() < old.until))) return old.request
  const entry = {pending:true}
  owner.inboxFeed=entry
  entry.request = api.inbox().then(({messages,unread,nextCursor})=>{
    entry.pending = false
    entry.until = Date.now() + 5000
    return {messages,unread,nextCursor}
  }).catch(error=>{
    if (owner.inboxFeed === entry) delete owner.inboxFeed
    throw error
  })
  return entry.request
}
module.exports = {firstPage, invalidate(owner){delete owner.inboxFeed}}
