import {execFile} from 'node:child_process';
import {join,dirname} from 'node:path';
import {lstat,rename,readFile,realpath,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {promisify} from 'node:util';
import {localFolder} from './materials.mjs';
import {shaFile} from './release.mjs';

export const macAndroidPackages=[
  {name:'platform-tools_r37.0.3-darwin.zip',root:'platform-tools',folder:'platform-tools',version:'37.0.3',
    size:16597626,sha:'df21339b9371fef9b19264404338dc686f59a88a1dce634b963da344909001d6',tools:['adb']},
  {name:'build-tools_r36_macosx.zip',root:'android-16',folder:'build-tools/36.0.0',version:'36.0.0',
    size:79121749,sha:'04e7f3a72044de4926fa038fa0e251a37bba1e1c3fb8beab6f8401bfd9eb4bf3',tools:['aapt','aapt2','zipalign','apksigner']}
];
const run=promisify(execFile);
const common={env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8'},maxBuffer:1048576};
const present=async file=>lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
const installs=new Set();
export async function validateAndroid(root){
  for(const p of macAndroidPackages){
    const dir=join(root,p.folder);
    if(!(await present(dir))?.isDirectory()||await realpath(dir)!==dir)throw Error('SDK 目录不完整。');
    const version=(await readFile(join(dir,'source.properties'),'utf8')).split(/\r?\n/);
    if(!version.includes('Pkg.Revision='+p.version))throw Error('Android 工具版本不一致。');
    for(const tool of p.tools){
      const st=await present(join(dir,tool));
      if(!st?.isFile()||!(st.mode&0o111))throw Error('缺少 Android 工具或执行权限。');
    }
  }
}
// Only called after the user has agreed to the Android SDK license and the
// exact source and package list in a native confirmation. No global SDK writes.
export async function installMacAndroid(home,progress,valid){
  if(process.platform!=='darwin'||!home)throw Error('此操作只适用于 Mac。');
  if(installs.has(home))throw Error('正在准备 Android 工具。');
  installs.add(home);
  try{
    const folder=await localFolder(home,'本地数据','android'),target=join(folder,'sdk-37.0.3');
    if(await present(target)){
      await validateAndroid(target);return target;
    }
    const temp=await mkdtemp(join(folder,'.prepare-')),stage=join(temp,'sdk');
    try{
      await mkdir(join(stage,'build-tools'),{recursive:true});
      for(const p of macAndroidPackages){
        if(!valid())throw Error('工作区已切换，已停止准备。');
        progress({step:'下载 Android 工具',note:'Google · '+p.name});
        const zip=join(temp,p.name);
        await run('/usr/bin/curl',['-q','--silent','--show-error','--fail','--location','--proto','=https',
          '--proto-redir','=https','--max-redirs','4','--max-filesize',String(p.size),'--connect-timeout','15',
          '--max-time','420','--output',zip,'https://dl.google.com/android/repository/'+p.name],
          {...common,timeout:430000}).catch(()=>{throw Error('无法下载 Google 提供的 Android 工具，请核对网络后重试。');});
        if((await lstat(zip)).size!==p.size||await shaFile(zip)!==p.sha)throw Error('Android 工具完整性校验未通过。');
        progress({step:'解包并验证 Android 工具',note:p.name});
        await run('/usr/bin/ditto',['-x','-k',zip,temp],{...common,timeout:90000});
        await rename(join(temp,p.root),join(stage,p.folder));
      }
      await validateAndroid(stage);
      if(!valid()||await present(target))throw Error('当前工作区或工具目录已变化，请重新检查。');
      await rename(stage,target);
      return target;
    }finally{
      if(dirname(temp)===folder&&await realpath(temp).catch(()=>null)===temp)await rm(temp,{recursive:true,force:true}).catch(()=>{});
    }
  }finally{installs.delete(home);}
}
