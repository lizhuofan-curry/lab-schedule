// Keep indices tied to the page's current member list. Build options only on tap.
const api = require('./api')
module.exports = {
  showChoices(choice) {
    // The custom tab bar lives above the page, independent of page z-index.
    const bar = this.getTabBar && this.getTabBar()
    if (bar) bar.setData({sheetOpen:!!choice})
    this.sheetOptions=choice && choice.options
    this.setData({choice})
  },
  openMembers(e) {
    const {names, member, busy, extra} = this.data
    if (busy || !names.length || !this.user || this.user !== api.viewer()) return
    const adding = e.currentTarget.dataset.mode === 'extra'
    const options = names.map((label, i) => ({
      label, i, selected: adding ? extra.includes(i) : i === member
    })).filter(o => !adding || o.i !== member)
    if (!options.length) return wx.showToast({title:'暂无其他成员',icon:'none'})
    this.showChoices({title:adding?'添加或移除成员':'选择成员', adding, options, searchable:options.length>8})
  },
  searchMembers(e){
    const {choice}=this.data
    if(!choice || !choice.searchable || this.user!==api.viewer())return
    const q=e.detail.value.trim().toLowerCase()
    const options=q?this.sheetOptions.filter(o=>o.label.toLowerCase().includes(q)):this.sheetOptions
    this.setData({choice:{...choice,options}})
  },
  closeChoices() {
    if (this.data.choice) this.showChoices(null)
  },
  chooseOption(e) {
    const {choice, busy} = this.data
    if (!choice || busy || this.user !== api.viewer()) return
    const {index,memberIndex}=e.currentTarget.dataset
    const option=choice.options[Number(index)]
    if(memberIndex!=null && option?.i!==Number(memberIndex))return
    if (!option) return
    this.closeChoices()
    if (choice.adding) return this.toggleExtra(option.i)
    if (!option.selected) return this.choose({detail:{value:option.i}})
  },
  preventScroll() {}
}
