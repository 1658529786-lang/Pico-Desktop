import {app,autoUpdater,BrowserWindow,dialog,clipboard,shell} from 'electron';
import {installMacAndroid} from './mac-android.mjs';
import {eligibleMac,stageMac} from './mac-updates.mjs';
import {desktopService} from './upstream.mjs';
import {checkEnvironment} from './environment-check.mjs';
import {openSubmittedDocument} from './document-window.mjs';
import {hasDesktopDocument} from '../shared/prd-links.mjs';
import {linkFor as threadUrl} from './agents.mjs';
import {existsSync,readFileSync} from 'node:fs';
import {join,relative,resolve,dirname,basename,extname} from 'node:path';
import {realpath,readFile,lstat,readdir,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {defaults,isId,spec,iosPort} from '../shared/schema.mjs';
import {atomic,loadConfig,backupSettings,rebaseOptions,saveConfig,saveDisplay,normalize,scrub,provision,validateProject,inside,publicConfig,executionEnv,runtimePaths} from './config.mjs';
import {ProcessMonitor,detect,reviewToolStatus,mask,listening} from './system.mjs';
import {DeviceScans} from './device-scans.mjs';
import {ProjectReader,prioritize} from './tasks.mjs';
import {personalTask} from './case-resume.mjs';
import {TaskShelf,working} from './task-shelf.mjs';
import {prepareMini} from './mini-setup.mjs';
import {Jobs,services} from './jobs.mjs';
import {AgentHud} from './agents.mjs';
import {Hardware,validateWda} from './hardware.mjs';
import {readiness,readLocks,reviewNeeds,reviewRows,verifyAssignedPhone} from './readiness.mjs';
import {Updates} from './updates.mjs';
import {updateConflict,updateWork,prepareForUpdate} from './update-preparation.mjs';
import {installUponExit} from './install-update.mjs';
import {releasePage} from './release.mjs';
import {personal} from './config.mjs';
import {TeamLibrary} from './team.mjs';
import {syncRecoveryNotes} from './recovery-sync.mjs';
import {syncProject,projectInUse,workflowNotice} from './team-project.mjs';
import {projectPrompt,toolPrompt} from './project-assistant.mjs';
import {teamUrl} from './note-policy.mjs';
import {checkProject,owners} from './project-check.mjs';
import {readLocation,chooseLocation,projectAt,storeLocation,openLocation} from './storage.mjs';
import {previewMaterial} from './mac-desktop.mjs';
import {macBundlePath} from './macos.mjs';
import {addMaterials,selection,fileFilters} from './materials.mjs';
import {readRun} from './qa-run.mjs';
import {inspectKnowledge} from './knowledge-status.mjs';
import {taskConversations,recoverableDispatch} from './codex-chats.mjs';
import {desktopProgress} from './desktop-web.mjs';
import {integration,rebuildManaged,openCodex,reviewPrompt,viaAgentHud,queueCodex} from './codex.mjs';
import {projects,branches,syncRepo,localProjects,inspectRepo,reposRoot,repoPath,knownProjects,ccBrief,verifyHead} from './gitlab.mjs';

const external={team:teamUrl,releases:releasePage,codex:process.platform==='darwin'?'https://developers.openai.com/codex/app/':'https://developers.openai.com/codex/app/windows/',mcp:'https://developers.openai.com/codex/mcp/',
  sdkTerms:'https://developer.android.com/studio/terms',androidMac:'https://developer.android.com/tools/releases/platform-tools',
  apple:'https://apps.microsoft.com/detail/9np83lwlpz9k',android:'https://developer.android.com/studio/run/oem-usb?hl=zh-cn',
  ios:'https://support.apple.com/zh-cn/108643',wda:'https://appium.github.io/appium-xcuitest-driver/latest/getting-started/provisioning-profile/',
  agent:'https://github.com/jazzenchen/agent-hud-open/tree/v0.6.6',gitlab:'https://git.tgnsz.com/-/user_settings/personal_access_tokens',
  frontend:'https://git.tgnsz.com/hospital-web',backend:'https://git.tgnsz.com/healthhospital',
  wechat:'https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html'};
const safeOpen = async (root,rel='.',folder=true) => {
  const path=await realpath(join(root,rel)).catch(()=>null);
  if(!path||!inside(await realpath(root),path))throw new Error('未找到对应的项目目录或文件。');
  if(folder&&!(await lstat(path)).isDirectory())throw new Error('目标不是目录。');
  if(!folder&&!['.md','.txt'].includes(extname(path).toLowerCase()))throw new Error('仅能打开说明和报告。');
  const error=await shell.openPath(path);
  if(error)throw new Error('无法打开，建议在文件夹中查看。');
};
const emptyData=()=>({tasks:[],runs:[],service:[],issues:[],devices:[],deviceIssues:[],processes:[],jobs:[],checkedAt:0,
  agent:{online:false,sessions:[],providers:[],quotas:[],billing:[],accounts:[]},ports:[],scanning:true});
export class Studio {
  constructor({home,rt,template,emit,win,settings,exitToInstall,onRelease}) {
    Object.assign(this,{home,rt,template,emit,win,settings,exitToInstall});
    this.boot=home;
    this.upstream=desktopService(this);
    const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
    const {publicKey}=JSON.parse(readFileSync(new URL('../shared/update-key.json',import.meta.url),'utf8'));
    this.updateOptions={rt,version,publicKey,onRelease,change:()=>this.notify(),blocker:()=>this.updateBlocker()};
    this.bindHome({path:home,custom:false,project:projectAt(home)});
    this.data=emptyData();
    this.attachments=new Map();
    this.generation=0;this.repoNames=new Set(knownProjects);this.repoViews=new Map();
    this.pub=null;this.proc=new ProcessMonitor();this.tasksPending=null;this.timers=[];this.changed=[];this.deviceMap=new Map();
  }
  bindHome(state){
    this.storage=state;
    this.home=state.error?this.boot:state.path;
    this.bundled=projectAt(this.home);
    this.updates?.close();
    this.updates=new Updates({home:this.home,...this.updateOptions});
  }
  async checkStorage(){
    const saved=this.storage;
    if(!saved?.custom||!this.config)return;
    const actual=await readLocation(this.boot);
    if(saved!==this.storage)throw Error('数据目录正在切换，稍后再试。');
    if(actual.error||!actual.custom||actual.id!==saved.id||actual.path!==saved.path){
      this.data.storageError='数据盘不可用。请接回原磁盘。若盘符已更改，请在空闲时重启 Pico 并选择「定位原数据」。';
      throw Error(this.data.storageError);
    }
    this.data.storageError='';
  }
  async init() {
    this.bindHome(await readLocation(this.boot));
    if(this.storage.error){
      this.env=await detect(this.rt,{...defaults,workspace:this.bundled});
      return;
    }
    await this.updates.init();
    try {
      const c=await loadConfig(this.home);
      if(c) {
        if(c.mode==='bundled')this.changed=await provision(this.template,this.bundled);
        const workspace=await validateProject(c.mode==='bundled'?this.bundled:c.workspace);
        const {config,adjusted,missing}=rebaseOptions(c,workspace);
        if(adjusted.length){
          const backup=await backupSettings(this.home);
          await saveConfig(this.home,config);
          this.migration={adjusted,backup,missing};
        }else if(missing.length)this.migration={adjusted,missing};
        await this.use(config);
      }
    }catch(e){this.initError='原项目或个人设置无法打开，原文件已保留。请重新选择项目并使用本人的凭据。'+e.message;}
    if(!this.config){
      this.env=await detect(this.rt,{...defaults,workspace:this.bundled});
      void this.upstream.start().catch(()=>{});
    }
  }
  async save(input) {
    if(this.applyingProject)throw Error('正在同步团队项目，请稍后再保存。');
    if(this.saving||this.checking)throw new Error('正在保存或检查接入，请稍后再试。');
    this.saving=true;
    try{
      if(this.team?.publishing)throw new Error('请等知识库提交完成后再更换设置。');
      if(this.jobs?.active.length)throw new Error('请等本地执行结束并停止已启动的服务后再更换执行设置。');
      const c=normalize(input,this.config);
      if(input.storageKey){
        const plan=this.takeLocation(input.storageKey);
        if(this.config||plan.existing)throw Error('请在测试工作区中单独迁移数据。');
        if(c.mode==='existing')c.workspace=await validateProject(c.workspace);
        else c.workspace=plan.project;
        c.projectMcp=input.connectMcp===true;
        await storeLocation({boot:this.boot,state:this.storage,plan,initialize:async stage=>{
          if(c.mode==='bundled')await provision(this.template,projectAt(stage));
          await saveConfig(stage,c);
        }});
        this.bindHome(await readLocation(this.boot));
        if(this.storage.error)throw Error(this.storage.error);
        await this.updates.init();
        this.initError='';
        await this.use(c,c.projectMcp);
        return this.snapshot();
      }
      if(this.storage.error)throw Error(this.storage.error);
      if(c.mode==='bundled') {
        c.workspace=this.bundled;
        if(!this.config||this.config.mode!=='bundled')this.changed=await provision(this.template,c.workspace);
      } else this.changed=[];
      c.workspace=await validateProject(c.workspace);
      const switching=!this.config||c.workspace!==this.config.workspace||c.mode!==this.config.mode;
      c.projectMcp=switching?input.connectMcp===true:this.config.projectMcp;
      const backup=this.initError?await backupSettings(this.home):'';
      await saveConfig(this.home,c);
      this.initError='';
      this.migration=backup?{backup,adjusted:['个人设置'],missing:[]}:null;
      await this.use(c,switching&&c.projectMcp);
      this.notify();
      return this.snapshot();
    }finally{this.saving=false;}
  }
  async preference(change) {
    const only=['pinnedTask','overlay','appearance','motion','minimizeTray','compact','agentHud','hud'];
    if(!this.config||Object.keys(change).some(k=>!only.includes(k)))throw new Error('显示选项无效。');
    if(this.saving||this.checking)throw new Error('正在保存设置或检查接入。');
    this.saving=true;
    try {
      const prev=this.config.hud;
      const next=normalize({...this.config,...change},this.config);
      await saveDisplay(this.home,next,Object.keys(change));
      Object.assign(this.config,next);
      this.pub=publicConfig(next);
      if('agentHud' in change||prev.projectOnly!==next.hud.projectOnly||String(prev.hiddenSources)!==String(next.hud.hiddenSources)){
        this.data.agent=emptyData().agent;
        await this.resetHud();
      }
      this.settings();this.notify();return this.pub;
    }finally{this.saving=false;}
  }
  async use(c,connect=false) {
    this.updates.start();
    this.projectSync=null;
    this.generation++;const g=this.generation;
    this.clearTimers();this.hardware?.close();this.team?.close();await this.hud?.close();
    const same=this.config?.workspace===c.workspace;
    const config=personal(c,this.home);
    const env=await detect(this.rt,config);
    const link=await integration({config,rt:this.rt,home:this.home},connect?'enable':c.projectMcp===false?'check':'sync').catch(e=>({error:e.message}));
    // Publish the directory, credentials summary and MCP status as one change.
    // During disk inspection the old state still describes the previous project.
    await this.upstream.stop();
    this.config=config;this.pub=publicConfig(c);this.env=env;this.link=link;
    this.data=emptyData();
    this.repoViews.clear();this.repoNames=new Set(knownProjects);this.attachments.clear();this.hudPending=null;
    this.reader=new ProjectReader(c);
    this.shelf=await new TaskShelf(this.home,c).load();
    let meta;
    try{meta=JSON.parse(await readFile(join(c.workspace,'.pico-manifest.json'),'utf8'));}catch{}
    this.projectStatus={enabled:c.mode==='bundled'&&c.enabled.includes('gitlab')&&!!c.values.GITLAB_PAT,
      starter:!!meta?.publicStarter,revision:meta?.team?.revision||0,total:meta?.team?.total||0,busy:false,error:'',at:0,
      deferred:false,verified:false,conflicts:0,files:0,commit:meta?.team?.commit||''};
    this.team=new TeamLibrary({home:this.home,config:c,git:this.env.git,change:()=>{if(this.generation===g)this.notify();}});
    const team=this.team;
    this.hud=this.createHud();
    if(!same)this.jobs=new Jobs({rt:this.rt,config:c,change:done=>{
      this.notify();
      if(done?.type==='run'&&!this.installing&&!this.moving){void this.readTasks(true);return;}
      if(done)setTimeout(async()=>{
        if(this.installing||this.moving)return;
        if(['checkAndroid','checkIos','wda','tunnel','image'].includes(done.type)){
          await this.readDevices(true).catch(()=>{});this.notify();
        }
        if(['intake','codexTest','resume','plan'].includes(done.type)){
          const needs=done.confirmedDevices??this.data.tasks.find(t=>t.id===done.taskId)?.needs;
          if(needs?.length&&done.type==='codexTest')await this.readDevices(false,needs).catch(()=>{});
          if(done.taskId)this.sniffed.add(done.taskId);
        }
        await this.readTasks(true);
      },150);
    }});
    else this.jobs.config=c;
    this.alertSeen=new Map();this.sniffed=new Set();this.lastHint=null;this.firstScan=true;
    this.restoredWorkers=new Set();
    this.deviceMap.clear();
    this.deviceScans=new DeviceScans(c.enabled,(force,platforms)=>{
      if(g===this.generation&&!this.installing)return this.scanDevices(force,platforms);
    });
    this.hardware=new Hardware({home:this.home,rt:this.rt,config:c,change:()=>this.notify(),
      refresh:force=>{if(g===this.generation)this.rescan(force);}});
    if(team.enabled)await team.init().catch(e=>{team.error=scrub(e.message,c);});
    this.settings();this.notify();
    this.tasksPending=null;
    void this.upstream.start().catch(()=>{});
    const loop=(ms,fn)=>{
      const tick=async()=>{
        if(g!==this.generation)return;
        try{if(!this.installing){await this.checkStorage();if(g===this.generation&&!this.installing)await fn();}}catch(e){if(g===this.generation)this.data.monitorError=scrub(e.message,c);}
        if(g===this.generation){this.notify();const timer=setTimeout(()=>{this.timers=this.timers.filter(t=>t!==timer);void tick();},ms);this.timers.push(timer);}
      };
      void tick();
    };
    loop(c.refresh*1000,()=>this.readTasks());
    loop(4000,()=>this.readDevices());
    loop(Math.max(9000,c.refresh*1000),()=>this.readProcesses());
    loop(Math.max(8500,c.refresh*1000),()=>this.readHud());
    if(this.projectStatus.enabled)loop(15*60000,()=>this.pullProject());
    if(c.enabled.includes('gitlab')&&c.values.GITLAB_PAT)
      loop(5*60000,()=>syncRecoveryNotes({home:this.home,config:c,rt:this.rt,
        checkpoint:()=>{if(g!==this.generation)throw Error('PROJECT_CHANGED');}}));
    if(team.enabled){
      loop(15*60000,()=>this.syncTeam(true));
      loop(60000,async()=>{if(!team.busy){await team.reload();await team.scan();}});
    }
  }
  async pullProject(force=false){
    if(!this.projectStatus?.enabled)return;
    if(this.projectSync)return this.projectSync;
    const g=this.generation,config=this.config,status=this.projectStatus;
    // Only the new intake reading its own inbox can overlap a signed project
    // update. Never apply a revision over an executing or queued packet.
    const ready=()=>g===this.generation&&!this.installing&&!this.moving&&!this.editingTask&&
      !this.jobs?.active.some(job=>job.id!==this.preparingJob)&&
      !projectInUse(this.data,this.reader);
    const defer=()=>{
      Object.assign(status,{deferred:true,verified:false,retryAt:Date.now()+30000});
      return false;
    };
    if(!ready()){
      defer();this.notify();
      if(force)throw Error('任务、派单或设备正忙，空闲后将自动同步。');
      return;
    }
    Object.assign(status,{busy:true,error:'',deferred:false});this.notify();
    const run=async()=>{
      try{
        const result=await syncProject({home:this.home,config,git:this.env.git,publicKey:this.updateOptions.publicKey,
          version:this.updateOptions.version,force,guard:async()=>{
            // Startup can finish the download before the first task scan.
            // Read persisted queue and resource state again immediately before writing.
            if(this.reader)await this.readTasks(true);
            if(!ready()||this.saving||(await readLocks(config.workspace)).length||existsSync(join(config.workspace,'outputs/runs/ios.lock'))||
              !ready()||this.saving)return defer();
            this.applyingProject=true;
            return true;
          }});
        if(g!==this.generation)return;
        if(result.enabled){
          this.changed=[...result.changed,...result.missing];
          Object.assign(status,{revision:result.revision,total:result.total,starter:false,at:Date.now(),
            commit:result.commit,files:result.files,verified:result.verified,conflicts:this.changed.length});
          if(this.jobs&&result.applied){
            this.jobs.tools=[];
            status.catalogRevision=(status.catalogRevision||0)+1;
          }
          if(result.applied&&g===this.generation)this.env=await detect(this.rt,config);
          if(g===this.generation&&this.upstream.snapshot().executor==='needsDesktop')
            void this.upstream.start().catch(()=>{});
        }
      }catch(e){
        status.verified=false;
        status.error=scrub(e.message||'',config).replace(/https?:\/\/\S+/g,'GitLab').slice(0,170);
        if(!/^[\u4e00-\u9fff]|^GitLab /.test(status.error))status.error='同步未完成，请检查 GitLab 访问权限与网络。';
      }finally{
        this.applyingProject=false;status.busy=false;
        if(g===this.generation){this.projectSync=null;this.notify();}
      }
      return {...status};
    };
    this.projectSync=run();return this.projectSync;
  }
  async prepareWorkflow(config,jobId){
    if(config.mode==='bundled'&&this.projectStatus?.enabled){
      if(jobId)this.preparingJob=jobId;
      try{
        await Promise.all([this.pullProject(),this.team?.enabled?this.syncTeam(!jobId):null]);
      }finally{
        if(jobId&&this.preparingJob===jobId)this.preparingJob=undefined;
      }
    }
    if(config!==this.config||this.saving||this.moving||this.installing||this.editingTask)throw Error('项目正在切换，请稍后再试。');
    return workflowNotice(config,this.projectStatus,this.team?.snapshot());
  }
  async syncTeam(force=false){
    const team=this.team;
    if(!team?.enabled)return team?.snapshot();
    try{return await team.sync(force);}
    catch(e){team.error=scrub(e.message,team.config);this.notify();return team.snapshot();}
  }
  async beforeAnalysis(){
    if(!this.team?.enabled)return;
    let timer;
    try{
      await Promise.race([this.syncTeam(),new Promise(ok=>{timer=setTimeout(ok,2200);})]);
    }finally{clearTimeout(timer);}
  }
  clearTimers(){for(const t of this.timers)clearTimeout(t);this.timers=[];}
  async close(){++this.generation;const stopInterface=this.upstream.stop();this.updates.close();this.clearTimers();this.hardware?.close();this.team?.close();clearTimeout(this.plug);await Promise.allSettled([stopInterface,this.stopChecks(),this.hud?.close()]);}
  async stopChecks(){
    this.localCheck?.control.abort();
    await Promise.allSettled([this.localCheck?.pending]);
  }
  async diagnose(storageKey){
    const config=this.config||{...defaults,workspace:this.bundled};
    const home=storageKey&&!this.config?dirname(this.takeLocation(storageKey).path):this.home;
    const previous=this.localCheck;
    if(previous&&previous.home===home&&previous.config===this.config)return previous.pending;
    previous?.control.abort();
    const control=new AbortController();
    const pending=checkEnvironment({home,config,rt:this.rt,codex:this.env.codex,signal:control.signal});
    this.localCheck={control,pending,home,config:this.config};
    try{return await pending;}
    finally{if(this.localCheck?.control===control)this.localCheck=null;}
  }
  async readTasks(force=false) {
    if(!this.reader)return;
    if(this.tasksPending) {
      if(!force)return this.tasksPending;
      await this.tasksPending;
    }
    const reader=this.reader;
    const action=reader.read(force).then(result=>{
      if(reader!==this.reader)return;
      let intake=false;
      for(const task of result.tasks){
        const signature=task.needs.join(',')+'|'+task.dispatchCount+'|'+task.criterionCount;
        const previous=this.alertSeen.get(task.id);
        if(!this.firstScan&&!previous)intake=true;
        if(task.needs.length&&(
          (!this.firstScan&&previous!==signature)||
          (this.firstScan&&['running','waiting','queued'].includes(task.status))
        ))this.sniffed.add(task.id);
        this.alertSeen.set(task.id,signature);
      }
      if(intake&&!this.installing)void this.syncTeam();
      this.firstScan=false;
      Object.assign(this.data,result,{checkedAt:Date.now(),scanning:false,projectError:''});
      const s=this.projectStatus;
      if(s?.deferred&&!s.busy&&Date.now()>=s.retryAt&&!this.jobs?.active.length&&!projectInUse(this.data,reader)){
        s.retryAt=Date.now()+30000;
        void this.pullProject();
      }
      this.notify();
    }).catch(e=>{if(reader===this.reader){this.data.scanning=false;this.data.projectError='无法读取全部项目记录，保留最近结果。'+scrub(e.message,this.config);this.notify();}});
    this.tasksPending=action;
    await action;
    if(this.tasksPending===action)this.tasksPending=null;
    if(reader===this.reader&&!this.data.projectError)await this.restoreWorker(reader);
  }
  async restoreWorker(reader){
    const busy=()=>reader!==this.reader||this.installing||this.moving||this.saving||this.applyingProject||
      this.editingTask||this.jobs?.draining||this.jobs?.active.some(j=>j.critical)||this.data.storageError;
    if(this.restoring||!this.restoredWorkers||busy())return;
    this.restoring=true;
    try{
      for(const record of reader.tasks.values()){
        if(!record.resumeWatch||this.snapshot().trash.some(t=>t.id===record.id))continue;
        const key=await recoverableDispatch(this.config,record);
        if(!key||busy())continue;
        const phase=key.queued?'queued':record.dispatches.find(d=>d.chatId===key.chatId)?.state;
          const identity=key.batch?[record.id,...key.batch.map(b=>[b.dispatchId,b.attempt,b.chatId,
            record.dispatches.find(d=>d.chatId===b.chatId)?.state].join('/')).sort()].join('/'):
            [record.id,key.dispatchId,key.attempt,key.chatId,phase].join('/');
        if(this.restoredWorkers.has(identity))continue;
        this.restoredWorkers.add(identity);
        try{await this.job({type:'codexTest',taskId:record.id},key);}
        catch(e){this.restoredWorkers.delete(identity);this.data.monitorError=scrub(e.message,this.config);}
        break;
      }
    }finally{this.restoring=false;}
  }
  rescan(force=true){
    clearTimeout(this.plug);
    if(this.installing)return;
    const scans=this.deviceScans;
    scans?.invalidate();
    this.plug=setTimeout(()=>{
      if(scans===this.deviceScans)this.checkStorage().then(()=>this.readDevices(force)).then(()=>this.notify()).catch(()=>{});
    },450);
  }
  get devicesPending(){return this.deviceScans?.pending;}
  async readDevices(force=false,needs) {
    if(!this.hardware||this.installing)return;
    const scans=this.deviceScans,revision=scans.revision;
    await scans.request(force,needs);
    if(force&&needs===undefined&&(scans!==this.deviceScans||scans.revision!==revision))
      throw Error('检查期间设备连接已变化，请重新检测。');
  }
  async scanDevices(force,platforms) {
    const c=this.config,hardware=this.hardware;
    const d=await hardware.read(()=>this.jobs.active,force,platforms);
    if(!d||c!==this.config||hardware!==this.hardware)return;
    if(!platforms){
      const endpoints=[['提测服务',c.port],['回归 MCP',18766],['Appium MCP',4331],['iOS 检查器',iosPort(c)],['海南小程序',Number(c.enabled.includes('mini')&&c.values.MINIAPP_HN_WS_PORT||9423)],['银川小程序',Number(c.enabled.includes('mini')&&c.values.MINIAPP_WS_PORT||9437)],['南京小程序',Number(c.enabled.includes('mini')&&c.values.MINIAPP_NJ_WS_PORT||9451)]];
      const ports=await Promise.all(endpoints.map(async ([name,port])=>({name,port,listening:await listening(port)})));
      if(c!==this.config||hardware!==this.hardware)return;
      this.data.ports=ports;
    }
    this.deviceMap.clear();
    for(const [id,device] of hardware.raw)this.deviceMap.set(id,device.serial);
    this.data.devices=platforms?[...d.items,...this.data.devices.filter(row=>!platforms.includes(row.platform))]:d.items;
    if(d.repaired.some(item=>!this.data.repaired?.includes(item))){
      const next=await detect(this.rt,c);
      if(c!==this.config)return;
      this.env=next;
    }
    this.data.driver=d.driver;this.data.repaired=d.repaired;
    this.data.deviceIssues=platforms?[...d.issues,...this.data.deviceIssues.filter(row=>
      ['android','ios'].includes(row.platform)&&!platforms.includes(row.platform))]:d.issues;
    this.data.deviceTime=d.checkedAt;
    return d.checkedAt;
  }
  async readProcesses() {
    const p=await this.proc.read();
    this.data.processes=p.items;
    this.data.processTime=p.checkedAt;
    this.data.processError=p.error;
  }
  setHud(hud,s) {
    if(s.online){
      for(const item of s.sessions){
        const meta=hud.known.get(item.id);
        item.sameProject=!!meta?.cwd&&relative(resolve(meta.cwd),this.config.workspace)==='';
      }
    }
    this.data.agent=s;
  }
  async readHud() {
    if(!this.config?.agentHud||this.installing||!this.hud)return;
    if(this.hudPending)return this.hudPending;
    const hud=this.hud,g=this.generation;
    const request=this.hudPending=hud.snapshot().then(s=>{
      if(this.hud===hud&&this.generation===g&&!this.installing)this.setHud(hud,s);
    }).finally(()=>{if(this.hudPending===request)this.hudPending=null;});
    return request;
  }
  createHud(){
    return new AgentHud({sid:()=>this.proc.hostSid,context:()=>({
      config:this.config,home:this.home,tasks:this.data.tasks,jobs:this.jobs?.list()||[]
    })});
  }
  async resetHud(){
    const previous=this.hud;
    this.hud=this.createHud();this.hudPending=null;
    await previous?.close();
    await this.readHud();
  }
  async reconnectHud(){
    await this.resetHud();
    this.notify();return this.data.agent;
  }
  snapshot() {
    const data=this.data;
    const allJobs=this.jobs?.list()||[];
    const split=this.shelf?.split([...(this.shelf.drafts||[]),...data.tasks],allJobs)||{tasks:data.tasks,trash:[]};
    const removed=new Set(split.trash.map(t=>t.id));
    const jobs=allJobs.filter(j=>!removed.has(j.taskId)).map(j=>{
      if(!j.review||j.review.kind==='wechat')return desktopProgress(j);
      const locks=data.tasks.filter(t=>t.status==='running'&&t.id!==j.taskId).flatMap(t=>(t.needs||[]).map(n=>
        ({taskId:t.id,role:n==='mini'?'wechat-miniapp':n==='web'?'operations-web':''})));
      const at=this.deviceScans?.sampledAt(j.review.needs)??data.deviceTime;
      return {...j,review:{...j.review,items:reviewRows(j.review.needs,data.devices,this.env,this.pub,at,j.taskId,locks)}};
    });
    const tasks=split.tasks.map(t=>{
      const job=jobs.find(j=>j.type==='codexTest'&&j.taskId===t.id);
      const at=this.deviceScans?.sampledAt(t.needs||[])??data.deviceTime;
      const row={...t,deviceCheck:readiness(t.needs,data.devices,this.env,this.pub,at,t.id)};
      const personal=jobs.find(j=>j.type==='run'&&j.taskId===t.id);
      if(personal&&!personal.finished)return {...row,step:personal.step||'正在执行用例',status:'running',
        at:Math.max(t.at,personal.started),resumeCases:[],runningCase:personal.id};
      if(personal?.resumedFrom&&personal.finished>data.checkedAt&&personal.exit!=null)
        row.resumeCases=row.resumeCases?.filter(r=>r.runId!==personal.resumedFrom);
      if(job&&!job.finished){
        const queued=job.desktopWeb==='queued'&&job.state==='waiting';
        return {...row,step:job.step,status:queued?'waiting':'running',actionRequired:false,
          ...(queued&&{resumeCases:[]}),at:Math.max(t.at,job.started)};
      }
      if(job?.actionRequired&&job.finished>=t.at&&t.status!=='running')
        return {...row,status:'blocked',actionRequired:true,step:job.step,at:job.finished};
      if(job?.state==='paused'&&job.finished>=t.at&&!working(t))return {...row,status:'paused',step:job.step,at:job.finished};
      if(job&&['blocked','waiting','error','stopped'].includes(job.state)&&['idle','partial','review'].includes(t.status)&&job.finished>=t.at)
        return {...row,status:job.state,step:job.step};
      return row;
    }).sort(prioritize);
    if(this.sniffed?.size&&data.deviceTime){
      for(const t of tasks){
        if(!this.sniffed.has(t.id))continue;
        this.sniffed.delete(t.id);
        if(!t.deviceCheck.warnings.length)continue;
        this.lastHint={id:t.id,key:randomUUID()};break;
      }
    }
    const warning=tasks.find(t=>t.id===this.lastHint?.id&&t.deviceCheck.warnings.length);
    if(this.lastHint&&!warning)this.lastHint=null;
    return {home:this.bundled,upstream:this.upstream.snapshot(),platform:process.platform,architecture:process.arch,finderCount:this.saving||this.installing||this.moving?0:this.finder?.size||0,
      finderRevision:this.finder?.revision||0,storage:{...this.storage,progress:this.moving,last:this.lastMove},config:this.pub,updates:this.updateStatus(),defaults:{...defaults,workspace:this.bundled},env:this.env,link:this.link,initError:this.initError,
      migration:this.migration,modified:this.changed,projectStatus:this.projectStatus,team:this.team?.snapshot(),root:this.config?reposRoot(this.config):'',...data,tasks,trash:split.trash,taskError:this.shelf?.error,advisory:this.lastHint,jobs};
  }
  notify() {if(this.env)this.emit(this.snapshot());}
  threadLink(id){
    const link=threadUrl({source:'codex',id});
    if(!link||!app.getApplicationNameForProtocol('codex://'))throw Error('未找到 Codex 桌面端。请先安装并登录。');
    return link;
  }
  async openThread(id){
    await shell.openExternal(this.threadLink(id));
  }
  async confirm(title,message,detail,yes='继续') {
    const {response}=await dialog.showMessageBox(this.win(),{type:'question',title:'Pico · '+title,message,
      detail,buttons:[yes,'取消'],cancelId:1,defaultId:1,noLink:true});
    if(response!==0)throw new Error('已取消');
  }
  async pickLocation(mode){
    if(this.saving||this.checking)throw Error('请先等待设置操作结束。');
    const reconnect=mode==='reconnect';
    const pick=await dialog.showOpenDialog(this.win(),{
      title:reconnect?'定位原来的 Pico 数据文件夹':'选择磁盘或文件夹，Pico 会在其中创建独立数据目录',
      buttonLabel:reconnect?'定位数据':'选择位置',properties:['openDirectory','createDirectory']
    });
    if(pick.canceled||!pick.filePaths[0])return null;
    const plan=await chooseLocation({boot:this.boot,state:this.storage,selected:pick.filePaths[0],
      workspace:this.config?.workspace,installation:dirname(this.rt),
      mode:reconnect?'reconnect':this.config||this.storage.error?'new':'first'});
    if(!plan)return null;
    this.locationPlan=plan;
    return {key:plan.key,path:plan.path,existing:!!plan.existing,project:plan.project};
  }
  takeLocation(key){
    if(!key||key!==this.locationPlan?.key)throw Error('请重新选择数据位置。');
    return this.locationPlan;
  }
  async reopenLocation(key){
    if(this.config||this.saving||this.checking)throw Error('当前工作区已经打开。');
    this.saving=true;
    try{
      if(key){
        const plan=this.takeLocation(key);
        await this.confirm('数据位置','打开这里的 Pico 数据？',
          plan.path+'\n\n请只打开你信任的个人目录。项目会在本机运行，使用其他 Windows 账户时需要重新填写凭据。','打开数据');
        await openLocation(this.boot,plan);
      }
      this.initError='';await this.init();
      if(this.storage.error)throw Error(this.storage.error);
      this.locationPlan=null;this.notify();
      return this.snapshot();
    }finally{this.saving=false;}
  }
  async moveLocation(key){
    const plan=this.takeLocation(key),source=this.storage;
    const blocked=()=>this.projectStatus?.busy||this.saving||this.checking||this.updates.busy||this.hardware?.opening||
      this.hardware?.driver?.state==='busy'||this.repoBusy||this.jobs?.active.length||this.updateBlocker();
    if(!this.config||plan.existing||blocked())throw Error('请等待当前任务、服务、下载和同步结束后再迁移。');
    await this.confirm('数据位置','迁移数据并切换到新位置？',
      '当前位置\n'+source.path+'\n\n新位置\n'+plan.path+
      '\n\n请先暂停外部程序对这些文件的写入。Pico 会复制并校验内置工作区、任务、知识库与设置，保留原目录作为备份。已连接的外部项目保持原位。','迁移并切换');
    if(plan!==this.locationPlan||source!==this.storage||!this.config||blocked())throw Error('当前状态已变化，请重新选择。');
    this.saving=true;
    let stopped=false;
    try{
      await this.readTasks(true);
      if(this.updates.busy||this.jobs?.active.length||this.team?.busy||this.hardware?.work.size||
        this.data.tasks.some(t=>['running','starting'].includes(t.status))||
        (await readLocks(this.config.workspace)).length||existsSync(join(this.config.workspace,'outputs/runs/ios.lock')))
        throw Error('测试或设备仍在使用，空闲后再迁移数据。');
      const progress=p=>{this.moving={path:plan.path,...p};this.notify();};
      progress({step:'正在检查文件',done:0,count:0});
      await this.close();stopped=true;
      await Promise.allSettled([this.devicesPending,this.tasksPending,this.team?.work]);
      const result=await storeLocation({boot:this.boot,state:source,plan,progress});
      this.lastMove={from:source.path,...result};
      this.locationPlan=null;
    }finally{
      try{
        if(stopped){
          this.initError='';this.migration=null;this.changed=[];
          this.reader=null;this.config=null;this.pub=null;this.jobs=null;
          this.team=null;this.hardware=null;this.hud=null;this.link=null;
          this.data=emptyData();
          await this.init();
        }
      }finally{this.saving=false;this.moving=null;this.notify();}
    }
    if(this.storage.error||this.initError)throw Error(this.storage.error||this.initError);
    return this.snapshot();
  }
  async browse({type,field}) {
    const dir=type==='folder', attachment=type==='prd';
    const opt={title:dir?'选择目录':attachment?'选择提测材料':'选择文件',properties:[dir?'openDirectory':'openFile'],
      ...(!dir&&{filters:attachment?[{name:'需求文档',extensions:['txt','md','xlsx']}]:[{name:'所有文件',extensions:['*']}]})};
    if(process.platform==='darwin'&&dir&&['QA_WECHAT_DEVTOOLS_DIR','HBUILDERX_HOME','JAVA_HOME','HOSPITAL_WHITEBOX_JAVA_HOME'].includes(field)){
      opt.properties=['openDirectory','openFile'];
      opt.title=['JAVA_HOME','HOSPITAL_WHITEBOX_JAVA_HOME'].includes(field)?'选择 JDK 或目录':'选择应用程序或目录';
    }
    const result=await dialog.showOpenDialog(this.win(),opt);
    if(result.canceled||!result.filePaths[0])return null;
    const path=result.filePaths[0];
    if(!attachment)return process.platform==='darwin'?macBundlePath(path,field):path;
    const id=randomUUID();this.attachments.set(id,path);
    return {id,name:basename(path),xlsx:extname(path).toLowerCase()==='.xlsx'};
  }
  async manageTask(action,{id,jobId}={}) {
    if(this.editingTask||this.saving||this.installing||this.moving)throw Error('正在处理任务或切换工作区，请稍后再试。');
    const config=this.config,jobs=this.jobs,shelf=this.shelf;
    const owner=jobId&&jobs.active.find(j=>j.id===jobId&&j.type==='codexTest');
    if(jobId&&(!owner||id&&owner.taskId!==id))throw Error('当前运行状态已变化，请刷新任务。');
    if(!owner&&!isId(id))throw Error('请选择当前工作区中的任务。');
    const taskId=owner?.taskId||id;
    const check=()=>{if(this.config!==config||this.shelf!==shelf||this.installing||this.saving||this.moving)throw Error('工作区或更新状态已变化，请重试。');};
    this.editingTask=true;
    try{
      const state=this.snapshot();
      if(action==='restore'){
        if(!state.trash.some(t=>t.id===id))throw Error('未找到可恢复的任务。');
        await shelf.recycle(id,true);return {id};
      }
      const row=state.tasks.find(t=>t.id===taskId);
      if(!owner&&!row)throw Error('未找到此任务。');
      if(!owner&&(working(row)||jobs.active.some(j=>j.taskId===taskId)))throw Error('任务仍由其他操作、执行聊天或服务控制，请先从原入口完成或暂停。');
      if(action==='trash'){
        await this.confirm('删除任务',owner?'暂停并删除这次提测？':'从任务中心删除这项任务？',
          (owner?'Pico 会先暂停当前提测。':'')+'任务会移入本机回收站，可随时恢复。原始需求、附件、报告和团队资料均保留。',owner?'暂停并删除':'移入回收站');
        check();
      }
      let target=taskId;
      if(owner){
        if(owner.finished||owner.stopping)throw Error('运行状态已变化，请重新查看任务。');
        // A pause acknowledges a synchronous dispatch gate. Recycle and
        // restart must still wait for the worker's receipt and released locks.
        if(action==='pause')return jobs.requestPause(owner.id);
        const result=await jobs.pause(owner.id);
        check();
        if(result.state!=='paused')throw Error(result.state==='finished'?'任务已经完成，请刷新任务列表。':'没有保存暂停进度，请查看本地操作。');
        target=result.taskId;
        if(!isId(target))throw Error('暂停记录未写入，未执行删除。');
        await this.readTasks(true);check();
      }
      if(action!=='trash')throw Error('当前任务不支持暂停。');
      await this.readTasks(true);check();
      const latest=this.snapshot().tasks.find(t=>t.id===target);
      const locks=await readLocks(config.workspace);check();
      if(!latest||working(latest)||this.data.projectError||jobs.active.some(j=>j.taskId===target)||locks.some(l=>l.taskId===target))
        throw Error('该任务仍有活动记录或资源占用，已保留在任务中心。');
      await shelf.recycle(target);
      if(config.pinnedTask===target)await this.preference({pinnedTask:''});
      return {id:target};
    }finally{this.editingTask=false;this.notify();}
  }
  async approveTool(tool,args,config){
    if(!this.jobs.tools.includes(tool))throw Error('请重新加载项目工具。');
    if(/knowledge|business_reference|chat_prd|test_report/.test(tool.name))await this.beforeAnalysis();
    if(!tool.query)await this.confirm('调用项目工具','执行 '+tool.name+'？',
      '这个工具可能执行测试、修改数据或向外部系统提交信息。请核对当前主体、环境、授权和参数。\n'+
      scrub(JSON.stringify(args),config).slice(0,1500),'执行工具');
    if(config!==this.config||this.saving||this.installing||this.moving||this.editingTask||!this.jobs.tools.includes(tool))
      throw Error('项目或可用工具已变化，未执行。');
  }
  async resumeCase({taskId,runId},config){
    if(!personalTask(taskId)||!isId(runId))throw Error('请从用例库的原任务继续。');
    if(this.resumingCase)throw Error('正在核对待继续的用例，请稍候。');
    this.resumingCase=true;
    const revision=this.projectStatus.catalogRevision;
    const resolveTarget=async()=>{
      await this.readTasks(true);
      if(this.config!==config||this.applyingProject||this.projectStatus.catalogRevision!==revision||
         this.editingTask||this.installing||this.moving||this.saving||this.data.projectError||this.shelf.error)
        throw Error('工作区或任务记录发生变化，请刷新后重试。');
      if(this.jobs.active.some(j=>j.critical||j.taskId===taskId))throw Error('已有执行操作，请等待当前操作结束。');
      const record=this.reader.tasks.get(taskId);
      if(!record||this.shelf.split([record.view]).trash.length)throw Error('请先确认原任务仍在任务中心。');
      const option=record.view.resumeCases?.find(o=>o.runId===runId);
      const target=record.runs.find(r=>r.id===runId)?.continuation;
      if(!option||!target)throw Error(record.view.resumeIssue||'这条执行记录已更新或不再需要继续，请查看原任务的最新进度。');
      return {target,name:option.name};
    };
    try{
      const selected=await resolveTarget();
      const {target,name}=selected;
      const scope=[target.subject,target.environment,target.platform].filter(Boolean).join(' · ');
      await this.confirm('继续任务','继续「'+name+'」？',
        [scope,target.mode==='retry'?'请确认阻塞原因已处理。':'请在测试端完成本人登录，Pico 会重新核验登录状态。',
          '仅从头执行这一条用例，可能再次操作测试数据。保留原任务和历史结果，不重复执行关联用例。'].filter(Boolean).join('\n\n'),'继续任务');
      const checked=await resolveTarget();
      if(JSON.stringify(checked)!==JSON.stringify(selected))throw Error('用例已经变化，请重新确认。');
      return await this.jobs.start({type:'resumeCase',taskId,target:{...target,name}});
    }finally{this.resumingCase=false;}
  }
  async job(input,recovery,upstream) {
    if(this.editingTask||this.installing)throw Error('正在处理任务或准备更新，稍后再试。');
    const c=this.config;
    const fresh=input.type==='run'||['codexTest','intake','codexProject'].includes(input.type)&&!input.taskId;
    if(!fresh&&(this.applyingProject||this.projectStatus?.starter&&this.projectSync))await this.projectSync;
    if(this.config!==c||this.applyingProject&&!fresh)throw Error('项目正在切换，请刷新后重试。');
    if(input.type==='resumeCase')return this.resumeCase(input,c);
    let data={type:input.type,taskId:input.taskId,query:input.query,caseId:input.caseId,platform:input.platform};
    if(data.type==='codexProject'||data.type==='codexTool'){
      const useTool=data.type==='codexTool';
      const tool=useTool?this.jobs.tools.find(t=>t.name===input.tool):null;
      if(useTool&&!tool)throw Error('请重新加载项目工具。');
      if(useTool)this.jobs.checkTool(tool.name,{});
      const workflow=useTool?null:await this.prepareWorkflow(c);
      const prompt=useTool?toolPrompt(tool,data.query,c):projectPrompt({config:c,rt:this.rt,home:this.home,query:data.query,workflow});
      if(this.applyingProject||this.saving||this.installing||c!==this.config)throw Error('项目正在切换，请稍后再试。');
      return this.jobs.assist({bin:c.codex||runtimePaths(this.rt).codex||this.env.codex,workflow,prompt,tool,
        approve:(target,args)=>this.approveTool(target,args,c)});
    }
    if(data.type==='codexReview'){
      const taskId=input.taskId,tool=input.tool;
      if(!((taskId&&!tool&&this.snapshot().tasks.some(t=>t.id===taskId))||
        (tool&&!taskId&&this.jobs.tools.some(t=>t.name===tool))))throw Error('请重新选择历史任务或项目工具。');
      return this.jobs.consult({bin:c.codex||runtimePaths(this.rt).codex||this.env.codex,prompt:reviewPrompt({taskId,tool})});
    }
    if(data.type==='codexTest'||data.type==='intake'&&input.body?.fileIds){
      const draftId=input.type==='codexTest'&&this.shelf.drafts.some(t=>t.id===data.taskId)?data.taskId:null;
      if(data.taskId&&this.snapshot().trash.some(t=>t.id===data.taskId))throw Error('请从回收站恢复任务后再继续。');
      const draft=draftId?await this.shelf.restoreDraft(draftId):null;
      const registerOnly=data.type==='intake',b=draft?.body||input.body||{},id=draft?null:data.taskId;
      const task=id&&this.data.tasks.find(t=>t.id===id&&id.startsWith('chat-prd-'));
      if(id&&!task)throw Error('原任务不存在，请刷新任务列表。');
      const files=draft?.files||selection(this.attachments,b.fileIds);
      if(!id&&!files.length&&!b.text?.trim())throw Error('请先放入一份 PRD。');
      const environment=task?.environment||b.environment||c.environment;
      if(!['qa','stage','product'].includes(environment))throw Error('请核对测试环境。');
      const approvedProduction=environment==='product'&&!registerOnly;
      if(approvedProduction)await this.confirm('生产环境','在生产环境启动只读核对？','仅执行已授权的只读验证，不提交订单、支付或修改线上数据。','只读核对');
      if(c!==this.config||this.saving||this.installing||this.editingTask)throw Error('工作区正在切换。');
      const body={text:b.text,subject:b.subject,title:b.title,environment,fresh:!!b.fresh,sheet:b.sheet,range:b.range,approvedProduction};
      // A resumed task keeps its own context. Only a fresh intake seeks a newer project.
      if(!id&&this.applyingProject)await this.projectSync;
      if(c!==this.config||this.applyingProject)throw Error('项目正在切换，请稍后重试。');
      const prepareWorkflow=id?undefined:jobId=>this.prepareWorkflow(c,jobId);
      let desktopResponded=false;
      return this.jobs.prd({body,id,recovery,upstream,followUpstream:this.upstream.follow,draftId,webReadOnly:!id&&!draftId&&!registerOnly&&!recovery&&input.webReadOnly===true&&environment==='qa',shelf:this.shelf,files,prepareWorkflow,registerOnly,home:this.home,bin:c.codex||runtimePaths(this.rt).codex||this.env.codex,
        openDesktop:async threadId=>{
          if(this.config!==c)throw Error('项目已切换。');
          if(upstream)throw Error('DESKTOP_PENDING');
          try{await this.openThread(threadId);}
          catch{
            if(this.config!==c)throw Error('项目已切换。');
            throw Error('DESKTOP_PENDING');
          }
        },
        checkThread:threadId=>{
          if(this.config!==c)throw Error('项目已切换。');
          // A verified reply in this run proves Desktop is present even
          // when Windows cannot resolve the optional codex:// shortcut.
          if(!desktopResponded||!threadUrl({source:'codex',id:threadId}))this.threadLink(threadId);
        },
        // Run, retry and manually restored intake drafts all use the same
        // explicit text. Do not wake a desktop chat on background recovery.
        connectForIntake:!upstream&&!registerOnly&&!id&&!recovery&&hasDesktopDocument(b.text),
        openDocument:async(doc,signal,progress,options)=>{
          if(this.config!==c)throw Error('项目已切换。');
          const page=await openSubmittedDocument(doc,signal,progress,options);
          desktopResponded=true;
          return page;
        },
        sync:()=>this.beforeAnalysis(),
        prepareMini:async request=>prepareMini({...request,refresh:async()=>{
          const env=await detect(this.rt,c);
          if(this.config===c){this.env=env;this.notify();}
        }}),
        deviceNeeds:async plan=>{
          const row=this.data.tasks.find(t=>t.id===plan.taskId);
          return reviewNeeds(plan,row?.autoNeeds||row?.needs);
        },
        recheckPhone:async({packet,check})=>{
          check();if(this.config!==c)return;
          await this.readDevices(true);
          check();if(this.config!==c||!this.hardware)return;
          this.notify();
          return verifyAssignedPhone([...this.hardware.raw.values()],packet);
        },
        inspect:async (taskId,needs,plan)=>{
          const selected=Array.isArray(needs)?needs:reviewNeeds(plan||{},this.data.tasks.find(t=>t.id===taskId)?.needs);
          this.sniffed.add(taskId);
          await this.readDevices(false,selected);
          if(this.config!==c)throw Error('项目已切换。');
          const at=this.deviceScans.sampledAt(selected)??this.data.deviceTime;
          const checks=readiness(selected,this.data.devices,this.env,this.pub,at,taskId);
          this.notify();
          return checks.checks.map(c=>c.label+' · '+c.reason).join('。')||'请根据需求核对实际终端。';
        }
      });
    }
    if(data.type==='intake') {
      const b=input.body||{};
      const path=b.fileId&&this.attachments.get(b.fileId);
      if(b.fileId&&!path)throw new Error('请重新选择附件。');
      if(!path&&!b.text?.trim())throw new Error('请粘贴正文或选择本机附件。');
      data.body={...(path?{path}:{text:b.text}),...(path&&extname(path).toLowerCase()==='.xlsx'&&{sheet:b.sheet,range:b.range}),
        ...(b.title?.trim()&&{title:b.title.trim()}),...(b.fresh&&{cycleId:'cycle-'+randomUUID()}),
        scope:{...(b.subject?.trim()&&{subject:b.subject.trim()}),...(b.environment&&{environment:b.environment})}};
    }else if(['checkAndroid','checkIos'].includes(data.type)){
      const ios=data.type==='checkIos',platform=ios?'ios':'android';
      const find=()=>this.data.devices.find(d=>d.id===input.device&&d.online&&d.platform===platform);
      const item=find();
      if(!item||item.busy)throw new Error('请确认目标设备在线且空闲。');
      await this.confirm('设备验证','在 '+item.name+' 建立 Appium 原生会话？',
        (ios?'通过已签名的 WDA 验证连接。':'可能安装 Appium 辅助组件。')+'仅核对窗口尺寸与原生控件，结束后释放本次会话。确认手机已解锁且空闲后继续。','开始验证');
      await this.readDevices(true);
      const now=find();
      if(!now||now.busy||this.jobs.active.some(j=>j.device===input.device))throw Error('设备已离线或已被其他任务占用。');
      if(ios&&(!now.wda||!['ready','onDemand'].includes(now.tunnel)))throw Error('请先核对 WDA 和原生控制隧道。');
      data.serial=this.deviceMap.get(input.device);
      data.device=input.device;data.version=now.version;
    }else if(data.type==='run'||data.type==='plan') {
      const run=data.type==='run';
      if(run)data.workflow=await this.prepareWorkflow(c);
      else await this.beforeAnalysis();
      const revision=this.projectStatus.catalogRevision;
      const {scene:row,target}=await this.reader.personalCase(input);
      const surface=target.platform==='android'?'Android':target.platform==='ios'||row.iosOnly?'iPhone':
        row.channels.map(ch=>({app:'App',web:'Web',h5:'H5',miniapp:'微信小程序'})[ch]).join('、');
      const scope=[row.audience==='operator'?'运营后台':'用户端',row.subject,
        ({qa:'QA',stage:'预发',product:'生产'})[row.environment]||row.environment,surface].filter(Boolean).join(' · ');
      data.taskId=undefined;
      if(run){
        await this.confirm('个人运行','仅运行「'+row.name+'」？',
          [scope,row.goal,row.limit,data.workflow?.text,'将使用当前授权配置，可能操作页面、设备或测试数据。本次单独记录，不执行关联用例。'].filter(Boolean).join('\n\n'),'开始运行');
        await this.reader.personalCase(input);
      }else data.preview=[scope,row.before&&'开始前  '+row.before,
        ...row.steps.map((s,i)=>(i+1)+'. '+s.action+(s.expectation?'\n   '+s.expectation:'')),row.limit,
        '仅预览，不会操作设备或创建任务。'].filter(Boolean).join('\n\n');
      data.target=target;
      if(this.applyingProject||this.projectStatus.catalogRevision!==revision||this.saving||this.installing||this.moving)
        throw Error('用例或工程正在变化，请重新核对后运行。');
    }else if(Object.hasOwn(services,data.type)) {
      const def=services[data.type];
      if(data.type==='service'&&this.upstream.snapshot().executor==='team4')throw Error('上游接入已托管队列，不能重复启动本地消费端。');
      const details={service:'本地服务将读取已有队列，并可能按授权执行排队任务。',mcp:'允许本机客户端调用回归工具，可能包含写操作，仅在受信任的电脑上开启。',appium:'允许本机 MCP 客户端控制已授权设备。',ios:'请先在目标 iPhone 中开启 Web 检查器。'};
      await this.confirm('启动服务','在本机启动 '+def.label+'？',details[data.type]+'\n127.0.0.1 · 端口 '+(data.type==='service'?c.port:data.type==='ios'?iosPort(c):def.port),'启动');
    }
    if(['intake','resume','search','report'].includes(data.type))await this.beforeAnalysis();
    if(c!==this.config)throw new Error('项目已切换。');
    return this.jobs.start(data);
  }
  updateBlocker(){
    if(this.applyingProject||this.projectStatus?.busy)return '正在同步团队用例，请稍后再更新。';
    if(this.editingTask||this.moving||this.repoBusy||this.saving||this.checking||this.team?.publishing||this.team?.busy||
      this.hardware?.work.size||this.hardware?.opening||this.hardware?.driver?.state==='busy')
      return '正在处理任务、保存设置、同步资料或准备设备，请完成后再更新。';
    const active=this.jobs?.active||[];
    if(this.shelf?.error&&active.some(j=>j.type==='codexTest'&&!j.taskId))return this.shelf.error;
    return updateConflict({...this.data,active,managed:this.preparedIds||updateWork(active).managed});
  }
  updateStatus(){
    const status=this.updates.snapshot();
    if(status.state!=='ready')return status;
    const {tasks,services}=updateWork(this.jobs?.active);
    return {...status,pauseCount:tasks.length,stopCount:services.length,preparing:this.updateStep||'',prepareError:this.prepareError||''};
  }
  async applyUpdate(){
    const next=this.updateStatus(),config=this.config,jobs=this.jobs;
    if(!next.available||next.state!=='ready'||next.busy)throw Error('请先完成下载与校验。');
    if(next.blocker)throw Error(next.blocker);
    if(process.platform==='darwin')await eligibleMac();
    const initial=jobs.active;
    const actions=[next.pauseCount&&'暂停 '+next.pauseCount+' 个提测',next.stopCount&&'关闭 '+next.stopCount+' 个本地服务'].filter(Boolean);
    await this.confirm('软件更新','重启并安装 Pico '+next.available+'？',
      (actions.length?'Pico 会'+actions.join('、')+'。已领取的派单会先结束。':'')+
      'Pico 会释放安装文件并关闭自己的运行组件。重启后可在任务中心继续已暂停的提测。设置、附件和报告会保留。','重启更新');
    if(this.installing||this.config!==config||this.jobs!==jobs||jobs.active.some(j=>!initial.includes(j))||
      this.updates.snapshot().available!==next.available)throw Error('更新或任务状态已变化，请重新确认。');
    return this.drainForInstall();
  }
  // A verified full installer and a manual delta use the same durable pause as
  // the in-app update. The marker contains no command or configurable path.
  async drainForInstall(acknowledge){
    if(this.installing||this.updateBlocker())throw Error('正在保存操作或尚有其他测试在运行。');
    const config=this.config,jobs=this.jobs;
    if(!config||!jobs){
      if(!acknowledge?.())throw Error('更新交接已取消。');
      this.installing=true;this.exitToInstall();return true;
    }
    this.installing=true;jobs.draining=true;
    await this.stopChecks();
    clearTimeout(this.plug);this.prepareError='';
    const progress=step=>{this.updateStep=step;this.notify();};
    const check=async(managed,final)=>{
      await Promise.allSettled([this.refreshing,this.tasksPending,this.devicesPending,this.hudPending]);
      await this.readTasks(true);
      if(this.data.projectError||this.config!==config)throw Error('无法核对当前项目记录，已取消本次更新。');
      const locks=await readLocks(config.workspace);
      const ios=existsSync(join(config.workspace,'outputs/runs/ios.lock'));
      const issue=this.updateBlocker()||updateConflict({active:jobs.active,tasks:this.data.tasks,managed:final?new Set():managed,
        locks,ios:ios&&(final||!managed.size)});
      if(issue)throw Error(issue);
    };
    try{
      progress('正在复核安装文件');
      const prepare=async()=>{
        this.preparedIds=updateWork(jobs.active).managed;
        progress('正在检查项目和设备占用');
        await prepareForUpdate({jobs,check,progress,disconnect:async()=>{await this.hud?.close();}});
      };
      if(acknowledge){
        await prepare();
        if(!acknowledge())throw Error('安装已中止，请在任务中心继续已保存的任务。');
      }else{
        await this.updates.install(meta=>{
          if(process.platform==='darwin'){
            progress('正在验证 Mac 应用签名并准备重启');
            return stageMac({...meta,updater:autoUpdater});
          }
          return installUponExit({...meta,home:this.home,bootstrap:this.boot,exe:process.execPath});
        },prepare);
      }
      this.exitToInstall(!acknowledge&&process.platform==='darwin'?()=>autoUpdater.quitAndInstall():null);
      return true;
    }catch(e){
      this.installing=false;this.updateStep='';this.preparedIds=null;jobs.draining=false;
      this.prepareError=scrub(e.message,config);
      if(this.data.agent.connecting)this.data.agent=emptyData().agent;
      this.notify();this.rescan();
      void this.resetHud().catch(()=>{});
      throw e;
    }
  }
  async action(name,data={}) {
    if(name==='get')return this.snapshot();
    if(this.installing)throw Error('Pico 正在准备重启。');
    if(this.moving)throw Error('正在迁移数据，请稍候。');
    if(this.editingTask&&['settings','storage.move','updates.install','job','invoke','preference'].includes(name))throw Error('请等待任务操作完成。');
    if(!['stop','result','copy','prd.remove'].includes(name))await this.checkStorage();
    if(typeof name==='string'&&name.startsWith('upstream.')){
      const result=await this.upstream.action(name,data);
      if(name!=='upstream.folder')return result;
      if(await shell.openPath(result))throw Error('无法打开接入目录。');
      return true;
    }
    if(name==='storage.choose')return this.pickLocation(data.mode);
    if(name==='storage.retry'||name==='storage.open')return this.reopenLocation(name==='storage.open'?data.key:null);
    if(name==='storage.move')return this.moveLocation(data.key);
    if(name==='storage.folder'&&this.config)return shell.openPath(this.home);
    if(name==='browse')return this.browse(data);
    if(name==='settings')return this.save(data);
    if(this.saving&&name!=='copy')throw Error('项目设置正在切换，请稍后再试。');
    if(name==='copy') {
      if(typeof data.text!=='string'||data.text.length>1000000)throw new Error('请先选择要复制的内容。');
      clipboard.writeText(data.text);return true;
    }
    if(name==='site'&&Object.hasOwn(external,data.id))return shell.openExternal(external[data.id]);
    if(name==='detect')return detect(this.rt,normalize(data,this.config));
    if(name==='environment.check')return this.diagnose(data?.storageKey);
    const c=this.config;
    if(!c)throw new Error('请先完成首次配置。');
    const hud=this.hud;
    if(name.startsWith('agent.')&& !c.agentHud)throw new Error('请在 Pico HUD 的「会话来源」中开启本机会话。');
    switch(name) {
      case 'job.confirmInstall':return this.jobs.confirmInstall(data);
      case 'job.reviseDevices':return this.jobs.confirmDevices(data,true);
      case 'job.confirmDevices':return this.jobs.confirmDevices(data);
      case 'job.refreshDevices':{
        const current=()=>this.config===c&&this.jobs.active.find(j=>j.id===data.id&&j.review&&
          j.review.kind!=='wechat'&&!j.review.analyzing&&j.review.token===data.token);
        const job=current();
        if(!job)throw Error('设备确认已结束。');
        const needs=job.review.needs;
        const tools=reviewToolStatus(this.rt,c,needs).then(status=>{
          if(!current())return;
          for(const row of this.env.items){
            if(row.id==='web'&&row.name==='Codex 桌面端'&&'web' in status){
              row.ready=status.web;this.env.browser=status.web?'Codex 桌面端':'';
            }
            if(row.id==='mini'&&row.name==='微信开发者工具'&&'mini' in status)row.ready=status.mini;
          }
          this.notify();
        });
        const phones=this.readDevices(true,needs).then(()=>{if(current())this.notify();});
        await Promise.all([tools,phones,this.jobs.refreshDeployments?.(data)]);
        return true;
      }
      case 'task.pause':return this.manageTask('pause',data);
      case 'task.trash':return this.manageTask('trash',data);
      case 'task.restore':return this.manageTask('restore',data);
      case 'prd.openThread':{
        const tasks=this.snapshot().tasks;
        if(!data.threadId||!data.taskId||!tasks.some(t=>t.id===data.taskId))throw Error('请选择当前需求下的会话。');
        const rows=await taskConversations(c,tasks,this.reader.tasks,{threadId:data.threadId,taskId:data.taskId});
        if(c!==this.config||!rows.some(r=>r.threadId===data.threadId&&r.taskId===data.taskId))
          throw Error('会话不属于当前需求，请刷新后重试。');
        await this.openThread(data.threadId);return true;
      }
      case 'prd.chats':{
        const rows=await taskConversations(c,this.snapshot().tasks,this.reader.tasks,data);
        if(c!==this.config)throw Error('项目已切换。');
        return rows.map(row=>!row.external&&row.state==='running'&&!this.jobs.active.some(j=>j.threadId===row.threadId)?{...row,state:'stale'}:row);
      }
      case 'prd.preview':{
        if(!this.finder)throw Error('当前系统没有快速预览。');
        return previewMaterial(this.win(),this.attachments,data.id);
      }
      case 'prd.finder':{
        if(!this.finder||!c||this.saving)throw Error('请先完成工作区设置。');
        try{return await this.finder.consume(this.attachments,data.ids,()=>this.config===c&&!this.saving&&!this.moving&&!this.installing);}
        finally{this.notify();}
      }
      case 'prd.pick':{
        const out=await dialog.showOpenDialog(this.win(),{title:'选择 PRD 或补充材料',properties:['openFile','multiSelections'],filters:fileFilters});
        if(out.canceled||this.config!==c)return [];
        return addMaterials(this.attachments,out.filePaths.map(path=>({path})));
      }
      case 'prd.remove':this.attachments.delete(data.id);return true;
      case 'updates.configure':return this.updates.configure(data);
      case 'updates.check':this.prepareError='';return this.updates.check();
      case 'updates.pause':return this.updates.pause();
      case 'updates.install':return this.applyUpdate();
      case 'preference':return this.preference(data);
      case 'advisory.dismiss':this.lastHint=null;this.notify();return true;
      case 'refresh':
        if(!this.refreshing)this.refreshing=Promise.allSettled([this.readTasks(true),this.readProcesses(),this.readDevices(true),this.readHud()])
          .finally(()=>{this.refreshing=null;this.notify();});
        await this.refreshing;return true;
      case 'detail':{
        const draft=this.shelf.drafts.find(t=>t.id===data.id);
        if(draft)return {task:draft,criteria:[],dispatches:[],history:[],runs:[],gaps:[],background:{state:'paused',at:draft.at,summary:'本次提测在登记前暂停。已保存原文和附件副本，继续时重新读取并登记。'}};
        const detail=this.reader.detail(data.id),background=await readRun(c,data.id);
        if(background&&detail.dispatches.some(item=>item.state==='running'||item.at>background.at))
          background.historical=true;
        return {...detail,background};
      }
      case 'knowledge.check':{
        if(this.applyingProject||this.editingTask)throw Error('项目正在切换，请稍后再核对。');
        const reader=this.reader,record=reader.tasks.get(data.id);
        if(!record?.knowledgeRevision||this.snapshot().trash.some(t=>t.id===data.id))throw Error('请重新选择提测任务。');
        const result=await inspectKnowledge({id:data.id,record,config:c,rt:this.rt});
        if(c!==this.config||this.reader!==reader)throw Error('工作区已变化，请重新核对。');
        return result;
      }
      case 'project.sync':return this.pullProject(true);
      case 'catalog':return this.reader.catalog();
      case 'job':return this.job(data);
      case 'result':return this.jobs.outputs.get(data.id)||'';
      case 'stop':this.jobs.stop(data.id);return true;
      case 'tools':if(this.applyingProject)await this.projectSync;return this.jobs.catalog();
      case 'invoke':{
        if(this.applyingProject)await this.projectSync;
        const tool=this.jobs.tools.find(t=>t.name===data.name);
        if(!tool)throw new Error('请选择可用工具。');
        this.jobs.checkTool(data.name,data.args);
        await this.approveTool(tool,data.args,c);
        return this.jobs.invoke(data.name,data.args);
      }
      case 'team.list':return this.team.list(data.query);
      case 'team.read':return this.team.read(data.name);
      case 'team.edit':return this.team.edit(data);
      case 'team.sync':return this.syncTeam(true);
      case 'team.open':this.team.assert();return safeOpen(this.home,'团队知识库');
      case 'team.request':{
        this.team.assert();
        const entry=this.team.state.submissions.find(s=>s.branch===data.branch);
        if(!entry?.url?.startsWith(teamUrl+'/-/merge_requests')||new URL(entry.url).origin!==new URL(teamUrl).origin)throw Error('提交记录无效。');
        return shell.openExternal(entry.url);
      }
      case 'team.publish':{
        const team=this.team;
        if(team.publishing||this.saving)throw Error('正在保存，请稍候。');
        team.publishing=true;
        try{return await team.publish(data.rows,data.title,(names,title)=>this.confirm('提交团队知识',
          '将 '+names.length+' 篇笔记提交到私有团队库？',
          teamUrl+'\n'+title+'\n\n'+names.join('\n')+'\n\n将使用你的个人令牌推送独立分支，并请求合并。请确认笔记已经脱敏。','提交并请求合并'));}
        finally{team.publishing=false;}
      }
      case 'agent.reconnect':return this.reconnectHud();
      case 'agent.stats':return hud.stats(data.range,data.provider,data.force);
      case 'agent.sessions':{
        const s=await hud.sessions(data);
        for(const row of s.items)row.sameProject=!!hud.known.get(row.id)?.cwd && relative(resolve(hud.known.get(row.id).cwd),c.workspace)==='';
        return s;
      }
      case 'agent.targets':return hud.recipients();
      case 'agent.jump':return shell.openExternal(hud.threadLink(data.id));
      case 'agent.route':{
        const target=hud.targets?.find(x=>x.id===data.id&&x.reachable!==false);
        if(!target)throw new Error('目标会话暂不可达。');
        if(data.whitebox&&!/^claude(?:[ _-]?code)?(?:[ _-]cli)?$/i.test(target.client))throw Error('请先连接已授权的 Claude Code 会话。');
        if(typeof data.text!=='string')throw Error('请填写交接内容。');
        const message=scrub(data.text,c).trim(),prompt=target.direct?'':viaAgentHud(target,message);
        if(!message||message.length>10000)throw Error('请填写 1 至 10000 字的消息。');
        await this.confirm('会话交接','通过 Codex 发给「'+target.name+'」？',
          [target.client,target.project,target.id].filter(Boolean).join(' · ')+'\nPico 将请求排队发送一次，接收方可能开始工作。\n\n'+message,'确认发送');
        const match=(await hud.recipients()).find(r=>r.id===target.id&&r.reachable!==false);
        if(!match||match.direct!==target.direct||match.client!==target.client||match.project!==target.project||match.name!==target.name||this.config!==c||this.installing||this.saving)
          throw Error('接收会话或项目已变化，请重新核对。');
        if(target.direct){
          const known=hud.known.get(data.id);
          await queueCodex(c.codex||runtimePaths(this.rt).codex||this.env.codex,{...known,id:data.id},message,c.workspace);
          return {queued:true};
        }
        return this.jobs.consult({bin:c.codex||runtimePaths(this.rt).codex||this.env.codex,prompt,target,message});
      }
      case 'codex.queue':{
        const known=hud.known.get(data.id);
        const target=this.data.agent.sessions.find(s=>s.id===data.id);
        if(!known || !target?.sameProject)throw new Error('请先在当前项目打开 Codex 会话。');
        const message=scrub(data.text,c);
        await this.confirm('投递给 Codex','向「'+target.name+'」发送以下任务？','会话 '+target.id+'\n将按用户消息入队，可能消耗额度或触发项目操作。\n\n'+message,'确认入队');
        if(c!==this.config||this.installing||this.saving)throw Error('项目正在切换，请重新核对。');
        return queueCodex(c.codex||runtimePaths(this.rt).codex||this.env.codex,{...known,id:data.id},message,c.workspace);
      }
      case 'codex.open':return openCodex(this.env.codex,c.workspace);
      case 'codex.backup':return safeOpen(this.home,'recovery');
      case 'codex.link':
      case 'codex.repair':
      case 'codex.check':{
        if(this.saving||this.checking)throw Error('正在保存或检查接入，请稍后再试。');
        this.checking=true;
        try{
          if(name==='codex.check'){
            const rows=await checkProject(this);
            const live=await integration(this);
            const repairable=rows[0].ok===false&&live.managed&&(await owners(c.workspace)).includes('sandbox');
            this.link={...live,repairable,backup:this.link?.backup||'',repaired:this.link?.repaired};
            this.notify();return rows;
          }
          if(name==='codex.repair'){
            if(!this.link?.repairable)throw Error('请先检查连接并核对配置归属。');
            await this.confirm('修复项目接入','使用当前 Windows 账户重新创建项目配置？',
              '仅适用于只含 Pico 接入项的 .codex 目录。原目录保留在项目内，原文件另存到个人恢复目录。请先关闭使用此项目的 Codex 任务。','备份并修复');
            this.link=await rebuildManaged(this);
          }else{
            if(typeof data.on!=='boolean')throw Error('请选择接入操作。');
            this.link=await integration(this,data.on?'enable':'disable');
          }
          c.projectMcp=this.link.linked;
          await saveConfig(this.home,c);this.pub=publicConfig(c);
          this.notify();return this.link;
        }finally{this.checking=false;}
      }
      case 'device.androidTools':{
        if(process.platform!=='darwin'||!c.enabled.includes('android'))throw Error('请先在偏好设置中启用 Android。');
        if(c.values.ANDROID_HOME)throw Error('已指定个人 SDK。请先核对该路径，或清空后使用独立安装。');
        const active=()=>this.config===c&&!this.moving&&!this.installing&&!this.saving;
        if(!active()||this.jobs.active.some(job=>job.type==='androidTools'))throw Error('请等待当前操作完成。');
        await this.confirm('准备 Android 工具','同意 Android SDK 许可并安装？',
          '请先阅读 Google 的 Android SDK 许可条款。Pico 将下载 Platform-Tools 37.0.3 和 Build-Tools 36.0.0，约 92 MB。只写入本机 Pico 数据目录，保留现有 SDK。仅在你有权接受并同意许可时继续。','同意并安装');
        if(!active()||this.jobs.active.some(job=>job.type==='androidTools'))throw Error('当前状态已变化，请再试。');
        return this.jobs.external('androidTools','准备 Android 工具',async progress=>{
          await installMacAndroid(c.personalDir,progress,active);
          if(active()){
            const env=await detect(this.rt,c);
            if(active()){this.env=env;this.notify();this.rescan(true);}
          }
          return {output:'Android 工具已通过校验。请连接手机并在手机上确认 USB 调试。'};
        });
      }
      case 'device.refresh':await this.readDevices(true);this.notify();return true;
      case 'device.forget':{
        const d=this.data.devices.find(v=>v.id===data.id);
        if(!d||d.connected||d.online)throw new Error('只能移除已断开的设备记录。');
        await this.hardware.history.forget(data.id);await this.readDevices(true);this.notify();return true;
      }
      case 'device.apple':{
        const usb=this.hardware.usb;
        if(!usb?.ios||usb.driver&&!(usb.service==='Stopped'&&!usb.disabled))throw new Error('请先连接需要驱动或服务的 iPhone。');
        this.hardware.prepareApple(true);this.rescan();return true;
      }
      case 'device.image':{
        const hw=this.hardware;
        const d=this.data.devices.find(v=>v.id===data.id&&v.online&&v.platform==='ios');
        if(!d||d.busy||!d.needsImage)throw Error('请重新检测当前 iPhone。');
        await this.confirm('准备开发者镜像','为 '+d.name+' '+d.masked+' 准备开发者镜像？',
          '优先使用本机镜像。首次准备可能需要联网下载和向 Apple 验证。请保持解锁和 USB 连接。','开始准备');
        if(hw!==this.hardware||c!==this.config)throw Error('项目已切换。');
        return this.jobs.external('image','准备开发者镜像',async progress=>{
          progress({step:'正在挂载开发者镜像并核对结果…',device:d.id});
          return {output:await hw.prepareImage(d.id)};
        });
      }
      case 'device.tunnel':{
        const hw=this.hardware;
        const d=this.data.devices.find(v=>v.id===data.id&&v.online&&v.platform==='ios');
        if(!d||d.busy||d.tunnel!=='approval')throw Error('请重新检测当前 iPhone。');
        await this.confirm('启动设备隧道','为 '+d.name+' '+d.masked+' 打开 Appium 原生控制隧道？',
          'Windows 会请求管理员授权。仅打开随包 Node.js 运行的 Appium 隧道窗口，窗口日志可能显示设备标识。请保留窗口到测试结束，再按 Ctrl+C 关闭。','继续授权');
        if(hw!==this.hardware||c!==this.config)throw Error('项目已切换。');
        await this.readDevices(true);
        if(hw!==this.hardware||c!==this.config)throw Error('项目已切换。');
        return this.jobs.external('tunnel','准备 iPhone 原生控制',async progress=>({output:await hw.prepareTunnel(d.id,progress)}));
      }
      case 'device.wdaRequest':{
        const d=this.data.devices.find(v=>v.id===data.id&&v.online&&v.platform==='ios'&&!v.simulated);
        const udid=d&&this.deviceMap.get(d.id);
        if(!udid||!/^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(udid))throw Error('请重新连接 iPhone 再试。');
        await this.confirm('签名要求','复制这台 iPhone 的完整 UDID？','将把设备标识和签名要求复制到系统剪贴板。请只提供给团队签名人员。Pico 不会代发。','复制');
        if(this.deviceMap.get(d.id)!==udid||!this.data.devices.some(x=>x.id===d.id&&x.online))throw Error('设备已断开，请重新连接。');
        clipboard.writeText(['请为这台测试机制作 WebDriverAgent 开发签名的 .ipa，供 Pico 安装。',d.name+' · iOS '+d.version,'UDID '+udid,'请将 UDID 加入开发描述文件，使用团队签名，WDA Bundle ID 为 com.hntgnh.qa.wda，Runner 为 com.hntgnh.qa.wda.xctrunner。','请保留签名和 embedded.mobileprovision，签名私钥留在开发机。'].join('\n'));
        return true;
      }
      case 'device.wda':{
        const d=this.data.devices.find(v=>v.id===data.id&&v.online&&v.platform==='ios');
        if(!d||d.busy)throw new Error('需要一台已连接的空闲 iPhone。');
        const result=await dialog.showOpenDialog(this.win(),{title:'选择已签名的团队 WDA',properties:['openFile'],filters:[{name:'WebDriverAgent',extensions:['ipa']}]});
        if(result.canceled)return false;
        const path=result.filePaths[0];
        const digest=await validateWda(this.rt,path,undefined,this.deviceMap.get(d.id));
        await this.confirm('配置 WDA','为 '+d.name+' '+d.masked+' 安装已签名的 WDA？',
          '请仅选择团队可信的安装包。系统会检查签名和设备授权。开启自动准备时，同一台设备再次缺少 WDA 会复用这份安装包。\n'+basename(path)+' · SHA256 '+digest.slice(0,16),'安装');
        if(c!==this.config)throw new Error('项目已切换。');
        const hw=this.hardware;
        return this.jobs.external('wda','安装 WebDriverAgent',async progress=>{
          progress({device:d.id,step:'正在向已授权设备安装…'});return {output:await hw.installWda(d.id,path,digest)};
        });
      }
      case 'device.use':{
        const d=this.data.devices.find(v=>v.id===data.id);
        if(!d?.online || !this.deviceMap.has(d.id))throw new Error('设备已离线，请刷新。');
        const key=d.platform==='android'?'TEST_ANDROID_UDID':'TEST_IPHONE_UDID';
        return this.save({...this.pub,values:{...this.pub.values,[key]:d.selected?'':this.deviceMap.get(d.id)}});
      }
      case 'open':{
        const map={workspace:'.',inbox:'outputs/prd-inbox',knowledge:'knowledge',config:'config',outputs:'outputs',cases:'cases',skills:'skills'};
        if(data.kind==='rt')return safeOpen(this.rt,'THIRD-PARTY.txt',false);
        if(data.kind==='manual')return safeOpen(c.workspace,'README.md',false);
        if(data.kind==='repo')return safeOpen(reposRoot(c),relative(reposRoot(c),repoPath(reposRoot(c),data.full)));
        if(data.kind==='task'||data.kind==='run') {
          const {runs}=this.reader.detail(data.id);
          const run=data.kind==='run'?runs.find(x=>x.id===data.run):null;
          if(run)return safeOpen(c.workspace,'outputs/runs/'+run.id);
          if(!isId(data.id))throw new Error('请选择已登记的任务。');
          const rel='outputs/tasks/'+data.id;
          if(!existsSync(join(c.workspace,rel))&&runs[0])return safeOpen(c.workspace,'outputs/runs/'+runs[0].id);
          return safeOpen(c.workspace,rel);
        }
        if(Object.hasOwn(map,data.kind))return safeOpen(c.workspace,map[data.kind]);
        throw new Error('无法定位项目文件。');
      }
      case 'git.local':return localProjects(reposRoot(c),this.env.git);
      case 'git.projects':{
        if(!c.enabled.includes('gitlab')||!c.values.GITLAB_PAT)throw new Error('请先在设置中启用 GitLab 并保存令牌。');
        const response=await projects(c.values.GITLAB_PAT);
        if(c===this.config)for(const item of response.items)this.repoNames.add(item.full);
        return response;
      }
      case 'git.branches':return branches(data.full,c.enabled.includes('gitlab')&&c.values.GITLAB_PAT);
      case 'git.inspect':{
        const row=await inspectRepo(reposRoot(c),data.full,this.env.git,data.branch);
        this.repoViews.set(row.full,row);
        return row;
      }
      case 'git.sync':{
        if(!c.enabled.includes('gitlab')||!c.values.GITLAB_PAT)throw new Error('请先保存 GitLab 令牌。');
        if(this.jobs.active.some(j=>j.type==='git'))throw new Error('请等待当前仓库同步结束。');
        const selected=data.repos;
        if(!Array.isArray(selected)||!selected.length||selected.length>100||selected.some(r=>!this.repoNames.has(r.full)))throw new Error('请先加载并选择有权限的仓库。');
        return this.jobs.external('git','同步 '+selected.length+' 个仓库',async progress=>{
          const notes=[];let failed=0;
          for(const [index,r] of selected.entries()) {
            const report=update=>progress({note:r.full,done:index,total:selected.length,...update});
            report({step:'连接',percent:null});
            try {
              const view=await syncRepo({config:c,git:this.env.git,full:r.full,branch:r.branch,onProgress:report});
              this.repoViews.set(r.full,view);
              notes.push(r.full+' · '+view.ref+' @ '+view.remoteCommit+'\n'+view.dir+'\n'+view.note);
            }catch(e){++failed;notes.push(r.full+' · '+scrub(e.message,c));}
          }
          return {state:failed?'error':'finished',output:notes.join('\n\n'),done:selected.length-failed,total:selected.length,step:'同步完成',percent:null};
        });
      }
      case 'git.brief':{
        if(!Array.isArray(data.repos)||!data.repos.length||data.repos.length>30)throw new Error('请选择要核对的仓库。');
        const items=[];
        const git=this.env.git,token=c.enabled.includes('gitlab')&&c.values.GITLAB_PAT;
        for(const ref of data.repos){
          if(c!==this.config)throw Error('项目已切换，请重新选择仓库。');
          const row=await inspectRepo(reposRoot(c),ref.full,git,ref.branch);
          items.push(await verifyHead({row,git,token}));
        }
        return scrub(ccBrief(items,data),c);
      }
      default:throw new Error('未登记的操作。');
    }
  }
}
