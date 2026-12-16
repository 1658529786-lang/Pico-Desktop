import {islandShape} from '../shared/hud-options.mjs';
import {islandState,islandNotice} from './island.mjs';
import {app,BrowserWindow,Menu,Tray,dialog,ipcMain,screen,nativeImage,nativeTheme,session,Notification,shell,powerMonitor} from 'electron';
import {picoAppId,registerUpdateShortcut,updateAlerts} from './update-alerts.mjs';
import {dirname,join,resolve} from 'node:path';
import {readFileSync,existsSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Studio} from './studio.mjs';
import {scrub} from './config.mjs';
import {addMaterials} from './materials.mjs';
import {installHandoff} from './install-handoff.mjs';

const base=fileURLToPath(new URL('..',import.meta.url));
const rt=resolve(base,'../../rt'),template=join(base,'template');
const html=join(base,'ui','index.html'),preload=join(base,'main/preload.cjs');
const asset=name=>join(base,'assets',name);
const home=app.commandLine.getSwitchValue('user-data-dir') || join(process.env.LOCALAPPDATA||app.getPath('appData'),'Pico','user');
mkdirSync(home,{recursive:true});
// Detached utilities inherit the current directory. Keeping it outside app
// avoids a Windows sharing violation on the next upgrade, including after exit.
if(process.platform==='win32')process.chdir(home);
const installGate=installHandoff();
app.setPath('userData',home);
app.setAppUserModelId(picoAppId);
app.setName('Pico');
if(installGate.active()||!app.requestSingleInstanceLock()){app.exit(0);}
app.on('will-quit',()=>installGate.close());
let main,mini,tray,studio,closing=false,ready=false,quitting=false,expanded=false,anchor=null,drag=null;
const geomPath=join(home,'windows.json');
let geom={};try{geom=JSON.parse(readFileSync(geomPath,'utf8'));}catch{}
const isRect=x=>x&&['x','y','width','height'].every(k=>Number.isFinite(x[k]));
function saveGeometry(){
  if(main&&!main.isDestroyed()&&!main.isMaximized()&&!main.isMinimized())geom.main=main.getBounds();
  if(anchor)geom.mini=anchor;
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
  const {width,height}=islandShape(studio.config,wide);
  const a=isRect(anchor||geom.mini)?anchor||geom.mini:null;
  const area=isRect(a)?screen.getDisplayMatching(a).workArea:screen.getPrimaryDisplay().workArea;
  const left=placement==='left'?22:placement==='right'?area.width-width-22:Math.round((area.width-width)/2);
  const x=clamp(a?Math.round(a.x+(a.width-width)/2):area.x+left,area.x,area.x+area.width-width);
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
  window.webContents.on('will-navigate',(e,url)=>{
    // On window.open, the first navigation happens after did-create-window.
    // Permit this one same-origin document only, never a redirect.
    if(window===mini&&url===islandURL&&['','about:blank'].includes(window.webContents.getURL()))return;
    e.preventDefault();
  });
  window.webContents.on('will-attach-webview',e=>e.preventDefault());
}
const webPreferences={preload,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false};
function send(window,channel,data){if(window&&!window.isDestroyed()&&!window.webContents.isDestroyed())window.webContents.send('qa:'+channel,data);}
function createMain(){
  const r=bounds();
  main=new BrowserWindow({...r,minWidth:Math.min(940,r.width),minHeight:Math.min(640,r.height),backgroundColor:'#171719',
    show:false,frame:false,autoHideMenuBar:true,icon:asset('icon.ico'),title:'Pico',webPreferences});
  restrict(main);
  islandReady=false;requested=false;
  main.webContents.setWindowOpenHandler(permitIsland);
  main.webContents.on('did-create-window',linkIsland);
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
  main.once('ready-to-show',()=>{if(!closing){if(process.env.QAH_NO_FOCUS==='1'&&app.commandLine.hasSwitch('user-data-dir'))main.showInactive();else main.show();}});
  main.webContents.on('render-process-gone',(_e,info)=>{if(!closing&&info.reason!=='clean-exit')main.reload();});
  void main.loadFile(html);
}
// An opener-related, same-origin view shares the workbench renderer. Only
// this exact child can be created and only after a main-process request.
const islandURL=pathToFileURL(html).href+'#mini';
let islandReady=false,requested=false,placement;
function createMini(){
  if(!islandReady||requested||!main||main.isDestroyed())return;
  requested=true;send(main,'island',null);
}
function permitIsland({url,frameName}){
  if(url!==islandURL||frameName!=='pico-hud'||!requested||closing||!studio?.config?.overlay||
      mini&&!mini.isDestroyed()||main.webContents.getURL()!==pathToFileURL(html).href)return {action:'deny'};
  const r=miniBounds();
  anchor=r.bounds;expanded=false;
  return {action:'allow',overrideBrowserWindowOptions:{...anchor,title:'Pico HUD',show:false,
    backgroundColor:'#00000000',transparent:true,hasShadow:false,frame:false,fullscreenable:false,
    focusable:false,skipTaskbar:true,resizable:false,maximizable:false,minimizable:false,
    autoHideMenuBar:true,alwaysOnTop:studio.config.hud.topmost,webPreferences:{...webPreferences,backgroundThrottling:false}}};
}
function linkIsland(w,{url}){
  requested=false;
  if(url!==islandURL||!studio?.config?.overlay||closing||mini&&!mini.isDestroyed()){w.destroy();return;}
  mini=w;restrict(w);
  w.on('closed',()=>{if(w===mini){mini=null;drag=null;expanded=false;}});
  w.once('ready-to-show',()=>{
    if(mini!==w||w.isDestroyed()||closing)return;
    styleIsland();w.showInactive();
  });
}
function styleIsland(){
  const h=studio.config.hud;
  mini.setAlwaysOnTop(h.topmost,h.topmost?'floating':'normal');
  mini.setOpacity(h.opacity/100);
  setWide(expanded);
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
  if(placement&&placement!==c?.hud?.placement){anchor=null;delete geom.mini;expanded=false;}
  placement=c?.hud?.placement;
  if(c?.overlay&&ready&&!closing){
    if(!mini||mini.isDestroyed())createMini();else styleIsland();
  }else if(mini&&!mini.isDestroyed()){saveGeometry();mini.destroy();}
  if(!tray)return;
  const open=route=>()=>showMain({page:route});
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'打开 Pico',click:open('overview')},{label:'新建提测',click:open('intake'),enabled:!!c},
    {label:'任务中心',click:open('tasks'),enabled:!!c},{type:'separator'},
    {label:'Pico HUD 灵动岛',type:'checkbox',checked:!!c?.overlay,enabled:!!c,click:()=>toggleMini()},
    {label:'重置灵动岛位置',enabled:!!c?.overlay,click:()=>{anchor=null;delete geom.mini;setWide(false);saveGeometry();}},
    {label:'打开 Pico HUD',click:open('agents'),enabled:!!c},
    {label:'偏好设置',click:open('settings')},{type:'separator'},{label:'退出 Pico',click:()=>void requestQuit()},
  ]));
}
let notice,noticeKey,deviceRequest,previousIsland;
function inform({title,body,route}){
  if(!Notification.isSupported()){main?.flashFrame(true);return;}
  notice=new Notification({title,body,silent:true,icon:asset('tray.png')});
  notice.on('click',()=>showMain(route));notice.show();
}
function emit(state){
  if(!ready||closing)return;
  if(tray)tray.setToolTip('Pico · '+state.devices.filter(x=>x.online).length+' 台在线 · '+state.tasks.filter(t=>t.status==='running').length+' 个任务执行中');
  const review=state.jobs?.find(j=>j.review)?.review;
  if(review&&review.token!==deviceRequest){
    deviceRequest=review.token;
    if(state.config?.hud?.needsInput!==false&&!main?.isFocused())
      inform({title:'Pico · 等待确认',body:'提测准备已完成，请确认测试设备。',route:{page:'tasks'}});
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
  const island=islandState(state);
  const alert=islandNotice(previousIsland,island);previousIsland=island;
  if(alert&&!main?.isFocused())inform(alert);
  send(main,'state',state);send(mini,'state',island);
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
app.on('second-instance',()=>{if(ready&&!closing&&!studio.installing&&!installGate.active())showMain();});
app.on('activate',()=>{if(ready)showMain();});
app.on('window-all-closed',()=>{if(closing)app.quit();});
function windowAction(from,op,payload) {
  if(from===mini) {
    if(op==='show'&&['overview','tasks','devices','system','agents'].includes(payload?.page))return showMain(payload);
    if(op==='expand')return setWide(!!payload);
    if(op==='drag') {
      if(payload==='start')drag={p:screen.getCursorScreenPoint(),anchor:{...anchor},r:mini.getBounds()};
      else if(drag&&payload==='move'){
        const p=screen.getCursorScreenPoint(),dx=p.x-drag.p.x,dy=p.y-drag.p.y;
        anchor={...drag.anchor,x:drag.anchor.x+dx,y:drag.anchor.y+dy};
        mini.setPosition(drag.r.x+dx,drag.r.y+dy,false);
      }else if(payload==='cancel')drag=null;
      else if(payload==='end'){drag=null;setWide(false);saveGeometry();}
    }
    if(op==='hide')toggleMini(false);
    return;
  }
  if(op==='island-ready'){islandReady=true;requested=false;applyDisplay();}
  if(op==='island-failed')requested=false;
  if(op==='minimize')main.minimize();
  if(op==='maximize')main.isMaximized()?main.unmaximize():main.maximize();
  if(op==='close')main.close();
  if(op==='quit')void requestQuit();
  if(op==='reset'){anchor=null;delete geom.mini;setWide(false);saveGeometry();}
}
function owner(e){
  const w=BrowserWindow.fromWebContents(e.sender);
  if(!w||![main,mini].includes(w)||e.senderFrame!==e.sender.mainFrame||e.senderFrame.url!==(w===mini?islandURL:pathToFileURL(html).href))throw new Error('无效的窗口请求。');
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
      if(w===mini){
        if(name!=='get')throw Error('灵动岛只读取概览。');
        return {ok:true,value:islandState(studio.snapshot())};
      }
      return {ok:true,value:await studio.action(name,payload)};
    }catch(err){return {ok:false,error:scrub(err.message,studio.config).slice(0,580)};}
  });
  ipcMain.on('qa:window',(e,op,data)=>{try{windowAction(owner(e),op,data);}catch{}});
  await studio.init();
  tray=new Tray(nativeImage.createFromPath(asset('tray.png')));
  tray.setToolTip('Pico');tray.on('click',()=>showMain());
  ready=true;createMain();applyDisplay();
  installGate.start(ack=>studio.drainForInstall(ack));
  powerMonitor.on('resume',()=>{if(!closing)studio.updates.checkDue();});
  screen.on('display-removed',()=>{setWide(false);if(main&&!main.isDestroyed())main.setBounds(bounds());});
  screen.on('display-metrics-changed',()=>setWide(false));
}).catch(e=>{dialog.showErrorBox('无法启动 Pico',e.message);closing=true;app.quit();});
