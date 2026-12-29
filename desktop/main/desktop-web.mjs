import {sameBrowserRule} from './browser-session.mjs';
import {join,relative} from 'node:path';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {lookupGuide} from './browser-lookup.mjs';
import {NeedsInput} from './codex-run.mjs';

export const desktopBrowserRule=sameBrowserRule+'运营 Web 只用 Codex 桌面端已授权的普通浏览器扩展。先在桌面会话核对可用的 Chrome 或 Edge 页面通道，确认有可用的已授权浏览器后才领取派单。领单后复用同一浏览器窗口内与登记入口来源、应用路径均匹配的原标签和站内页签。没有可用原页时，仅在该窗口的原用户配置中打开普通后台标签，直达本单登记地址。不要使用书签、收藏夹、历史记录或地址栏联想，不得切到其他主体或环境。不打开无痕、访客、临时配置、独立浏览器、内置浏览器或另一窗口。不用系统输入，不复制登录态。禁止用命令、脚本或整单验证入口另起浏览器。页面通道不可用时保留本轮待接单，说明连接状态，不据此判定网站登录失效或测试失败。专用窗口相关的历史回执只作记录。';
const offline=()=>new NeedsInput('执行会话未连接到普通浏览器，保留原派单，先继续独立项。','desktopOffline');
const claimRequired=()=>new NeedsInput('项目未确认本轮领取，Pico 已保留原派单及入口诊断。尚未开始操作业务页面。','dispatch');
const waiting=()=>new NeedsInput('正在等待原执行会话和派单队列同步。Pico 保留本轮归属，自动核对回执，不重复领取或执行。','desktop');
export const desktopChannels='以当前 cua_repl 工具说明及实际列举结果为准。仅选择明确已接入的普通 Chrome 或 Edge。兼容 type 为 extension 且 family 为 chrome 或 edge 的记录，也识别工具明确标注的 chrome 或 edge 浏览器入口，ID 可以是数字或字符串。不要凭浏览器进程、同名标题推定连接，排除内置、匿名和未授权配置。';
export const browserCheck='有本轮 pico_desktop_tab 工具时，优先调用它（action=connect，goal 为空字符串）接回 Codex 桌面端，本轮返回 connected 后直接按登记流程领取，不再发第二次 connect，也不要换工具重复核查。使用该通道时领单后继续按实际步骤调用同一工具，只根据返回的当前页面观察验收。没有此工具或连接失败时，用 Codex 提供的 cua_repl 只读查看浏览器列表，'+desktopChannels+'若本会话没有扩展、提示访问宿主不可用或缺少 cua_repl，稍后重查一次扩展。两种方式均不可用时才返回 PICO_DESKTOP_REQUIRED，不要领单、操作页面或修改派单。不要把工具未连接解释为需要用户重新登录。'+lookupGuide;
// A different app-server reconstructs an unfinished Desktop turn as
// "interrupted" with no finish time. Only a recent activity timestamp extends
// the observation window. A claim/receipt remains the source of ownership.
export async function desktopTurn(call,threadId,now=Date.now()){
  const turn=(await call('thread/turns/list',{threadId,limit:1,itemsView:'summary',deferImages:true})).data?.[0];
  if(turn?.status!=='interrupted'||turn.error||turn.completedAt!=null||turn.durationMs!=null||
     !Number.isSafeInteger(turn.startedAt)||turn.startedAt<=0)return turn;
  const row=(await call('thread/read',{threadId,includeTurns:false})).thread;
  if(row?.id!==threadId||row.status?.type!=='notLoaded')return turn;
  const updated=Number.isSafeInteger(row.updatedAt)?Math.max(row.updatedAt,turn.startedAt):turn.startedAt;
  const age=now/1000-updated;
  if(age>=-10&&age<=240)return {...turn,status:'inProgress',observed:true};
  return {...turn,status:'uncertain'};
}
// Normalize only this obsolete catch-all prompt in the display layer.
// A historical warning cannot establish ownership or start a new run.
export function desktopStatus(row){
  if(row?.state!=='blocked'||row.actionRequired!==true||
    row.step!=='请在 Codex 桌面端打开本轮执行会话'||
    !/^桌面浏览器派单已保留。请在 Codex 桌面端打开本轮执行会话，核对普通 Chrome 或 Edge 的扩展连接。/.test(row.summary))return row;
  return {...row,state:'waiting',step:'已保留原派单，接续时自动核对',actionRequired:false,
    summary:'原派单尚未取得完整回执。Pico 在接续时会自动核对原执行会话与浏览器连接。'};
}
const same=(a,b)=>a?.taskId===b.taskId&&a?.dispatchId===b.dispatchId&&a?.attempt===b.attempt;
// Project the wait on a snapshot only. Keep the scheduler alive and its
// pause/stop controls attached until the same desktop thread takes the job.
export function desktopProgress(job){
  if(job.type!=='codexTest'||job.desktopWeb!=='queued'||job.finished||job.pausing||
     job.stopping||job.dispatchPending||job.state!=='running')return job;
  return {...job,state:'waiting',step:'等待桌面接单，正在自动接续',actionRequired:false};
}
export async function readDesktopDispatch(cwd,key,{activity=false,owner,recordClaim}={}){
  if(!/^chat-prd-[a-f0-9]{64}$/.test(key.taskId)||!/^prd-[a-f0-9]{24}$/.test(key.dispatchId)||
    !Number.isSafeInteger(key.attempt)||key.attempt<1)throw waiting();
  const path=join(cwd,'outputs','tasks',key.taskId,'dispatches',key.dispatchId,'attempt-'+key.attempt,'state.json');
  const st=await lstat(path);
  if(!st.isFile()||st.nlink!==1||st.size>1024*1024||relative(path,await realpath(path)))throw waiting();
  const row=JSON.parse(await readFile(path,'utf8'));
  if(!same(row,key))throw waiting();
  if(owner&&row.chatId===owner&&['running','completed'].includes(row.state))recordClaim?.(row.startedAt);
  // The browser, login, claim token and business data stay in the desktop turn.
  return {state:row.state,chatId:row.chatId,...(activity&&{activeRun:!!row.activeRun})};
}

