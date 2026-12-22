import {readFile,stat,lstat,realpath,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {inflateRaw} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {devices,ps,listening} from './system.mjs';
import {tunnelProbe,tunnelLabels,tunnelWarnings,openConsole,waitForTunnel} from './ios-tunnel.mjs';
import {readLocks,deviceGate,deviceId,applyBusy,DeviceHistory} from './readiness.mjs';
import {runtimePaths,executionEnv,readJson,atomic,hash,inside} from './config.mjs';

const exec=promisify(execFile),unpack=promisify(inflateRaw);
const repairRoot=fileURLToPath(new URL('../repair/',import.meta.url));
const opts={windowsHide:true,encoding:'utf8',maxBuffer:2*1024*1024,timeout:7500};
export const tools=['android/platform-tools/adb.exe','android/platform-tools/AdbWinApi.dll','android/platform-tools/AdbWinUsbApi.dll','android/platform-tools/libwinpthread-1.dll','ios/ios.exe'];
export async function ensureBinaries(rt,source=repairRoot,repair=true,platform=''){
  const manifest=await readJson(join(source,'manifest.json'));
  if(!manifest)throw new Error('需要修复安装包中的设备组件。');
  const changed=[];
  for(const name of tools){
    if(platform&&!name.startsWith(platform+'/'))continue;
    const path=join(rt,name),info=await lstat(path).catch(()=>null);
    let parent=dirname(path);
    while(!existsSync(parent)&&parent!==dirname(parent))parent=dirname(parent);
    if(!inside(await realpath(rt),await realpath(parent)))throw new Error('不能读写应用外目录。');
    if(info&&!info.isFile())throw new Error('设备组件路径异常。');
    if(info&&hash(await readFile(path))===manifest[name])continue;
    if(!repair)throw Error('设备组件缺失或损坏，自动准备已关闭。');
    const bytes=await unpack(await readFile(join(source,name+'.bin')),{maxOutputLength:128*1024*1024});
    if(hash(bytes)!==manifest[name])throw new Error('内置修复副本校验失败。');
    if(!inside(await realpath(rt),await realpath(dirname(path)).catch(()=>dirname(path))))throw new Error('不能写入应用外目录。');
    await atomic(path,bytes);changed.push(name);
  }
  return changed;
}
// Leave a running server usable by other clients when Pico is updated.
// Only Pico's bundled adb is staged. External SDK paths stay user-managed.
export async function adbServerBinary(home,rt,bin,source=repairRoot){
  const target=tools[0];
  if(resolve(bin).toLowerCase()!==resolve(rt,target).toLowerCase())return bin;
  const desc=await readJson(join(source,'manifest.json'));
  const files=tools.filter(name=>name.startsWith('android/'));
  const key=hash(JSON.stringify(files.map(n=>desc[n]))).slice(0,16);
  const folder=join(home,'adb-'+key);
  await mkdir(folder).catch(e=>{if(e.code!=='EEXIST')throw e;});
  if(!(await lstat(folder)).isDirectory()||!inside(await realpath(home),await realpath(folder)))throw Error('ADB 服务目录异常。');
  await ensureBinaries(folder,source,true,'android');
  return join(folder,target);
}
// All queries are read-only and limited to the project app and UI automation
// server. Nothing is launched, unlocked, installed or tapped by a status probe.
export function androidStatus({release,level,packages,server,harmony}){
  const version=/^\d+(?:\.\d+){0,3}$/.test(release)?release:'';
  const sdk=/^\d{1,3}$/.test(level)?Number(level):null;
  const target=packages==null||/error|exception|not found/i.test(packages)?null:packages.split(/\r?\n/).includes('package:com.hntgnh.health');
  const externalBusy=/^\d+(?:\s+\d+)*$/.test(server||'');
  const hint=sdk!=null&&sdk<26?'当前 UiAutomator2 需要 Android 8.0 或更高版本':
    target===false?'未发现目标 App，请核对安装包':!sdk||target==null?'尚未核实系统版本或目标 App，请解锁设备后重新检测':'';
  return {version,sdk,target,externalBusy,hint,...(/^\d{1,2}(?:\.\d{1,3}){1,3}$/.test(harmony)?{harmony}:{})};
}
export async function androidDetail(bin,serial){
  if(!bin||!/^[a-zA-Z0-9_.:[\]-]{1,128}$/.test(serial))return androidStatus({});
  const shell=async(...args)=>exec(bin,['-s',serial,'shell',...args],{...opts,timeout:4300}).then(r=>r.stdout.trim(),()=>null);
  const [release,level,packages,server,harmony]=await Promise.all([
    shell('getprop','ro.build.version.release'),shell('getprop','ro.build.version.sdk'),
    // A work profile or app clone may deny shell access even though the
    // foreground user has the package. Never inspect another user's apps.
    shell('pm','list','packages','--user','current','com.hntgnh.health'),shell('pidof','io.appium.uiautomator2.server'),
    shell('getprop','hw_sc.build.platform.version')
  ]);
  return androidStatus({release,level,packages,server,harmony});
}
const pnp=String.raw`
$items=Get-CimInstance -ClassName Win32_PnPEntity -Property Name,PNPClass,PNPDeviceID,Present,ConfigManagerErrorCode -Filter "Present = TRUE AND (PNPClass = 'WPD' OR PNPDeviceID LIKE 'USB\\VID_05AC&PID_12%' OR Name LIKE '%Android%' OR Name LIKE '%iPhone%' OR Name LIKE '%ADB Interface%')"
$ios=$false
$android=$false
$huaweiCount=0
$huaweiModel=''
foreach($d in $items){
  if($d.PNPClass -eq 'WPD' -and $d.PNPDeviceID -match 'VID_12D1' -and $d.Name -match '^(?:Hi |HUAWEI |WIKO |荣耀|华为|畅享)'){
    $huaweiCount++
    $huaweiModel=$d.Name
  }
  if($d.Name -match 'iPhone|Apple Mobile Device USB|iPad' -or $d.PNPDeviceID -match '^USB\\VID_05AC&PID_12'){ $ios=$true }
  elseif($d.Name -match 'Android|ADB Interface' -or ($d.PNPClass -eq 'WPD' -and $d.PNPDeviceID -match 'VID_(18D1|04E8|12D1|2717|22D9|2A70|2D95|22B8|0BB4|17EF|2B0E|19D2|2A45|2D4D|1949|2E04)')){$android=$true}
}
$service=Get-Service -Name 'Apple Mobile Device Service' -ErrorAction SilentlyContinue
$installed=$null -ne $service
if($ios -and !$installed){ try{$installed=$null -ne (Get-AppxPackage -Name AppleInc.AppleDevices -ErrorAction SilentlyContinue | Select-Object -First 1)}catch{} }
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$admin=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if($huaweiCount -ne 1){$huaweiModel=''}
[Console]::Write((ConvertTo-Json -Compress -InputObject @{ios=$ios;android=$android;huaweiModel=$huaweiModel;driver=$installed;service=[string]$service.Status;disabled=([string]$service.StartType -eq 'Disabled');admin=$admin}))
`;
export async function probeUsb(){
  return JSON.parse(await ps(pnp,{timeout:15000}));
}
export function normalizeIosInfo(raw){
  let result;
  try{result=JSON.parse(raw);}catch{return null;}
  const info=result?.Value||result?.value||result;
  const product=String(info?.ProductType||'');
  const version=String(info?.ProductVersion||'');
  if(!/^i(?:Phone|Pad|Pod)\d{1,2},\d{1,2}$/.test(product)||!/^\d+(?:\.\d+){0,3}$/.test(version))return null;
  return {product,version};
}
const productNames=new Map();
export async function appleName(rt,product){
  // Use the device table that ships with pymobiledevice3. Never record the
  // owner's personal display name from the phone.
  if(!productNames.has(rt))productNames.set(rt,readFile(join(rt,'python/Lib/site-packages/pymobiledevice3/irecv_devices.py'),'utf8')
    .then(src=>new Map([...src.matchAll(/product_type="(i(?:Phone|Pad|Pod)\d+,\d+)"[^)]{1,220}?display_name="([^"]+)"/g)].map(m=>[m[1],m[2]])))
    .catch(()=>new Map()));
  return (await productNames.get(rt)).get(product)||product.replace(/^([a-zA-Z]+)/,'$1 ');
}
// go-ios writes the image inventory to stderr as JSON log lines, including
// unrelated warnings. Never save or log image signatures or device identifiers.
export function imageStatus(output){
  let empty=false;
  for(const line of output.split(/\r?\n/)){
    let v;
    try{v=JSON.parse(line);}catch{continue;}
    if(v.msg==='image signature'&&v.signature)return true;
    if(v.msg==='none'&&v.level==='INFO')empty=true;
    if(/^(?:ERROR|FATAL)$/i.test(v.level))return null;
  }
  return empty?false:null;
}
export async function developerState(program,serial){
  const read=(...args)=>exec(program,[...args,'--udid='+serial],opts).catch(()=>null);
  const [mode,images]=await Promise.all([read('devmode','get'),read('image','list')]);
  let developer=null;
  try{
    const flag=JSON.parse(mode.stdout).DeveloperModeEnabled;
    if(typeof flag==='boolean')developer=flag;
  }catch{}
  return {developer,image:images?imageStatus(images.stdout+'\n'+images.stderr):null};
}
export function needsImage(d){
  const major=Number(d?.version?.split('.')[0]);
  return d?.platform==='ios'&&d.online&&d.wda===true&&d.developer===true&&d.image===false&&
    !d.trustNeeded&&major>=17&&major<27;
}
export async function mountDeveloperImage(rt,program,serial){
  if(!/^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(serial))throw Error('请重新检测 iPhone。');
  const first=await developerState(program,serial);
  if(first.image===true)return;
  if(first.developer!==true||first.image!==false)throw Error('请解锁并检查开发者模式后重新检测。');
  // Use the same device selector as Web Inspector. Keep the Apple pairing
  // directory and system networking settings, never forward project secrets.
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(?:path|systemroot|systemdrive|windir|temp|tmp|comspec|userprofile|homedrive|homepath|localappdata|appdata|programdata|https_proxy|no_proxy|home|tmpdir|lang)$/i.test(key)));
  env.PYMOBILEDEVICE3_UDID=serial;env.PYTHONUTF8='1';
  const result=await exec(runtimePaths(rt).python,['-I','-B','-m','pymobiledevice3','mounter','auto-mount'],
    {...opts,env,timeout:180000}).catch(()=>null);
  const after=await developerState(program,serial);
  if(after.image!==true)throw Error(result?'暂未确认开发者镜像，请重新检测。':'准备开发者镜像失败。请核对手机已解锁、开发者模式和网络后重试。');
}
export async function iosDetail(program,serial){
  const udid='--udid='+serial;
  let meta;
  try{const {stdout}=await exec(program,['info','lockdown',udid],opts);meta=normalizeIosInfo(stdout);}
  catch{return {hint:'请解锁 iPhone 并信任这台电脑，然后重新检测',trustNeeded:true};}
  let wda=null,target=null;
  try{
    const {stdout}=await exec(program,['apps','--list',udid],{...opts,timeout:11000,maxBuffer:8*1024*1024});
    if(stdout.trim().length>3&&!/cannot connect|device is locked|error.*lockdown|pairingdialog/i.test(stdout)){
      wda=/\bcom\.hntgnh\.qa\.wda(?:\.xctrunner)?\b/i.test(stdout);
      target=/\bcom\.hntgnh\.health\b/i.test(stdout);
    }
  }catch{/* Access may require confirmation on the connected device. */}
  const native=meta&&wda!==null?await developerState(program,serial):{};
  const major=Number(meta?.version?.split('.')[0]);
  const hint=target===false?'未发现目标 App，请核对安装包':major&&major<17?'随包的原生控制需要 iOS 17 或更高版本':
    native.developer===false?'请在手机的「隐私与安全性」中开启开发者模式':
    wda===false?'缺少已签名的 WebDriverAgent，原生操作需要先安装':
    native.image===false&&major>=17&&major<27?'未挂载开发者镜像，请在设备详情准备原生控制环境':
    !meta||wda===null?'请解锁并信任此电脑，核对 iOS 调试权限':'';
  return {...meta,...native,wda,target,hint,trustNeeded:!meta&&wda===null};
}
export async function installAppleDevices(){
  const winget=join(process.env.LOCALAPPDATA||'','Microsoft','WindowsApps','winget.exe');
  if(!existsSync(winget))throw new Error('未找到应用安装程序，请从 Microsoft Store 安装 Apple 设备。');
  try{
    await exec(winget,['install','--exact','--id','9NP83LWLPZ9K','--source','msstore','--silent','--disable-interactivity'],{...opts,timeout:240000});
  }catch{throw new Error('需要在 Microsoft Store 完成安装或确认许可，随后将自动重新检测。');}
}
export async function startAppleService(){
  // No elevation and no change to the service's startup mode.
  const state=await ps(String.raw`$s=Get-Service -Name 'Apple Mobile Device Service'
if ($s.Status -eq 'Stopped' -and $s.StartType -ne 'Disabled') { Start-Service -InputObject $s -ErrorAction Stop }
$s.Refresh()
[Console]::Write([string]$s.Status)`,{timeout:18000}).catch(()=>'');
  if(state!=='Running')throw new Error('Apple 移动设备服务未启动。请检查 Windows 服务权限，启动后会自动识别。');
}
// An early compatibility check only. iOS verifies the actual signing chain.
// Compare device hashes inside the helper. Never print profile contents or UDIDs.
const inspectIpa=String.raw`import sys,zipfile,plistlib,re,datetime,hashlib
def stop(reason):
 print(reason)
 sys.exit(0)
with zipfile.ZipFile(sys.argv[1]) as ipa:
 names=[v for v in ipa.namelist() if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist",v)]
 if len(names)!=1 or ipa.getinfo(names[0]).file_size>1000000:stop("FORMAT")
 base=names[0][:-10]
 meta=plistlib.loads(ipa.read(names[0]))
 bid=meta.get('CFBundleIdentifier','')
 if bid=='com.hntgnh.health':stop("BUSINESS")
 if bid not in ('com.hntgnh.qa.wda.xctrunner','com.hntgnh.qa.wda'):stop("BUNDLE")
 if base+'_CodeSignature/CodeResources' not in ipa.namelist():stop('SIGN')
 provision=base+'embedded.mobileprovision'
 if ipa.namelist().count(provision)!=1 or ipa.getinfo(provision).file_size>4000000:stop("SIGN")
 raw=ipa.read(provision)
 profile=plistlib.loads(raw[raw.index(b'<?xml'):raw.index(b'</plist>')+8])
 if profile['ExpirationDate']<=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None):stop('EXPIRED')
 team=profile['Entitlements'].get('application-identifier','').partition('.')[2]
 if not (team==bid or team.endswith('*') and bid.startswith(team[:-1])):stop("BUNDLE")
 if sys.argv[2] and not profile.get('ProvisionsAllDevices') and not any(
  hashlib.sha256(item.strip().lower().encode()).hexdigest()==sys.argv[2] for item in profile.get('ProvisionedDevices',[])
 ):stop("DEVICE")
 print('OK')`;
