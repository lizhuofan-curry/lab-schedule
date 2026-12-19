const api=require('./api')
module.exports = function markTab(page) {
  const bar = page.getTabBar && page.getTabBar()
  if (bar && page.route) bar.setData({current:page.route})
  const owner = api.viewer()
  function show() {
    if (owner !== api.viewer()) return
    const unread=owner && !owner.guest && owner.unread || 0
    if (bar) bar.setData({unread})
    if (page.route === 'pages/me/index') page.setData({unread})
  }
  show()
  if (!owner || owner.guest) return
  // Share a pending badge lookup across quick tab switches. The inbox can reuse the same first page.
  if (!owner.badgeRequest && Date.now() - (owner.checkedAt || 0) >= 60000) {
    const stamp = owner.checkedAt = Date.now()
    owner.badgeRequest=require('./inbox-feed').firstPage(owner).then(result=>{
      if (owner === api.viewer() && stamp === owner.checkedAt) owner.unread=result.unread
    }).catch(()=>{}).then(()=>{owner.badgeRequest=null})
  }
  if(owner.badgeRequest) owner.badgeRequest.then(show)
}
