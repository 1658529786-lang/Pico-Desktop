import {join,relative} from 'node:path';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {hash,scrub} from './config.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {incidentStore} from './compatibility-store.mjs';
import {recoveryStep} from './recovery-step.mjs';
import {solutionFor,solutionId} from './recovery-plans.mjs';
import {syncRecoveryNotes} from './recovery-sync.mjs';
import {NeedsInput} from './codex-run.mjs';
import {reconnectDesktop} from './desktop-link.mjs';
import {repairIssue,claimIssue,classifyFailure,workerIssue,incidentKey,labelFor} from './compatibility.mjs';

async function json(file){
  const stat=await lstat(file);
  if(!stat.isFile()||stat.nlink!==1||stat.size>1048576||relative(file,await realpath(file)))throw Error('REPAIR_FILE');
  return JSON.parse(await readFile(file,'utf8'));
}
const same=(row,key)=>row?.taskId===key.taskId&&row.dispatchId===key.dispatchId&&row.attempt===key.attempt;
const digest=v=>hash(JSON.stringify(v));
// Never use model-supplied paths or a row from a different lead. Recheck the
// packet binding even on an old project which has no compatibility fields.
const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
// A missing legacy lead may be corroborated only for an unclaimed Web
// dispatch in this live run. A conflicting or null lead is never overridden.
// This proof allows a connection probe only, never a claim or a replay.
async function originalQueuedWeb(options,key,lead,state,packet,row,proof){
  if(!proof||!same(proof,key)||!uuid(lead)||proof.lead!==lead||!uuid(proof.worker)||lead===proof.worker||
    Object.hasOwn(state,'leadChatId')||proof.digest!==state.packetDigest||state.chatId||state.activeRun||
    state.result||row.chatId||!['queued','waiting_resource'].includes(state.state)||row.status!=='queued'||
    !['operations-web','patient-h5'].includes(row.scenario)||!['qa','stage'].includes(packet.scope?.environment)||
    !Array.isArray(packet.requiredResources)||packet.requiredResources.filter(r=>/^browser:/.test(r)).length!==1||
    !isDeepStrictEqual(packet.requiredResources,state.requiredResources))return false;
  const root=join(options.cwd,'outputs','tasks',key.taskId),read=id=>json(join(root,'pico-chats',id+'.json'));
  const [section,main,worker]=await Promise.all([json(join(root,'pico-section.json')),read(lead),read(proof.worker)]);
  return section.version===1&&section.taskId===key.taskId&&uuid(section.sectionId)&&section.lead===lead&&
    main.version===1&&main.taskId===key.taskId&&main.threadId===lead&&main.role==='lead'&&
    worker.version===1&&same(worker,key)&&worker.role==='worker'&&worker.desktopWeb===true&&
    worker.threadId===proof.worker&&worker.state==='error';
}
export async function repairPacket(options,taskId,row,lead,queued=false,proof){
  if(!/^chat-prd-[a-f0-9]{64}$/.test(taskId)||!/^prd-[a-f0-9]{24}$/.test(row?.dispatchId)||
     !Number.isSafeInteger(row.attempt)||row.attempt<1||!lead||!row.current||row.canceled||row.stopped)return;
  const key={taskId,dispatchId:row.dispatchId,attempt:row.attempt};
  const base=join(options.cwd,'outputs','tasks',taskId,'dispatches',key.dispatchId,'attempt-'+key.attempt);
  try{
    const [state,packet]=await Promise.all(['state.json','context-packet.json'].map(file=>json(join(base,file))));
    if(!same(state,key)||!same(packet,key)||state.packetDigest!==digest(packet)||
       state.activeRun||state.result?.stopped||state.result?.canceled||packet.scope?.scenario!==row.scenario||
       packet.checks?.length!==1||packet.checks[0].criterionId!==row.criterionId)return;
    if(state.leadChatId!==lead&&(!queued||!await originalQueuedWeb(options,key,lead,state,packet,row,proof)))return;
    if(queued)return !state.chatId&&!row.chatId&&['queued','waiting_resource'].includes(state.state)?packet:undefined;
    if(state.state!=='completed'||!row.chatId||state.chatId!==row.chatId||state.result?.receiptDigest!==row.receiptDigest||
       state.result.status!==row.status||state.result.summary!==row.summary)return;
    const receipt=await json(join(base,'result-envelope.json'));
    if(!same(receipt,key)||receipt.status!==row.status||receipt.summary!==row.summary||receipt.checks?.length!==1||
       digest([state.packetDigest,state.chatId,state.startedAt,receipt])!==row.receiptDigest)return;
    const [check]=receipt.checks;
    if(check.status!==row.status||check.criterionId!==row.criterionId||check.operation!==row.operation||check.actual!==row.actual||
       check.runId!==row.runId||!isDeepStrictEqual(check.evidenceRefs,row.evidenceRefs)||
       !isDeepStrictEqual(receipt.risks,row.risks)||!isDeepStrictEqual(receipt.openQuestions,row.openQuestions))return;
    return packet;
  }catch{return;}
}
export const problemInstructions=[
  '遇到环境或工具故障时，先停止本单操作并按项目规则回传本轮受阻回执，释放占用。只排查自己的失败步骤，不改公共设置、不替其他单重装工具。写清终端、失败阶段、现象、已试方法、是否改变页面或业务、证据和恢复条件。',
  '确定在任何业务操作之前受阻，摘要用 PICO_ENV 故障码 PRE_ACTION 开头；确定仅作只读观察则用 PICO_ENV 故障码 READ_ONLY。故障码只选 WEB_EXTENSION、WEB_PAGE、WEB_SESSION、MINI_RUNTIME、MINI_ACCESS、ANDROID_LINK、ANDROID_VIEW、IOS_LINK、IOS_VIEW。样本不足、业务失败、只缺截图归档、真实权限或部署缺口不得标成兼容故障。下载、支付、写入或提交结果不明，先核对原记录，不重做。',
  '本次已授权 Codex 自动处理本轮测试小程序的原生权限（含使用期间定位）及已核实来源的微信开发者工具项目“信任并运行”。使用当前模拟器原生授权接口并读回授权结果。真机仅处理当前确认测试应用正在请求的对应原生权限，核对设备、前台应用、弹窗类型和允许按钮。不要用通用确认或授予所有系统权限。扫码、短信、人脸、设备配对、新协议、支付与对外发送不在此授权内。'
].join('\n');

