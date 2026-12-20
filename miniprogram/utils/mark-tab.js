const api=require('./api')
module.exports = function markTab(page) {
  const bar = page.getTabBar && page.getTabBar()
  if (bar && page.route && (!bar.data || bar.data.current!==page.route)) bar.setData({current:page.route})
  const owner = api.viewer()
  function show() {
    if (page.unloaded || page.gone || owner !== api.viewer()) return
    const unread=owner && !owner.guest && owner.unread || 0
    if (bar && (!bar.data || bar.data.unread!==unread)) bar.setData({unread})
    if (page.route === 'pages/me/index' && page.data?.unread!==unread) page.setData({unread})
  }
  show()
  if (!owner || owner.guest) return
  // Share a pending badge lookup across quick tab switches. The inbox can reuse the same first page.
  if (!owner.badgeRequest && Date.now() - (owner.checkedAt || 0) >= 15000 && Date.now()>=(owner.badgeRetryAt||0)) {
    const stamp=owner.badgeEpoch||0
    owner.badgeRequest=require('./inbox-feed').firstPage(owner).then(result=>{
      if(owner===api.viewer() && stamp===(owner.badgeEpoch||0)){
        owner.unread=result.unread
        owner.checkedAt=Date.now()
        owner.badgeRetryAt=0
      }
    }).catch(()=>{
      if(owner===api.viewer() && stamp===(owner.badgeEpoch||0))owner.badgeRetryAt=Date.now()+3000
    }).then(()=>{owner.badgeRequest=null})
  }
  if(owner.badgeRequest) owner.badgeRequest.then(show)
}
