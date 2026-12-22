import {islandShape} from '../shared/hud-options.mjs';
import {draggedIsland,islandState} from './island.mjs';
import {notificationCenter} from './notifications.mjs';
import {DesktopNavigation} from './navigation.mjs';
import {IslandMotion} from './island-motion.mjs';
import {app,BrowserWindow,Menu,Tray,dialog,ipcMain,screen,nativeImage,nativeTheme,session,Notification,shell,powerMonitor} from 'electron';
import {picoAppId,registerUpdateShortcut,updateAlerts} from './update-alerts.mjs';
import {dirname,join,resolve} from 'node:path';
import {readFileSync,existsSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Studio} from './studio.mjs';
import {syncReviewPainting} from './device-review.mjs';
import {scrub} from './config.mjs';
import {addMaterials,fileFilters} from './materials.mjs';
import {FinderInbox,nativeWindow,macMenu,dockMenu,dockState} from './mac-desktop.mjs';
import {installHandoff} from './install-handoff.mjs';

const base=fileURLToPath(new URL('..',import.meta.url));
const mac=process.platform==='darwin';
const rt=resolve(base,mac?'../rt':'../../rt'),template=join(base,'template');
const html=join(base,'ui','index.html'),preload=join(base,'main/preload.cjs');
const asset=name=>join(base,'assets',name);
const normalHome=join(mac?app.getPath('appData'):process.env.LOCALAPPDATA||app.getPath('appData'),'Pico','user');
const home=app.commandLine.getSwitchValue('user-data-dir')||normalHome;
const customHome=resolve(home).toLowerCase()!==resolve(normalHome).toLowerCase();
function isTestInstall(){
  try{return /^isolated=yes\r?$/mi.test(readFileSync(join(dirname(process.execPath),'.pico.ini'),'utf8'));}
  catch{return false;}
}
mkdirSync(home,{recursive:true});
// Detached utilities inherit the current directory. Keeping it outside app
// avoids a Windows sharing violation on the next upgrade, including after exit.
if(process.platform==='win32')process.chdir(home);
const installGate=installHandoff();
app.setPath('userData',home);
if(!mac)app.setAppUserModelId(picoAppId);
app.setName('Pico');
if(installGate.active()||!app.requestSingleInstanceLock()){app.exit(0);}
app.on('will-quit',()=>installGate.close());
let main,mini,tray,studio,closing=false,ready=false,quitting=false,expanded=false,anchor=null,drag=null,projectRows=1,sessionRows;
const finder=mac?new FinderInbox():null;
let inboxIssue='',dockKey='',choosing=false;
function acceptFiles(files){
  if(closing||studio?.installing)return;
  try{finder.enqueue(files);}
  catch(e){inboxIssue=e.message;}
  if(ready){
    showMain();
    studio.notify();
    if(inboxIssue){
      void dialog.showMessageBox(main,{type:'info',message:inboxIssue,buttons:['知道了']});
      inboxIssue='';
    }
  }
}
if(mac)app.on('open-file',(e,file)=>{e.preventDefault();acceptFiles([file]);});
function nativeRoute(route){
  if(!closing&&!studio?.installing)showMain({...route,native:true});
}
async function chooseFiles(){
  if(!ready||!studio.config||choosing||closing||studio.installing)return;
  choosing=true;
  const config=studio.config;
  try{
    showMain();
    const result=await dialog.showOpenDialog(main,{title:'添加需求文档',properties:['openFile','multiSelections'],filters:fileFilters});
    if(!result.canceled&&result.filePaths.length&&config===studio.config)acceptFiles(result.filePaths);
  }finally{choosing=false;}
}
function macDock(state){
  if(!mac||!app.dock||closing)return;
  const status=dockState(state),key=JSON.stringify(status);
  if(key===dockKey)return;
  app.dock.setMenu(Menu.buildFromTemplate(dockMenu(status,nativeRoute,chooseFiles)));
  app.dock.setBadge(status.badge);dockKey=key;
}
const isolated=process.env.QAH_NO_FOCUS==='1'&&customHome;
const navigation=new DesktopNavigation({
  read:()=>!closing&&ready&&studio.snapshot(),
  reveal:()=>showMain(),
  send:route=>send(main,'navigate',route)
});
// Constructing even one native toast can re-register a disposable test
// executable as the Start Menu shortcut and COM server for every instance.
const silentProfile=isTestInstall()||customHome&&(isolated||process.env.QAH_TEST_PROFILE==='1');
const alerts=silentProfile?{isSupported:()=>false}:Notification;
const center=notificationCenter({Notification:alerts,icon:asset('tray.png'),
  open:tag=>navigation.activate(tag),flash:()=>{if(!silentProfile)main?.flashFrame(true);}});
