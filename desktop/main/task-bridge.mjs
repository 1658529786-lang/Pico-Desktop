// Ticket bookkeeping has no dependency on a GitLab token, a browser password
// or Windows DPAPI. Keep the allowlist narrow. Executing cases, accessing
// GitLab, and using any other personal integration still use the full bridge.
import {join,relative,isAbsolute} from 'node:path';
import {lstat,realpath} from 'node:fs/promises';
import {configFile,readJson,personal} from './config.mjs';
import {verifiedDir} from './note-policy.mjs';

const ticket=id=>typeof id==='string'&&/^chat-prd-[a-f0-9]{64}$/.test(id);
// The desktop generates only these three public identifiers. The project
// still authenticates the live thread and takes the original resource lock.
// Carry them as one argument to avoid PowerShell script blocks losing stdin.
const keyPattern=/^--pico-key=(chat-prd-[a-f0-9]{64}):(prd-[a-f0-9]{24}):([1-9][0-9]{0,8})$/;
export function claimArgument({taskId,dispatchId,attempt}){
  const value='--pico-key='+taskId+':'+dispatchId+':'+attempt;
  if(!Number.isSafeInteger(attempt)||!keyPattern.test(value))throw Error('派单标识或轮次无效。');
  return value;
}
export function bridgeTicket(kind,args){
  if(!Array.isArray(args)||!args.some(v=>typeof v==='string'&&v.startsWith('--pico-key=')))return {args};
  const m=kind==='agent'&&args.length===3&&args[0]==='worker-dispatch'&&args[1]==='claim'&&
    keyPattern.exec(args[2]);
  if(!m)throw Error('只允许原派单领取使用本轮标识。');
  const [,taskId,dispatchId,n]=m;
  return {args:['worker-dispatch','claim','-'],input:JSON.stringify({taskId,dispatchId,attempt:Number(n)})};
}

// Project claim runs in the real worker. A prior owner can also produce
// state=running, but only a new claim returns both the token and bound rules.
// Pass only confirmed status and the project-selected guidance to the chat.
export function claimDisplay(value,key,owner){
  if(!value||!key||!['running','waiting_resource','completed','queued'].includes(value.state)||
    value.taskId!==key.taskId||value.dispatchId!==key.dispatchId||value.attempt!==key.attempt)
    throw Error('派单未返回本轮有效状态。');
  const {state,instructions}=value;
  if(state!=='running'||!owner||value.chatId!==owner||typeof value.claimToken!=='string'||
    !value.claimToken||!instructions)return {state,claimed:false};
  const {role,skill,scenario,instructions:rules}=instructions;
  if(![role,skill,scenario].every(s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,80}$/i.test(s))||
    typeof rules!=='string'||!rules.trim()||rules.includes(value.claimToken))
    throw Error('本轮派单规则不完整，请核对原会话。');
  // AGENTS and TESTING are read before claiming. Show the selected Skill
  // and workflow first, ahead of the long project text in a bounded terminal.
  const begin=rules.search(new RegExp('(?:^|\\n)---\\r?\\nname:\\s*'+skill+'[ \\t]*\\r?\\n','u'));
  const selected=begin>0?rules.slice(begin).trim():rules;
  return {state,claimed:true,instructions:{role,skill,scenario,
    ...(begin>0?{skillAndWorkflow:selected,projectRules:rules.slice(0,begin).trim()}:{fullText:selected})}};
}

export function localTicketCommand(kind,args){
  if(kind!=='agent'||!Array.isArray(args))return false;
  const [command,action,value]=args;
  if(args.length===2)return command==='check-knowledge'&&ticket(action);
  if(args.length!==3)return false;
  if(command==='chat-prd')return action==='--resume'&&ticket(value);
  if(command==='report')return ticket(action)&&value==='--write';
  if(command!=='worker-dispatch')return false;
  if(['status','next'].includes(action))return ticket(value);
  return ['claim','progress','finish','stop','prepare-chat'].includes(action)&&value==='-';
}

export async function ticketConfig(home,dir){
  const file=configFile(home),info=await lstat(file).catch(()=>null);
  if(!info?.isFile()||info.nlink!==1||info.size>4*1024**2||relative(file,await realpath(file)))
    throw Error('请在 Pico 中确认当前个人数据目录。');
  const doc=await readJson(file),opts=doc?.options;
  if(doc?.version!==1||typeof opts?.workspace!=='string'||!isAbsolute(opts.workspace)||
    !Array.isArray(opts.enabled)||relative(dir,opts.workspace))
    throw Error('项目已切换，请在 Pico 中重新连接此目录。');
  const note=opts.enabled.includes('data')&&opts.values?.QA_VERIFIED_NOTE_DIR;
  const vault=join(home,'团队知识库');
  const localNotes=opts.syncNotes===true&&opts.enabled.includes('gitlab')&&
    !!(await lstat(vault).catch(()=>null))?.isDirectory()&&!relative(vault,await realpath(vault));
  // Never spread saved or inherited settings into this process. In particular,
  // setting enabled=['data'] would inherit unrelated keys from the caller.
  return personal({workspace:dir,mode:opts.mode,enabled:[],values:{},syncNotes:false,
    localNotes:localNotes?vault:'',verifiedNotes:typeof note==='string'&&isAbsolute(note)?note:''},home);
}
export function ticketEnv(config,env){
  delete env.PICO_LOGIN_MODULE;
  if(config.verifiedNotes)env.QA_VERIFIED_NOTE_DIR=config.verifiedNotes;
  if(config.localNotes){
    env.PICO_TEAM_VAULT=config.localNotes;
    env.PICO_PROJECT_KNOWLEDGE=join(config.localNotes,'项目知识');
    if(!config.verifiedNotes)env.PICO_VERIFIED_NOTE_DIR=join(config.localNotes,verifiedDir);
  }
  return env;
}
