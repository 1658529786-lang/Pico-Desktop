// Optional, explicitly invoked installation for Codex chats outside Pico.
import {lstat,readFile,writeFile,mkdir,rename,unlink,chmod} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {sameBrowserRule,extensionSteps} from '../main/browser-policy.mjs';

const begin='<!-- Pico browser session -->',end='<!-- /Pico browser session -->';
const lines=[begin,'## 浏览器用例执行规则','',sameBrowserRule,'',
  '默认通过已授权的 Playwright 扩展（playwright-extension）操作原浏览器。用例写清当前页面、控件可见名称、目标行、要选择或输入的值和动作顺序。一个页面只由一个执行方操作。',extensionSteps,end];
// Earlier manual installations have no markers. Leave an equivalent pair
// of sections untouched, even when other project instructions follow them.
function preexisting(text){
  const sections=text.replace(/^\uFEFF/u,'').split(/^## /mu);
  const execution=sections.find(s=>s.startsWith('浏览器用例执行规则'))||'';
  const authoring=sections.find(s=>s.startsWith('浏览器用例编写与执行'))||'';
  return ['同一个浏览器和原用户配置','原窗口中新开普通标签页','另开独立窗口','原用户配置重新打开',
    '不重复执行结果不明的操作','不自动切换账号','不复制登录凭据','不修改令牌或扩大已有授权范围'].every(t=>execution.includes(t))&&
    ['playwright-extension','操作和验收','控件可见名称','同一页面只由一个执行方操作'].every(t=>authoring.includes(t));
}
export function mergeRules(text){
  if(text.includes('\0'))throw Error('AGENTS.md 需要使用 UTF-8 编码。');
  const eol=text.includes('\r\n')?'\r\n':'\n';
  const block=lines.join(eol);
  const a=text.indexOf(begin),b=text.indexOf(end);
  if(a===-1&&b===-1){
    if(preexisting(text)||text.includes(sameBrowserRule)&&text.includes(extensionSteps))return text;
    return text+(text?(text.endsWith('\n')?eol:eol+eol):'')+block+eol;
  }
  if(a===-1||b<a||a!==text.lastIndexOf(begin)||b!==text.lastIndexOf(end))throw Error('存在重复或不完整的 Pico 区段，已保留原文件。');
  return text.slice(0,a)+block+text.slice(b+end.length);
}
export async function installRules(home,apply){
  const file=join(home,'AGENTS.md');
  const stat=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(stat&&(!stat.isFile()||stat.nlink!==1||stat.size>1024*1024))throw Error('仅支持常规 AGENTS.md 文件。');
  const old=stat?await readFile(file):Buffer.alloc(0);
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(old);
  const result=mergeRules(text);
  if(result===text)return 'current';
  if(!apply)return 'pending';
  await mkdir(home,{recursive:true});
  const tmp=join(home,'.AGENTS.'+randomUUID()+'.tmp');
  try{
    await writeFile(tmp,result,{mode:0o600,flag:'wx'});
    if(stat){
      await chmod(tmp,stat.mode&0o777);
      const again=await lstat(file);
      if(!again.isFile()||stat.ino!==again.ino||!(await readFile(file)).equals(old))throw Error('文件已变化，未覆盖。');
      await rename(tmp,file);
    }else await writeFile(file,result,{mode:0o600,flag:'wx'});
  }finally{await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  return 'installed';
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const flag=process.argv[2]||'--check';
  if(!['--check','--install'].includes(flag)||process.argv.length>3)throw Error('使用 --check 或 --install');
  const home=process.env.CODEX_HOME||join(homedir(),'.codex');
  console.log(await installRules(home,flag==='--install'));
}
