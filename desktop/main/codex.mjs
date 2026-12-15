import {join,resolve,dirname,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual,promisify} from 'node:util';
import {mkdir,lstat,readFile,realpath,writeFile,readdir,rename} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {parse} from 'smol-toml';
import {atomic,inside,hash,validateProject} from './config.mjs';
import {isId} from '../shared/schema.mjs';
const exec=promisify(execFile);
const quote=value=>JSON.stringify(value);
const begin='# >>> Pico project integration';
const end='# <<< Pico project integration';
export const bridge=fileURLToPath(new URL('./bridge.mjs',import.meta.url));
export function cli(rt,home,workspace,kind='agent') {
  return [join(rt,'node/node.exe'),bridge,home,workspace,kind];
}
export function terminalCommand(rt,home,workspace,kind='agent') {
  return '& '+cli(rt,home,workspace,kind).map(s=>"'"+s.replaceAll("'","''")+"'").join(' ');
}
export function codexBlock(rt,home,config) {
  const server=(key,kind)=>{
    const [command,...args]=cli(rt,home,config.workspace,kind);
    return ['[mcp_servers.'+key+']','command = '+quote(command),'args = '+quote(args),
      'cwd = '+quote(config.workspace),'startup_timeout_sec = 35','tool_timeout_sec = 600'].join('\n');
  };
  return [begin,server('pico','mcp'),server('pico_gitlab','gitlab'),end].join('\n');
}
function readDoc(text) {
  const cleaned=text.replace(/^\uFEFF/,'');
  try{return parse(cleaned);}catch{throw new Error('当前项目的 .codex/config.toml 格式异常，已保留原文件。');}
}
// Only canonical, generated entries may move. Never follow an old command or
// execute a path taken from the project file.
const absolutePath=value=>typeof value==='string'&&isAbsolute(value)&&!/[\0\r\n]/.test(value);
const equivalent=(a,b)=>absolutePath(a)&&absolutePath(b)&&relative(a,b)==='';
function managedSection(text,desired){
  const old=readDoc(text),start=text.indexOf(begin),stop=text.indexOf(end);
  if(start===-1&&stop===-1) {
    if(old?.mcp_servers?.pico||old?.mcp_servers?.pico_gitlab)throw Error('项目已手动配置同名 MCP。请先核对，原文件未改动。');
    return null;
  }
  if(start<0||stop<start||text.indexOf(begin,start+1)!==-1||text.indexOf(end,stop+1)!==-1||
     start>0&&text[start-1]!=='\n'&&!(start===1&&text.charCodeAt(0)===0xfeff)||
     !/^(?:\r?\n|$)/.test(text.slice(stop+end.length)))throw Error('接入标记不完整，原文件未改动。');
  const source=text.slice(start,stop+end.length).replaceAll('\r\n','\n');
  const reject=()=>{throw Error('Pico 接入段有手动改动，已保留原文件。请核对 .codex/config.toml 中的命令与参数。');};
  if(!source.startsWith(begin+'\n')||!source.endsWith('\n'+end))reject();
  const previous=readDoc(source).mcp_servers,requested=readDoc(desired).mcp_servers;
  const servers=Object.keys(previous||{});
  if(!previous?.pico||servers.length>2||servers.some((k,i)=>k!==['pico','pico_gitlab'][i]))reject();
  const first=previous.pico;
  for(const key of servers){
    const server=previous[key],a=server.args;
    if(!isDeepStrictEqual(old.mcp_servers?.[key],server)||!Array.isArray(a)||a.length!==4||
       !a.slice(0,3).every(absolutePath)||!absolutePath(server.command)||a[2]!==server.cwd||
       a[3]!==requested[key].args[3]||!/[\\/]rt[\\/]node[\\/]node\.exe$/i.test(server.command)||
       !/[\\/]main[\\/]bridge\.mjs$/i.test(a[0])||server.command!==first.command||
       !isDeepStrictEqual(a.slice(0,3),first.args.slice(0,3)))reject();
    const oldApp=dirname(dirname(dirname(server.command)));
    // A development bridge may live in the source tree. It can only refer
    // to the bridge running this build, never to a third, unrelated program.
    if(!equivalent(a[0],join(oldApp,'resources/app/main/bridge.mjs'))&&!equivalent(a[0],requested[key].args[0]))reject();
  }
  const canonical=[begin,...servers.map(key=>{
    const r=previous[key];
    return ['[mcp_servers.'+key+']','command = '+quote(r.command),'args = '+quote(r.args),'cwd = '+quote(r.cwd),
      'startup_timeout_sec = 35','tool_timeout_sec = 600'].join('\n');
  }),end].join('\n');
  if(canonical!==source)reject();
  return {start,stop:stop+end.length,source};
}
export function mergeBlock(text,block,remove=false) {
  const section=managedSection(text,block);
  if(!section&&remove)return text;
  const nl=text.includes('\r\n')?'\r\n':'\n',fresh=block.replaceAll('\n',nl);
  const next=section?text.slice(0,section.start)+(remove?'':fresh)+text.slice(section.stop):
    text+(text.length&&!text.endsWith('\n')?nl:'')+(text?nl:'')+fresh+nl;
  const parsed=readDoc(next);
  if(!remove){
    const expected=readDoc(block).mcp_servers;
    for(const key of ['pico','pico_gitlab'])if(!isDeepStrictEqual(parsed.mcp_servers?.[key],expected[key]))
      throw new Error('无法生成 Codex 接入配置，原文件未改动。');
  }
  return next;
}
const optional=error=>{if(error.code!=='ENOENT')throw error;return null;};
async function configText(dir,folder,path){
  const parent=await lstat(folder).catch(optional);
  if(!parent)return '';
  if(!parent.isDirectory()||parent.isSymbolicLink()||!equivalent(folder,await realpath(folder))||!inside(dir,await realpath(folder)))
    throw Error('项目 .codex 是链接或目录异常，已停止写入。');
  const file=await lstat(path).catch(optional);
  if(!file)return '';
  if(!file.isFile()||file.nlink!==1||file.size>2*1024*1024||!equivalent(path,await realpath(path)))throw Error('接入配置不是独立的普通文件，或大于 2 MB。');
  const raw=await readFile(path);
  if(!Buffer.from(raw.toString('utf8')).equals(raw))throw Error('项目配置不是有效的 UTF-8 文件，原文件已保留。');
  return raw.toString('utf8');
}
export async function preserveConfig(home,dir,text){
  const folder=join(home,'recovery');
  await mkdir(folder,{recursive:true});
  if(!(await lstat(folder)).isDirectory()||!inside(await realpath(home),await realpath(folder)))throw Error('恢复目录不能是链接。');
  const base='config-'+hash(dir).slice(0,12);
  const file=join(folder,base+'.toml.bak');
  const backup=existsSync(file)?join(folder,base+'-'+randomUUID()+'.toml.bak'):file;
  await writeFile(backup,text,{flag:'wx',mode:0o600,flush:true});
  if(hash(await readFile(backup))!==hash(text))throw Error('原配置备份校验失败，已停止写入。');
  return backup;
}
export async function integration({rt,home,config},mode='check') {
  // A previous, deliberately interrupted provision may not have written the
  // entry points yet. Refuse a linked configuration before examining it.
  if(config.workspace&&(await lstat(join(config.workspace,'.codex')).catch(optional))?.isSymbolicLink())
    throw Error('项目 .codex 是链接或目录异常，已停止写入。');
  const dir=await validateProject(config.workspace),folder=join(dir,'.codex'),path=join(folder,'config.toml');
  const block=codexBlock(rt,home,{...config,workspace:dir});
  let backup='',repaired=false;
  try{
    const original=await configText(dir,folder,path);
    const section=managedSection(original,block);
    const stale=!!section&&section.source!==block;
    let current=original;
    if(mode==='enable'||mode==='disable'||(mode==='sync'&&stale)){
      current=mergeBlock(original,block,mode==='disable');
      if(original!==current){
        if(existsSync(folder)&&process.platform==='win32'){
          const {owners}=await import('./project-check.mjs');
          const access=await owners(dir);
          if(access.includes('sandbox'))throw Error('项目配置归 Codex 沙箱账户所有，已保留原件。请在连接管理中检查并修复 · '+folder);
          if(access.some(x=>!['mine','admin','missing'].includes(x)))throw Error('无法确认项目配置属于当前账户，原件未改动。请核对 '+folder+' 的所有者与写入权限。');
        }
        await mkdir(folder,{recursive:true});
        if(original.trim())backup=await preserveConfig(home,dir,original);
        if(await configText(dir,folder,path)!==original)throw Error('文件刚被其他进程修改，请刷新后重试。');
        await atomic(path,current);
        if(await configText(dir,folder,path)!==current)throw Error('写入后项目配置发生变化，请检查恢复目录中的备份。');
        repaired=stale&&mode!=='disable';
      }
    }
    const active=managedSection(current,block);
    return {linked:active?.source===block,managed:!!active,stale:!!active&&active.source!==block,repaired,backup,path,
      cli:terminalCommand(rt,home,dir),mcp:block};
  }catch(e){
    if(['EACCES','EPERM','EBUSY','EROFS'].includes(e.code))throw Error('无法读写 '+path+'（'+e.code+'）。请检查项目目录的所有者与写入权限，或选择当前账户可写的目录。');
    throw e;
  }
}
// Explicit recovery for a workspace copied from a Codex sandbox account.
// Never change permissions or global Codex configuration. Old directories
// with any extra files, user settings, hard links or junctions are off limits.
export async function rebuildManaged(context){
  const {rt,home,config}=context,dir=await validateProject(config.workspace);
  const folder=join(dir,'.codex'),file=join(folder,'config.toml');
  const original=await configText(dir,folder,file),block=codexBlock(rt,home,{...config,workspace:dir});
  const section=managedSection(original,block);
  if(!section||original.trim().replaceAll('\r\n','\n')!==section.source||(await readdir(folder)).length!==1)
    throw Error('此目录含有其他设置，已保留原件。请由目录所有者检查 '+folder+' 的权限。');
  const {owners}=await import('./project-check.mjs');
  const access=await owners(dir);
  if(!access.includes('sandbox')||access.some(v=>!['sandbox','mine','admin'].includes(v)))
    throw Error('仅可修复明确归 Codex 沙箱账户所有的 Pico 配置。');
  const backup=await preserveConfig(home,dir,original);
  const suffix=randomUUID(),prior=join(dir,'.pico-codex-original-'+suffix),staged=join(dir,'.pico-codex-staged-'+suffix);
  const next=mergeBlock(original,block);
  await mkdir(staged);
  await writeFile(join(staged,'config.toml'),next,{flag:'wx',mode:0o600,flush:true});
  if((await readdir(folder)).length!==1||await configText(dir,folder,file)!==original||
     await configText(dir,staged,join(staged,'config.toml'))!==next)throw Error('配置已变化，已停止切换。备份位于 '+backup);
  let saved=false,active=false;
  try{
    await rename(folder,prior);saved=true;
    if((await readdir(prior)).length!==1||await configText(dir,prior,join(prior,'config.toml'))!==original)throw Error();
    await rename(staged,folder);active=true;
    if(!(await owners(dir)).every(a=>['mine','admin'].includes(a))||await configText(dir,folder,file)!==next)throw Error();
    const state=await integration(context);
    if(!state.linked)throw Error();
    return {...state,repaired:true,backup,prior};
  }catch(e){
    try{
      if(active)await rename(folder,staged);
      if(saved)await rename(prior,folder);
    }catch{throw Error('配置已变化，请核对原目录 '+prior+' 和备份 '+backup+'。');}
    throw Error('无法切换 '+folder+'（'+(e.code||'校验失败')+'），原配置已保留。备份位于 '+backup);
  }
}
export async function openCodex(bin,workspace) {
  if(!bin)throw new Error('未找到 Codex。请下载安装客户端，或在设置中选择 codex.exe。');
  const dir=await validateProject(workspace);
  try { await exec(bin,['app',dir],{windowsHide:true,timeout:18000,cwd:dir,maxBuffer:200000}); }
  catch {throw new Error('未能打开 Codex。请确认选择的是 Codex CLI，或按指引手动打开项目。');}
  return '已请求打开 Codex。若未自动定位，请在客户端选择当前项目目录。';
}
export function handoffPrompt(config,task,cli) {
  if(task&&!isId(task.id))throw new Error('任务编号无效。');
  const head='在当前 app自动化 项目中，先读 AGENTS.md 和 TESTING.md，核对本轮授权与环境。';
  let request='我要在此项目中提测，请等待我提供 PRD 和授权范围。先检查本机可用渠道及前置条件。';
  if(task)request=task.id.startsWith('chat-prd-')?
    '请沿原任务 '+task.id+' 用 get_chat_prd_plan 或 chat-prd --resume 对账，核对需求、分支、已验证步骤、阻塞和证据。按本项目约定在同一项目侧栏串行派发独立执行聊天，继续未完成项，勿另建整单或投递开发服务。':
    '请用 get_test_report 或 report 核对原任务 '+task.id+'，检查现有回执与待办，按授权范围继续。';
  if(task?.gapCount)request+=' 当前有 '+task.gapCount+' 处原文待核对。请逐项读取 intakeGaps，补足验收范围、预期和待澄清项。';
  const knowledge=config.personalDir&&config.syncNotes&&config.enabled.includes('gitlab')&&config.values.GITLAB_PAT?
    '通过 pico_gitlab 的 team_status、sync_team_knowledge 和 search_team_knowledge 核对共享版本。团队工作副本位于 '+join(config.personalDir,'团队知识库')+'。根据证据维护脱敏笔记，由用户在 Pico 中检查后提交。':'';
  return [head,request,knowledge,'优先使用本项目 pico MCP。CLI 备用入口为以下 PowerShell 命令，末尾追加项目子命令。',cli,'需要对照源码时，通过 Pico HUD 向 Claude Code 请求白盒核对。保留人工签收、发布和外发边界。'].filter(Boolean).join('\n');
}
export function viaAgentHud(target,message) {
  if(!target?.id||!message?.trim())throw new Error('请选择接收会话并填写消息。');
  return '请通过 Pico HUD 的 list_sessions 核对接收方 '+target.client+'，会话 ID '+target.id+'。\\n'.replace('\\n','\n')+
    '仅在目标一致且可达时，使用 send_message 按队列方式交给这个会话，保留消息 ID 并跟踪回执。请勿中断其他会话。正文如下。\n\n'+message.trim();
}
export async function queueCodex(bin,session,message,workspace) {
  if(!bin||!session||session.source!=='codex'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(session.id) ||
     !session.cwd || relative(resolve(workspace),resolve(session.cwd))!=='')throw new Error('只能投递到当前项目中已识别的 Codex 会话。');
  if(typeof message!=='string'||!message.trim()||message.length>10000||message.includes('\0'))throw new Error('请填写 1 至 10000 字的消息。');
  // Only reached after an explicit confirmation by the person at the desktop.
  try {
    await exec(bin,['queue','--thread',session.id,'--message',message.trim()],{windowsHide:true,cwd:workspace,timeout:20000,maxBuffer:256*1024});
  } catch {throw new Error('Codex 未确认入队。请先检查目标会话，再决定是否复制指令手动发送。');}
  return 'Codex 已接受排队请求。请在目标会话核对执行与后续回执。';
}
