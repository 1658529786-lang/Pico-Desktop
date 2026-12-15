// Codex App Server, v2 JSON-RPC over a private stdio pipe. A server is owned
// for one foreground turn only. Do not connect to, or terminate, a user's
// existing desktop server. No untrusted output is forwarded to the renderer.
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {NeedsInput,explainCodex} from './codex-run.mjs';
import {scrub} from './config.mjs';

const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const interrupted=()=>new NeedsInput('与 Codex 的连接已断开。请先在本需求的会话中确认当前操作，再继续原任务。','retry');
const unavailable=()=>new NeedsInput('无法创建 Codex 可见会话。请检查 Codex 桌面端和 Pico 随附的 CLI 版本。未转为后台执行。','version');

export async function connectCodex({bin,cwd,env,signal,progress,config,approve,readOnly=false}){
  signal.throwIfAborted();
  const child=spawn(bin,['app-server','--listen','stdio://'],{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const pending=new Map();
  let seq=0,buffer='',ended=false,broken,listener,thread,turn,settle,asking=false,unsupported=false;
  const closed=new Promise(done=>child.once('close',()=>{ended=true;fail(interrupted());done();}));
  function fail(e){
    broken??=e;
    for(const request of pending.values())request.reject(e);
    pending.clear();settle?.reject(e);
  }
  function send(body){
    if(ended||!child.stdin.writable)return false;
    child.stdin.write(JSON.stringify(body)+'\n');return true;
  }
  function call(method,params={},timeout=35000){
    if(broken)return Promise.reject(broken);
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const id=++seq;
      const timer=setTimeout(()=>{pending.delete(id);reject(interrupted());},timeout);
      pending.set(id,{method,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
      if(!send({id,method,params}))fail(interrupted());
    });
  }
  function abort(){
    if(thread&&turn)send({method:'turn/interrupt',id:++seq,params:{threadId:thread,turnId:turn}});
    fail(signal.reason||interrupted());
  }
  signal.addEventListener('abort',abort,{once:true});
  async function request({id,method,params:p}){
    // No automatic acceptance, approvals for the whole session, or rule changes.
    if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
      let accepted=false;
      const command=method==='item/commandExecution/requestApproval';
      // A free-form explanation is insufficient to approve a file change.
      const description=command?p?.command:null;
      if(!readOnly&&approve&&!asking&&p?.threadId===thread&&turn&&p.turnId===turn&&
         typeof description==='string'&&description.length>0&&description.length<=1600&&
         (!p.availableDecisions||p.availableDecisions.includes('accept'))){
        const cleaned=scrub(description,config);
        if(cleaned===description&&!/[\u0000\u202a-\u202e\u2066-\u2069]/u.test(cleaned)){
          asking=true;
          progress({step:'等待本人确认',note:'Codex 请求一次授权，请查看 Pico 的确认窗口。'});
          try{accepted=await approve({command,description:cleaned,threadId:thread,signal})===true;}catch{}
          finally{asking=false;}
        }
      }
      if(!accepted)unsupported=true;
      send({id,result:{decision:accepted&&!signal.aborted?'accept':'decline'}});return;
    }
    unsupported=true;
    send({id,error:{code:-32601,message:'Please ask the user in the visible chat. Pico cannot approve this request.'}});
  }
  function receive(msg){
    if(!msg||typeof msg!=='object')return;
    if(msg.method&&Object.hasOwn(msg,'id')){void request(msg).catch(()=>fail(unavailable()));return;}
    if(msg.method){listener?.(msg.method,msg.params);return;}
    const req=pending.get(msg.id);
    if(!req)return;
    pending.delete(msg.id);
    if(msg.error){
      const e=msg.error.code===-32601||req.method==='initialize'?unavailable():explainCodex(String(msg.error.message||''));
      e.rpcCode=msg.error.code;req.reject(e);
    }else req.resolve(msg.result);
  }
  child.once('spawn',()=>progress({pid:child.pid}));
  child.once('error',()=>fail(unavailable()));
  child.stdin.on('error',()=>fail(interrupted()));
  child.stderr.resume();
  child.stdout.setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk;
    let pos;
    while((pos=buffer.indexOf('\n'))!==-1){
      const line=buffer.slice(0,pos);buffer=buffer.slice(pos+1);
      if(!line.trim())continue;
      try{receive(JSON.parse(line));}catch{fail(interrupted());}
    }
    if(buffer.length>8*1024*1024){buffer='';fail(interrupted());}
  });
  async function close(){
    signal.removeEventListener('abort',abort);listener=null;
    if(!ended){
      child.stdin.end();
      const timer=setTimeout(()=>{if(!ended)child.kill();},3500);
      await closed;clearTimeout(timer);
    }
    progress({pid:null});
  }
  async function run(params){
    thread=params.threadId;
    const early=[];
    let count=0,last='',failure='';
    const done=new Promise((resolve,reject)=>{settle={resolve,reject};});
    done.catch(()=>{});
    const step=readOnly?'Codex 核对材料':'Codex 会话进行中';
    const actions={commandExecution:'检查项目',mcpToolCall:'调用项目工具',webSearch:'核对来源',fileChange:'更新任务记录'};
    listener=(method,p)=>{
      if(p?.threadId!==thread)return;
      if(!turn){
        if(early.length<200&&['item/started','item/completed','turn/completed','error'].includes(method))early.push([method,p]);
        return;
      }
      if((p.turnId||p.turn?.id)!==turn)return;
      if(method==='item/started'&&Object.hasOwn(actions,p.item?.type)){
        progress({step,note:actions[p.item.type]+' · 第 '+(++count)+' 次操作',actions:count});
      }else if(method==='item/completed'&&p.item?.type==='agentMessage'&&typeof p.item.text==='string'){
        const msg=p.item.text.trim().slice(0,120000);
        if(!msg)return;
        last=msg;
        if(!readOnly){
          const message=scrub(last,config);
          progress({step,note:message.replace(/\s+/g,' ').slice(0,145),message});
        }
      }else if(method==='error'&&!p.willRetry)failure=p.error?.message||'';
      else if(method==='turn/completed'){
        if(p.turn?.status==='completed'&&last)settle.resolve(last);
        else if(unsupported)settle.reject(new NeedsInput('本轮有未授权的操作，请查看需求中的 Codex 会话。','permission'));
        else settle.reject(explainCodex(p.turn?.error?.message||failure));
      }
    };
    try{
      const out=await call('turn/start',params);
      turn=out?.turn?.id;
      if(!turn)throw interrupted();
      progress({step,note:'已打开本需求的 Codex 会话。'});
      for(const msg of early)listener(...msg);
      return await done;
    }finally{settle=listener=null;turn=null;}
  }
  try{
    await call('initialize',{clientInfo:{name:'pico',title:'Pico',version},capabilities:{experimentalApi:false}});
    send({method:'initialized'});
    return {call,run,close};
  }catch(e){await close();throw e;}
}
