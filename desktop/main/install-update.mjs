import {spawn} from 'node:child_process';
import {basename,join,dirname,relative} from 'node:path';
import {lstat,readFile,realpath,statfs,writeFile} from 'node:fs/promises';
import {hash} from './config.mjs';
import {installerName,isVersion} from './release.mjs';

// A versioned, verified worker outside the installation holds the read lock.
// Its only input from the network is the digest of the already signed artifact.
export async function stageWorker(dir) {
  const file=new URL('../assets/PicoUpdate.exe',import.meta.url);
  const [data,expected]=await Promise.all([readFile(file),readFile(new URL('../assets/PicoUpdate.sha256',import.meta.url),'utf8')]);
  if(hash(data)!==expected)throw Error('更新程序校验失败，请用安装包修复。');
  const path=join(dir,'PicoUpdate-'+expected+'.exe');
  await writeFile(path,data,{flag:'wx',mode:0o700,flush:true}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const entry=await lstat(path);
  if(!entry.isFile()||entry.nlink!==1||entry.size!==data.length||relative(await realpath(path),path)!==''||
    hash(await readFile(path))!==expected)throw Error('本机更新程序发生变化，请检查更新目录。');
  return path;
}
export async function installUponExit({home,bootstrap=home,exe,version,file,target,sha256,processId=process.pid}){
  if(process.platform!=='win32'||!isVersion(version)||file!==installerName(version)||basename(exe)!=='Pico.exe'||
     relative(join(home,'updates',file),target)!==''||!/^[a-f0-9]{64}$/.test(sha256))throw Error('更新文件或安装目录无效。');
  const app=dirname(exe),root=dirname(app);
  if(basename(app)!=='app'||root.length>76||/[\"\r\n]/.test(root+home)||
     relative(await realpath(root),root)!==''||!(await lstat(app)).isDirectory()||
     relative(await realpath(target),target)!=='')throw Error('请从正式安装目录启动 Pico 后再更新。');
  const ini=await readFile(join(app,'.pico.ini'),'utf8').catch(()=>'');
  if(!/^id=io\.pico\.qa\.desktop\r?$/m.test(ini))throw Error('当前为开发副本，请通过安装包升级。');
  const disk=await statfs(root);
  if(disk.bavail*disk.bsize<64*1024**2)throw Error('安装目录所在磁盘可用空间不足。');
  const worker=await stageWorker(dirname(target));
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:systemroot|systemdrive|windir|temp|tmp|userprofile|localappdata|appdata|programdata|pathext|path|comspec|homepath|homedrive|programfiles|programfiles\(x86\)|psmodulepath|username|userdomain|os)$/i.test(k)));
  Object.assign(env,{PICO_UPD_HOME:home,PICO_UPD_BOOT:bootstrap,PICO_UPD_ROOT:root,PICO_UPD_SHA:sha256,PICO_UPD_PID:String(processId),PICO_UPD_VERSION:version});
  return new Promise((ok,no)=>{
    const child=spawn(worker,[],{windowsHide:true,detached:true,stdio:['pipe','pipe','ignore'],env,cwd:home});
    const timeout=setTimeout(()=>finish('TIMEOUT'),45000);
    let done=false,buffer='';
    const finish=code=>{
      if(done)return;
      done=true;clearTimeout(timeout);child.stdout.destroy();child.unref();
      if(code==='READY'){
        child.stdin.end('INSTALL\r\n',err=>err?no(Error('未能确认安装，请重新检查。')):ok());
        return;
      }
      child.stdin.end();
      if(/^BUSY (?:Pico(?: runtime| HUD)?|Codex|ADB|Node|iOS|Java|Git|Python) \(PID \d{1,10}\)$/.test(code))
        return no(Error(code.slice(5)+' 仍在使用需要更新的文件。请在原入口结束该操作后重试。'));
      if(code==='BUSY')return no(Error('仍有组件正在使用更新文件，请稍后重试。'));
      if(code==='CHANGED')return no(Error('安装包或工作台路径发生变化，已取消更新。'));
      no(Error('无法准备更新，请保持 Pico 打开并重试。'));
    };
    child.stdin.on('error',()=>finish('ERROR'));
    child.stdout.on('data',part=>{buffer+=part;if(buffer.includes('\n'))finish(buffer.trim());});
    child.once('error',()=>finish('ERROR'));
    child.once('close',()=>finish('EXIT'));
  });
}
