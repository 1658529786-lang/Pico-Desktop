import {join,relative} from 'node:path';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {hash} from './config.mjs';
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
export async function repairPacket(options,taskId,row,lead,queued=false){
  if(!/^chat-prd-[a-f0-9]{64}$/.test(taskId)||!/^prd-[a-f0-9]{24}$/.test(row?.dispatchId)||
     !Number.isSafeInteger(row.attempt)||row.attempt<1||!lead||!row.current||row.canceled||row.stopped)return;
  const key={taskId,dispatchId:row.dispatchId,attempt:row.attempt};
  const base=join(options.cwd,'outputs','tasks',taskId,'dispatches',key.dispatchId,'attempt-'+key.attempt);
  try{
    const [state,packet]=await Promise.all(['state.json','context-packet.json'].map(file=>json(join(base,file))));
    if(!same(state,key)||!same(packet,key)||state.leadChatId!==lead||state.packetDigest!==digest(packet)||
       state.activeRun||state.result?.stopped||state.result?.canceled||packet.scope?.scenario!==row.scenario||
       packet.checks?.length!==1||packet.checks[0].criterionId!==row.criterionId)return;
    if(queued)return !state.chatId&&!row.chatId&&['queued','waiting_resource'].includes(state.state)?packet:undefined;
    if(state.state!=='completed'||!row.chatId||state.chatId!==row.chatId||state.result?.receiptDigest!==row.receiptDigest||
       state.result.status!==row.status||state.result.summary!==row.summary)return;
    const receipt=await json(join(base,'result-envelope.json'));
    if(!same(receipt,key)||receipt.status!==row.status||receipt.summary!==row.summary||receipt.checks?.length!==1||
       digest([state.packetDigest,state.chatId,state.startedAt,receipt])!==row.receiptDigest)return;
    const [check]=receipt.checks;
    if(check.status!==row.status||check.criterionId!==row.criterionId||check.operation!==row.operation||check.actual!==row.actual||
       check.runId!==row.runId||!isDeepStrictEqual(receipt.risks,row.risks)||!isDeepStrictEqual(receipt.openQuestions,row.openQuestions))return;
    return packet;
  }catch{return;}
}
export const problemInstructions=[
  '遇到环境或工具故障时，先停止本单操作并按项目规则回传本轮受阻回执，释放占用。只排查自己的失败步骤，不改公共设置、不替其他单重装工具。写清终端、失败阶段、现象、已试方法、是否改变页面或业务、证据和恢复条件。',
  '确定在任何业务操作之前受阻，摘要用 PICO_ENV 故障码 PRE_ACTION 开头；确定仅作只读观察则用 PICO_ENV 故障码 READ_ONLY。故障码只选 WEB_EXTENSION、WEB_PAGE、WEB_SESSION、MINI_RUNTIME、MINI_ACCESS、ANDROID_LINK、ANDROID_VIEW、IOS_LINK、IOS_VIEW。样本不足、业务失败、真实权限或部署缺口不得标成兼容故障。下载、支付、写入或提交结果不明，先核对原记录，不重做。',
  '本次已授权 Codex 自动处理本轮测试小程序的原生权限（含使用期间定位）及已核实来源的微信开发者工具项目“信任并运行”。使用当前模拟器原生授权接口并读回授权结果。真机仅处理当前确认测试应用正在请求的对应原生权限，核对设备、前台应用、弹窗类型和允许按钮。不要用通用确认或授予所有系统权限。扫码、短信、人脸、设备配对、新协议、支付与对外发送不在此授权内。'
].join('\n');

