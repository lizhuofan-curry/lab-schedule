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
    this.showChoices({title:adding?'选择参会成员':'切换成员', adding, options,
      count:adding?extra.length+1:1, searchable:options.length>8})
  },
  searchMembers(e){
    const {choice}=this.data
    if(!choice || !choice.searchable || this.user!==api.viewer())return
    this.filterChoices(e.detail.value.trim().toLowerCase())
  },
  filterChoices(q=''){
    const options=q?this.sheetOptions.filter(o=>o.label.toLowerCase().includes(q)):this.sheetOptions
    const count=1+this.sheetOptions.filter(o=>o.selected).length
    this.setData({choice:{...this.data.choice,options,q,count}})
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
    if (choice.adding) {
      if (!option.selected && choice.count>=100) return wx.showToast({title:'最多选择100人',icon:'none'})
      this.sheetOptions=this.sheetOptions.map(o=>o.i===option.i?{...o,selected:!o.selected}:o)
      return this.filterChoices(choice.q)
    }
    this.closeChoices()
    if (!option.selected) return this.choose({detail:{value:option.i}})
  },
  applyChoices(){
    const {choice,extra,busy}=this.data
    if(!choice || !choice.adding || busy || this.hidden || this.user!==api.viewer())return
    const selected=this.sheetOptions.filter(o=>o.selected).map(o=>o.i)
    this.closeChoices()
    if(selected.length!==extra.length || selected.some(i=>!extra.includes(i)))return this.applyExtra(selected)
  },
  preventScroll() {}
}