const manualDetail={
  LOGIN:['请在微信开发者工具扫码登录','在微信开发者工具完成微信扫码登录。保留工程，回到原任务继续，无需再确认工程信任。'],
  TRUST_PHONE:['请解锁并连接测试手机','请在本轮选中的测试手机上解锁并完成电脑配对或 USB 调试确认，再从原任务继续。'],
  SITE_VERIFY:['请在原浏览器完成本人验证','在原浏览器的目标站点完成页面要求的身份验证。保留原标签，返回原任务继续。']
};
const waiting=()=>new NeedsInput('保留原派单和回执，等待本机连接可用。未重复领取或操作业务。','compatWaiting');
const active=options=>{options.signal.throwIfAborted();options.checkpoint?.();};
function selected(options,component){
  const terminal=component==='browser'?'web':component==='wechat-ide'?'mini':component;
  return !options.deviceSelection||options.deviceSelection.includes(terminal)||
    ['ios','android'].includes(terminal)&&options.deviceSelection.includes('phone');
}
// A local recovery can clear only the shared prerequisite. It cannot issue
// a worker claim, produce business evidence or promote a result to PASS.
export function dispatchRepair({options,id,leadTurn,leadId,terminal,call,webBinding}){
  const api=options.compatibility;
  const retries=new Map(),handled=new Set(),pending=new Map(),claimed=new Map(),direct=new Set(),started=new Set();
  const packetFor=api?.packet||((opt,task,row,lead,queued)=>repairPacket(opt,task,row,lead,queued,queued?webBinding?.(row):undefined));
  const ticket=r=>id+'/'+r.dispatchId+'/'+r.attempt;
  const ledger=async use=>{
    const db=await incidentStore(options.home);
    try{return use(db);}finally{db.close();}
  };
  const watch=async(h,row,packet,claim=false)=>{
    if(!h.scope||!h.epoch)return;
    const next=claim?row:{...row,attempt:row.attempt+1};
    await ledger(db=>db.watch(h,ticket(next),JSON.stringify({...packet,attempt:next.attempt}),claim?'':row.chatId));
  };
  const settle=async(row,packet,scope)=>{
    if(!packet)return;
    // Only the original packet with a new, independently sealed result may
    // confirm a fix. The original blocked worker can never recommend itself.
    let recurrence,queued=false;
    await ledger(db=>{
      const matches=db.checks(ticket(row),JSON.stringify(packet));
      for(const match of matches){
        if(!row.chatId||hash(row.chatId)===match.prior)continue;
        if(scope===match.scope){recurrence=match.epoch;continue;}
        if(!['PASS','FAIL'].includes(row.status)||!row.actual?.trim()||!row.operation?.trim()||!row.evidenceRefs?.length)continue;
        const candidate=JSON.parse(match.detail).solution;
        const solution=solutionFor(match.kind,candidate?.via,candidate,options.config);
        if(!solution||!isDeepStrictEqual(candidate,solution))continue;
        if(db.confirm(match,solutionId(solution),JSON.stringify(solution)))queued=true;
      }
    });
    if(queued){
      active(options);
      options.progress?.({step:'原执行步骤已恢复',note:'独立回执和证据已核对，解决方法已保存。'});
      if(api.sync)await api.sync(options);
      else void syncRecoveryNotes({home:options.home,config:options.config,signal:options.signal,rt:options.rt});
      active(options);
    }
    return recurrence;
  };
  const resolve=async(issue,row,packet,plan)=>{
    const current=async()=>{
      const actual=await call(['chat-prd','--resume',id]);
      const latest=actual?.dispatches?.filter(d=>d.current&&d.dispatchId===row.dispatchId);
      return actual?.taskId===id&&actual.registered===true&&actual.dispatchQueue?.running?.length===0&&latest?.length===1&&
        !latest[0].stopped&&!latest[0].canceled&&latest[0].attempt===row.attempt&&latest[0].receiptDigest===row.receiptDigest&&
        actual.scope?.environment===packet.scope.environment&&actual.scope?.subject===packet.scope.subject&&
        selected(options,issue.component)&&isDeepStrictEqual(await packetFor(options,id,latest[0],leadId(),issue.phase==='claim'),packet);
    };
    const probe=async(strategy,check)=>{
      if(issue.component==='browser')return (api.browser||reconnectDesktop)(options,{kind:issue.kind,packet,check,strategy});
      if(issue.component==='wechat-ide')return await api.mini?.(plan,issue.kind,packet,check,strategy)||{method:'MINI_CHECK'};
      return await api.phone?.({issue,packet,check,strategy})||{method:'DEVICE_CHECK'};
    };
    const facts=issue.phase==='claim'?'领取前确认本会话的普通扩展连接失败。':
      scrub([row.operation,row.actual].filter(Boolean).join(' · '),options.config)
        .replace(/(?:https?:\/\/|[A-Z]:[\\/]|\\\\)\S+/gi,'[位置]').replace(/[\r\n]/g,' ').slice(0,380);
    const resuming=(issue.kind==='WEB_EXTENSION'||options.resuming&&!options.recovery)&&!started.has(issue.ticket);
    started.add(issue.ticket);
    const receipt=await (api.coordinate||repairIssue)(options,{...issue,continuous:true,resuming,followCurrent:true},
      round=>recoveryStep({options,issue,row,id,leadTurn,current,probe,facts,terminal},round));
    active(options);
    if(receipt.notify&&manualDetail[receipt.method]){
      const [step,message]=manualDetail[receipt.method];
      options.compatibilityAction={step,message,dispatchId:row.dispatchId,attempt:row.attempt};
    }
    return receipt;
  };
  const claim=async(plan,row)=>{
    if(!api||!leadId()||!selected(options,'browser'))return false;
    if(plan.scope?.environment==='product')return false;
    const packet=await packetFor(options,id,row,leadId(),true);
    if(!packet)return false; // pre-protocol projects can only park the original, unclaimed thread
    if(packet.scope?.environment!==plan.scope?.environment||packet.scope?.subject!==plan.scope?.subject)throw waiting();
    const result=await resolve({...claimIssue(id,row),failedEpoch:claimed.get(ticket(row))},row,packet,plan);
    if(result.state==='manual'&&result.method==='REBIND_EXTENSION')return {again:true,wait:10000};
    if(result.again&&result.method==='NO_LINK'&&!direct.has(ticket(row))&&!result.joined){
      // The original worker also has a direct, regular desktop extension
      // check. This fallback is not proof and grants no right to claim.
      direct.add(ticket(row));
      options.progress({step:'在原执行会话核对扩展',note:'桌面接单连接未响应，改用原会话的普通浏览器扩展复查，未另开浏览器。'});
      return 'direct';
    }
    if(result.again)return result;
    if(!result.verified){
      if(result.method==='CHANGED')return {again:true,wait:300};
      if(options.compatibilityAction)throw Object.assign(new NeedsInput(options.compatibilityAction.message,'compatManual'),{step:options.compatibilityAction.step});
      throw waiting();
    }
    claimed.set(ticket(row),result.epoch);
    await watch(result,row,packet,true);
    return true;
  };
  const scan=async plan=>{
    if(!api||!leadId()||plan?.taskId!==id||!plan.registered||plan.scope?.environment==='product')return;
    for(const row of plan.dispatches||[]){
      const failure=classifyFailure(row);
      const completed=row.current&&!row.stopped&&!row.canceled&&row.receiptDigest&&row.receiptPath&&['PASS','FAIL'].includes(row.status);
      if(!completed&&(!failure||!selected(options,failure.component)))continue;
      const token=ticket(row)+'/'+row.receiptDigest;
      if(handled.has(token))continue;
      handled.add(token);
      const packet=await packetFor(options,id,row,leadId());
      if(completed){await settle(row,packet);continue;}
      const issue=workerIssue(plan,row,packet,options.env);
      if(!issue)continue;
      const key=incidentKey(issue);
      issue.failedEpoch=await settle(row,packet,key);
      if(!pending.has(key))pending.set(key,[]);
      pending.get(key).push({row,issue,packet});
    }
  };
  const remember=async(plan)=>{
    await scan(plan);
    return pending.size>0?'已识别兼容问题。保留这些原单和历史回执，Pico 将在独立项完成后接回本主会话排查。排查前不得重派受阻单或重复安装。':'';
  };
  const diagnose=async plan=>{
    await scan(plan);
    const notes=[];
    let wait=Infinity;
    for(const [key,group] of [...pending]){
      pending.delete(key);
      const valid=[];
      for(const stored of group){
        const {row}=stored;
        const current=plan.dispatches.filter(d=>d.current&&d.dispatchId===row.dispatchId);
        if(current.length===1&&!current[0].canceled&&!current[0].stopped&&current[0].attempt===row.attempt&&current[0].receiptDigest===row.receiptDigest&&
          selected(options,stored.issue.component)&&isDeepStrictEqual(await packetFor(options,id,current[0],leadId()),stored.packet))valid.push(stored);
      }
      if(!valid.length)continue;
      const {row,issue,packet}=valid[0];
      if(valid.length>1)options.progress({step:'合并相同的环境故障',note:labelFor(issue.kind)+'影响 '+valid.length+' 项，共用一次排查。'});
      const failedEpoch=Math.max(...valid.map(item=>item.issue.failedEpoch||0));
      const result=await resolve({...issue,failedEpoch,count:valid.length,tickets:valid.map(item=>item.issue.ticket)},row,packet,plan);
      if(result.again||result.method==='CHANGED'){
        pending.set(key,valid);
        wait=Math.min(wait,result.wait||300);
        continue;
      }
      if(!result.verified){
        notes.push(labelFor(issue.kind)+'尚待确认，保留原有回执。'+(options.compatibilityAction?.message||''));
        continue;
      }
      for(const item of valid){
        const {row:r,packet:p}=item;
        const safe=item.issue.canRetry&&/^PICO_ENV [A-Z_]+ (?:PRE_ACTION|READ_ONLY)\b/.test(r.summary);
        if(!safe){
          notes.push(r.dispatchId+' 的公共环境已恢复。该单不能自动重做，先核对原操作和结果，剩余步骤需在原授权内单独安排。');continue;
        }
        const input={taskId:id,dispatchId:r.dispatchId,attempt:r.attempt,retryOf:r.receiptDigest};
        await watch(result,r,p);
        retries.set(r.dispatchId,{packet:p,input,reminders:0});
        notes.push(plan.dispatchCapabilities?.compatibilityRetry===1?
          '复验通过。用下方项目入口 worker-dispatch prepare-chat -，标准输入为 '+JSON.stringify(input)+'。这会登记原单下一轮。':
          '复验通过。旧项目按 '+r.dispatchId+' 第 '+r.attempt+' 轮上下文，原样保留验收项、样本、操作边界、资源及依赖，用 prepare-chat 登记同一派单第 '+(r.attempt+1)+' 轮。');
      }
    }
    if(notes.length)return [...notes,
      '这是前置条件复验，业务状态仍以执行回执为准。仅重发上方明确允许的只读单，禁止扩权、重复造单、下载、提交或运行结果不明的步骤。重派后结束本轮，由 Pico 复查真实队列，再启动对应的新执行会话。继续其他独立项。',terminal].join('\n');
    for(const retry of retries.values()){
      const {input,packet}=retry;
      const r=plan.dispatches.find(row=>row.current&&row.dispatchId===input.dispatchId);
      if(!r||r.attempt!==input.attempt||r.receiptDigest!==input.retryOf||r.canceled||r.stopped)continue;
      if(!isDeepStrictEqual(await packetFor(options,id,r,leadId()),packet))throw waiting();
      if(retry.reminders++>0){
        options.progress({step:'主会话核对重派未生效的原因',note:'原单仍在，正在核对登记结果、依赖和资源占用。'});
        await pause({wait:Math.min(60000,1000*2**Math.min(6,retry.reminders-2))});
        const latest=await call(['chat-prd','--resume',id]);
        if(latest?.taskId!==id||latest.registered!==true||latest.dispatchQueue?.running?.length!==0||
          latest.dispatchQueue.action==='claim'||!latest.dispatches?.some(item=>item.current&&item.dispatchId===input.dispatchId&&item.attempt===input.attempt&&
            !item.stopped&&!item.canceled&&item.receiptDigest===input.retryOf))return {again:true,wait:100};
      }
      const how=plan.dispatchCapabilities?.compatibilityRetry===1?'输入 '+JSON.stringify(input):
        '旧项目请核对 '+r.dispatchId+' 第 '+r.attempt+' 轮原包，保留所有原字段，登记下一轮';
      return '原任务队列尚无已确认恢复的下一轮。先核实上次登记报错、执行入口、资源和依赖，修复可处理的原因。确认未创建新轮次后，在本主会话实际执行 worker-dispatch prepare-chat -，'+how+'。不得重发已登记的单、领单、变更范围或直接测试。不要只回复计划或暂挂。\n'+terminal;
    }
    if(Number.isFinite(wait))return {again:true,wait};
  };
  const validate=async row=>{
    if(!api)return;
    for(const group of pending.values())if(group.some(i=>i.row.dispatchId===row.dispatchId))throw waiting();
    const expected=retries.get(row.dispatchId);
    if(!expected)return;
    const fresh=await packetFor(options,id,row,leadId(),true);
    if(!fresh||!isDeepStrictEqual(fresh,{...expected.packet,attempt:expected.input.attempt+1}))throw waiting();
    retries.delete(row.dispatchId);
    active(options);
  };
  const pause=async result=>{
    active(options);
    const sleep=api?.sleep||delay;
    for(let time=Math.max(100,Math.min(result.wait||500,60000));time>0;time-=1000){
      await sleep(Math.min(1000,time),undefined,{signal:options.signal});
      active(options);
    }
  };
  return {claim,remember,diagnose,validate,pause,guarded:()=>!!(pending.size||retries.size)};
}
