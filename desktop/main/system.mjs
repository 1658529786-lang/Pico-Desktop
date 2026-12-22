import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readdir,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {macProcesses} from './macos.mjs';
import {cpus} from 'node:os';
import {createConnection} from 'node:net';
import {executionEnv,findBinary,powershell,runtimePaths} from './config.mjs';
const exec=promisify(execFile);
const mac=process.platform==='darwin';
const nativePath=s=>mac?s.replace(/\.exe$/i,''):s;
const utf8="[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop';";
const options={windowsHide:true,maxBuffer:1024*1024,encoding:'utf8',timeout:9500};
export const ps = async(script,opts={})=>(await exec(powershell,['-NoLogo','-NonInteractive','-NoProfile','-Command',utf8+script],{...options,...opts})).stdout.trim();
export function mask(id) {
  return !id?'未知':id.length<7?'••'+id.slice(-2):id.slice(0,3)+'••••'+id.slice(-4);
}
export function parseAdb(output) {
  return output.split(/\r?\n/u).flatMap(line=>{
    const [,serial,state,info]=/^([a-zA-Z0-9_.:[\]-]+)\s+(device|offline|unauthorized|recovery|sideload|bootloader|no permissions|authorizing|rescue|detached|connecting)(.*)$/u.exec(line.trim())||[];
    if(!serial)return [];
    const rawModel=info.match(/\bmodel:([^\s]+)/)?.[1]||'';
    const model=/^[A-Z]{3}_AN\d{2}$/.test(rawModel)?rawModel.replace('_','-'):rawModel.replaceAll('_',' ');
    return [{platform:'android',serial,name:model||(serial.startsWith('emulator-')?'Android 模拟器':'Android 设备'),
      simulated:/^(?:emulator-|127\.0\.0\.1:|localhost:)/.test(serial)||/sdk_gphone|Android SDK built for/i.test(model||''),
      hint:({unauthorized:'请在手机允许 USB 调试',authorizing:'请在手机确认 USB 调试授权',offline:'ADB 离线，请解锁手机并重插数据线',connecting:'ADB 正在连接，请稍候'})[state]||'',
      connection:serial.includes(':')?'无线调试':serial.startsWith('emulator-')?'模拟器':'USB',
      state,online:state==='device',label:({device:'在线',unauthorized:'待授权',offline:'离线',connecting:'连接中',authorizing:'待授权','no permissions':'无权限'})[state]||state}];
  });
}
export function parseIos(output) {
  const v=JSON.parse(output);
  if(!Array.isArray(v.deviceList))throw new Error('Apple USB 未返回设备列表。');
  return v.deviceList.filter(s=>/^[a-f0-9-]{16,64}$/i.test(s)).map((serial,i)=>({
    platform:'ios',serial,name:'iPhone'+(v.deviceList.length>1?' '+(i+1):''),connection:'USB',state:'connected',online:true,label:'已连接'}));
}
export function listening(port,timeout=800) {
  return new Promise(accept=>{
    const socket=createConnection({host:'127.0.0.1',port:Number(port)});
    const stop=ok=>{socket.destroy();accept(ok);};
    socket.setTimeout(timeout,()=>stop(false));
    socket.once('connect',()=>stop(true)).once('error',()=>stop(false));
  });
}
// Query the already-running adb server without restarting it when its version
// differs from the bundled client. No launch, unlock or input is performed.
export async function adbServerList() {
  return new Promise((accept,reject)=>{
    const socket=createConnection({host:'127.0.0.1',port:5037});
    let data=Buffer.alloc(0);
    const fail=()=>{socket.destroy();reject(new Error('ADB 设备列表不可读。'));};
    socket.setTimeout(3000,fail);
    socket.once('error',fail).once('end',fail);
    socket.once('connect',()=>socket.write('000ehost:devices-l'));
    socket.on('data',chunk=>{
      data=Buffer.concat([data,chunk]);
      if(data.length<8)return;
      if(data.toString('ascii',0,4)!=='OKAY')return fail();
      const len=Number.parseInt(data.toString('ascii',4,8),16);
      if(!Number.isSafeInteger(len)||len>65535)return fail();
      if(data.length>=8+len){socket.destroy();accept(data.toString('utf8',8,8+len));}
    });
  });
}
export async function devices(rt,config,adbLauncher) {
  const env=executionEnv(rt,config);
  const issues=[],items=[];
  const check=async platform=>{
    if(!config.enabled.includes(platform))return;
    const android=platform==='android';
    const bin=android?(env.ANDROID_HOME?join(env.ANDROID_HOME,'platform-tools',nativePath('adb.exe')):findBinary(nativePath('adb.exe'))):env.HOSPITAL_IOS_GO_IOS;
    try {
      if(android&&await listening(5037)) {
        items.push(...parseAdb(await adbServerList()));return;
      }
      if(!bin||!existsSync(bin))throw new Error('路径无效');
      // ADB can daemonize. Only when there is no existing server, ask for
      // a copy outside the versioned application directory to start it.
      const client=android&&adbLauncher&&!mac?await adbLauncher(bin):bin;
      const {stdout}=await exec(client,android?['devices','-l']:['list'],{...options,cwd:dirname(client),timeout:5500});
      items.push(...(android?parseAdb(stdout):parseIos(stdout)));
    } catch {
      issues.push({platform,text:android?'ADB 暂不可用，请检查 SDK 目录与 5037 端口。':mac?'未连接 iPhone，请检查 go-ios、USB 与设备信任状态。':'未连接 Apple USB 服务，请核对 Apple 设备驱动和信任状态。'});
    }
  };
  await Promise.all([check('android'),check('ios')]);
  for(const device of items)device.selected=(device.platform==='android'?env.TEST_ANDROID_UDID:env.TEST_IPHONE_UDID)===device.serial;
  return {items:items.sort((a,b)=>a.platform.localeCompare(b.platform)||a.serial.localeCompare(b.serial)),issues,checkedAt:Date.now()};
}
// Classify at the OS boundary. Process arguments can contain tokens and should
// never enter the renderer, logs, or any saved snapshot.
const processQuery=String.raw`
$rows = Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,ParentProcessId,CommandLine,WorkingSetSize,KernelModeTime,UserModeTime,CreationDate -Filter "Name='node.exe' OR Name='codex.exe' OR Name='claude.exe' OR Name='claude-code.exe' OR Name='Agent HUD.exe' OR Name='agent-hud-engine.exe' OR Name='WorkBuddy.exe' OR Name='python.exe' OR Name='pythonw.exe' OR Name='adb.exe' OR Name='wechatdevtools.exe' OR Name='HBuilderX.exe' OR Name='ios.exe' OR Name='appium.exe' OR Name='git.exe' OR Name='java.exe' OR Name='scrcpy.exe' OR Name='Cursor.exe' OR Name='Code.exe' OR Name='chrome.exe' OR Name='msedge.exe' OR Name='ChatGPT.exe'"
$items = foreach($p in $rows) {
  $cmd = [string]$p.CommandLine
  $name = [IO.Path]::GetFileNameWithoutExtension($p.Name)
  $kind='工具'
  if($name -match '^(Codex|Claude|claude-code|WorkBuddy|Cursor|ChatGPT)$') {
    if($cmd -match '--type=|--crashpad|sandbox-helper'){continue}
    $kind='Agent'
    if($cmd -match 'app-server'){$name+=' · 服务'}
  } elseif($name -match '^(node|python|pythonw|java)$'){
    if($cmd -match 'regression-mcp\.mjs'){$name='回归 MCP'}
    elseif($cmd -match 'qa-service\.mjs'){$name='提测服务'}
    elseif($cmd -match 'agent\.mjs'){$name='测试执行器'}
    elseif($cmd -match 'appium|uiautomator'){$name='Appium'}
    elseif($cmd -match 'pymobiledevice|webinspector'){$name='iOS Web Inspector'}
    elseif($cmd -match 'minium|pytest|loop\.regions'){$name='小程序测试'}
    elseif($cmd -match 'playwright'){$name='Playwright'}
    elseif($cmd -match 'claude-code|claude\.js'){$name='Claude Code'}
    elseif($cmd -match 'bridge\.mjs'){$name='Pico · MCP'}
    elseif($cmd -match '[\\/]work[\\/]run-[\w-]+\.mjs'){$name='自动化脚本'}
    elseif($cmd -match 'junit-platform|surefire'){$name='Java 测试'}
    else{continue}
    $kind='测试'
  } elseif($name -match '^(adb|ios|scrcpy|appium)$'){$kind='设备'}
    elseif($name -eq 'Agent HUD' -and $cmd -match '--mcp'){continue}
    elseif($name -match '^(chrome|msedge)$'){
      if($cmd -match '--type=' -or $cmd -notmatch 'playwright|--enable-automation|--remote-debugging-port|[\\/]Codex[\\/]'){continue}
      $name+=' · 自动化';$kind='测试'
    } elseif($name -eq 'git' -and $cmd -notmatch 'clone|fetch|pull'){continue}
    elseif($name -eq 'Code' -or $cmd -match '--type='){continue}
  [pscustomobject]@{pid=[int]$p.ProcessId;parent=[int]$p.ParentProcessId;name=$name;kind=$kind;memory=[math]::Round([double]$p.WorkingSetSize/1048576,1);ticks=([double]$p.KernelModeTime+[double]$p.UserModeTime)/10000;started=([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()}
}
$sid = if(@($items | Where-Object {$_.name -eq 'Agent HUD'}).Count){[Security.Principal.WindowsIdentity]::GetCurrent().User.Value}else{''}
[Console]::Write((ConvertTo-Json -InputObject @{items=@($items);sid=$sid} -Depth 4 -Compress))
`;
export class ProcessMonitor {
  constructor(){this.prior=new Map();this.snapshot={items:[],checkedAt:0};this.cores=cpus().length||1;}
  async read() {
    try {
      if(mac)return this.snapshot=await macProcesses();
      const meta=JSON.parse(await ps(processQuery,{timeout:20000})),now=Date.now(),rows=meta.items;
      this.hostSid=meta.sid;
      const current=new Map();
      const items=rows.map(({ticks,...item})=>{
        const prev=this.prior.get(item.pid);
        current.set(item.pid,{at:now,ticks,started:item.started});
        const cpu=prev&&prev.started===item.started?Math.min(100,Math.max(0,100*(ticks-prev.ticks)/(now-prev.at)/this.cores)):null;
        const name=/^agent[- ]hud$/i.test(item.name)?'Pico HUD':/^agent-hud-engine$/i.test(item.name)?'Pico HUD · 会话服务':item.name;
        return {...item,name,cpu};
      });
      this.prior=current;
      this.snapshot={items:items.sort((a,b)=>(b.cpu??0)-(a.cpu??0)||b.started-a.started),checkedAt:now};
    } catch {this.snapshot={...this.snapshot,error:'系统进程采样暂不可用，显示上次结果。'};}
    return this.snapshot;
  }
}
import {discoverWechat,isPinnedIde} from '../shared/local-tools.mjs';
async function desktopInstalled(){
  // The protocol handler identifies the desktop app without opening it.
  // Browser access itself can only be checked inside the assigned chat.
  if(!process.versions.electron)return false;
  try{return !!(await import('electron')).app.getApplicationNameForProtocol('codex://');}
  catch{return false;}
}
export async function reviewToolStatus(rt,config,needs){
  const status={};
  if(needs.includes('web'))status.web=await desktopInstalled();
  if(needs.includes('mini')){
    if(!config.values?.QA_WECHAT_DEVTOOLS_DIR)await discoverWechat();
    status.mini=isPinnedIde(executionEnv(rt,config).QA_WECHAT_DEVTOOLS_DIR);
  }
  return status;
}
export async function detect(rt,config) {
  if(!config.values?.QA_WECHAT_DEVTOOLS_DIR)await discoverWechat();
  const p=runtimePaths(rt),env=executionEnv(rt,config);
  const local=process.env.LOCALAPPDATA||'';
  const codexBin=join(local,'OpenAI','Codex','bin');
  const versions=mac?[]:await readdir(codexBin).catch(()=>[]);
  const clients=await Promise.all(versions.map(async v=>{
    const path=join(codexBin,v,'codex.exe');
    return {path,at:(await stat(path).catch(()=>null))?.mtimeMs||0};
  }));
  const codex=config.codex||(!mac&&findBinary('codex.exe',...clients.sort((a,b)=>b.at-a.at).map(c=>c.path)))||p.codex;
  const desktop=await desktopInstalled();
  const has=(path,...parts)=>!!path&&existsSync(nativePath(join(path,...parts)));
  const rows=[
    ['node','Node.js 24 · SQLite',has(p.node),'CLI、原任务和服务队列'],
    ['git','Git',has(p.git),mac?'本机 Git':'内置仓库客户端'],
    ['agent','Pico HUD',true,'已内置 · 随工作台运行'],
    ['codex','Codex',has(codex),codex===p.codex?'随包 CLI · 首次运行需本人登录':'本机 CLI · 复用当前用户登录'],
    ['android','Android · ADB',has(env.ANDROID_HOME,'platform-tools/adb.exe'),'连接手机后开启 USB 调试'],
    ['android','Appium · UiAutomator2',has(env.APPIUM_MCP_NODE_MODULES,'appium-mcp/dist/index.js')&&has(env.JAVA_HOME,'bin/java.exe'),'原生自动化驱动与 Java'],
    ['ios','iOS · go-ios',has(env.HOSPITAL_IOS_GO_IOS),mac?'内置设备工具，首次连接需在手机上确认信任':'需 Apple USB 驱动和手机信任'],
    ['ios','Web Inspector',has(env.HOSPITAL_IOS_INSPECTOR_PYTHON),'真机还需开启 Web 检查器，原生操作需签名 WDA'],
    ['web','Codex 桌面端',desktop,'执行会话核对普通浏览器连接和原页'],
    ['mini','Minium · pytest',has(env.MINIAPP_MINIUM_PYTHON),'执行时核验脚本、版本与地域'],
    ['mini','微信开发者工具',isPinnedIde(env.QA_WECHAT_DEVTOOLS_DIR),'需登录指定版本 1.06.2504010，并打开已授权工程'],
    ['data','PowerShell 7',has(p.pwsh),mac?'macOS 15 起使用内置版，早期系统读取本机 PowerShell 7':'项目脚本使用随包版本，遵循本机执行策略'],
    ['data','Python · Excel',has(env.PRD_SPREADSHEET_PYTHON),'XLSX、文本导入和报告'],
    ['data','DMS 只读适配器',has(env.QA_DMS_SCRIPT),'查询时需个人密钥和授权实例'],
    ['source','Vue · TypeScript · UnoCSS',has(rt,'frontend/node_modules/typescript/lib/typescript.js')&&has(rt,'frontend/node_modules/vue/package.json')&&has(rt,'frontend/node_modules/unocss/package.json'),'使用项目或随包依赖，执行时核对锁文件'],
    ['source','JDK · Maven',has(env.JAVA_HOME,'bin/javac.exe')&&has(env.HOSPITAL_WHITEBOX_MAVEN_HOME),'独立仓库按项目锁文件补齐业务依赖'],
  ];
  return {codex,items:rows.map(([id,name,ready,detail])=>({id,name,ready,detail})),
    browser:desktop?'Codex 桌面端':'',sdk:env.ANDROID_HOME,git:p.git};
}