const flight=new IslandMotion({BrowserWindow,ipcMain,preload:join(base,'main/motion-preload.cjs')});
let lastRect,miniFrame,reducedMotion=false;
const canFly=()=>!closing&&studio?.config?.overlay&&studio.config.motion!==false&&
  !reducedMotion&&mini&&!mini.isDestroyed()&&mini.isVisible()&&!drag;
function prepareMotion(){
  if(!canFly()||flight.current)return;
  try{void flight.warm();}catch{flight.destroy();}
}
const geomPath=join(home,'windows.json');
let geom={};try{geom=JSON.parse(readFileSync(geomPath,'utf8'));}catch{}
const isRect=x=>x&&['x','y','width','height'].every(k=>Number.isFinite(x[k]));
function saveGeometry(){
  if(main&&!main.isDestroyed()&&!main.isMaximized()&&!main.isMinimized()&&(!mac||!main.isFullScreen()))geom.main=main.getBounds();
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
  const shape=islandShape(studio.config,wide,projectRows,sessionRows);
  const a=isRect(anchor||geom.mini)?anchor||geom.mini:null;
  const area=isRect(a)?screen.getDisplayMatching(a).workArea:screen.getPrimaryDisplay().workArea;
  const width=Math.min(shape.width,area.width),height=Math.min(shape.height,Math.max(1,area.height-12));
  const left=placement==='left'?22:placement==='right'?area.width-width-22:Math.round((area.width-width)/2);
  const x=clamp(a?Math.round(a.x+(a.width-width)/2):area.x+left,area.x,area.x+area.width-width);
  const bottom=!!a&&a.y+a.height/2>area.y+area.height/2;
  const y=clamp(a?bottom?a.y+a.height-height:a.y:area.y+12,area.y,area.y+area.height-height);
  return {bounds:{x:isolated?-12000:x,y:isolated?-12100:y,width,height},bottom};
}
function placeIsland(rect){
  mini.setBounds(rect,false);
  // Windows can use the previous monitor's scale for the first move across
  // displays. Reapply the same layout once, ignoring rounding at both edges.
  const actual=mini.getBounds();
  if(Math.abs(actual.width-rect.width)>2||Math.abs(actual.height-rect.height)>2)
    mini.setBounds(rect,false);
  miniFrame=rect;
}
function setWide(wide) {
  if(!mini||mini.isDestroyed()||drag)return;
  expanded=wide;
  const result=miniBounds(wide);
  if(!wide)anchor=result.bounds;
  placeIsland(result.bounds);
  send(mini,'wide',{wide,bottom:result.bottom});
}
function dragIsland(phase){
  if(phase==='start'){
    if(!drag&&miniFrame&&anchor)drag={origin:screen.getCursorScreenPoint(),frame:miniFrame,anchor};
    return;
  }
  if(!drag||!['move','end','cancel'].includes(phase))return;
  if(phase==='cancel'&&!drag.last){drag=null;return;}
  const drop=phase!=='move';
  const cursor=phase==='cancel'?drag.last:screen.getCursorScreenPoint();
  drag.last=cursor;
  const area=drop&&!isolated?screen.getDisplayNearestPoint(cursor).workArea:null;
  const next=draggedIsland(drag,cursor,area);
  anchor=next.anchor;
  if(next.frame.x!==miniFrame.x||next.frame.y!==miniFrame.y)placeIsland(next.frame);
  // Keep the open panel (or the collapsed capsule) exactly as it was.
  // Save only the capsule's anchor, never the height of an expanded panel.
  if(drop){drag=null;saveGeometry();}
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
    show:false,...(mac?nativeWindow:{frame:false,autoHideMenuBar:true}),icon:asset(mac?'tray.png':'icon.ico'),title:'Pico',webPreferences});
  restrict(main);
  islandReady=false;requested=false;
  main.webContents.setWindowOpenHandler(permitIsland);
  main.webContents.on('did-create-window',linkIsland);
  main.webContents.on('did-start-loading',()=>navigation.loading());
  // DBT_DEVNODES_CHANGED fires even when the mobile debugging driver is not installed yet.
  if(process.platform==='win32')main.hookWindowMessage(0x0219,()=>studio?.rescan(true));
  main.on('close',event=>{
    if(!closing) {
      flight.cancel();
      event.preventDefault();saveGeometry();
      if(studio?.config?.minimizeTray&&tray)main.hide();else void requestQuit();
    }
  });
  main.on('maximize',()=>send(main,'max',true));
  main.on('unmaximize',()=>send(main,'max',false));
  main.on('minimize',()=>{
    if(flight.current)return;
    lastRect=main.getBounds();
    if(canFly()){
      setWide(false);
      flight.run({main,source:lastRect,target:mini.getBounds(),out:false,apply:()=>{}});
    }
  });
  main.on('restore',()=>{if(flight.current&&!flight.current.out)flight.cancel();});
  main.on('closed',()=>{navigation.loading();flight.cancel();flight.destroy();});
  main.once('ready-to-show',()=>{if(!closing){if(isolated)main.showInactive();else main.show();}});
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
  miniFrame=anchor=r.bounds;expanded=false;
  return {action:'allow',overrideBrowserWindowOptions:{...anchor,title:'Pico HUD',show:false,
    backgroundColor:'#00000000',transparent:true,hasShadow:false,frame:false,fullscreenable:false,
    focusable:false,skipTaskbar:true,resizable:false,maximizable:false,minimizable:false,
    autoHideMenuBar:true,alwaysOnTop:studio.config.hud.topmost,webPreferences:{...webPreferences,backgroundThrottling:false}}};
}
function linkIsland(w,{url}){
  requested=false;
  if(url!==islandURL||!studio?.config?.overlay||closing||mini&&!mini.isDestroyed()){w.destroy();return;}
  mini=w;restrict(w);
  if(mac)mini.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});
  w.on('closed',()=>{if(w===mini){mini=null;miniFrame=null;drag=null;expanded=false;flight.destroy();}});
  w.once('ready-to-show',()=>{
    if(mini!==w||w.isDestroyed()||closing)return;
    styleIsland();w.showInactive();
    prepareMotion();
  });
}
function styleIsland(){
  const h=studio.config.hud;
  mini.setAlwaysOnTop(h.topmost,h.topmost?'floating':'normal');
  mini.setOpacity(h.opacity/100);
  setWide(expanded);
}
function minimizeToIsland(){
  if(!main||main.isDestroyed()||main.isMinimized()||closing)return;
  if(flight.current?.out)flight.cancel();
  lastRect=main.getBounds();
  if(!canFly())return main.minimize();
  setWide(false);
  flight.run({main,source:lastRect,target:mini.getBounds(),out:false,apply:()=>main.minimize()});
}
function showMain(route,fromIsland=false){
  if(closing)return;
  if(route)navigation.queue(route);
  if(!ready)return;
  if(!main||main.isDestroyed())createMain();
  const restoring=main.isMinimized()||!main.isVisible();
  if(flight.current?.out===false)flight.cancel();
  setWide(false);
  const reveal=()=>{
    if(main.isMinimized())main.restore();
    if(isolated)main.showInactive();
    else {main.show();main.focus();main.flashFrame(false);}
  };
  if(fromIsland&&restoring&&canFly()){
    const source=main.isMinimized()&&lastRect?lastRect:main.getBounds();
    return flight.run({main,source,target:mini.getBounds(),out:true,apply:reveal});
  }
  if(!flight.current){flight.forget();reveal();}
}
function toggleMini(show){
  if(!studio?.config)return showMain();
  studio.preference({overlay:show??!studio.config.overlay}).catch(()=>{});
}
function applyDisplay() {
  const c=studio?.config;
  nativeTheme.themeSource=c?.appearance||'dark';
  if(c?.motion===false||!c?.overlay)flight.destroy();
  if(placement&&placement!==c?.hud?.placement){anchor=null;delete geom.mini;expanded=false;}
  placement=c?.hud?.placement;
  if(c?.overlay&&ready&&!closing){
    if(!mini||mini.isDestroyed())createMini();else styleIsland();
  }else if(mini&&!mini.isDestroyed()){saveGeometry();mini.destroy();}
  if(!tray)return;
  const open=route=>()=>mac?nativeRoute({page:route}):showMain({page:route});
  if(mac){
    Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu({open:nativeRoute,choose:chooseFiles,
      configured:!!c,overlay:!!c?.overlay,close:()=>main?.close(),quit:()=>void requestQuit(),minimize:minimizeToIsland,
      full:()=>{showMain();main.setFullScreen(!main.isFullScreen());},toggle:()=>toggleMini()})));
    macDock(studio.snapshot());
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'打开 Pico',click:open('overview')},{label:'新建提测',click:open('intake'),enabled:!!c},
    {label:'任务中心',click:open('tasks'),enabled:!!c},{type:'separator'},
    {label:'Pico HUD 灵动岛',type:'checkbox',checked:!!c?.overlay,enabled:!!c,click:()=>toggleMini()},
    {label:'重置灵动岛位置',enabled:!!c?.overlay,click:()=>{anchor=null;delete geom.mini;setWide(false);saveGeometry();}},
    {label:'打开 Pico HUD',click:open('agents'),enabled:!!c},
    {label:'偏好设置',click:open('settings')},{type:'separator'},{label:'退出 Pico',click:()=>void requestQuit()},
  ]));
}
function emit(state){
  if(!ready||closing)return;
  if(mac)macDock(state);
  if(tray)tray.setToolTip('Pico · '+state.devices.filter(x=>x.online).length+' 台在线 · '+state.tasks.filter(t=>t.status==='running').length+' 个任务执行中');
  const island=islandState(state);
  if(projectRows!==island.projects.length||sessionRows!==island.sessions.length){
    projectRows=island.projects.length;
    sessionRows=island.sessions.length;
    if(expanded)setWide(true);
  }
  if(main&&!main.isDestroyed())syncReviewPainting(main.webContents,state.jobs);
  send(main,'state',state);send(mini,'state',island);
  navigation.flush(state);
  center.update(state,island,!!main?.isFocused(),!main?.isVisible()||main.isMinimized());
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
  closing=true;flight.cancel();flight.destroy();saveGeometry();
  await Promise.race([studio?.close(),new Promise(r=>setTimeout(r,6200))]);
  tray?.destroy();app.quit();
}
app.on('before-quit',event=>{if(!closing&&ready){event.preventDefault();void requestQuit();}});
app.on('second-instance',()=>{if(ready&&!closing&&!studio.installing&&!installGate.active())showMain();});
app.on('activate',()=>{if(ready)showMain();});
app.on('window-all-closed',()=>{if(closing)app.quit();});
function windowAction(from,op,payload) {
  if(from===mini) {
    if(op==='show'&&['overview','tasks','devices','system','agents'].includes(payload?.page)){
      const {page,id,job,tab,hudSession}=payload;
      return showMain({page,id:typeof id==='string'?id:undefined,job:job===true,tab,hudSession},true);
    }
    if(op==='activate'){
      if(!flight.current&&main&&!main.isMinimized()&&main.isVisible()&&studio.config.hud.expand==='click')return setWide(!expanded);
      return showMain(undefined,true);
    }
    if(op==='expand')return setWide(!!payload);
    if(op==='drag')return dragIsland(payload);
    if(op==='hide')toggleMini(false);
    return;
  }
  if(op==='island-ready'){islandReady=true;requested=false;applyDisplay();}
  if(op==='island-failed')requested=false;
  if(op==='navigation-ready')navigation.connected();
  if(op==='navigated')navigation.acknowledged(payload);
  if(op==='motion-warm')prepareMotion();
  if(op==='motion-reduced'){
    reducedMotion=payload===true;
    if(reducedMotion)flight.destroy();
  }
  if(op==='toggle-island'&&!flight.current&&mini?.isVisible()&&studio.config?.overlay)return setWide(!expanded);
  if(op==='minimize')minimizeToIsland();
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
  if(!mac)Menu.setApplicationMenu(null);
  center.connect();
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  if(process.platform==='win32'&&!silentProfile&&!customHome){
    registerUpdateShortcut(shell,join(app.getPath('appData'),'Microsoft','Windows','Start Menu','Programs'),process.execPath);
  }
  const onRelease=await updateAlerts({home,Notification:alerts,icon:asset('tray.png'),open:()=>center.activate('pico-update')});
  studio=new Studio({home,rt,template,emit,onRelease,win:()=>main,settings:applyDisplay,exitToInstall:restart=>{
    closing=true;flight.cancel();flight.destroy();saveGeometry();tray?.destroy();
    void Promise.race([studio.close(),new Promise(r=>setTimeout(r,6200))]).finally(()=>restart?restart():app.quit());
  }});
  studio.finder=finder;
  ipcMain.handle('qa:materials',async(e,items)=>{
    if(owner(e)!==main||!studio?.config||studio.saving||studio.moving||studio.installing)throw Error('请等待工作区准备好后再添加材料。');
    return addMaterials(studio.attachments,items);
  });
  ipcMain.handle('qa:request',async(e,name,payload)=>{
    try {
      const w=owner(e);
      if(w===mini){
        if(name!=='get')throw Error('灵动岛只读取概览。');
        const island=islandState(studio.snapshot());
        projectRows=island.projects.length;
        sessionRows=island.sessions.length;
        return {ok:true,value:island};
      }
      return {ok:true,value:await studio.action(name,payload)};
    }catch(err){return {ok:false,error:scrub(err.message,studio.config).slice(0,580)};}
  });
  ipcMain.on('qa:window',(e,op,data)=>{try{windowAction(owner(e),op,data);}catch{}});
  await studio.init();
  const trayIcon=nativeImage.createFromPath(asset('tray.png'));
  tray=new Tray(mac?trayIcon.resize({width:18,height:18}):trayIcon);
  tray.setToolTip('Pico');if(!mac)tray.on('click',()=>showMain());
  ready=true;createMain();applyDisplay();
  if(inboxIssue){void dialog.showMessageBox(main,{type:'info',message:inboxIssue,buttons:['知道了']});inboxIssue='';}
  installGate.start(ack=>studio.drainForInstall(ack));
  powerMonitor.on('resume',()=>{if(!closing)studio.updates.checkDue();});
  powerMonitor.on('lock-screen',()=>flight.destroy());
  powerMonitor.on('suspend',()=>flight.destroy());
  screen.on('display-removed',()=>{setWide(false);if(main&&!main.isDestroyed())main.setBounds(bounds());});
  screen.on('display-metrics-changed',()=>setWide(false));
}).catch(e=>{dialog.showErrorBox('无法启动 Pico',e.message);closing=true;app.quit();});
