import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {basename,join,isAbsolute} from 'node:path';
import {mkdtemp,readFile,writeFile,unlink,rmdir,stat} from 'node:fs/promises';
import {runtimePaths,systemEnv,executionEnv} from './config.mjs';

const execute=promisify(execFile);
const probe=fileURLToPath(new URL('./check-browser.mjs',import.meta.url));
const item=(id,code,state,title,advice)=>({id,code,state,title,advice});
const file=async path=>!!path&&!!(await stat(path).catch(()=>null))?.isFile();
const browserProblems={
  PLAYWRIGHT:'未能加载随包的 Playwright。请在软件更新中检查版本，必要时修复安装。',
  BROWSER_LAUNCH:'浏览器启动失败。请检查程序路径和运行策略，或在「H5 与运营 Web」选择可用的 Chrome 或 Edge。',
  BROWSER_PAGE:'浏览器已启动，但未能操作本地测试页。请检查浏览器的自动化限制。',
  BROWSER_DENIED:'系统拒绝启动或控制浏览器。请向管理员核对应用运行权限和浏览器策略。',
  BROWSER_TIMEOUT:'启动或读取页面超时。请检查浏览器是否能正常运行，再重新检测。'
};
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
  if(!bin||!isAbsolute(bin)||!/^codex\.exe$/i.test(basename(bin))||!await file(bin))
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
async function runtimeCheck({node,modules},browser,run){
  let nodeRow;
  try{
    const {stdout}=await run(node,['--version'],4500);
    const major=/^v(\d+)\./.exec(stdout)?.[1];
    if(!major||Number(major)<24)throw Error();
    nodeRow=item('runtime','NODE_OK','ok','任务运行环境','随包 Node.js '+major+' 启动正常。');
  }catch(e){
    return [item('runtime',denied(e)?'NODE_DENIED':'NODE_MISSING','warn','任务运行环境',
      denied(e)?'系统拒绝启动随包 Node.js，请核对应用运行权限。':'随包 Node.js 无法启动，请检查安装完整性。'),
      item('browser','BROWSER_SKIPPED','notice','浏览器自动化','运行环境恢复后再检测浏览器。')];
  }
  if(!browser||!isAbsolute(browser)||/^\\\\/.test(browser)||!await file(browser))
    return [nodeRow,item('browser','BROWSER_MISSING','warn','浏览器自动化','未找到可用的本机浏览器。请在「H5 与运营 Web」指定 Chrome 或 Edge。')];
  const name=({'chrome.exe':'Chrome','msedge.exe':'Edge','chromium.exe':'Chromium'})[basename(browser).toLowerCase()];
  if(!name)return [nodeRow,item('browser','BROWSER_CUSTOM','notice','浏览器自动化','自定义程序未自动启动。请选择可用的 Chrome、Edge 或 Chromium。')];
  let code='PLAYWRIGHT';
  if(await file(join(modules,'playwright/index.js'))){
    try{
      const {stdout}=await run(node,['--no-global-search-paths',probe,browser],18000);
      code=stdout.trim();
    }catch(e){code=denied(e)?'BROWSER_DENIED':e.killed?'BROWSER_TIMEOUT':'BROWSER_LAUNCH';}
  }
  if(code==='BROWSER_OK')return [nodeRow,item('browser',code,'ok','浏览器自动化',name+' 已启动并完成本地页面操作。')];
  if(!Object.hasOwn(browserProblems,code))code='BROWSER_LAUNCH';
  return [nodeRow,item('browser',code,'warn','浏览器自动化',name+' · '+browserProblems[code])];
}

// All command paths come from the installed runtime or saved, trusted settings.
// No renderer-supplied command lines, inherited project secrets or raw output.
export async function checkEnvironment({rt,home,config,codex,signal,exec=execute,base=process.env}){
  const bins=runtimePaths(rt,base);
  const browser=executionEnv(rt,config,base).QA_BROWSER_EXECUTABLE;
  const env=systemEnv(base);
  delete env.CODEX_THREAD_ID;
  const run=(bin,args,timeout)=>exec(bin,args,{env:{...env,PICO_RUNTIME_DIR:rt},cwd:rt,
    windowsHide:true,timeout,signal,maxBuffer:64*1024,encoding:'utf8'});
  const [storage,runtime,login]=await Promise.all([directoryCheck(home),runtimeCheck(bins,browser,run),
    codexCheck(config.codex||bins.codex||codex,run)]);
  return {at:Date.now(),rows:[storage,...runtime,login]};
}
