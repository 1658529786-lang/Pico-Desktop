// The project normally owns its short-lived RemoteXPC session. A standard
// Windows account can instead use an explicitly authorized Appium console.
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFile,lstat,realpath} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {ps,listening} from './system.mjs';
import {hash,inside,runtimePaths} from './config.mjs';

const x='node_modules/appium-xcuitest-driver/',tap=x+'node_modules/appium-ios-tuntap/';
const program=x+'scripts/tunnel-creation.mjs';
const pins={
  'node/node.exe':'48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e',
  [program]:'4579a47e1f2e9b2d99a17471d740f68264cb65ab8435b92652debf6b5bb89104',
  [tap+'prebuilds/win32-x64/appium-ios-tuntap.node']:'b58c7267ae75772cb64479f1df1124352f5cf7287378ca2cbab6d3d38a4d6c88',
  [tap+'vendor/wintun/bin/amd64/wintun.dll']:'e5da8447dc2c320edc0fc52fa01885c103de8c118481f683643cacc3220dafce'
};
const valid=s=>typeof s==='string'&&/^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(s);
const portOk=v=>Number.isInteger(v)&&v>0&&v<=65535;
export async function registryPort(rt){
  // Match work/ios-native-touch.mjs, including installations that override 43000.
  const modules=process.platform==='darwin'?runtimePaths(rt).modules:join(rt,'node_modules');
  if(!modules)throw Error('请配置 Appium 模块目录。');
  const u=pathToFileURL(join(modules,'@appium/strongbox/build/lib/index.js')).href;
  const {strongbox,BaseItem}=await import(u);
  const n=Number(await new BaseItem('tunnelRegistryPort',strongbox('appium-xcuitest-driver')).read());
  return portOk(n)?n:43000;
}
export async function getRegistry(port,fetcher=fetch){
  if(!portOk(port))return null;
  // Get the catalog once. Never send a serial to an unknown process on a port.
  try{
    const response=await fetcher('http://127.0.0.1:'+port+'/remotexpc/tunnels',{
      redirect:'error',signal:AbortSignal.timeout(1200),credentials:'omit',cache:'no-store'});
    if(!response.ok)return null;
    let size=0;const parts=[];
    for await(const c of response.body){
      if((size+=c.length)>2*1024*1024)return null;
      parts.push(c);
    }
    const v=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if(Number.isInteger(v.metadata?.activeTunnels)&&Number.isInteger(v.metadata?.totalTunnels)&&
      v.tunnels&&typeof v.tunnels==='object'&&!Array.isArray(v.tunnels))return v.tunnels;
  }catch{}
  return null;
}
export function checkRegistry(tunnels,serial,elevated){
  if(!valid(serial))return 'unknown';
  if(tunnels===undefined)return elevated?'onDemand':'approval';
  if(!tunnels)return 'occupied';
  const entry=tunnels[serial];
  if(entry?.udid===serial&&typeof entry.address==='string'&&entry.address&&portOk(entry.rsdPort)&&
    entry.services&&Object.keys(entry.services).length)return 'ready';
  return 'pending';
}
export async function tunnelProbe(rt,elevated){
  let port,tunnels;
  try{
    port=await registryPort(rt);
    if(await listening(port,350))tunnels=await getRegistry(port);
  }catch{return ()=>({tunnel:'unknown'});}
  return serial=>({tunnel:checkRegistry(tunnels,serial,process.platform==='darwin'||elevated),port});
}
export const tunnelLabels={
  ready:'隧道已连接',onDemand:'执行时自动连接',approval:'待授权',pending:'等待设备服务',occupied:'端口被占用',unknown:'待核对',opening:'正在准备…'
};
export const tunnelWarnings={
  approval:'iPhone 原生控制需要管理员授权，可在设备详情启动隧道。Web 检查器可独立使用。',
  pending:'设备隧道还未识别这台手机。请解锁手机，或在原隧道结束后重新连接。',
  occupied:'本机设备隧道端口已被其他进程占用，请核对后重新检测。',
  unknown:'暂时无法核对 iPhone 原生控制环境，请检查连接和 Appium。',opening:'正在准备 iPhone 原生控制…'
};

export async function verifiedTools(rt){
  const base=await realpath(rt);
  for(const [name,digest] of Object.entries(pins)){
    const f=join(base,name);
    const info=await lstat(f).catch(()=>null);
    if(!info?.isFile()||info.size>150*1024*1024||!inside(base,await realpath(f))||
      hash(await readFile(f))!==digest)throw Error('随附的 iPhone 连接工具校验失败，请使用安装包修复。');
  }
  return {node:join(base,'node','node.exe'),script:join(base,program)};
}
// The command line is fixed. No terminal input, project code, settings,
// saved credentials, Node options or user-provided file paths are accepted.
export function consoleArgs(rt,serial,port){
  if(!valid(serial)||!portOk(port))throw Error('请重新确认当前 iPhone。');
  return ['--no-global-search-paths',join(resolve(rt),program),'--tunnel-registry-port',String(port),'--udid',serial];
}
const start=String.raw`$exe=$env:PICO_TUNNEL_NODE
$argv=$env:PICO_TUNNEL_ARGS
if ((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'Valid') { throw 'Invalid signature' }
Start-Process -FilePath $exe -ArgumentList $argv -WorkingDirectory $env:PICO_TUNNEL_CWD -Verb RunAs -WindowStyle Normal -ErrorAction Stop`;
export async function openConsole(rt,serial,port){
  const {node,script}=await verifiedTools(rt);
  const args=consoleArgs(rt,serial,port);
  args[1]=script;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:systemroot|systemdrive|windir|temp|tmp|comspec|userprofile|homedrive|homepath|localappdata|appdata|programdata|programfiles|programfiles\(x86\)|programw6432|pathext|username|userdomain|os|processor_architecture)$/i.test(k)));
  env.PATH=join(process.env.SystemRoot,'System32')+';'+process.env.SystemRoot;
  env.PICO_TUNNEL_NODE=node;env.PICO_TUNNEL_CWD=dirname(script);
  env.PICO_TUNNEL_ARGS=args.map(s=>'"'+s+'"').join(' ');
  // This is an interactive Appium console the user can close with Ctrl+C.
  // Only the user's explicit, separately confirmed command reaches this line.
  await ps(start,{env,timeout:120000,cwd:dirname(script)}).catch(()=>{throw Error('未能打开设备隧道，请核对 Windows 授权及组件签名。');});
}
export async function waitForTunnel(port,serial,active,read=getRegistry,deadline=Date.now()+60000){
  do{
    if(!active())throw Error('手机已断开或项目已切换，请关闭本次隧道窗口。');
    if(checkRegistry(await read(port),serial,false)==='ready')return;
    await delay(1000);
  }while(Date.now()<deadline);
  throw Error('尚未读到本机的设备服务，请核对隧道窗口、开发者模式和信任状态，再点重新检测。');
}
