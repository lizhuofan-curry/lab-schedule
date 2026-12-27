const title = 'HenuBCI · 课表与实验室协作'
const entry = '/pages/index/index?from=share'

// Never inherit a private page screenshot, title, task ID or member selection.
function onShareAppMessage() {
  return {title, path:entry, imageUrl:'/assets/share.jpg'}
}

// Moments keeps the current route. Replace its entire query and use a square icon.
function onShareTimeline() {
  return {title, query:'from=timeline', imageUrl:'/assets/logo.png'}
}

function singlePage() {
  const options = wx.getEnterOptionsSync ? wx.getEnterOptionsSync() :
    wx.getLaunchOptionsSync ? wx.getLaunchOptionsSync() : null
  return options && options.scene === 1154
}

module.exports = function withSharing(page) {
  const result = {
    ...page,
    onShareAppMessage,
    onShareTimeline,
    onLoad(options = {}) {
      const single = singlePage()
      if (single || options.from === 'timeline') {
        // In Moments, render only static public content. In the full app, enter
        // via the recipient's login flow, even for an attachment or editor URL.
        this.sharePreview = true
        this.setData({sharePreview:true})
        if (!single) wx.reLaunch({url:entry, fail:()=>this.setData({shareRetry:true})})
        return
      }
      if (wx.showShareMenu) wx.showShareMenu({menus:['shareAppMessage','shareTimeline']})
      if (page.onLoad) return page.onLoad.call(this,options)
    }
  }
  for (const name of ['onShow','onReady','onPullDownRefresh','onReachBottom','onHide','onUnload']) {
    if (!page[name]) continue
    result[name] = function (...args) {
      if (!this.sharePreview) return page[name].apply(this,args)
    }
  }
  return result
}
