import {app,BrowserWindow,Menu,Tray,dialog,ipcMain,screen,nativeImage,nativeTheme,session,Notification,shell,powerMonitor} from 'electron';
import {picoAppId,registerUpdateShortcut,updateAlerts} from './update-alerts.mjs';
import {dirname,join,resolve} from 'node:path';
import {readFileSync,existsSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Studio} from './studio.mjs';
import {scrub} from './config.mjs';
import {addMaterials} from './materials.mjs';

const base=fileURLToPath(new URL('..',import.meta.url));
const rt=resolve(base,'../../rt'),template=join(base,'template');
const html=join(base,'ui','index.html'),preload=join(base,'main/preload.cjs');
const asset=name=>join(base,'assets',name);
const home=app.commandLine.getSwitchValue('user-data-dir') || join(process.env.LOCALAPPDATA||app.getPath('appData'),'Pico','user');
mkdirSync(home,{recursive:true});
app.setPath('userData',home);
app.setAppUserModelId(picoAppId);
app.setName('Pico');
if(!app.requestSingleInstanceLock()){app.exit(0);}
let main,mini,hudPanel,tray,studio,closing=false,ready=false,quitting=false,expanded=false,anchor=null,drag=null;
const geomPath=join(home,'windows.json');
let geom={};try{geom=JSON.parse(readFileSync(geomPath,'utf8'));}catch{}
const isRect=x=>x&&['x','y','width','height'].every(k=>Number.isFinite(x[k]));
function saveGeometry(){
  if(main&&!main.isDestroyed()&&!main.isMaximized()&&!main.isMinimized())geom.main=main.getBounds();
  if(anchor)geom.mini=anchor;
  if(hudPanel&&!hudPanel.isDestroyed()&&!hudPanel.isMinimized())geom.hud=hudPanel.getBounds();
  try{writeFileSync(geomPath,JSON.stringify(geom));}catch{}
}
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function bounds(){
  const def=screen.getPrimaryDisplay().workArea;
  const r=isRect(geom.main)?geom.main:{width:1190,height:794};
  const a=isRect(r)?screen.getDisplayMatching(r).workArea:def;
  const width=clamp(r.width,Math.min(a.width,940),a.width);
  const height=clamp(r.height,Math.min(a.height,640),a.height);
  return {width,height,x:clamp(r.x??Math.round(a.x+(a.width-width)/2),a.x,a.x+a.width-width),
    y:clamp(r.y??Math.round(a.y+(a.height-height)/2),a.y,a.y+a.height-height)};
}
function miniBounds(wide=false){
  const small=studio.config?.compact==='small';
  const width=wide?386:small?242:346, height=wide?388:small?43:50;
  const a=anchor||geom.mini;
  const area=isRect(a)?screen.getDisplayMatching(a).workArea:screen.getPrimaryDisplay().workArea;
  const x=clamp(a?Math.round(a.x+(a.width-width)/2):area.x+area.width-width-22,area.x,area.x+area.width-width);
  const bottom=(a?.y||0)>area.y+area.height/2;
  const y=clamp(a?bottom?a.y+a.height-height:a.y:area.y+12,area.y,area.y+area.height-height);
  return {bounds:{x,y,width,height},bottom};
}
function setWide(wide) {
  if(!mini||mini.isDestroyed()||drag)return;
  expanded=wide;
  const result=miniBounds(wide);
  if(!wide)anchor=result.bounds;
  mini.setBounds(result.bounds,false);
  send(mini,'wide',{wide,bottom:result.bottom});
}
function restrict(window) {
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',e=>e.preventDefault());
  window.webContents.on('will-attach-webview',e=>e.preventDefault());
}
const webPreferences={preload,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false};
function send(window,channel,data){if(window&&!window.isDestroyed()&&!window.webContents.isDestroyed())window.webContents.send('qa:'+channel,data);}
function createMain(){
  const r=bounds();
  main=new BrowserWindow({...r,minWidth:Math.min(940,r.width),minHeight:Math.min(640,r.height),backgroundColor:'#171719',
    show:false,frame:false,autoHideMenuBar:true,icon:asset('icon.ico'),title:'Pico',webPreferences});
  restrict(main);
  // DBT_DEVNODES_CHANGED fires even when the mobile debugging driver is not installed yet.
  if(process.platform==='win32')main.hookWindowMessage(0x0219,()=>studio?.rescan(true));
  main.on('close',event=>{
    if(!closing) {
      event.preventDefault();saveGeometry();
      if(studio?.config?.minimizeTray&&tray)main.hide();else void requestQuit();
    }
  });
  main.on('maximize',()=>send(main,'max',true));
  main.on('unmaximize',()=>send(main,'max',false));
  main.once('ready-to-show',()=>{if(!closing)main.show();});
  main.webContents.on('render-process-gone',(_e,info)=>{if(!closing&&info.reason!=='clean-exit')main.reload();});
  void main.loadFile(html);
}
function createMini(){
  const r=miniBounds();
  anchor=r.bounds;expanded=false;
  mini=new BrowserWindow({...anchor,show:false,frame:false,transparent:true,backgroundColor:'#00000000',hasShadow:false,
    alwaysOnTop:true,skipTaskbar:true,resizable:false,maximizable:false,minimizable:false,fullscreenable:false,
    focusable:false,autoHideMenuBar:true,title:'Pico · 进度',webPreferences:{...webPreferences,backgroundThrottling:false}});
  mini.setAlwaysOnTop(true,'floating');
  restrict(mini);
  mini.on('closed',()=>{mini=null;drag=null;});
  mini.once('ready-to-show',()=>{if(mini&&!closing){mini.showInactive();send(mini,'wide',{wide:false,bottom:r.bottom});}});
  void mini.loadFile(html,{hash:'mini'});
}
// The detachable HUD needs only public session summaries and styling.
function hudState(s){
  const {agent,config}=s;
  return {agent,config:{appearance:config?.appearance,motion:config?.motion,agentHud:!!config?.agentHud},pinned:geom.hudPinned!==false};
}
function hudBounds(){
  const old=isRect(geom.hud)?geom.hud:null;
  const area=(old?screen.getDisplayMatching(old):screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
  const width=clamp(old?.width||384,Math.min(348,area.width),Math.min(620,area.width));
  const height=clamp(old?.height||500,Math.min(290,area.height),Math.min(880,area.height));
  return {width,height,x:clamp(old?.x??(area.x+area.width-width-20),area.x,area.x+area.width-width),
    y:clamp(old?.y??(area.y+72),area.y,area.y+area.height-height)};
}
function openHud(){
  if(!studio?.config||closing)return;
  if(hudPanel&&!hudPanel.isDestroyed()){
    if(hudPanel.isMinimized())hudPanel.restore();
    hudPanel.show();hudPanel.focus();return;
  }
  const r=hudBounds();
  const panel=hudPanel=new BrowserWindow({...r,frame:false,show:false,title:'Pico HUD',icon:asset('tray.png'),
    backgroundColor:nativeTheme.shouldUseDarkColors?'#1c1c1f':'#f6f7f9',alwaysOnTop:geom.hudPinned!==false,
    minWidth:Math.min(348,r.width),minHeight:Math.min(290,r.height),maxWidth:620,maxHeight:880,
    autoHideMenuBar:true,maximizable:false,fullscreenable:false,webPreferences});
  restrict(panel);
  panel.on('page-title-updated',e=>e.preventDefault());
  panel.on('close',saveGeometry);
  panel.once('closed',()=>{if(hudPanel===panel)hudPanel=null;});
  panel.once('ready-to-show',()=>{if(!closing&&!panel.isDestroyed())panel.show();});
  void panel.loadFile(html,{hash:'hud'});
}
function showMain(route){
  if(!main||main.isDestroyed())createMain();
  if(main.isMinimized())main.restore();
  main.show();main.focus();
  if(route)send(main,'navigate',route);
  setWide(false);
}
function toggleMini(show){
  if(!studio?.config)return showMain();
  studio.preference({overlay:show??!studio.config.overlay}).catch(()=>{});
}
function applyDisplay() {
  const c=studio?.config;
  nativeTheme.themeSource=c?.appearance||'dark';
  if(c?.overlay&&ready&&!closing){
    if(!mini||mini.isDestroyed())createMini();else setWide(expanded);
  }else if(mini&&!mini.isDestroyed()){saveGeometry();mini.destroy();}
  if(!tray)return;
  const open=route=>()=>showMain({page:route});
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'打开 Pico',click:open('overview')},{label:'新建提测',click:open('intake'),enabled:!!c},
    {label:'任务中心',click:open('tasks'),enabled:!!c},{type:'separator'},
    {label:'桌面进度',type:'checkbox',checked:!!c?.overlay,enabled:!!c,click:()=>toggleMini()},
    {label:'重置悬浮位置',enabled:!!c?.overlay,click:()=>{anchor=null;delete geom.mini;setWide(false);saveGeometry();}},
    {label:'打开 Pico HUD',click:openHud,enabled:!!c},
    {label:'偏好设置',click:open('settings')},{type:'separator'},{label:'退出 Pico',click:()=>void requestQuit()},
  ]));
}
let notice,noticeKey,deviceRequest;
function emit(state){
  if(!ready||closing)return;
  if(tray)tray.setToolTip('Pico · '+state.devices.filter(x=>x.online).length+' 台在线 · '+state.tasks.filter(t=>t.status==='running').length+' 个任务执行中');
  const review=state.jobs?.find(j=>j.review)?.review;
  if(review&&review.token!==deviceRequest){
    deviceRequest=review.token;
    if(!main?.isVisible()||main.isMinimized())showMain();
    else if(!main.isFocused())main.flashFrame(true);
  }
  if(!review&&state.advisory&&state.advisory.key!==noticeKey){
    noticeKey=state.advisory.key;
    if((!main?.isVisible()||main.isMinimized())&&Notification.isSupported()){
      const id=state.advisory.id;
      notice=new Notification({title:'Pico · 运行条件提醒',body:'新任务的设备或工具尚未就绪，可继续其他步骤。点击查看详情。',silent:true,icon:asset('tray.png')});
      notice.on('click',()=>showMain({page:'tasks',id}));
      notice.show();
    }
  }
  send(main,'state',state);send(mini,'state',state);if(hudPanel)send(hudPanel,'state',hudState(state));
}
async function requestQuit() {
  if(quitting||closing||studio?.installing)return;
  quitting=true;
  const pending=studio?.jobs?.active||[],services=pending.filter(j=>j.daemon);
  if(studio?.moving||pending.length>services.length||studio?.team?.publishing||studio?.hardware?.work.size) {
    showMain();
    await dialog.showMessageBox(main,{type:'info',title:'Pico',message:'还有执行操作进行中',detail:'结束后即可退出。可先最小化或隐藏到系统托盘。',buttons:['知道了']});
    quitting=false;return;
  }
  if(services.length && (await dialog.showMessageBox(main,{type:'question',title:'Pico',message:'停止工作台启动的服务并退出？',
    detail:services.map(s=>s.label).join('、')+' 会停止，其他应用保持运行。',buttons:['停止并退出','取消'],defaultId:1,cancelId:1})).response!==0){quitting=false;return;}
  for(const s of services)studio.jobs.stop(s.id);
  if(services.length) {
    for(let i=0;i<100&&studio.jobs.active.length;i++)await new Promise(r=>setTimeout(r,100));
    if(studio.jobs.active.length){quitting=false;showMain();return;}
  }
  closing=true;saveGeometry();
  await Promise.race([studio?.close(),new Promise(r=>setTimeout(r,1800))]);
  tray?.destroy();app.quit();
}
app.on('before-quit',event=>{if(!closing&&ready){event.preventDefault();void requestQuit();}});
app.on('second-instance',()=>{if(ready)showMain();});
app.on('activate',()=>{if(ready)showMain();});
app.on('window-all-closed',()=>{if(closing)app.quit();});
function windowAction(from,op,payload) {
  if(from===hudPanel){
    if(op==='close')from.close();
    if(op==='minimize')from.minimize();
    if(op==='pin'){
      geom.hudPinned=!from.isAlwaysOnTop();from.setAlwaysOnTop(geom.hudPinned);
      saveGeometry();send(from,'state',hudState(studio.snapshot()));
    }
    if(op==='show'){
      if(payload==='config')return showMain({page:'settings',tab:'agent'});
      const id=studio.data.agent.sessions.find(s=>s.id===payload?.id)?.id;
      showMain({page:'agents',tab:['stats','quota'].includes(payload)?payload:'sessions',hudSession:id});
    }
    return;
  }
  if(from===mini) {
    if(op==='show')return showMain(payload);
    if(op==='expand')return setWide(!!payload);
    if(op==='drag') {
      if(payload==='start')drag={p:screen.getCursorScreenPoint(),anchor:{...anchor},r:mini.getBounds()};
      else if(drag&&payload==='move'){
        const p=screen.getCursorScreenPoint(),dx=p.x-drag.p.x,dy=p.y-drag.p.y;
        anchor={...drag.anchor,x:drag.anchor.x+dx,y:drag.anchor.y+dy};
        mini.setPosition(drag.r.x+dx,drag.r.y+dy,false);
      }else if(payload==='end'){drag=null;setWide(false);saveGeometry();}
    }
    if(op==='hide')toggleMini(false);
    return;
  }
  if(op==='hud')openHud();
  if(op==='minimize')main.minimize();
  if(op==='maximize')main.isMaximized()?main.unmaximize():main.maximize();
  if(op==='close')main.close();
  if(op==='quit')void requestQuit();
  if(op==='reset'){anchor=null;delete geom.mini;setWide(false);saveGeometry();}
}
function owner(e){
  const w=BrowserWindow.fromWebContents(e.sender);
  if(!w||![main,mini,hudPanel].includes(w)||e.senderFrame!==e.sender.mainFrame||e.senderFrame.url.split('#')[0]!==pathToFileURL(html).href)throw new Error('无效的窗口请求。');
  return w;
}
app.whenReady().then(async()=>{
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  if(process.platform==='win32'&&!app.commandLine.hasSwitch('user-data-dir')){
    registerUpdateShortcut(shell,join(app.getPath('appData'),'Microsoft','Windows','Start Menu','Programs'),process.execPath);
  }
  const onRelease=await updateAlerts({home,Notification,icon:asset('tray.png'),open:()=>{
    if(ready&&!closing)showMain({page:'settings',tab:'updates'});
  }});
  studio=new Studio({home,rt,template,emit,onRelease,win:()=>main,settings:applyDisplay,exitToInstall:()=>{
    closing=true;saveGeometry();tray?.destroy();
    void Promise.race([studio.close(),new Promise(r=>setTimeout(r,2400))]).finally(()=>app.quit());
  }});
  ipcMain.handle('qa:materials',async(e,items)=>{
    if(owner(e)!==main||!studio?.config||studio.saving||studio.moving||studio.installing)throw Error('请等待工作区准备好后再添加材料。');
    return addMaterials(studio.attachments,items);
  });
  ipcMain.handle('qa:request',async(e,name,payload)=>{
    try {
      const w=owner(e);
      if(w===hudPanel){
        if(name!=='get')throw Error('悬浮面板只读取状态。');
        return {ok:true,value:hudState(studio.snapshot())};
      }
      if(w===mini&&!['get','agent.stats'].includes(name))throw Error('缩略视图只读取状态。');
      return {ok:true,value:await studio.action(name,payload)};
    }catch(err){return {ok:false,error:scrub(err.message,studio.config).slice(0,580)};}
  });
  ipcMain.on('qa:window',(e,op,data)=>{try{windowAction(owner(e),op,data);}catch{}});
  await studio.init();
  tray=new Tray(nativeImage.createFromPath(asset('tray.png')));
  tray.setToolTip('Pico');tray.on('click',()=>showMain());
  ready=true;createMain();applyDisplay();
  powerMonitor.on('resume',()=>{if(!closing)studio.updates.checkDue();});
  screen.on('display-removed',()=>{setWide(false);if(hudPanel&&!hudPanel.isDestroyed())hudPanel.setBounds(hudBounds());if(main&&!main.isDestroyed())main.setBounds(bounds());});
  screen.on('display-metrics-changed',()=>setWide(false));
}).catch(e=>{dialog.showErrorBox('无法启动 Pico',e.message);closing=true;app.quit();});