// Opening a thread consumes queued input. Give an attached desktop first
// refusal, then transfer ownership only if the server atomically withdrew
// this exact pending submission. Never execute text supplied by the queue.
export async function desktopDispatch({call,threadId,input,inspect,progress,checkpoint,signal,sleep=delay,
  startWorker,parkOnly=false,onQueued,recoverReceipt,linked=false,direct=false,startTiming,mark,pausing}){
  const beforeStart=()=>{if(pausing?.())throw new NeedsInput('已暂停派单，未启动新会话。','dispatch');};
  const pending=async()=>{
    const list=await call('thread/queue/list',{threadId});
    if(list.nextCursor||list.data.length>1)throw waiting();
    const item=list.data[0];
    if(item&&item.clientUserMessageId!==threadId)throw waiting();
    return item;
  };
  const state=async()=>{
    const row=await inspect();
    if(row.chatId&&row.chatId!==threadId)throw waiting();
    if(['queued','waiting_resource'].includes(row.state)&&!row.chatId)return 'queued';
    if(row.chatId===threadId&&['running','completed'].includes(row.state))return row.state;
    throw waiting();
  };
  const lastTurn=()=>desktopTurn(call,threadId);
  let phase=await state(),submission,priorTurn,claimed=false,empty=0,checking=false,missing=0;
  const quick=(linked||direct)&&!!startWorker&&!parkOnly;
  let pickup=phase==='queued'?startTiming?.('browserPickup'):undefined;
  const stopPickup=()=>{pickup?.();pickup=undefined;};
  const noteClaim=()=>{stopPickup();mark?.('firstWebClaim');};
  const checkBrowser=()=>{
    stopPickup();
    if(checking)return;
    checking=true;
    progress({desktopWeb:'checking',step:'正在核对桌面浏览器连接',note:'执行会话已启动，正在核对原浏览器连接。无需重复打开。'});
  };
  try{
    checkpoint?.();signal.throwIfAborted();
    if(phase==='queued'){
      submission=await pending();
      const last=await lastTurn();
      if(last?.status==='completed')priorTurn=last.id;
      if(!submission){
        if(last?.status==='uncertain')throw waiting();
        if(last?.status!=='inProgress'&&(await state())==='queued'){
          beforeStart();
          const result=await call('thread/queue/add',{threadId,input,clientUserMessageId:threadId});
          submission=result.queuedSubmission;
          if(submission?.clientUserMessageId!==threadId||!submission.id)throw waiting();
        }
      }
      if(submission){
        await onQueued?.();
        progress({desktopWeb:'queued',step:'等待桌面接单',note:'已登记原执行会话，Pico 正在自动接续。'});
      }
      else if((await state())==='queued')checkBrowser();
    }
    for(;;){
      checkpoint?.();signal.throwIfAborted();
      phase=await state();
      if(phase==='completed'){noteClaim();return '已通过 Codex 桌面会话交回本轮结果，正在核对派单。';}
      if(phase==='running'&&!claimed){
        noteClaim();claimed=true;missing=0;
        progress({desktopWeb:'running',dispatchPending:true,step:'执行中',note:'Codex 正在操作桌面浏览器，收到回执后会自动继续。'});
      }
      if(phase==='queued'&&++empty%5===0){
        const queued=await pending(),turn=await lastTurn();
        if((await state())!=='queued')continue;
        if(turn?.status==='uncertain')throw waiting();
        if(turn?.status==='inProgress'){
          missing=0;checkBrowser();
        }else if(queued){
          if(!submission?.id||submission.id!==queued.id)throw waiting();
          if(parkOnly||empty>=20&&!startWorker)throw waiting();
          if(startWorker){
            checkpoint?.();signal.throwIfAborted();
            const removed=await call('thread/queue/delete',{threadId,queuedSubmissionId:submission.id});
            if(removed?.deleted===true){
              submission=null;
              if((await state())!=='queued')continue;
              if(await pending())throw waiting();
              const now=await lastTurn();
              if(now?.status==='inProgress'||now?.id!==turn?.id){checkBrowser();continue;}
              checkBrowser();
              checkpoint?.();signal.throwIfAborted();
              let text;
              try{
                beforeStart();text=await startWorker(now?.id);
                if(text?.trim()==='PICO_CLAIM_REQUIRED'&&(await state())==='queued'){
                  // A terminal typed rejection is the only safe retry point.
                  // Never infer it from prose or re-run a claimed operation.
                  const last=await lastTurn();
                  const answer=last?.items?.findLast(i=>i.type==='agentMessage');
                  if(last?.id&&last.id!==now?.id&&last.status==='completed'&&answer?.phase!=='commentary'&&
                     answer?.text?.trim()==='PICO_CLAIM_REQUIRED'&&!await pending()&&(await state())==='queued'){
                    checkpoint?.();signal.throwIfAborted();beforeStart();
                    progress({step:'正在原执行会话重新领取',note:'已确认原单未领取，仅恢复本轮领取入口。'});
                    text=await startWorker(last.id,true);
                  }
                }
              }
              catch(e){
                signal.throwIfAborted();
                const after=await state();
                if(after==='completed'||after==='running')noteClaim();
                if(after==='completed')return '执行会话已提交结果，正在核对原派单。';
                if(after==='running')throw new NeedsInput('执行会话暂不可达，等待原会话回执。','receipt');
                throw e;
              }
              const after=await state();
              if(after==='completed'||after==='running')noteClaim();
              if(after==='completed')return text;
              if(after==='running')throw new NeedsInput('执行会话已结束，正在等候本轮回执。Pico 会保留领取记录，不会重复操作。','receipt');
              if(text?.trim()==='PICO_DESKTOP_REQUIRED')throw offline();
              if(after==='queued'&&text?.trim()==='PICO_CLAIM_REQUIRED')throw claimRequired();
              throw waiting();
            }
            if(++missing>=3)throw waiting();
          }
        }else if(turn||++missing>=3){
          // A desktop pickup does not pass through startWorker. Accept the
          // marker only from this submission, never from an earlier turn.
          const items=turn?.items||[],u=items.findLastIndex(i=>i.type==='userMessage');
          const content=items[u]?.content,answer=items.slice(u+1).findLast(i=>i.type==='agentMessage');
          if(turn?.status==='completed'&&turn.id&&turn.id!==priorTurn&&items[u]?.clientId===threadId&&
             Array.isArray(content)&&content.length===input.length&&content.every((v,i)=>v.type==='text'&&v.text===input[i].text)&&
             answer?.phase!=='commentary'){
            if(answer?.text?.trim()==='PICO_DESKTOP_REQUIRED')throw offline();
            if(answer?.text?.trim()==='PICO_CLAIM_REQUIRED')throw claimRequired();
          }
          throw waiting();
        }
      }
      if(phase==='running'&&++empty%10===0){
        const turn=await lastTurn();
        if(turn?.status!=='inProgress'&&(await state())==='running'){
          if(++missing>=2){
            if(turn?.status==='completed'&&recoverReceipt){
              checkpoint?.();signal.throwIfAborted();
              await recoverReceipt().catch(()=>{signal.throwIfAborted();});
              if((await state())==='completed')continue;
            }
            throw new NeedsInput('执行会话已结束，本轮回执尚未到达。收到回执后自动继续。','receipt');
          }
        }else missing=0;
      }
      // A bound relay or registered extension can accept the same worker earlier.
      const firstPickup=quick&&submission&&phase==='queued'&&empty<5;
      // Always verify queue withdrawal, turn identity and ownership before starting.
      await sleep(firstPickup?(direct?40:400):1600,undefined,{signal});
    }
  }finally{
    stopPickup();
    if(signal.aborted&&submission?.id&&!claimed){
      // Withdraw only this exact unconsumed message. A desktop turn that
      // already claimed the dispatch remains its sole owner.
      try{
        if((await pending())?.id===submission.id&&(await state())==='queued')
          await call('thread/queue/delete',{threadId,queuedSubmissionId:submission.id});
      }catch{/* A desktop may have consumed it between the two reads. */}
    }
    progress({desktopWeb:null,dispatchPending:false});
  }
}
