import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {join,relative,dirname,basename} from 'node:path';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {systemEnv,atomic,hash} from './config.mjs';
import {ps,listening} from './system.mjs';
import {validIde} from './wechat-tools.mjs';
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
      "import importlib.metadata as m; import pytest, minium; print('pico-ok',m.version('minium'),m.version('pytest'))"],opts(signal,30000));
    if(!/^pico-ok 1\.6\.1 \d+\.\d+\.\d+$/m.test(stdout))throw Error();
  }catch{
    signal.throwIfAborted();
    throw fail('请检查内置 Python、Minium 1.6.1 和 pytest，或移除无效的自定义路径。','PYTHON');
  }
}
export async function ideCommand(ide,args,signal){
  if(!validIde(ide))throw fail('微信开发者工具文件或版本不完整，请检查安装目录。','IDE');
  try{
    const {stdout,stderr}=await execute(join(ide,'node.exe'),[join(ide,'cli.js'),...args,'--lang','zh'],
      {...opts(signal,args[0]==='auto'?90000:60000),cwd:ide});
    return stdout+'\n'+stderr;
  }catch(e){
    signal.throwIfAborted();
    const log=[e.stdout,e.stderr].join(' ');
    if(/未登录|请登录|not logged in|code\W+10\b/i.test(log))throw fail('微信开发者工具尚未登录。请在 IDE 扫码登录后继续。','LOGIN');
    if(/trust|信任|权限|appid|无权|not authorized/i.test(log))throw fail('请在微信开发者工具中核对工程信任、当前开发者及项目权限。','ACCESS');
    if(/端口|port|安全设置/i.test(log))throw fail('请在微信开发者工具的安全设置中核对服务端口和授权。','PORT');
    throw fail('微信开发者工具没有响应，请检查启动窗口和服务端口。','CLI');
  }
}
export async function ideReady({ide,signal,progress,cli=ideCommand,sleep=delay,waitLogin=true}){
  progress({step:'检测开发者工具',note:'核对 CLI、开发者登录状态与自动化能力'});
  const help=await cli(ide,['auto','--help'],signal);
  if(!/--project/.test(help)||!/automation|自动化/i.test(help))throw fail('开发者工具缺少自动化启动能力。','IDE');
  let output=await cli(ide,['islogin'],signal);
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
export async function probeMini(port,profile,signal,WebSocketClass=globalThis.WebSocket){
  signal.throwIfAborted();
  const sock=new WebSocketClass('ws://127.0.0.1:'+port);
  let toolReady=false;
  const wait=(event,method,args=[],direct=false)=>new Promise((ok,no)=>{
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
    const timer=setTimeout(()=>toolReady?end(fail('模拟器页面未响应。请确认已信任当前工程，再点击编译后继续。','BLANK')):stop(),8000);
    signal.addEventListener('abort',stop,{once:true});sock.addEventListener('close',stop);
    sock.addEventListener('error',stop);sock.addEventListener(event,accept);
    if(method)try{sock.send(JSON.stringify(direct?{id,method,params:{}}:{id,method:'App.callWxMethod',params:{method,args}}));}catch{stop();}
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
  }finally{
    sock.addEventListener('error',()=>{});sock.close();
  }
}
export async function attachMini({home,config,source,ide,profile,signal,progress,cli=ideCommand,
  occupied=listening,owner=listenerOwner,probe=probeMini,sleep=delay,canRefresh=async()=>false}){
  const requested=config.enabled.includes('mini')&&config.values[portKey(profile.region)];
  const port=profile.environment==='qa'?Number(requested||miniPorts[profile.region]):miniPorts[profile.region]+100;
  if(!Number.isInteger(port)||port<1024||port>65535)throw fail('调试端口无效。','PORT');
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
  const open=async recompile=>{
    progress({step:recompile?'重新编译小程序':'打开小程序工程',note:profile.name+' · '+source.branch+' · '+source.commit.slice(0,8)+'。首次打开请核对项目来源，在 IDE 手动信任该工程。'});
    await cli(ide,['auto','--project',source.dir,'--auto-port',String(port)],signal);
    for(let i=0;i<35&&!await occupied(port);i++)await sleep(800,undefined,{signal});
    identity=await owner(ide,port,signal);
    if(!identity)throw fail('未取得 IDE 调试端口。首次进入请核对并信任该工程，然后继续任务。','ATTACH');
  };
  if(busy){
    identity=await owner(ide,port,signal);
    if(!identity||previous?.signature!==signature||previous?.owner!==identity)
      throw fail('端口 '+port+' 被其他会话占用，已保留原会话。请在设置调整端口或关闭占用窗口后继续。','BUSY');
  }else await open(false);
  const metadata=()=>({format:1,signature,owner:identity,port,branch:source.branch,commit:source.commit,
    project:source.dir,ide,profile:profile.key,ready:false});
  const verify=async()=>{
    await atomic(record,JSON.stringify(metadata()));
    progress({step:'验证 IDE 调试连接',note:'核对 AppID、基础库、当前环境与模拟器页面'});
    for(let i=0;i<3;i++){
      await verifyOwner();
      try{await probe(port,profile,signal);return;}
      catch(e){
        if(!['ATTACH','BLANK'].includes(e.code)||i===2)throw e;
        await sleep(1600,undefined,{signal});
      }
    }
  };
  try{await verify();}
  catch(e){
    // A TCP handshake alone is insufficient. Only recover the clean, managed
    // checkout just opened for this task. Never restart another user's IDE.
    signal.throwIfAborted();
    if(e.code!=='BLANK'||busy||!source.managed||dirname(source.dir)!==base||
       !/^[a-f0-9]{16}(?:-[A-Za-z0-9]{6})?$/.test(basename(source.dir))||
       !await canRefresh(source,signal))throw e;
    await verifyOwner();
    progress({step:'检测到首次打开白屏',note:'正在重新打开本轮工程并编译，仅重试一次。'});
    await cli(ide,['close','--project',source.dir],signal);
    for(let i=0;i<20&&await occupied(port);i++)await sleep(500,undefined,{signal});
    if(await occupied(port))throw fail('调试会话尚未退出，已停止重试。请在开发者工具点击编译。','BUSY');
    await open(true);
    await verify();
  }
  await verifyOwner();
  await atomic(record,JSON.stringify({...metadata(),ready:true,checkedAt:Date.now()}));
  return port;
}

// Only the Codex descendants of a verified run receive its session. The
// persisted descriptor is not an instruction to execute a local program.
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
    const managed=join(home,'本地数据','wechat',wechatVersion);
    if(relative(env.QA_WECHAT_DEVTOOLS_DIR||'.',row.ide)&&relative(managed,row.ide))return false;
    await checkMiniSource(row.project,profile);
    Object.assign(env,{[name]:row.project,QA_WECHAT_DEVTOOLS_DIR:row.ide,[portKey(region)]:String(row.port),
      PICO_MINI_PROFILE:key,PICO_MINI_COMMIT:row.commit});
    return true;
  }catch{return false;}
}
