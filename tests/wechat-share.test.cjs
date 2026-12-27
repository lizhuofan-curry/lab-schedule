const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const api = require('../miniprogram/utils/api')
const app = require('../miniprogram/app.json')
const root = path.join(__dirname, '../miniprogram')

function page(route) {
  let spec
  global.Page = value => { spec = value }
  const file = require.resolve(path.join(root, route))
  delete require.cache[file]
  require(file)
  spec.setData = patch => Object.assign(spec.data,patch)
  return spec
}

const card = {
  title: 'HenuBCI · 课表与实验室协作',
  path: '/pages/index/index?from=share',
  imageUrl: '/assets/share.jpg',
}

test('所有路由的微信原生转发与朋友圈都有独立回调，覆盖私有参数与截图', () => {
  global.wx = {}
  for (const route of app.pages) {
    const p = page(route)
    Object.assign(p, {route, options:{id:'123',round:'456'}, password:'private'})
    p.data.name = 'private member'
    const res = p.onShareAppMessage({from:'menu',webViewUrl:'private'})
    assert.deepEqual(res,card,route)
    res.title = 'changed'
    assert.deepEqual(p.onShareAppMessage({from:'menu'}),card,route)
    assert.deepEqual(p.onShareTimeline(),{
      title:card.title,query:'from=timeline',imageUrl:'/assets/logo.png'
    },route)
  }
})

test('转发入口、两种封面均在包内，我的页面使用原生菜单', () => {
  assert.ok(app.pages.includes(card.path.split('?')[0].slice(1)))
  const cover = fs.readFileSync(path.join(root,card.imageUrl))
  assert.equal(cover.readUInt16BE(0),0xffd8)
  const icon = fs.readFileSync(path.join(root,'assets/logo.png'))
  assert.equal(icon.readUInt32BE(16),icon.readUInt32BE(20))
  const view = fs.readFileSync(path.join(root,'pages/me/index.wxml'),'utf8')
  assert.doesNotMatch(view,/open-type="share"/)
  const menus = []
  global.wx = {showShareMenu:options=>menus.push(options.menus)}
  page('pages/me/index').onLoad()
  assert.deepEqual(menus,[['shareAppMessage','shareTimeline']])
})

test('所有页面从朋友圈单页预览进入时不发请求、不跳转、不读取成员或触发写操作', t => {
  t.mock.method(api,'viewer',()=>assert.fail('unexpected private data access'))
  global.wx = {getEnterOptionsSync:()=>({scene:1154})}
  for (const route of app.pages) {
    const p = page(route)
    p.onLoad({from:'timeline',task:'1',round:'2'})
    assert.equal(p.data.sharePreview,true,route)
    for (const name of ['onShow','onReady','onPullDownRefresh','onReachBottom','onHide','onUnload']) {
      if (p[name]) p[name]()
    }
  }
})

test('从朋友圈进入完整小程序时统一返回安全入口，不执行私有页面初始化', () => {
  const urls = []
  global.wx = {getEnterOptionsSync:()=>({scene:1155}), reLaunch:({url})=>urls.push(url)}
  for (const route of app.pages) {
    const p = page(route)
    p.onLoad({from:'timeline',id:'3'})
    if (p.onShow) p.onShow()
  }
  assert.deepEqual(urls,app.pages.map(()=>card.path))
})

test('冷启动打开分享卡片时保留登录选择，忽略夹带的任务参数', t => {
  t.mock.method(api,'viewer',()=>null)
  global.wx = {}
  const p = page('pages/index/index')
  p.onLoad({from:'share',task:'1',round:'2'})
  assert.equal(p.target, undefined)
})

test('热启动分享只打开接收者课表，成员与游客各自保留原权限', t => {
  const transitions = []
  global.wx = {reLaunch:({url})=>transitions.push(url)}
  let viewer
  t.mock.method(api,'viewer',()=>viewer)
  for (const guest of [true,false]) {
    viewer = Object.freeze({guest,planner:{}})
    const p = page('pages/index/index')
    p.onLoad({from:'share',task:'1',round:'2'})
    assert.equal(p.target,undefined)
  }
  assert.deepEqual(transitions,['/pages/schedule/index','/pages/schedule/index'])
})

test('正常订阅消息仍能定位任务轮次', t => {
  const viewer = {guest:false,planner:{}}
  t.mock.method(api,'viewer',()=>viewer)
  const transitions = []
  global.wx = {reLaunch:({url})=>transitions.push(url)}
  page('pages/index/index').onLoad({task:'3',round:'5'})
  assert.equal(viewer.pendingTask,'/pages/tasks/detail?id=3&roundId=5')
  assert.deepEqual(transitions,['/pages/tasks/list'])
})
