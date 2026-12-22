import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {basename,join,isAbsolute} from 'node:path';
import {mkdtemp,readFile,writeFile,unlink,rmdir,stat} from 'node:fs/promises';
import {runtimePaths,systemEnv} from './config.mjs';

const execute=promisify(execFile);
const item=(id,code,state,title,advice)=>({id,code,state,title,advice});
const file=async path=>!!path&&!!(await stat(path).catch(()=>null))?.isFile();
const denied=e=>['EPERM','EACCES'].includes(e.code);
async function directoryCheck(folder){
  let tmp,file;
  try{
    tmp=await mkdtemp(join(folder,'.pico-probe-'));
    file=join(tmp,'check.txt');
    await writeFile(file,'pico',{flag:'wx',mode:0o600});
    const ok=await readFile(file,'utf8')==='pico';
    await unlink(file);file=null;
    await rmdir(tmp);tmp=null;
    if(!ok)throw Error();
    return item('storage','STORAGE_OK','ok','数据目录','已完成临时文件写入、读取和清理。');
  }catch(e){
    if(e.code==='ENOSPC')return item('storage','STORAGE_FULL','warn','数据目录','磁盘空间不足，请清理空间或更换数据盘。');
    return item('storage',denied(e)?'STORAGE_DENIED':'STORAGE_IO','warn','数据目录','无法完成文件读写。请核对磁盘连接和文件夹权限，或更换数据位置。');
  }finally{
    if(file)await unlink(file).catch(()=>{});
    if(tmp)await rmdir(tmp).catch(()=>{});
  }
}
async function codexCheck(bin,run){
  if(!bin||!isAbsolute(bin)||!(process.platform==='darwin'?/^codex$/:/^codex\.exe$/i).test(basename(bin))||!await file(bin))
    return item('codex','CODEX_MISSING','warn','Codex CLI','未找到可用程序。请在「Agent 接入」核对路径。');
  try{
    await run(bin,['login','status'],9000);
    return item('codex','CODEX_OK','ok','Codex CLI','本机已登录。未调用模型或创建测试任务。');
  }catch(e){
    if(/not logged|not authenticated|no credentials|login required|未登录/i.test([e.stdout,e.stderr].join('\n')))
      return item('codex','CODEX_LOGIN','notice','Codex CLI','尚未登录，首次运行时会引导本人授权。');
    return item('codex',denied(e)?'CODEX_DENIED':'CODEX_UNAVAILABLE','warn','Codex CLI',
      denied(e)?'本机拒绝运行 Codex。请核对程序权限。':'暂时无法确认登录状态。请在「Agent 接入」核对 CLI 或重新检测。');
  }
}
async function runtimeCheck({node},run){
  try{
    const {stdout}=await run(node,['--version'],4500);
    const major=/^v(\d+)\./.exec(stdout)?.[1];
    if(!major||Number(major)<24)throw Error();
    return item('runtime','NODE_OK','ok','任务运行环境','随包 Node.js '+major+' 启动正常。');
  }catch(e){
    return item('runtime',denied(e)?'NODE_DENIED':'NODE_MISSING','warn','任务运行环境',
      denied(e)?'系统拒绝启动随包 Node.js，请核对应用运行权限。':'随包 Node.js 无法启动，请检查安装完整性。');
  }
}

// All command paths come from the installed runtime or saved, trusted settings.
// No renderer-supplied command lines, inherited project secrets or raw output.
export async function checkEnvironment({rt,home,config,codex,signal,exec=execute,base=process.env}){
  const bins=runtimePaths(rt,base);
  // This row reports the fixed browser source. Only the desktop session can
  // tell whether an authorized page is currently available.
  const browser=item('browser','BROWSER_DESKTOP','ok','Web 浏览器来源',
    '仅使用 Codex 桌面端已连接的浏览器，执行时核对可用页面。');
  const env=systemEnv(base);
  delete env.CODEX_THREAD_ID;
  const run=(bin,args,timeout)=>exec(bin,args,{env:{...env,PICO_RUNTIME_DIR:rt},cwd:rt,
    windowsHide:true,timeout,signal,maxBuffer:64*1024,encoding:'utf8'});
  const [storage,runtime,login]=await Promise.all([directoryCheck(home),runtimeCheck(bins,run),
    codexCheck(config.codex||bins.codex||codex,run)]);
  return {at:Date.now(),rows:[storage,runtime,browser,login]};
}
