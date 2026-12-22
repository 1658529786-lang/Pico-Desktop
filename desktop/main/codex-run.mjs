import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,dirname,delimiter,relative,isAbsolute} from 'node:path';
import {existsSync,readFileSync,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {systemEnv,executionEnv,runtimePaths,scrub} from './config.mjs';
const exec=promisify(execFile);
const asJson=s=>{try{return JSON.parse(s);}catch{return null;}};
const uuid=id=>typeof id==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
export class NeedsInput extends Error{
  constructor(message,reason='scope'){super(message);this.reason=reason;}
}
export function codexEnvironment(rt,config,bin,base=process.env){
  // Credentials belong to the current Codex login and the individual bridges.
  // Never copy the test credentials or a parent Codex thread into another turn.
  const env=systemEnv(base),project=executionEnv(rt,config,base);
  for(const key of Object.keys(env))if(/^(?:path|codex_thread_id)$/i.test(key))delete env[key];
  const rg=join(dirname(bin),'../codex-path');
  env.PATH=[dirname(bin),existsSync(join(rg,process.platform==='darwin'?'rg':'rg.exe'))&&rg,project.PATH].filter(Boolean).join(delimiter);
  return {...env,PICO_RUNTIME_DIR:rt,PICO_WORKSPACE:config.workspace,NO_COLOR:'1',
    PICO_BROWSER_MODE:project.PICO_BROWSER_MODE,QA_BROWSER_EXECUTABLE:project.QA_BROWSER_EXECUTABLE};
}
// Per-launch only. Never write the user's general Codex permissions or change
// a running desktop thread that Pico does not own.
export const codexPolicy=Object.freeze({sandbox:'danger-full-access',approvalPolicy:'never'});
export const picoTurnPolicy=Object.freeze({approvalPolicy:codexPolicy.approvalPolicy,sandboxPolicy:Object.freeze({type:'dangerFullAccess'})});
export function runArgs(workspace,images=[],readOnly=false,resume){
  if(resume&&(!uuid(resume)||readOnly||images.length))throw Error('无法接续这个 Codex 会话。');
  return ['exec','--json','--color','never','--sandbox',codexPolicy.sandbox,
    '-c','approval_policy="'+codexPolicy.approvalPolicy+'"',
    '--skip-git-repo-check','--cd',workspace,...(readOnly?['--ephemeral']:[]),
    ...images.map(file=>'--image='+relative(workspace,file)),...(resume?['resume',resume]:[]),'-'];
}
export function explainCodex(message){
  if(/unauthorized|not logged in|invalid.*auth|refresh_token|please log in|not authenticated|401\b/i.test(message))
    return new NeedsInput('请使用本人的 Codex 账户登录后继续。','login');
  if(/429\b|quota|usage limit|rate.limit/i.test(message))
    return new NeedsInput('Codex 使用额度或调用频率受限，请稍后沿当前任务继续。','retry');
  if(/untrusted|trust this|trusted directory|trust level/i.test(message))
    return new NeedsInput('Codex 尚未信任此项目。核对项目来源后在 Codex 中打开并确认，再返回继续。','trust');
  if(/setup refresh|sandbox|WRITE_DAC|deny ACE/i.test(message))
    return new NeedsInput('Codex 沙箱无法启动。请到「偏好设置 → Agent 接入 → 连接管理」检查连接和目录权限。','sandbox');
  if(/timed out|could not connect|disconnected|network|proxy|TLS|ECONN|ENOTFOUND|failed to send|error sending/i.test(message))
    return new NeedsInput('无法连接 Codex，请检查网络或代理，稍后沿当前任务继续。','retry');
  if(/argument|unexpected option|unrecognized|wasn't expected|unsupported flag/i.test(message))
    return new NeedsInput('当前 Codex 命令行版本不支持后台运行。请在偏好设置中清除手动指定的旧版本。','version');
  return new NeedsInput('Codex 未正常完成。可核对账户、网络和项目接入后继续，已登记的任务会保留。','retry');
}
export async function ensureLogin({bin,env,cwd,signal,progress}){
  if(!bin||!existsSync(bin))throw new NeedsInput('无法找到 Codex CLI，请修复 Pico 安装或选择 Codex CLI。','version');
  async function status(){
    try{
      await exec(bin,['login','status'],{env,cwd,windowsHide:true,timeout:20000,maxBuffer:256*1024,signal});
      return true;
    }catch(e){
      signal.throwIfAborted();
      if(/not logged|not authenticated|no credentials|login required|未登录/i.test([e.stdout,e.stderr].join('\n')))return false;
      throw explainCodex(e.message);
    }
  }
  if(await status())return;
  progress({step:'等待登录 Codex',note:'请在系统浏览器中完成本人登录。登录后会自动继续，Pico 不读取密码。',phase:'login'});
  try{
    await exec(bin,['login'],{env,cwd,windowsHide:true,signal,timeout:5*60*1000,maxBuffer:262144});
  }catch{signal.throwIfAborted();throw new NeedsInput('未完成 Codex 登录。请确认浏览器可以访问官方登录页，再点击继续。','login');}
  if(!await status())throw new NeedsInput('Codex 登录尚未生效，请稍后继续。','login');
}
export function eventReader({config,progress,readOnly=false,observe}){
  let last='',failure='',complete=false,count=0,hadTurn=false;
  const step=readOnly?'Codex 识别材料':'Codex 后台执行';
  const channel=type=>({command_execution:'检查项目',mcp_tool_call:'调用项目工具',web_search:'核对来源',file_change:'更新项目记录',agent_message:'更新进度'}[type]);
  return {
    accept(line){
      const e=asJson(line);if(!e)return;
      if(e.type==='thread.started'&&uuid(e.thread_id)&&!readOnly)progress({threadId:e.thread_id});
      if(e.type==='turn.started'){hadTurn=true;progress({step,note:'已连接 Codex，正在处理本次需求。'});}
      if(e.type==='turn.completed'){complete=true;failure='';}
      if(e.type==='turn.failed'||e.type==='error')failure=String(e.error?.message||e.message||'').slice(0,900);
      if(!['item.started','item.completed'].includes(e.type))return;
      const item=e.item||{};
      if(e.type==='item.completed')observe?.(item);
      if(item.type==='agent_message'&&e.type==='item.completed'){
        last=String(item.text||'').slice(0,120000);
        if(!readOnly&&last.trim())progress({step,message:scrub(last,config),note:scrub(last,config).replace(/\s+/g,' ').slice(0,145)});
      }else if(e.type==='item.started'&&channel(item.type)){
        progress({step,note:channel(item.type)+' · 第 '+(++count)+' 次操作',actions:count});
      }
    },
    finish(code,err=''){
      if(code!==0||!complete||!hadTurn||!last.trim())throw explainCodex(failure+'\n'+err);
      return last.trim();
    }
  };
}
export async function invokeCodex({bin,cwd,env,config,prompt,signal,progress,images=[],readOnly=false,resume,observe}){
  signal.throwIfAborted();
  const reader=eventReader({config,progress,readOnly,observe});
  const child=spawn(bin,runArgs(cwd,images,readOnly,resume),{cwd,env,stdio:['pipe','pipe','pipe'],windowsHide:true,signal});
  let buffer='',stderr='',error='',overflow=false;
  const end=new Promise(ok=>{child.once('close',ok);});
  child.once('error',e=>{error=e.message;});
  child.once('spawn',()=>progress({pid:child.pid}));
  child.stdout.setEncoding('utf8').on('data',d=>{
    buffer+=d;
    let pos;
    while((pos=buffer.indexOf('\n'))!==-1){
      if(!overflow)reader.accept(buffer.slice(0,pos));
      buffer=buffer.slice(pos+1);overflow=false;
    }
    if(buffer.length>4*1024*1024){buffer='';overflow=true;}
  });
  child.stderr.setEncoding('utf8').on('data',d=>{stderr=(stderr+d).slice(-8192);});
  child.stdin.on('error',()=>{});child.stdin.end(prompt);
  const code=await end;
  progress({pid:null});
  signal.throwIfAborted();
  if(!overflow&&buffer)reader.accept(buffer);
  return reader.finish(code,error+'\n'+stderr);
}
export async function projectCommand({rt,config,signal},args,body){
  signal.throwIfAborted();
  const node=runtimePaths(rt).node,cwd=config.workspace;
  let entry=join(cwd,'agent.mjs');
  // Keep an in-progress local PRD usable after the team project arrives.
  const id=args[0]==='chat-prd'&&args[1]==='--resume'?args[2]:args[0]==='report'?args[1]:'';
  if(config.mode==='bundled'&&/^chat-prd-[0-9a-f]{64}$/.test(id)){
    const file=join(cwd,'outputs/tasks',id,'requirement.json');
    try{
      const info=lstatSync(file);
      if(info.isFile()&&info.size<=4*1024**2&&JSON.parse(readFileSync(file,'utf8')).picoStarter===1){
        const starter=fileURLToPath(new URL('../template/agent.mjs',import.meta.url));
        if(existsSync(starter))entry=starter;
      }
    }catch{}
  }
  let result;
  try{
    result=await new Promise((resolve,reject)=>{
      const env=executionEnv(rt,config);
      // Only the installed release feed is trusted. Never accept a manifest
      // path from a task, its attachments or a worker.
      const feed=process.env.PMS_DEPLOYMENTS_FILE;
      if(args[0]==='chat-prd'&&feed&&isAbsolute(feed)&&!feed.startsWith('\\\\')&&!feed.startsWith('//'))env.PMS_DEPLOYMENTS_FILE=feed;
      const child=execFile(node,[entry,...args],{cwd,env,timeout:180000,
        windowsHide:true,signal,maxBuffer:18*1024*1024},(error,out,err)=>error&&error.code!==3?reject(error):resolve({out,err}));
      child.stdin.on('error',()=>{});child.stdin.end(body?JSON.stringify(body):undefined);
    });
  }catch(e){
    signal.throwIfAborted();
    const msg=scrub(String(e.stderr||'').split(/\r?\n/).find(s=>/[\u4e00-\u9fff]/.test(s))||'',config).slice(0,255);
    throw new NeedsInput(msg||'项目命令无法完成。请检查当前工作区、附件和任务编号。','project');
  }
  if(args[0]==='report')return {written:!!result.out.trim()};
  const parsed=asJson(result.out);
  if(!parsed)throw new NeedsInput('项目返回的数据格式不兼容，请在偏好设置检查工作区。','project');
  return parsed;
}
