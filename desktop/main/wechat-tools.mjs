// Install the supported developer tools privately. No installer scripts,
// registry writes, elevation, shared installation changes or user logins.
import {execFile} from 'node:child_process';
import {join,relative,dirname} from 'node:path';
import {promisify} from 'node:util';
import {lstat,readFile,rename,mkdtemp,mkdir,realpath,rm,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {localFolder} from './materials.mjs';
import {hash,systemEnv} from './config.mjs';
import {isPinnedIde,discoverWechat,wechatVersion} from '../shared/local-tools.mjs';
import {shaFile} from './release.mjs';
import {ps} from './system.mjs';
const cmd=promisify(execFile);
const system=name=>join(process.env.SystemRoot,'System32',name);
const wxName='wechat_devtools_'+wechatVersion+'_win32_x64.exe';
export const wxSetup={
  name:wxName,size:214766464,sha:'36d84fd873c4d5c1e64c49b047b48f0f801e450c0deec494c27729487aa17a82',
  urls:['dldir1v6.qq.com','dldir1.qq.com'].map(host=>'https://'+host+'/WechatWebDev/release/be1ec64cf6184b0fa64091919793f068/'+wxName)
};
export const wechatMac=Object.freeze(Object.fromEntries([
  ['arm64',358357626,'f8a251180de53f4994e73a1d91fb71a9a9fea2d663fedea0d5b9b3202b17daf3'],
  ['x64',355077273,'3e786d70c009a69d879a524df3989be2ae249e69bbf2888a3c04a52ee9c769ec']
].map(([arch,size,sha])=>{
  const name='wechat_devtools_'+wechatVersion+'_darwin_'+arch+'.dmg';
  return [arch,Object.freeze({name,size,sha,urls:Object.freeze(['https://dldir1.qq.com/WechatWebDev/release/be1ec64cf6184b0fa64091919793f068/'+name])})];
})));
export const unpacker={
  name:'7z2606-x64.msi',size:2003456,sha:'6dc822569e777d9a3ecd5ffcbc22b55600af87e6c5d9810a64e8566cf5a4af9f',
  urls:['https://www.7-zip.org/a/7z2606-x64.msi','https://github.com/ip7z/7zip/releases/download/26.06/7z2606-x64.msi']
};
const opts=(signal,timeout=60000)=>({env:systemEnv(),signal,windowsHide:true,maxBuffer:512*1024,timeout});
const valid=async(file,profile,signal)=>{
  const i=await lstat(file).catch(()=>null);
  return !!(i?.isFile()&&i.nlink===1&&i.size===profile.size&&relative(file,await realpath(file))===''&&await shaFile(file,signal)===profile.sha);
};
export function validIde(dir){
  if(process.platform==='darwin')return isPinnedIde(dir)&&existsSync(join(dir,'cli'));
  return isPinnedIde(dir)&&['node.exe','cli.js','wechatdevtools.exe'].every(f=>existsSync(join(dir,f)));
}
export async function verifiedDownload(folder,profile,signal,progress){
  if(![wxSetup,unpacker,...Object.values(wechatMac)].includes(profile))throw Error('仅可下载已核对的官方工具。');
  const path=join(folder,profile.name);
  if(await valid(path,profile,signal))return path;
  for(const url of profile.urls){
    signal?.throwIfAborted();
    const tmp=path+'.'+randomUUID()+'.part';
    let timer;
    try{
      let percent=-1;
      timer=setInterval(async()=>{
        const meta=await lstat(tmp).catch(()=>null);
        if(!meta||meta.size>profile.size)return;
        const current=Math.floor(100*meta.size/profile.size);
        if(current!==percent)progress?.({step:'下载'+(profile===unpacker?'解包组件':'微信开发者工具'),note:current+'% · '+Math.round(meta.size/1048576)+' MB / '+Math.round(profile.size/1048576)+' MB'});
        percent=current;
      },800);
      await cmd(process.platform==='darwin'?'/usr/bin/curl':system('curl.exe'),['-q','--fail','--silent','--show-error','--location','--max-redirs','4',
        '--proto','=https','--proto-redir','=https','--max-filesize',String(profile.size),'--connect-timeout','16',
        '--speed-limit','1024','--speed-time','45','--max-time','600','--output',tmp,url],opts(signal,610000));
      if(!await valid(tmp,profile,signal))continue;
      await rename(tmp,path);
      return path;
    }catch{signal?.throwIfAborted();}
    finally{clearInterval(timer);await rm(tmp,{force:true}).catch(()=>{});}
  }
  throw Error('未能下载并校验'+(profile===wxSetup?'腾讯微信开发者工具':'解包组件')+'，请核对网络和磁盘空间。');
}
async function portable7z(temp,msi,signal){
  const blob=await readFile(msi);
  // Fixed, separately verified CAB from the exact pinned MSI. Do not execute the MSI.
  const offset=29184,cab=blob.subarray(offset,offset+1923741);
  if(hash(cab)!=='934ddd17e0f4e55e36cf922e2699b47c1e248006d6aa01b95b61229a519e7386')throw Error('解包组件内容校验失败。');
  const archive=join(temp,'tools.cab');await writeFile(archive,cab,{flag:'wx'});
  await cmd(system('expand.exe'),[archive,'-F:_7z.*',temp],opts(signal));
  for(const [file,sha] of [['7z.exe','dc0493429fe28136fcb177a0e77c9875cbb3b0bff5f2f8eeba4df302e98cef76'],
      ['7z.dll','500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e']]){
    const src=join(temp,'_'+file);
    if(await shaFile(src,signal)!==sha)throw Error('解包工具校验失败。');
    await rename(src,join(temp,file));
  }
  return join(temp,'7z.exe');
}
export function managedWechat(root,platform=process.platform){
  const base=join(root,'本地数据','wechat',wechatVersion);
  return platform==='darwin'?join(base,'wechatwebdevtools.app','Contents','MacOS'):base;
}
async function macIde({home,progress,signal,download,authorize}){
  const bin=managedWechat(home),target=dirname(dirname(bin)),profile=wechatMac[process.arch];
  if(!profile)throw Error('此 Mac 的芯片暂不支持微信开发者工具。');
  if(await authorize?.({version:wechatVersion,size:profile.size,path:target,platform:'darwin',arch:process.arch})!==true){
    signal?.throwIfAborted();
    throw Object.assign(Error('未授权下载微信开发者工具。暂缓小程序测试，其他测试可继续。'),{code:'DECLINED'});
  }
  signal?.throwIfAborted();
  const folder=await localFolder(home,'本地数据','wechat',wechatVersion);
  if(validIde(bin))return bin;
  if(existsSync(target))throw Error('本机已有同名工具，已保留原版本。请在偏好设置核对路径。');
  const image=await download(folder,profile,signal,progress);
  if(!await valid(image,profile,signal))throw Error('Mac 微信开发者工具安装包未通过校验。');
  const tmp=await mkdtemp(join(folder,'.wx-')),mount=join(tmp,'volume'),stage=join(tmp,'wechatwebdevtools.app');
  let detached=false;
  try{
    progress({step:'正在检查微信开发者工具',note:'校验腾讯安装包和应用签名'});
    await mkdir(mount);
    await cmd('/usr/bin/hdiutil',['attach','-readonly','-nobrowse','-noautoopen','-mountpoint',mount,image],opts(signal,100000));
    try{
      const src=join(mount,'wechatwebdevtools.app');
      if(!(await lstat(src)).isDirectory()||relative(src,await realpath(src)))throw Error('安装包中的应用路径无效。');
      await cmd('/usr/bin/codesign',['--verify','--deep','--strict',src],opts(signal,120000));
      await cmd('/usr/sbin/spctl',['--assess','--type','execute',src],opts(signal,120000));
      await cmd('/usr/bin/ditto',[src,stage],opts(signal,240000));
    }finally{
      await cmd('/usr/bin/hdiutil',['detach',mount],opts(undefined,45000));
      detached=true;
    }
    if(!validIde(join(stage,'Contents','MacOS')))throw Error('微信开发者工具版本或 CLI 不符合项目要求。');
    await cmd('/usr/bin/codesign',['--verify','--deep','--strict',stage],opts(signal,120000));
    signal?.throwIfAborted();
    if(existsSync(target))throw Error('已保留准备期间安装的其他版本。');
    await rename(stage,target);
    if(image===join(folder,profile.name))await rm(image,{force:true}).catch(()=>{});
    return bin;
  }finally{
    // Never recursively remove a mounted image, even if mounting was interrupted.
    if(detached&&dirname(tmp)===folder&&await realpath(tmp).catch(()=>null)===tmp)
      await rm(tmp,{recursive:true,force:true}).catch(()=>{});
  }
}
export async function prepareIde({home,preferred,signal,progress=()=>{},authorize,discover=discoverWechat,download=verifiedDownload}){
  if(preferred&&validIde(preferred))return preferred;
  const builtIn=managedWechat(home);
  if(validIde(builtIn))return builtIn;
  const found=await discover();
  if(validIde(found))return found;
  signal?.throwIfAborted();
  if(process.platform==='darwin')return macIde({home,progress,signal,download,authorize});
  if(await authorize?.({version:wechatVersion,size:wxSetup.size+unpacker.size,path:builtIn})!==true){
    signal?.throwIfAborted();
    throw Object.assign(Error('未授权下载微信开发者工具。本次暂缓小程序，可继续其他测试。'),{code:'DECLINED'});
  }
  signal?.throwIfAborted();
  if(validIde(builtIn))return builtIn;
  const folder=await localFolder(home,'本地数据','wechat');
  const target=join(folder,wechatVersion);
  if(existsSync(target))throw Error('本机微信工具目录不完整，已保留原文件，请先检查。');
  progress({step:'准备微信开发者工具',note:'从腾讯下载已适配的 '+wechatVersion+' 版'});
  const msi=await download(folder,unpacker,signal,progress);
  const installer=await download(folder,wxSetup,signal,progress);
  progress({step:'校验微信开发者工具',note:'检查文件完整性和腾讯签名'});
  if(!await valid(installer,wxSetup,signal)||!await valid(msi,unpacker,signal))throw Error('工具包校验失败，已停止解包。');
  const signature=await ps(String.raw`$s=Get-AuthenticodeSignature -LiteralPath $env:PICO_WX_SETUP
if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match '^CN=Tencent Technology \(Shenzhen\) Company Limited,'){'ok'}`,
    {...opts(signal,60000),env:{...systemEnv(),PICO_WX_SETUP:installer}}).catch(()=>null);
  signal?.throwIfAborted();
  if(signature!=='ok')throw Error('腾讯签名验证未通过，已停止准备开发者工具。');
  const tmp=await mkdtemp(join(folder,'.setup-'));
  try{
    progress({step:'解包微信开发者工具',note:'仅写入本机 Pico 数据目录'});
    const seven=await portable7z(tmp,msi,signal);
    const stage=join(tmp,'IDE');await mkdir(stage);
    await cmd(seven,['x','-y','-bb0','-bso0','-bsp0',installer,'-o'+stage,'-x!$PLUGINSDIR'],{...opts(signal,300000),cwd:tmp});
    if(!validIde(stage))throw Error('开发者工具版本或启动组件不符合项目要求。');
    if(existsSync(target))throw Error('准备期间已出现同名目录，请重新检测。');
    await rename(stage,target);
    // The installed verified tree is now reusable. Avoid keeping a 205 MB second copy.
    for(const f of [installer,msi])if(dirname(f)===folder)await rm(f,{force:true}).catch(()=>{});
    return target;
  }finally{
    const checked=await realpath(tmp).catch(()=>null);
    if(checked===tmp&&dirname(checked)===folder)await rm(checked,{recursive:true,force:true}).catch(()=>{});
  }
}