const manualDetail={
  REBIND_EXTENSION:['请连接常用浏览器的 Codex 扩展','在这台电脑已使用的普通 Chrome 或 Edge 中启用并连接 Codex 扩展。保留原标签，连接后从原任务继续。'],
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
export function dispatchRepair({options,id,leadTurn,leadId,terminal,call}){
  const api=options.compatibility;
  const retries=new Map(),handled=new Set(),seen=new Map(),pending=new Map();
  const packetFor=api?.packet||repairPacket;
  const resolve=async(issue,row,packet,plan)=>{
    const receipt=await (api.coordinate||repairIssue)(options,issue,async({active:check,context})=>{
      check();
      const answer=await leadTurn([
        'Pico · 按需环境排障。你是本任务原主会话，当前只处理一个已复现的兼容故障。',
        '原任务 '+id+'，派单 '+row.dispatchId+' 第 '+row.attempt+' 轮。'+
          (issue.phase==='claim'?'尚未领取，先恢复普通扩展连接。':'本轮受阻回执已核对，操作已停止。'),
        '故障 '+issue.kind+' · '+labelFor(issue.kind)+'。只分析本故障，核对现有记录和前置条件，不另建任务、不发单、不领单、不操作业务。'+
        '同故障由此会话统一排查。需要设备兼容调试时，仅对本轮已绑定的空闲设备用项目现有工具检查和恢复当前连接。禁止切分支、改业务代码、写数据库、安装、提权、重置、关闭他人窗口或启动其他浏览器。浏览器只能委托本机 Codex 桌面端普通扩展，微信工程交由 Pico 核对当前版本和模拟器。不要操作桌面输入。',
        context,
        '结尾单独一行 PICO_RECOVERY VERIFY 表示让 Pico 通过原先已批准的能力实际复验，PICO_RECOVERY HOLD 表示发现冲突或需要暂挂。不能以文字代替实测。'
      ].join('\n'));
      check();
      if(!/^PICO_RECOVERY VERIFY\s*$/m.test(answer)||/^PICO_RECOVERY HOLD\s*$/m.test(answer))return {method:'HOLD'};
      const current=await call(['chat-prd','--resume',id]);
      const latest=current?.dispatches?.filter(d=>d.current&&d.dispatchId===row.dispatchId);
      if(current?.taskId!==id||current.registered!==true||current.dispatchQueue?.running?.length!==0||latest?.length!==1||
         latest[0].attempt!==row.attempt||latest[0].receiptDigest!==row.receiptDigest||
         !isDeepStrictEqual(await packetFor(options,id,latest[0],leadId(),issue.phase==='claim'),packet))return {method:'CHANGED'};
      check();
      if(issue.component==='browser')return (api.browser||reconnectDesktop)(options,{kind:issue.kind,packet,check});
      if(issue.component==='wechat-ide')return await api.mini?.(plan,issue.kind,packet,check)||{method:'MINI_CHECK'};
      return await api.phone?.({issue,packet,check})||{method:'DEVICE_CHECK'};
    });
    active(options);
    if(receipt.notify&&manualDetail[receipt.method]){
      const [step,message]=manualDetail[receipt.method];
      options.compatibilityAction={step,message,dispatchId:row.dispatchId,attempt:row.attempt};
    }
    return receipt;
  };
  const claim=async(plan,row)=>{
    if(!api||!leadId()||!selected(options,'browser'))return false;
    const packet=await packetFor(options,id,row,leadId(),true);
    if(!packet)return false; // pre-protocol projects can only park the original, unclaimed thread
    if(packet.scope?.environment!==plan.scope?.environment||packet.scope?.subject!==plan.scope?.subject)throw waiting();
    const result=await resolve(claimIssue(id,row),row,packet,plan);
    if(!result.verified){
      if(result.method==='NO_LINK')return false;
      if(options.compatibilityAction)throw Object.assign(new NeedsInput(options.compatibilityAction.message,'compatManual'),{step:options.compatibilityAction.step});
      throw waiting();
    }
    return true;
  };
  const scan=async plan=>{
    if(!api||!leadId()||plan?.taskId!==id||!plan.registered||plan.scope?.environment==='product')return;
    for(const row of plan.dispatches||[]){
      const failure=classifyFailure(row);
      if(!failure||!selected(options,failure.component))continue;
      const token=row.dispatchId+'/'+row.attempt+'/'+row.receiptDigest;
      if(handled.has(token))continue;
      handled.add(token);
      const packet=await packetFor(options,id,row,leadId());
      const issue=workerIssue(plan,row,packet,options.env);
      if(!issue)continue;
      const key=incidentKey(issue);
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
    for(const [key,group] of pending){
      pending.delete(key);
      const valid=[];
      for(const stored of group){
        const {row}=stored;
        const current=plan.dispatches.filter(d=>d.current&&d.dispatchId===row.dispatchId);
        if(current.length===1&&current[0].attempt===row.attempt&&current[0].receiptDigest===row.receiptDigest&&
          selected(options,stored.issue.component)&&isDeepStrictEqual(await packetFor(options,id,current[0],leadId()),stored.packet))valid.push(stored);
      }
      if(!valid.length)continue;
      const {row,issue,packet}=valid[0];
      if(seen.has(key)){
        notes.push(labelFor(issue.kind)+'复验后仍受阻。同条件不重复操作，保留现有回执，等待现场变化。');continue;
      }
      seen.set(key,true);
      if(valid.length>1)options.progress({step:'合并相同的环境故障',note:labelFor(issue.kind)+'影响 '+valid.length+' 项，共用一次排查。'});
      const result=await resolve({...issue,count:valid.length,tickets:valid.map(item=>item.issue.ticket)},row,packet,plan);
      if(!result.verified){
        notes.push(labelFor(issue.kind)+'暂未通过复验，保留 '+valid.length+' 项，不重发同一故障。');continue;
      }
      for(const item of valid){
        const {row:r,packet:p}=item;
        const safe=item.issue.canRetry&&/^PICO_ENV [A-Z_]+ (?:PRE_ACTION|READ_ONLY)\b/.test(r.summary);
        if(!safe){
          notes.push(r.dispatchId+' 的公共环境已恢复。该单不能自动重做，先核对原操作和结果，剩余步骤需在原授权内单独安排。');continue;
        }
        const input={taskId:id,dispatchId:r.dispatchId,attempt:r.attempt,retryOf:r.receiptDigest};
        retries.set(r.dispatchId,{packet:p,input,reminded:false});
        notes.push(plan.dispatchCapabilities?.compatibilityRetry===1?
          '复验通过。用下方项目入口 worker-dispatch prepare-chat -，标准输入为 '+JSON.stringify(input)+'。这会登记原单下一轮。':
          '复验通过。旧项目按 '+r.dispatchId+' 第 '+r.attempt+' 轮上下文，原样保留验收项、样本、操作边界、资源及依赖，用 prepare-chat 登记同一派单第 '+(r.attempt+1)+' 轮。');
      }
    }
    if(notes.length)return [...notes,
      '这是前置条件复验，业务状态仍以执行回执为准。仅重发上方明确允许的只读单，禁止扩权、重复造单、下载、提交或运行结果不明的步骤。重派后结束本轮，由 Pico 复查真实队列，再启动对应的新执行会话。继续其他独立项。',terminal].join('\n');
    for(const {input,packet,reminded} of retries.values()){
      const r=plan.dispatches.find(row=>row.current&&row.dispatchId===input.dispatchId);
      if(!r||r.attempt!==input.attempt||r.receiptDigest!==input.retryOf)continue;
      if(reminded||plan.dispatchCapabilities?.compatibilityRetry!==1)throw waiting();
      retries.get(input.dispatchId).reminded=true;
      return '原任务队列尚无已确认恢复的下一轮。请在本主会话实际执行下方 worker-dispatch prepare-chat -，输入 '+JSON.stringify(input)+'。不要领单、变更范围或直接测试。若已执行，读取当前队列并说明结果。\n'+terminal;
    }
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
  return {claim,remember,diagnose,validate,guarded:()=>!!(pending.size||retries.size)};
}
