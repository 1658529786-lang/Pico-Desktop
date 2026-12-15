// Ticket bookkeeping has no dependency on a GitLab token, a browser password
// or Windows DPAPI. Keep the allowlist narrow. Executing cases, accessing
// GitLab, and using any other personal integration still use the full bridge.
import {join,relative,isAbsolute} from 'node:path';
import {lstat,realpath} from 'node:fs/promises';
import {configFile,readJson,personal} from './config.mjs';
import {verifiedDir} from './note-policy.mjs';

const ticket=id=>typeof id==='string'&&/^chat-prd-[a-f0-9]{64}$/.test(id);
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
