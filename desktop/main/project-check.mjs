import {join,relative,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat,open,realpath} from 'node:fs/promises';
import {integration,cli} from './codex.mjs';
import {validateProject,systemEnv,powershell} from './config.mjs';
const execute=promisify(execFile);

// Use SIDs for comparisons, including localized Windows. Never return an
// account name, SID, sandbox log contents, task title or token to the UI.
export async function owners(dir) {
  const folder=join(dir,'.codex'),file=join(folder,'config.toml');
  const script=String.raw`$ErrorActionPreference='Stop'
$me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
foreach($item in @($env:PICO_CHECK_FOLDER,$env:PICO_CHECK_FILE)){
  if(!(Test-Path -LiteralPath $item)){ 'missing'; continue }
  if((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){ 'link'; continue }
  $sid=(Get-Acl -LiteralPath $item).GetOwner([Security.Principal.SecurityIdentifier])
  if($sid.Value -eq $me){'mine'; continue}
  if($sid.Value -eq 'S-1-5-32-544'){'admin'; continue}
  try{$name=$sid.Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]}catch{$name=''}
  if($name -match '^CodexSandbox(Offline|Online)(User)?$'){'sandbox'}else{'other'}
}`;
  if(process.platform!=='win32')return ['unknown','unknown'];
  try{
    const {stdout}=await execute(powershell,['-NoProfile','-NonInteractive','-Command',script],{
      env:{...systemEnv(),PICO_CHECK_FOLDER:folder,PICO_CHECK_FILE:file},windowsHide:true,timeout:10000,maxBuffer:4096});
    const rows=stdout.trim().split(/\r?\n/);
    if(rows.length===2&&rows.every(v=>/^(?:mine|admin|other|sandbox|link|missing)$/.test(v)))return rows;
  }catch{}
  return ['unknown','unknown'];
}
export function sandboxLog(env=process.env,now=new Date()){
  const day=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  const base=env.CODEX_HOME&&isAbsolute(env.CODEX_HOME)?env.CODEX_HOME:join(env.USERPROFILE||homedir(),'.codex');
  return join(base,'.sandbox','sandbox.'+day+'.log');
}
async function logPosition(file){
  const entry=await lstat(file).catch(()=>null);
  if(!entry||!entry.isFile()||entry.nlink>1||relative(file,await realpath(file))!=='')return null;
  return {size:entry.size,ino:entry.ino};
}
export function sandboxProblem(dir,stderr,chunk=''){
  const normalize=s=>s.toLowerCase().replaceAll('\\','/').replace(/\/+/g,'/');
  const folder=join(dir,'.codex'),target=normalize(folder);
  const related=chunk.split(/\r?\n/).filter(s=>normalize(s).includes(target)).join('\n');
  const source=stderr+'\n'+related;
  if(/write_dac|deny ace failed/i.test(source))return 'WRITE_DAC'+(/(?:\berror|错误|code)\D{0,8}5\b/i.test(source)?' · Windows 5':'')+' · 无法更新 '+folder+' 的访问权限。';
  if(/helper_unknown_error|setup refresh had errors/i.test(source))return 'helper_unknown_error · 沙箱初始化失败，请核对 '+folder+' 的所有者和权限。';
  if(/unknown (?:option|argument)|unexpected argument|unrecognized subcommand|profile .*not found/i.test(source))return '此 Codex CLI 不支持工作区检查，请更新客户端后重试。';
  return '无法在 Codex 工作区内读取项目入口，请检查所选目录和 CLI。';
}
async function sandbox(bin,rt,dir){
  if(!bin)return {ok:null,detail:'未安装 Codex，仍可使用本地项目'};
  const log=sandboxLog(),before=await logPosition(log).catch(()=>null);
  const code="const f=require('node:fs');for(const p of ['AGENTS.md','agent.mjs','regression-mcp.mjs']){const fd=f.openSync(p,'r');f.closeSync(fd)};console.log(JSON.stringify({cwd:f.realpathSync('.')}))";
  try{
    const {stdout}=await execute(bin,['sandbox','-C',dir,'-P',':workspace','--',join(rt,'node/node.exe'),'-e',code],
      {env:systemEnv(),cwd:dir,windowsHide:true,timeout:35000,maxBuffer:131072});
    const actual=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)).cwd;
    if(typeof actual!=='string'||!isAbsolute(actual)||relative(dir,actual)!=='')throw Error();
    return {ok:true,detail:'当前目录和 3 个入口可读'};
  }catch(e){
    let fresh='';
    try{
      const after=await logPosition(log);
      if(after&&(!before||before.ino===after.ino)&&after.size>(before?.size||0)){
        const start=Math.max(before?.size||0,after.size-65536);
        const f=await open(log,'r');
        try{const b=Buffer.alloc(after.size-start);await f.read(b,0,b.length,start);fresh=b.toString('utf8');}finally{await f.close();}
      }
    }catch{}
    return {ok:false,detail:e.killed?'沙箱启动超时，请检查客户端。':sandboxProblem(dir,String(e.stderr||''),fresh),log};
  }
}
async function probe({home,rt},dir,kind){
  const load=name=>import(pathToFileURL(join(rt,'node_modules/@modelcontextprotocol/sdk/dist/esm/client/'+name+'.js')).href);
  const [{Client},{StdioClientTransport}]=await Promise.all([load('index'),load('stdio')]);
  const [command,...args]=cli(rt,home,dir,kind);
  const client=new Client({name:'pico-project-check',version:'1.0.0'});
  const transport=new StdioClientTransport({command,args,cwd:dir,env:{...systemEnv(),PICO_CONNECTION_CHECK:'1'},stderr:'ignore'});
  try{
    await client.connect(transport,{timeout:20000});
    const task=kind==='mcp';
    const res=await client.callTool(task?{name:'list_requirement_tasks',arguments:{limit:1}}:{name:'team_status',arguments:{}},undefined,{timeout:20000});
    if(res.isError)throw Error();
    const value=JSON.parse(res.content[0].text);
    if(task&&Array.isArray(value.tasks)&&Number.isSafeInteger(value.total))return {ok:true,detail:'可查询任务 · 共 '+value.total+' 条'};
    if(!task&&typeof value.enabled==='boolean')return {ok:true,detail:value.enabled?'已读到团队知识库本机状态':'通道可用 · 未启用团队同步'};
    throw Error();
  }finally{await client.close().catch(()=>{});}
}
export async function checkProject(context){
  const dir=await validateProject(context.config.workspace);
  const state=await integration(context);
  const access=await owners(dir);
  const rows=[];
  const foreign=access.some(v=>['other','sandbox','link'].includes(v));
  rows.push({name:'配置归属',ok:foreign?false:access.includes('unknown')?null:true,
    detail:foreign?'请核对目录和配置文件的所有者 · '+join(dir,'.codex'):access.includes('unknown')?'无法确认所有者':access.includes('missing')?'尚未创建完整接入配置':'本机账户或管理员组'});
  rows.push({name:'Codex 沙箱',...await sandbox(context.env.codex,context.rt,dir)});
  for(const [name,kind] of [['pico','mcp'],['pico_gitlab','gitlab']]){
    const result=!state.linked?{ok:null,detail:state.stale?'请先更新接入路径':'接入项目 MCP 后可检查'}:
      await probe(context,dir,kind).catch(()=>({ok:false,detail:'未能读取本机状态，请检查当前项目与接入配置'}));
    rows.push({name,...result});
  }
  return rows;
}
