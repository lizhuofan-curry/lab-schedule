module.exports = function markTab(page) {
  const bar = page.getTabBar && page.getTabBar()
  if (bar && page.route) bar.setData({current:page.route})
}