export async function validateWda(rt,path,expected,serial){
  if(!path||!/\.ipa$/i.test(path))throw new Error('请选择团队签名的 WDA .ipa 文件。');
  const info=await lstat(path).catch(()=>null);
  if(!info?.isFile()||info.size>150*1024*1024)throw new Error('WDA 文件不可用或超过 150 MB。');
  const digest=hash(await readFile(path));
  if(expected&&digest!==expected)throw new Error('安装包发生变化，请重新确认。');
  const device=serial?hash(serial.toLowerCase()):'';
  const {stdout}=await exec(runtimePaths(rt).python,['-I','-B','-c',inspectIpa,path,device],opts).catch(()=>({}));
  const code=stdout?.trim();
  const reason={
    BUSINESS:'这是业务 App 的自定义基座。请改选为本机签名的 WebDriverAgent IPA。',
    BUNDLE:'签名包的 App ID 不匹配。请使用 com.hntgnh.qa.wda.xctrunner。',
    DEVICE:'签名描述文件未包含这台 iPhone。请复制签名要求，将新机加入 WDAProfile 后重新签名。',
    EXPIRED:'WDA 开发描述文件已过期。请使用新的描述文件重新签名。'
  };
  if(code!=='OK')throw new Error(reason[code]||'请选择带签名与描述文件的 com.hntgnh.qa.wda.xctrunner 安装包。');
  return digest;
}
export function fallbackDevice(platform,probe,repair){
  const apple=platform==='ios';
  return {serial:'pending-'+platform,platform,connection:'USB',name:apple?'iPhone':probe.huaweiModel||'Android 手机',online:false,transient:true,
    usbOnly:!apple&&!!probe.huaweiModel,
    driverMissing:apple&&probe.driver===false,serviceStopped:apple&&probe.service==='Stopped'&&!probe.disabled,
    label:repair.state==='busy'?'准备中':'待连接',repairing:repair.state==='busy',connected:true,state:'recognized',
    hint:apple?repair.text||(!probe.driver?'缺少 Apple 设备驱动':probe.service==='Stopped'?'Apple 移动设备服务未运行，请启动服务':'请解锁设备、确认信任并检查 Apple USB 服务'):
      probe.huaweiModel?'已识别文件传输。请在开发人员选项中单独打开 USB 调试，重新插拔数据线并在手机上授权。':
      'Windows 已识别手机。请开启 USB 调试，允许电脑访问，必要时通过 Windows 更新安装厂商 USB 驱动。'};
}
export class Hardware{
  constructor({home,rt,config,change,refresh,actions={}}){
    Object.assign(this,{home,rt,config,change,refresh});
    this.actions={devices,probeUsb,installAppleDevices,startAppleService,iosDetail,androidDetail,ensureBinaries,
      tunnelProbe,openConsole,waitForTunnel,mountDeveloperImage,...actions};
    this.history=new DeviceHistory(home,config.workspace);this.details=new Map();this.raw=new Map();
    this.usb={};this.driver={};this.work=new Map();this.repaired=[];this.verifiedAt=0;this.invalid=new Set();
    this.allow=join(home,'wda-approved.json');this.missing=new Set();this.imageFailures=new Map();
  }
  close(){this.closed=true;}
  async prepareImage(id){
    const d=this.raw.get(id);
    if(this.closed||!needsImage(d)||d.busy||this.work.has(id)||this.opening===id)throw Error('请先连接已开启开发者模式、空闲且已安装 WDA 的 iPhone。');
    this.work.set(id,'image');this.imageFailures.delete(id);
    try{
      const bin=executionEnv(this.rt,this.config).HOSPITAL_IOS_GO_IOS;
      await this.actions.mountDeveloperImage(this.rt,bin,d.serial);
      return '已核实开发者镜像挂载成功。';
    }catch(e){this.imageFailures.set(id,e.message);throw e;}
    finally{
      this.work.delete(id);this.details.delete(id);
      if(!this.closed)this.refresh(true);
    }
  }
  async prepareTunnel(id,progress){
    if(process.platform==='darwin')throw Error('Mac 使用项目的 Appium 设备隧道，请在本机核对 XCUITest 驱动与权限。');
    const current=()=>this.raw.get(id);
    const device=current();
    if(this.closed||this.opening||device?.platform!=='ios'||!device.online||!device.wda||device.busy||device.trustNeeded||
      device.tunnel!=='approval'||this.work.has(id))throw Error('请选择已连接、已安装 WDA 且空闲的 iPhone。');
    this.opening=id;
    const active=()=>!this.closed&&current()?.online&&current().serial===device.serial;
    try{
      const check=await this.actions.tunnelProbe(this.rt,this.usb.admin);
      const {tunnel,port}=check(device.serial);
      if(tunnel==='ready')return '已有可用的设备隧道。';
      if(!active()||current().busy||tunnel!=='approval')throw Error('设备或隧道状态发生变化，请重新检测。');
      progress({step:'等待 Windows 授权…'});
      await this.actions.openConsole(this.rt,device.serial,port);
      progress({step:'正在核对目标 iPhone 的原生服务…'});
      await this.actions.waitForTunnel(port,device.serial,active);
      return '设备隧道已连接。原生测试期间请保留 Appium 窗口，完成后按 Ctrl+C 关闭。';
    }finally{this.opening=null;if(!this.closed)this.refresh(false);}
  }
  prepareApple(manual=false){
    if(process.platform==='darwin')return;
    const service=this.usb.driver===true&&this.usb.service==='Stopped'&&!this.usb.disabled;
    if(this.closed||!this.usb.ios||(!service&&this.usb.driver!==false)||this.driver.state==='busy'||
      !manual&&this.driver.service===service&&Date.now()-this.driver.at<24*3600000)return;
    const at=Date.now();
    this.driver={at,service,state:'busy',text:service?'正在启动 Apple 移动设备服务…':'正在从 Microsoft Store 安装 Apple 设备…'};
    (service?this.actions.startAppleService():this.actions.installAppleDevices()).then(()=>{
      this.driver={at,service,state:'done',text:service?'服务已启动，请解锁 iPhone 并确认信任。':'已安装 Apple 设备，请重新接入并在手机上确认信任。'};
    }).catch(e=>{this.driver={at,service,state:'error',text:e.message};}).finally(()=>{if(!this.closed)this.refresh(true);});
  }
  async installWda(id,path,digest){
    const d=this.raw.get(id);
    if(this.closed||!d||d.platform!=='ios'||!d.online||d.busy||d.trustNeeded)throw new Error('请选择已连接、已信任且空闲的 iPhone。');
    if(this.work.has(id))throw new Error('正在为此设备安装。');
    this.work.set(id,true);this.change();
    try{
      await validateWda(this.rt,path,digest,d.serial);
      const bin=executionEnv(this.rt,this.config).HOSPITAL_IOS_GO_IOS;
      const result=await exec(bin,['install','--path='+path,'--udid='+d.serial],{...opts,timeout:150000}).catch(()=>null);
      if(!result||/"level"\s*:\s*"(?:error|fatal)"/i.test(result.stderr))throw new Error('手机未确认安装，请核对设备授权、证书有效期和描述文件。');
      const detail=await this.actions.iosDetail(bin,d.serial);
      if(!detail.wda)throw new Error('暂未读到 WDA，请在手机确认开发者信任后重试。');
      const entries=await this.approvals();
      entries[id]={path,digest};
      await atomic(this.allow,JSON.stringify({version:1,entries}));
      this.autoError='';
      this.details.set(id,{at:Date.now(),detail});
      return 'WDA 安装已确认。首次使用还需在手机上信任开发者。';
    }finally{this.work.delete(id);if(!this.closed)this.refresh(false);}
  }
  async approvals(){
    const old=await readJson(this.allow).catch(()=>null);
    return old?.version===1&&old.entries?old.entries:old?.device?{[old.device]:{digest:old.digest,path:old.path}}:{};
  }
  async read(jobs=[],force=false,platforms){
    const c=this.config,at=Date.now();
    const scope=platforms?c.enabled.filter(p=>platforms.includes(p)):c.enabled;
    const requested=id=>scope.some(p=>id.startsWith(p+'-'));
    const extra=[];
    if(process.platform!=='darwin'&&((force&&(!platforms||scope.some(p=>this.invalid.has(p))))||!this.verifiedAt||at-this.verifiedAt>15*60*1000||
        tools.some(name=>scope.includes(name.split('/')[0])&&!existsSync(join(this.rt,name))))){
      if(!platforms)this.verifiedAt=at;
      for(const platform of ['android','ios'].filter(p=>scope.includes(p))){
        try{
          const changed=await this.actions.ensureBinaries(this.rt,undefined,c.autoSetup,platform);
          if(changed.length)this.repaired=[...new Set([...this.repaired,...changed.map(n=>n.startsWith('ios/')?'go-ios':'ADB')])];
          this.invalid.delete(platform);
        }catch{this.invalid.add(platform);}
      }
    }
    const env=executionEnv(this.rt,c);
    for(const platform of this.invalid)extra.push({platform:'repair-'+platform,text:(platform==='ios'?'go-ios':'ADB')+
      (c.autoSetup?' 校验或自动修复未完成，请使用安装包修复应用。':' 不可用，可在偏好设置中启用自动准备设备环境。')});
    const selected={...c,enabled:scope.filter(p=>!this.invalid.has(p))};
    // The Windows USB / driver query is global. Keep it on the regular
    // inventory, plug changes and strict checks, off the task preview path.
    const probes=process.platform!=='darwin'&&!platforms&&(force||!this.probed||at-this.probed>40000);
    const [found,usb]=await Promise.all([
      this.actions.devices(this.rt,selected,bin=>process.platform==='darwin'?bin:adbServerBinary(this.home,this.rt,bin)),
      probes&&(scope.includes('ios')||scope.includes('android'))?this.actions.probeUsb().catch(()=>({})):null
    ]);
    if(usb){this.probed=at;this.usb=usb;}
    if(this.closed)return;
    const connected=new Set();
    const items=found.items;
    for(const platform of ['ios','android']){
      if(!selected.enabled.includes(platform)||!this.usb[platform]||items.some(r=>r.platform===platform&&!r.simulated))continue;
      if(!platforms&&platform==='ios'&&c.autoSetup&&(this.usb.driver===false||this.usb.service==='Stopped')
        &&(this.usb.driver||!await listening(27015)))this.prepareApple();
      const resolved=this.driver.state!=='busy'&&this.usb.driver&&this.usb.service==='Running';
      items.push(fallbackDevice(platform,this.usb,resolved?{}:this.driver));
    }
    const checkTunnel=items.some(d=>d.platform==='ios'&&d.online)
      ?await this.actions.tunnelProbe(this.rt,this.usb.admin):null;
    await Promise.all(items.map(async d=>{
      const id=deviceId(d.platform,d.serial);connected.add(id);
      d.id=id;
      if(!d.online)return;
      if(d.platform==='android'){
        d.gated=await lstat(deviceGate(d.serial)).then(()=>true,()=>false);
        const cached=this.details.get(id);
        if(!d.gated&&(force||!cached||at-cached.at>(cached.detail.externalBusy?6000:cached.detail.hint?15000:60000))){
          const detail=await this.actions.androidDetail(env.ANDROID_HOME&&join(env.ANDROID_HOME,'platform-tools',process.platform==='darwin'?'adb':'adb.exe'),d.serial);
          this.details.set(id,{at,detail});
        }
        Object.assign(d,this.details.get(id)?.detail||{});
        if(d.externalBusy)d.gated=true;
      }else{
        const cached=this.details.get(id);
        if(!this.work.has(id)&&(force||!cached||at-cached.at>(cached.detail.hint?15000:120000))){
          const detail=await this.actions.iosDetail(env.HOSPITAL_IOS_GO_IOS,d.serial);
          this.details.set(id,{at,detail});
        }
        const data=this.details.get(id)?.detail||{};
        Object.assign(d,data);
        if(data.product)d.name=await appleName(this.rt,data.product);
        if(data.trustNeeded){d.label='待信任';d.online=false;}
        if(d.image===true)this.imageFailures.delete(id);
        if(needsImage(d)){
          d.needsImage=true;
          if(this.imageFailures.has(id))d.hint=this.imageFailures.get(id);
        }
        if(this.work.has(id)){d.repairing=true;d.hint=this.work.get(id)==='image'?'正在准备开发者镜像…':'正在安装 WebDriverAgent…';}
        if(d.online&&d.wda&&!d.repairing&&!d.needsImage&&d.developer!==false&&Number(d.version?.split('.')[0])>=17){
          d.tunnel=this.opening===id?'opening':checkTunnel(d.serial).tunnel;
          d.tunnelLabel=tunnelLabels[d.tunnel];
          if(!d.hint&&tunnelWarnings[d.tunnel])d.hint=tunnelWarnings[d.tunnel];
          if(d.tunnel==='opening')d.repairing=true;
        }
      }
    }));
    for(const id of this.details.keys())if(requested(id)&&!connected.has(id)){this.details.delete(id);this.missing.delete(id);}
    for(const id of this.imageFailures.keys())if(requested(id)&&!connected.has(id))this.imageFailures.delete(id);
    const all=await this.history.merge(items,scope,at);
    // Read leases after slow device metadata queries. A scoped refresh must
    // never mark the other platform offline or drop its serial binding.
    const [locks,iosGate]=await Promise.all([readLocks(c.workspace),scope.includes('ios')&&
      lstat(join(c.workspace,'outputs','runs','ios.lock')).then(st=>st.isFile(),()=>false)]);
    if(this.closed)return;
    const ios=all.filter(d=>d.platform==='ios'&&d.online);
    if(iosGate)for(const d of ios)if(d.selected||ios.length===1)d.gated=true;
    const keep=platforms?[...this.raw].filter(([id])=>!requested(id)):[];
    this.raw=new Map([...keep,...all.filter(d=>d.serial).map(d=>[d.id,d])]);
    applyBusy(all,locks,typeof jobs==='function'?jobs():jobs);
    if(!platforms&&c.autoSetup&&!this.closed&&![...this.work.values()].includes('image')){
      const d=all.find(d=>needsImage(d)&&!d.busy&&!this.imageFailures.has(d.id));
      if(d){
        this.prepareImage(d.id).catch(()=>{});
        d.repairing=true;d.busy=true;d.hint=d.busyLabel='正在准备开发者镜像…';
      }
    }
    if(!platforms&&c.autoSetup&&all.some(d=>d.wda===false&&!d.busy&&d.online&&!this.missing.has(d.id))){
      const entries=await this.approvals();
      const row=all.find(d=>entries[d.id]?.digest&&d.wda===false&&!d.busy&&d.online&&!this.missing.has(d.id));
      if(row){
        const old=entries[row.id];
        this.missing.add(row.id);
        this.installWda(row.id,old.path,old.digest).catch(e=>{this.autoError=e.message;});
      }
    }
    if(this.autoError)extra.push({platform:'wda',text:this.autoError});
    return {items:all.map(({serial,gated,...rest})=>rest),checkedAt:Date.now(),issues:[...found.issues,...extra],
      repaired:this.repaired,driver:this.driver};
  }
}
