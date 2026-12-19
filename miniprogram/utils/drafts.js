// The warning belongs to the current page. No draft content goes into device storage.
module.exports=function protect(page,dirty=true){
  if(page.unloaded || page.gone || !!page.warnOnLeave===dirty)return
  const method=dirty?'enableAlertBeforeUnload':'disableAlertBeforeUnload'
  if(typeof wx[method]!=='function')return
  page.warnOnLeave=dirty
  try{
    wx[method]({message:'还有未保存的内容，离开后将丢失。确定离开？',
      fail(){if(page.warnOnLeave===dirty)page.warnOnLeave=!dirty}})
  }catch(_){page.warnOnLeave=!dirty}
}
