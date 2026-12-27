const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync,readdirSync} = require('node:fs')
const {join} = require('node:path')

const root = join(__dirname,'../miniprogram')
const text = file => readFileSync(join(root,file),'utf8')
const app = JSON.parse(text('app.json'))

test('暖色主题沿用网站调色板，原生标题栏、底栏和自定义底栏颜色一致',()=>{
  const palette = text('../web/src/app/styles/palette.css')
  const warm = [...palette.matchAll(/html\[data-theme="warm"\][^{]*\{([^}]+)\}/g)].map(m=>m[1]).join('\n')
  const colors = css => Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/g)].map(m=>[m[1],m[2]]))
  const source = colors(warm), mini = colors(text('app.wxss'))
  for(const key of ['paper','panel','ink','ink-soft','line','accent','accent-text','ok-text']){
    assert.ok(source[key],key)
    assert.equal(mini[key],source[key],key)
  }
  assert.equal(app.window.backgroundColor,mini.paper)
  assert.equal(app.window.navigationBarBackgroundColor,mini.panel)
  assert.equal(app.tabBar.selectedColor,mini['accent-text'])
  assert.equal(app.tabBar.color,mini['ink-soft'])
  assert.equal(app.tabBar.backgroundColor,mini.panel)
  const tabs = text('custom-tab-bar/index.wxss')
  for (const color of [app.tabBar.selectedColor,app.tabBar.color,app.tabBar.backgroundColor,mini['accent-soft']]){
    assert.ok(tabs.includes(color),color)
  }
})

test('所有页面使用的本地图标都随包提供，含选中态和动态问题图标',()=>{
  const files = readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.wxml'))
  const icons = new Set(['assets/logo.png'])
  for (const file of files){
    for(const [,src] of text(file).matchAll(/src="\/(assets\/[\w/-]+\.png)"/g))icons.add(src)
  }
  for (const tab of app.tabBar.list) {
    icons.add(tab.iconPath)
    icons.add(tab.selectedIconPath)
  }
  let assistant
  global.Page = page => { assistant = page.data }
  try { require('../miniprogram/pages/assistant/index') }
  finally { delete global.Page }
  for (const item of [...assistant.prompts, ...assistant.shortcuts, ...assistant.toolGroups.flatMap(group=>group.items)]) {
    icons.add('assets/ui/'+item.icon+'.png')
  }
  for (const key of ['private','temporary','database','inbox','course','task','due','review'])icons.add('assets/ui/'+key+'.png')
  for(const path of icons) {
    const png = readFileSync(join(root,path))
    assert.equal(png.readUInt32BE(0),0x89504e47,path)
    assert.equal(png.readUInt32BE(16),png.readUInt32BE(20),path)
    assert.ok(png.length < 40*1024,path)
  }
})
