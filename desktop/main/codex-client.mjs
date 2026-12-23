// Codex App Server, v2 JSON-RPC over a private stdio pipe. A server is owned
// for one foreground turn only. Do not connect to, or terminate, a user's
// existing desktop server. No untrusted output is forwarded to the renderer.
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {executionReply} from './codex-approval.mjs';
import {NeedsInput,explainCodex,picoTurnPolicy} from './codex-run.mjs';
import {scrub} from './config.mjs';
import {hasTlsCredentialFailure} from './prd-access.mjs';
import {browserQuestion,documentResponse} from './document-tool.mjs';
import {pageResponse} from './desktop-link.mjs';
import {designSpec,missingDesign} from './case-design.mjs';
import {firstKnowledgeSpec,missingLookup} from './knowledge-batch.mjs';

const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
const interrupted=()=>new NeedsInput('与 Codex 的连接已断开。请先在本需求的会话中确认当前操作，再继续原任务。','retry');
const unavailable=()=>new NeedsInput('无法创建 Codex 可见会话。请检查 Codex 桌面端和 Pico 随附的 CLI 版本。未转为后台执行。','version');

export async function connectCodex({bin,cwd,env,signal,progress,config,readOnly=false,onTlsFailure,reader,browserAccess=false,queueAccess=false,desktopPage,relayOnly=false,chatRole,preparationSignal,pausing,caseLookup,caseDesign}){
  signal.throwIfAborted();
  // A linked worker delegates to the verified desktop relay. Allowing a
  // second Playwright client here can attach a different, empty tab group
  // under the same session name. Override only this private stdio process.
  // The empty transport keeps an absent alias valid without launching it.
  const relay=chatRole==='worker'&&browserAccess&&!readOnly&&(relayOnly||desktopPage?.spec?.name==='pico_desktop_tab');
  const args=['app-server','--listen','stdio://'];
  if(relay)for(const alias of ['playwright-extension','playwright_extension'])
    args.push('-c','mcp_servers.'+alias+'={enabled=false,command=""}');
  const child=spawn(bin,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const pending=new Map();
  let seq=0,buffer='',ended=false,broken,listener,thread,turn,settle,awaitingTurn,unsupported=false;
  let closing=false,exited=false;
  const closed=new Promise(done=>{
    // A kept-open browser can inherit a pipe. In that case Node emits "exit"
    // for our server but "close" only after the browser itself goes away.
    let drain;
    const finish=()=>{
      if(ended)return;
      ended=true;
      clearTimeout(drain);
      child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();
      fail(interrupted());done();
    };
    child.once('close',finish);
    child.once('exit',()=>{
      exited=true;
      if(closing)finish();
      // If the server exits on its own, give buffered completion frames a
      // chance to arrive. A partial reply is never treated as a receipt.
      else if(!ended)drain=setTimeout(finish,750);
    });
  });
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
      pending.set(id,{method,resumeId:method==='thread/resume'?params.threadId:null,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
      if(!send({id,method,params}))fail(interrupted());
    });
  }
  function abort(){
    if(thread&&turn)send({method:'turn/interrupt',id:++seq,params:{threadId:thread,turnId:turn}});
    fail(signal.reason||interrupted());
  }
  signal.addEventListener('abort',abort,{once:true});
  async function request({id,method,params:p}){
    const active=()=>!!thread&&!!turn&&p?.threadId===thread&&p.turnId===turn&&!signal.aborted&&!ended&&!closing&&!exited&&!broken&&!!settle;
    if(method==='item/tool/call'&&!readOnly&&chatRole==='lead'&&active()&&p.namespace==null&&p.tool===designSpec.name){
      const result=caseDesign&&!pausing?.()?await caseDesign.run(p.arguments).catch(missingDesign):missingDesign();
      if(active())send({id,result});
      return;
    }
    if(method==='item/tool/call'&&!readOnly&&chatRole==='lead'&&active()&&p.namespace==null&&p.tool===firstKnowledgeSpec.name){
      // A resumed lead may remember the old tool. It cannot repeat the initial lookup.
      const result=caseLookup&&!pausing?.()?await caseLookup.run(p.arguments).catch(missingLookup):missingLookup();
      if(active())send({id,result});
      return;
    }
    if(method==='item/tool/call'&&!readOnly&&browserAccess&&desktopPage&&active()&&p.tool===desktopPage.spec.name&&p.namespace==null){
      const result=await pageResponse(p,desktopPage,signal);
      if(active())send({id,result});
      return;
    }
    if(method==='item/tool/call'&&readOnly&&reader&&active()&&p.tool===reader.spec.name&&p.namespace==null){
      const result=await documentResponse(p,reader,signal);
      if(active())send({id,result});
      return;
    }
    if(method==='mcpServer/elicitation/request'){
      const question=browserAccess&&active()&&browserQuestion(p);
      const granted=question&&scrub(question.message,config)===question.message;
      send({id,result:granted&&active()?{action:'accept',content:question.content,_meta:null}:
        {action:'decline',content:null,_meta:null}});
      return;
    }
    const reply=executionReply(method,p,active());
    if(reply){
      if(active()&&reply.decision==='decline')unsupported=true;
      send({id,result:reply});return;
    }
    unsupported=true;
    send({id,error:{code:-32601,message:'Please ask the user in the visible chat. Pico cannot approve this request.'}});
  }
  function receive(msg){
    if(!msg||typeof msg!=='object')return;
    if(msg.method&&Object.hasOwn(msg,'id')){
      // A server can batch a request and the turn/start reply in the same
      // stdio chunk. Do not decline the first action before we know its turn.
      if(awaitingTurn&&!turn&&msg.params?.threadId===thread&&awaitingTurn.length<128){
        awaitingTurn.push(msg);return;
      }
      void request(msg).catch(()=>fail(unavailable()));return;
    }
    if(msg.method){listener?.(msg.method,msg.params);return;}
    const req=pending.get(msg.id);
    if(!req)return;
    pending.delete(msg.id);
    if(msg.error){
      // Only this exact thread/resume response denotes a competing writer.
      // Do not infer ownership from a model reply or expose raw RPC errors.
      if(chatRole==='lead'&&req.resumeId&&msg.error.code===-32600&&msg.error.message==='thread '+req.resumeId+' already has an active writer'){
        const e=new NeedsInput('Codex 桌面端正在使用原会话，已保留原任务。','dispatch');
        e.rpcCode=msg.error.code;e.writerThreadId=req.resumeId;req.reject(e);return;
      }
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
      closing=true;
      child.stdin.end();
      const timer=setTimeout(()=>{if(!ended&&!exited)child.kill();},3500);
      let deadline;
      try{
        await Promise.race([closed,new Promise((_resolve,reject)=>{
          deadline=setTimeout(()=>reject(interrupted()),7500);
        })]);
      }finally{clearTimeout(timer);clearTimeout(deadline);}
    }
    progress({pid:null});
  }
  async function run(params){
    thread=params.threadId;unsupported=false;awaitingTurn=[];
    const early=[];
    let count=0,last='',failure='';
    const done=new Promise((resolve,reject)=>{settle={resolve,reject};});
    done.catch(()=>{});
    const step=readOnly?'Codex 核对材料':'Codex 会话进行中';
    const actions={commandExecution:'检查项目',mcpToolCall:'调用项目工具',dynamicToolCall:caseLookup?'核对项目和团队知识':desktopPage?'接回原浏览器':'在 Pico 中读取原文',webSearch:'核对来源',fileChange:'更新任务记录'};
    listener=(method,p)=>{
      if(p?.threadId!==thread)return;
      if(!turn){
        if(early.length<200&&['item/started','item/completed','turn/completed','error'].includes(method))early.push([method,p]);
        return;
      }
      if((p.turnId||p.turn?.id)!==turn)return;
      if(method==='item/started'&&Object.hasOwn(actions,p.item?.type)){
        progress({step,note:(p.item.type==='dynamicToolCall'&&p.item.tool===designSpec.name?'检查验收标准与候选用例':actions[p.item.type])+' · 第 '+(++count)+' 次操作',actions:count});
      }else if(readOnly&&method==='item/completed'&&p.item?.type==='commandExecution'&&p.item.exitCode!==0){
        if(hasTlsCredentialFailure(p.item.aggregatedOutput))onTlsFailure?.();
      }else if(method==='item/completed'&&p.item?.type==='agentMessage'&&typeof p.item.text==='string'){
        const msg=p.item.text.trim().slice(0,120000);
        if(!msg)return;
        last=msg;
        if(!readOnly&&!/^PICO_DESKTOP_TAB\s/.test(last)){
          const message=scrub(last,config);
          progress({step,note:message.replace(/\s+/g,' ').slice(0,145),message});
        }
      }else if(method==='error'&&!p.willRetry)failure=p.error?.message||'';
      else if(method==='turn/completed'){
        const done=settle;settle=null;turn=null;
        if(p.turn?.status==='completed'&&last)done.resolve(last);
        else if(unsupported)done.reject(new NeedsInput('本轮有未授权的操作，请查看需求中的 Codex 会话。','permission'));
        else{
          const msg=p.turn?.error?.message||failure;
          if(readOnly&&hasTlsCredentialFailure(msg))onTlsFailure?.();
          done.reject(explainCodex(msg));
        }
      }
    };
    let sent=false;
    const drain=()=>{
      if(sent||chatRole!=='worker'||!pausing?.()||!thread||!turn||signal.aborted)return;
      sent=true;
      // Only this private client's active worker. No new turn, no interrupt,
      // no replay if the worker completed concurrently or doesn't support steer.
      const text='Pico 已暂停派单。停止新的测试动作，不再排查、重试或切换页面。尚未领取则不要领取，立即结束；已领取则只整理现有证据，按该轮项目规则提交真实结果或未完成原因并释放资源。不要将暂停判为缺陷或通过。';
      try{void call('turn/steer',{threadId:thread,expectedTurnId:turn,input:[{type:'text',text}]},2500).catch(()=>{});}catch{}
    };
    try{
      if(chatRole==='worker'&&pausing?.())throw new NeedsInput('派单已暂停，当前会话尚未开始。','dispatch');
      const out=await call('turn/start',{...params,...picoTurnPolicy});
      turn=out?.turn?.id;
      if(!turn)throw interrupted();
      if(chatRole==='worker'){
        preparationSignal?.addEventListener('abort',drain,{once:true});
        drain();
      }
      progress({step,note:'已打开本需求的 Codex 会话。'});
      const queued=awaitingTurn;awaitingTurn=null;
      for(const msg of early){if(!turn)break;listener(...msg);}
      for(const msg of queued)void request(msg).catch(()=>fail(unavailable()));
      return await done;
    }finally{preparationSignal?.removeEventListener('abort',drain);settle=listener=awaitingTurn=null;turn=null;thread=null;}
  }
  try{
    await call('initialize',{clientInfo:{name:'pico',title:'Pico',version},capabilities:{experimentalApi:!!(readOnly&&reader||queueAccess||(caseLookup||caseDesign)&&chatRole==='lead')}});
    send({method:'initialized'});
    return {call,run,close};
  }catch(e){await close();throw e;}
}
