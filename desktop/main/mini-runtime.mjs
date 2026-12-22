import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {join,relative,dirname,basename} from 'node:path';
import {readFile,realpath} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {systemEnv,atomic,hash} from './config.mjs';
import {ps,listening} from './system.mjs';
import {validIde,managedWechat} from './wechat-tools.mjs';
import {localFolder} from './materials.mjs';
import {wechatVersion} from '../shared/local-tools.mjs';

const execute=promisify(execFile);
const opts=(signal,timeout)=>({env:systemEnv(),windowsHide:true,timeout,signal,maxBuffer:1024*1024});
const fail=(message,code='CHECK')=>Object.assign(new Error(message),{code});
export const miniPorts={hn:9423,yc:9437,nj:9451};
export const portKey=region=>region==='yc'?'MINIAPP_WS_PORT':'MINIAPP_'+region.toUpperCase()+'_WS_PORT';
export async function pythonReady({python,signal}){
  try{
    const {stdout}=await execute(python,['-I','-B','-c',
      "import importlib.metadata as m; import pytest, minium, PIL.Image; print('pico-ok',m.version('minium'),m.version('pytest'))"],opts(signal,30000));
    if(!/^pico-ok 1\.6\.1 \d+\.\d+\.\d+$/m.test(stdout))throw Error();
  }catch{
    signal.throwIfAborted();
    throw fail('请检查实际选用的 Python、Minium 1.6.1、pytest 和 Pillow，或移除无效的自定义路径。','PYTHON');
  }
}
// WeChat's CLI sometimes exits 0 after logging "[error] { code: 10 }".
// Check the operation's own response, not just the earlier islogin sample.
export function ideResult(stdout,stderr='',failed=false){
  const raw=[stdout,stderr].join('\n').replace(/\x1b\[[0-9;]*m/g,'');
  // 1.06.2504010 marks its initial port discovery with ×, even when it
  // subsequently starts the IDE and completes islogin. Match only that
  // progress line paired with a later success. Real errors still win.
  const log=failed?raw:raw.replace(/^[ \t]*[×✖][ \t]+IDE may already (?:be )?started at port \d{1,5},[ \t]*trying to connect[ \t]*\r?$(?=[\s\S]*?^[ \t]*[√✔][ \t]+IDE (?:启动成功|已启动|started successfully))/gim,'');
  if(!failed&&!/(?:^|\n)\s*(?:\[error\]|[×✖]|Error:)|["']?code["']?\s*:\s*10\b|需要重新登录|未登录/i.test(log))return log;
  // Code 10 is a generic CLI failure, also returned for an occupied port
  // and for a signed-in developer without membership. Do not ask for QR
  // authentication unless the response actually identifies that cause.
  if(/port\s*\d*\s*(?:is (?:already )?in use|occupied)|EADDRINUSE|端口.{0,12}(?:被占用|占用中|已使用)/i.test(log))
    throw fail('微信开发者工具调试端口已被占用，保留原会话，等待端口释放。','BUSY');
  if(/不是该?小程序的?开发者|没有该?小程序.*权限|非开发者|not (?:a )?developer|无权|not authorized|invalid appid|权限不足/i.test(log))
    throw fail('微信已登录，但当前开发者账号或 AppID 没有本项目运行权限。请核对小程序成员资格。','ACCESS');
  if(/未登录|请登录|重新登录|not logged in|login (?:expired|required)|登录(?:已)?(?:失效|过期)|登录态(?:已)?(?:失效|过期)/i.test(log))
    throw fail('微信开发者工具登录已失效。请在微信开发者工具用微信扫码，登录后继续本轮工程。','LOGIN');
  if(/trust|信任/i.test(log))
    throw fail('微信开发者工具未接受本轮工程的信任参数，正在核对版本和工程来源。','TRUST');
  // Only a transcript confined to CLI discovery can prove that AUTO
  // was not delivered. Never retry an ambiguous or acknowledged request.
  const steps=raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(steps.some(s=>/^[×✖] IDE may already (?:be )?started at port \d{1,5}, trying to connect$/i.test(s))&&
     steps.every(s=>/^(?:- (?:初始化|initializing)|[×✖] IDE (?:may already (?:be )?started at port \d{1,5}, trying to connect|启动超时|启动失败|start(?:up)? (?:timed out|failed)))$/i.test(s)))
    throw Object.assign(fail('微信工具还没接收打开工程的指令，保留当前工程。','PORT'),{beforeDelivery:true});
  if(/端口|port\b|安全设置/i.test(log))throw fail('微信开发者工具的本地服务未连通，请检查工具是否已启动及服务端口状态。','PORT');
  throw fail('微信开发者工具未能打开当前工程，请核对编译结果和服务端口。','CLI');
}
export async function ideCommand(ide,args,signal){
  if(!validIde(ide))throw fail('微信开发者工具文件或版本不完整，请检查安装目录。','IDE');
  let result;
  try{
    const mac=process.platform==='darwin';
    result=await execute(join(ide,mac?'cli':'node.exe'),[...(mac?[]:[join(ide,'cli.js')]),...args,'--lang','zh'],
      {...opts(signal,args[0]==='auto'?90000:60000),cwd:ide});
  }catch(e){
    signal.throwIfAborted();
    return ideResult(e.stdout,e.stderr,true);
  }
  return ideResult(result.stdout,result.stderr);
}
export async function ideReady({ide,signal,progress,cli=ideCommand,sleep=delay,waitLogin=true}){
  progress({step:'检测开发者工具',note:'核对 CLI、开发者登录状态与自动化能力'});
  const help=await cli(ide,['auto','--help'],signal);
  if(!/--project/.test(help)||!/automation|自动化/i.test(help))throw fail('开发者工具缺少自动化启动能力。','IDE');
  await confirmLogin({ide,signal,progress,cli,sleep,waitLogin});
}
// The first islogin can start the IDE and return true before another CLI
// process can reach it. Only cold starts require a second, read-only probe.
async function confirmLogin({ide,signal,progress,cli,sleep,waitLogin=false}){
  let output;
  for(const ms of [0,1400,3000]){
    if(ms){
      progress({step:'等待微信开发者工具就绪',note:'正在复查本机服务和已有微信登录状态，无需重复授权。'});
      await sleep(ms,undefined,{signal});
    }
    signal.throwIfAborted();
    try{
      output=await cli(ide,['islogin'],signal);
      signal.throwIfAborted();
      if(/["']login["']\s*:\s*true\b/.test(output)&&/^[ \t]*[√✔][ \t]+IDE (?:启动成功|started successfully)/im.test(output)){
        if(ms===3000)throw fail('微信工具仍在重复启动，未发送打开工程的指令。请检查本地服务是否正常。','PORT');
        continue;
      }
      if(/["']login["']\s*:\s*(?:true|false)\b/.test(output))break;
    }catch(e){
      signal.throwIfAborted();
      if(!['PORT','CLI','ATTACH'].includes(e.code)||ms===3000)throw e;
    }
  }
  if(waitLogin&&/["']login["']\s*:\s*false/.test(output)){
    progress({step:'等待微信扫码登录',note:'请在微信开发者工具中扫码。登录后将自动重新检测。'});
    for(let i=0;i<15&&/["']login["']\s*:\s*false/.test(output);i++){
      await sleep(4000,undefined,{signal});
      output=await cli(ide,['islogin'],signal);
    }
  }
  if(!/["']login["']\s*:\s*true/.test(output)){
    if(/["']login["']\s*:\s*false/.test(output))throw fail('请在微信开发者工具扫码登录。登录后在 Pico 继续原任务。','LOGIN');
    throw fail('没有读到开发者登录状态，请检查微信开发者工具的服务端口。','CLI');
  }
}
export async function listenerOwner(ide,port,signal){
  if(!Number.isInteger(port)||port<1024||port>65535)return null;
  if(process.platform==='darwin'){
    if(!validIde(ide))return null;
    const run=async(path,args)=>(await execute(path,args,opts(signal,4000))).stdout.trim();
    try{
      const ids=new Set((await run('/usr/sbin/lsof',['-nP','-iTCP:'+port,'-sTCP:LISTEN','-Fp']))
        .split(/\r?\n/).filter(s=>/^p[1-9]\d*$/.test(s)));
      if(ids.size!==1)return null;
      const id=[...ids][0].slice(1);
      const bin=await realpath(await run('/bin/ps',['-p',id,'-o','comm=']));
      const app=await realpath(dirname(ide));
      if(!bin.startsWith(app+'/')||!/^(?:wechatdevtools|wechatwebdevtools|WeChat DevTools|node|nwjs|微信开发者工具)$/i.test(basename(bin)))return null;
      const born=Date.parse(await run('/bin/ps',['-p',id,'-o','lstart=']));
      return Number.isFinite(born)?id+'-'+born:null;
    }catch{signal?.throwIfAborted();return null;}
  }
  const row=await ps("$p=Get-NetTCPConnection -State Listen -LocalPort "+port+
    " -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::') } | Select-Object -ExpandProperty OwningProcess -Unique;"+
    "if(@($p).Count -eq 1){Get-Process -Id $p | Select-Object Id,Path,@{n='born';e={$_.StartTime.ToUniversalTime().Ticks.ToString()}} | ConvertTo-Json -Compress}",
    opts(signal,12000)).catch(()=>'');
  signal.throwIfAborted();
  let found;
  try{found=JSON.parse(row);}catch{return null;}
  if(!found?.Path||!found.born||!found.Id||!['wechatdevtools.exe','node.exe'].includes(relative(ide,found.Path).toLowerCase()))return null;
  return found.Id+'-'+found.born;
}
// Tool.native authorizeAllow targets a WeChat mini-program permission
// sheet only. Never accept generic confirms, payments or OS trust alerts.
export async function allowMiniPermissions(call,{signal,sleep=delay,progress=()=>{}}){
  const settings=async()=>{
    const result=await call('getSetting');
    return result?.authSetting&&typeof result.authSetting==='object'?result.authSetting:null;
  };
  const grants=new Set();
  // The first permission sheet can arrive *after* the initial page tree.
  // Allow one delayed check when location has not been decided yet.
  let waited=false;
  for(let n=0;n<4&&grants.size<3;n++){
    signal.throwIfAborted();
    const before=await settings();
    if(!before)break;
    const result=await call('authorizeAllow');
    if(!result||result.error){
      if(waited||before['scope.userLocation']!==undefined)break;
      waited=true;await sleep(1000,undefined,{signal});continue;
    }
    let changed=[];
    for(const ms of [250,500]){
      await sleep(ms,undefined,{signal});
      const after=await settings();
      changed=Object.keys(after||{}).filter(key=>/^scope\.[a-zA-Z]{1,48}$/.test(key)&&after[key]===true&&before[key]!==true);
      if(changed.length)break;
    }
    if(!changed.length){
      if(waited||before['scope.userLocation']!==undefined)break;
      waited=true;await sleep(850,undefined,{signal});continue;
    }
    for(const key of changed)grants.add(key);
    progress({step:'已处理小程序授权',note:changed.includes('scope.userLocation')?'微信已允许当前小程序使用定位。':'已从当前小程序读回授权结果。'});
  }
  return [...grants];
}
export async function probeMini(port,profile,signal,WebSocketClass=globalThis.WebSocket,authorize=false,progress){
  signal.throwIfAborted();
  const sock=new WebSocketClass('ws://127.0.0.1:'+port);
  let toolReady=false;
  const wait=(event,method,args=[],direct=false,params={})=>new Promise((ok,no)=>{
    if(signal.aborted)return no(signal.reason);
    const id=randomUUID();
    const end=(error,data)=>{
      clearTimeout(timer);signal.removeEventListener('abort',stop);
      sock.removeEventListener('close',stop);sock.removeEventListener('error',stop);sock.removeEventListener(event,accept);
      error?no(error):ok(data);
    };
    const stop=()=>end(signal.aborted?signal.reason:fail('工程调试连接尚未就绪，请核对项目权限和编译结果。','ATTACH'));
    const accept=e=>{
      if(event==='open')return end();
      let msg;
      try{msg=JSON.parse(e.data);}catch{return;}
      if(msg.id!==id)return;
      if(msg.error)return stop();
      end(null,msg.result?.result??msg.result);
    };
    const timer=setTimeout(()=>toolReady?end(fail('模拟器页面未响应，需核对本轮工程的编译结果。','BLANK')):stop(),8000);
    signal.addEventListener('abort',stop,{once:true});sock.addEventListener('close',stop);
    sock.addEventListener('error',stop);sock.addEventListener(event,accept);
    if(method)try{sock.send(JSON.stringify(direct?{id,method,params}:{id,method:'App.callWxMethod',params:{method,args}}));}catch{stop();}
  });
  try{
    await wait('open');
    const tool=await wait('message','Tool.getInfo',[],true);
    if(tool?.version!==wechatVersion)throw fail('当前调试窗口与指定的 IDE 版本不一致。','MISMATCH');
    toolReady=true;
    const info=await wait('message','getAccountInfoSync');
    if(info?.miniProgram?.appId!==profile.appId)throw fail('调试端口对应的 AppID 与任务主体不符，已保留当前工程。','MISMATCH');
    const sys=await wait('message','getSystemInfoSync');
    if(sys?.SDKVersion!==profile.libVersion||sys?.platform!=='devtools')throw fail('请在 IDE 将调试基础库设为 '+profile.libVersion+' 并重新编译。','BASELIB');
    if(profile.region==='yc'){
      const value=await wait('message','getStorageSync',['currentEnv']);
      if(value!==''&&value!==profile.selector)throw fail('当前模拟器缓存指向其他环境，请核对目标环境后重新编译。','ENV');
    }
    const current=await wait('message','App.getCurrentPage',[],true);
    if(!current?.path||current.pageId==null)throw fail('模拟器尚未加载页面，请检查编译结果。','BLANK');
    // A page object exists even if rendering failed. Read the visible
    // component tree without injecting code or invoking a business method.
    for(const selector of ['view','text','image','button','web-view']){
      const result=await wait('message','Page.getElements',[],true,{pageId:current.pageId,selector});
      if(Array.isArray(result?.elements)&&result.elements.length){
        let grants=[],locationAllowed=false;
        if(authorize&&['qa','stage'].includes(profile.environment)){
          try{
            if(authorize===true)grants=await allowMiniPermissions(method=>method==='authorizeAllow'
              ?wait('message','Tool.native',[],true,{method,data:null}):wait('message',method),{signal,progress});
            locationAllowed=(await wait('message','getSetting'))?.authSetting?.['scope.userLocation']===true;
          }catch{signal.throwIfAborted();} // An older IDE can still show the page.
        }
        return {route:String(current.path).split(/[?#]/)[0].slice(0,150),elements:result.elements.length,
          selector,libVersion:sys.SDKVersion,platform:sys.platform,grants,...(authorize?{locationAllowed}:{})};
      }
    }
    throw fail('已取得页面栈，模拟器尚未渲染页面内容。','BLANK');
  }finally{
    sock.addEventListener('error',()=>{});sock.close();
  }
}
// Two simultaneous tasks may arrive while the first CLI is still opening.
// Reserve the port before the first await, then verify each caller separately.
const opening=new Map();
export async function attachMini(options){
  const {config,profile,signal}=options;
  const requested=config.enabled.includes('mini')&&config.values[portKey(profile.region)];
  const port=profile.environment==='qa'?Number(requested||miniPorts[profile.region]):miniPorts[profile.region]+100;
  if(!Number.isInteger(port)||port<1024||port>65535)throw fail('调试端口无效。','PORT');
  signal.throwIfAborted();
  const prior=opening.get(port);
  const running=(async()=>{
    if(prior)await prior.catch(()=>{});
    signal.throwIfAborted();
    return attachProject(options,port);
  })();
  opening.set(port,running);
  try{return await running;}finally{if(opening.get(port)===running)opening.delete(port);}
}
async function attachProject({home,source,ide,profile,signal,progress,cli=ideCommand,
  occupied=listening,owner=listenerOwner,probe=probeMini,sleep=delay,canRefresh=async()=>false,onRender},port){
  const base=await localFolder(home,'本地数据','miniapp',profile.key);
  const record=join(base,'active.json');
  const signature=hash(JSON.stringify([profile.key,source.dir,source.commit,ide,port]));
  let previous;
  try{previous=JSON.parse(await readFile(record,'utf8'));}catch{}
  const busy=await occupied(port);
  let identity;
  const verifyOwner=async()=>{
    signal.throwIfAborted();
    if(!identity||await owner(ide,port,signal)!==identity)throw fail('调试端口所属进程已变化，请重新检测。','BUSY');
  };
  // IDE trust applies to this inspected checkout only, never to a global
  // preference. The application's source has to match the selected release.
  const trusted=source.managed===true&&source.checked===true&&source.branch===profile.branch&&
    ['qa','stage'].includes(profile.environment)&&profile.key===profile.region+'.'+profile.environment&&
    /^[a-f0-9]{40}$/.test(source.commit)&&dirname(source.dir)===base&&
    (basename(source.dir)===source.commit.slice(0,16)||new RegExp('^'+source.commit.slice(0,16)+'-[a-zA-Z0-9]{6}$').test(basename(source.dir)));
  const open=async recompile=>{
    progress({step:recompile?'重新编译小程序':'打开小程序工程',note:profile.name+' · '+source.branch+' · '+source.commit.slice(0,8)+(trusted?' · 已核对来源，自动信任本轮工程。':' · 沿用工程当前信任设置。')});
    const args=['auto','--project',source.dir,'--auto-port',String(port),...(trusted?['--trust-project']:[])];
    try{await cli(ide,args,signal);}
    catch(e){
      signal.throwIfAborted();
      if(!trusted||recompile||e.code!=='PORT'||!e.beforeDelivery||!await canRefresh(source,signal))throw e;
      if(await occupied(port))throw fail('工程端口已由其他会话使用，已停止重新打开。','BUSY');
      progress({step:'重新连接微信开发者工具',note:'工具还未收到工程指令，正在复查连接和当前工程。'});
      await confirmLogin({ide,signal,progress,cli,sleep});
      if(!await canRefresh(source,signal))throw e;
      if(await occupied(port))throw fail('工程端口已由其他会话使用，已停止重新打开。','BUSY');
      signal.throwIfAborted();
      await cli(ide,args,signal);
    }
    for(let i=0;i<35&&!await occupied(port);i++)await sleep(800,undefined,{signal});
    identity=await owner(ide,port,signal);
    if(!identity)throw fail('未取得 IDE 调试端口。保留本轮工程，检查开发者工具服务和端口占用。','ATTACH');
  };
  if(busy){
    identity=await owner(ide,port,signal);
    if(!identity||previous?.signature!==signature||previous?.owner!==identity)
      throw fail('端口 '+port+' 被其他会话占用，已保留原会话。请在设置调整端口或关闭占用窗口后继续。','BUSY');
  }else await open(false);
  // An upgrade can encounter an old listener waiting on the project trust
  // dialog. A previously ready project (even if currently slow) is never
  // eligible. Verify the legacy descriptor, exact owner and clean checkout.
  const pendingTrust=busy&&trusted&&previous.format===1&&previous.ready===false&&
    !Object.hasOwn(previous,'autoTrust')&&previous.port===port&&previous.profile===profile.key&&
    previous.branch===source.branch&&previous.commit===source.commit&&previous.project===source.dir&&previous.ide===ide;
  const metadata=()=>({format:1,signature,owner:identity,port,branch:source.branch,commit:source.commit,
    project:source.dir,ide,profile:profile.key,autoTrust:trusted,ready:false});
  let rendered;
  const verify=async()=>{
    await atomic(record,JSON.stringify(metadata()));
    progress({step:'验证 IDE 调试连接',note:'核对 AppID、基础库、当前环境与模拟器页面'});
    for(let i=0;i<3;i++){
      await verifyOwner();
      try{rendered=await probe(port,profile,signal,globalThis.WebSocket,trusted,progress);return;}
      catch(e){
        if(!['ATTACH','BLANK'].includes(e.code)||i===2)throw e;
        await sleep(1600,undefined,{signal});
      }
    }
  };
  try{await verify();}
  catch(e){
    // A TCP handshake alone is insufficient. Only recover the clean, managed
    // checkout opened for this task or its uncompleted pre-upgrade listener.
    signal.throwIfAborted();
    if(e.code!=='BLANK'||(busy&&!pendingTrust)||!source.managed||dirname(source.dir)!==base||
       !/^[a-f0-9]{16}(?:-[A-Za-z0-9]{6})?$/.test(basename(source.dir))||
       !await canRefresh(source,signal))throw e;
    await verifyOwner();
    progress({step:pendingTrust?'接续旧版未完成的工程信任':'检测到首次打开白屏',note:'正在重新打开本轮工程并编译，仅重试一次。'});
    await cli(ide,['close','--project',source.dir],signal);
    for(let i=0;i<20&&await occupied(port);i++)await sleep(500,undefined,{signal});
    if(await occupied(port))throw fail('调试会话尚未退出，已停止重试。请在开发者工具点击编译。','BUSY');
    await open(true);
    await verify();
  }
  await verifyOwner();
  await atomic(record,JSON.stringify({...metadata(),ready:true,rendered,checkedAt:Date.now()}));
  onRender?.(rendered);
  return port;
}

// Only the Codex descendants of a verified run receive its session. The
// persisted descriptor is not an instruction to execute a local program.
export async function observeMiniSession({home,config,env,signal},kind){
  const effective={QA_WECHAT_DEVTOOLS_DIR:config.enabled.includes('mini')?config.values.QA_WECHAT_DEVTOOLS_DIR:''};
  if(!await applyMiniSession({home,config,env:effective,base:env}))return {method:'ATTACH'};
  const key=effective.PICO_MINI_PROFILE;
  const [subject,environment]=key.split('.');
  const {miniProfile}=await import('./mini-source.mjs');
  const profile=await miniProfile(config.workspace,{subject,environment});
  const file=join(home,'本地数据','miniapp',key,'active.json');
  const {owner,port,signature}=JSON.parse(await readFile(file,'utf8'));
  const ide=effective.QA_WECHAT_DEVTOOLS_DIR,project=effective['MINIAPP_'+subject.toUpperCase()+'_PROJECT_PATH'];
  if(signature!==hash(JSON.stringify([key,project,effective.PICO_MINI_COMMIT,ide,port]))||
    !owner||await listenerOwner(ide,port,signal)!==owner)return {method:'BUSY'};
  const view=await probeMini(port,profile,signal,globalThis.WebSocket,'observe');
  if(await listenerOwner(ide,port,signal)!==owner)return {method:'BUSY'};
  if(kind==='MINI_ACCESS'&&!view.locationAllowed)return {method:'PERMISSION_CHECK'};
  return {verified:true,method:kind==='MINI_ACCESS'?'PERMISSION_READBACK':'MINI_RENDER'};
}
export async function applyMiniSession({home,config,env,base=process.env}){
  const key=base.PICO_MINI_PROFILE;
  if(!/^(hn|yc|nj)\.(qa|stage)$/.test(key)||!/^[a-f0-9]{40}$/.test(base.PICO_MINI_COMMIT))return false;
  const [region,environment]=key.split('.');
  const {miniProfile,checkMiniSource}=await import('./mini-source.mjs');
  const name='MINIAPP_'+region.toUpperCase()+'_PROJECT_PATH';
  try{
    const profile=await miniProfile(config.workspace,{subject:region,environment});
    const file=join(home,'本地数据','miniapp',key,'active.json');
    const row=JSON.parse(await readFile(file,'utf8'));
    if(row?.ready!==true||row.format!==1||row.profile!==key||row.commit!==base.PICO_MINI_COMMIT||
      row.branch!==profile.branch||row.project!==base[name]||row.ide!==base.QA_WECHAT_DEVTOOLS_DIR||
      row.signature!==hash(JSON.stringify([key,row.project,row.commit,row.ide,row.port]))||
      !Number.isInteger(row.port)||row.port<1024||row.port>65535||String(row.port)!==base[portKey(region)]||
      !validIde(row.ide))return false;
    const managed=managedWechat(home);
    if(relative(env.QA_WECHAT_DEVTOOLS_DIR||'.',row.ide)&&relative(managed,row.ide))return false;
    await checkMiniSource(row.project,profile);
    Object.assign(env,{[name]:row.project,QA_WECHAT_DEVTOOLS_DIR:row.ide,[portKey(region)]:String(row.port),
      PICO_MINI_PROFILE:key,PICO_MINI_COMMIT:row.commit});
    return true;
  }catch{return false;}
}
