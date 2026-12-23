// Continue a verified Pico lead when the desktop already owns the writer.
// Never steer/interrupt the other writer, open a thread, or run queued text.
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {NeedsInput} from './codex-run.mjs';

const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const blocked=note=>new NeedsInput(note+' 已保留原任务和回执，未重复发送。','dispatch');
const uncertain=()=>blocked('桌面端的接续结果还不能与原主会话核对。');
const busy=()=>blocked('原主会话另有待处理输入，已保留用户队列。');
const active=new Set();
const running=t=>t?.status==='inProgress'||t?.status==='interrupted'&&t.completedAt==null&&!t.error;
const textIs=(items,text)=>items?.length===1&&items[0]?.type==='text'&&items[0].text===text;
function requestId(threadId,key,text){
  if(!key)return randomUUID();
  // A resume of the very same receipt may rejoin an outstanding request.
  // queue/add itself does NOT deduplicate clientUserMessageId.
  const hex=createHash('sha256').update(JSON.stringify([threadId,key,text])).digest('hex');
  return [hex.slice(0,8),hex.slice(8,12),'8'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-');
}

export async function continueLead({call,threadId,input,receiptKey,verify,acquire,run,cleanup,
  signal,checkpoint,pausing,progress,sleep=delay}){
  const check=()=>{
    signal.throwIfAborted();checkpoint?.();
    if(pausing?.())throw blocked('已暂停主会话接续。');
  };
  check();
  if(!uuid(threadId)||active.has(threadId))throw busy();
  const text=input?.[0]?.text;
  if(typeof text!=='string'||!text.trim()||!textIs(input,text))throw uncertain();
  const clientUserMessageId=requestId(threadId,receiptKey,text);
  const mine=item=>uuid(item?.id)&&item.clientUserMessageId===clientUserMessageId&&textIs(item.input,text);
  const queue=async(rpc=call)=>{
    const q=await rpc('thread/queue/list',{threadId});
    if(q?.nextCursor||!Array.isArray(q?.data))throw uncertain();
    return q.data;
  };
  const turns=async()=>{
    const list=await call('thread/turns/list',{threadId,limit:3,itemsView:'summary',deferImages:true});
    if(!Array.isArray(list?.data))throw uncertain();
    return list.data;
  };
  const match=t=>t.items?.some(i=>i.type==='userMessage'&&i.clientId===clientUserMessageId&&textIs(i.content,text));
  const finish=async turn=>{
    const items=turn.items,idx=items.findLastIndex(i=>i.type==='userMessage');
    const user=items[idx];
    if(turn.status!=='completed'||turn.error||user?.clientId!==clientUserMessageId||!textIs(user.content,text))throw uncertain();
    const final=items.slice(idx+1).findLast(i=>i.type==='agentMessage'&&i.phase!=='commentary');
    if(typeof final?.text!=='string'||!final.text.trim())throw uncertain();
    await verify(call);check();
    return final.text.trim().slice(0,120000);
  };
  const remove=async(rpc,id)=>{
    const res=await rpc('thread/queue/delete',{threadId,queuedSubmissionId:id});
    return res?.deleted===true;
  };
  let pending,submitted=false,picked=false,transferred=false;
  const withdraw=async rpc=>{
    await verify(rpc);
    const found=(await queue(rpc)).filter(mine);
    if(found.length===1&&(!pending||pending.id===found[0].id))await remove(rpc,found[0].id);
  };
  active.add(threadId);
  try{
    await verify(call);
    const initial=await queue();
    if(initial.length>1||initial.length===1&&(!receiptKey||!mine(initial[0])))throw busy();
    pending=initial[0];
    const recent=await turns(),last=recent[0],prior=recent.find(match);
    const fence=async()=>{
      const row=await verify(call);
      const latest=(await turns())[0];
      if(latest?.id!==last?.id||latest&&match(latest))throw uncertain();
      if((await queue()).length)throw busy();
      check();
      return {latest,active:row?.status?.type==='active'};
    };
    // Opening a thread can consume queued input before resume even returns.
    // Only acquire after an empty-queue fence. The ordinary turn is issued
    // with the locally constructed prompt, never the contents of the queue.
    const offer=async()=>{
      const before=await fence();
      if(!before.active&&await acquire()){
        const after=await fence();
        if(after.active||after.latest?.status==='inProgress')throw busy();
        transferred=true;
        return {reply:await run(clientUserMessageId)};
      }
      await fence();
      submitted=true;
      pending=(await call('thread/queue/add',{threadId,input,clientUserMessageId})).queuedSubmission;
      if(!mine(pending))throw uncertain();
    };
    if(prior&&pending)throw uncertain();
    if(prior){
      if(prior!==last)throw uncertain();
      if(!running(prior))return await finish(prior);
      picked=true;
    }else if(!pending){
      const result=await offer();
      if(result)return result.reply;
    }
    progress({step:'原主会话自动接续',note:'Codex 桌面端已打开原会话，Pico 正在核对同一条接续请求。'});
    let missing=0,recheck=16;
    for(let n=0;;n++){
      check();
      await sleep(n<3?500:n<20?1500:3000,undefined,{signal});
      check();
      if(!picked){
        const waiting=await queue();
        if(waiting.length>1||waiting.length===1&&(!mine(waiting[0])||waiting[0].id!==pending.id))throw busy();
        if(waiting.length){
          if(n>=recheck){
            // Pickup can occur between list and delete. Only a positive
            // deletion is proof this request can safely be offered again.
            const row=await verify(call);
            if(row?.status?.type==='active'){recheck=n+20;continue;}
            const now=(await turns())[0];
            if(now?.id!==last?.id||now&&match(now)){
              if(!(await queue()).length){picked=true;continue;}
              throw uncertain();
            }
            check();
            if(!await remove(call,pending.id)){picked=true;continue;}
            pending=undefined;submitted=false;
            const result=await offer();
            if(result)return result.reply;
            recheck=n+Math.min(60,2*recheck);
          }
          if(n>0&&n%20===0)progress({step:'等待原主会话接单',note:'桌面端仍占用原会话，Pico 会自动接续，无需再次提交。'});
          continue;
        }
        picked=true;
      }
      const data=await turns(),turn=data.find(match);
      if(!turn){
        if(++missing>20)throw uncertain();
        continue;
      }
      if(turn!==data[0])throw uncertain();
      if(!running(turn))return await finish(turn);
      if(n%10===0)progress({step:'主会话处理中',note:'原会话已接单，正在等待本次接续的结果。'});
    }
  }catch(e){
    // A lost add response is not permission to send twice. Never delete
    // another queued item, or interrupt a turn already claimed by Desktop.
    if((submitted||pending)&&!picked&&!transferred){
      try{await withdraw(call);}catch{try{await cleanup?.(withdraw);}catch{}}
    }
    if(signal.aborted)signal.throwIfAborted();
    if((submitted||pending||picked)&&!transferred&&e?.reason==='retry')throw uncertain();
    throw e;
  }finally{active.delete(threadId);}
}
