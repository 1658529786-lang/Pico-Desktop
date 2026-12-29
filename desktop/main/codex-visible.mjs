import {randomUUID} from 'node:crypto';
import {isAbsolute,join,relative} from 'node:path';
import {lstat,realpath,readFile} from 'node:fs/promises';
import {codexPolicy,NeedsInput} from './codex-run.mjs';
import {connectCodex} from './codex-client.mjs';
import {continueLead} from './lead-continuation.mjs';
import {atomic,inside,scrub} from './config.mjs';
import {localFolder} from './materials.mjs';
import {projectChats} from './codex-chats.mjs';
import {desktopDispatch,desktopTurn,readDesktopDispatch,browserCheck} from './desktop-web.mjs';
import {desktopPage,pageToolSpec,hasDesktopLink,runExistingPage} from './desktop-link.mjs';

const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const task=id=>typeof id==='string'&&/^chat-prd-[a-f0-9]{64}$/.test(id);
const mismatch=()=>new NeedsInput('未能核对 Codex 需求分组、项目路径或会话归属，已保留本次进度。请在「Codex 会话」检查后继续。','dispatch');
const nameOf=(s,config)=>Array.from(scrub(String(s||''),config).replace(/https?:\/\/\S+/gi,'')
  .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/gu,' ').trim()).slice(0,56).join('');
const same=(dir,workspace)=>typeof dir==='string'&&isAbsolute(dir)&&!relative(dir,workspace);
const fileName='pico-section.json';
const receiptRequest='Pico · 补交原派单回执';

// Only the real owner can finish a claim. A chat may have reported its
// observations in prose and forgotten its envelope. Give that same idle
// worker one chance to close the existing attempt without replaying actions.
export async function completeReceipt({rpc,id,key,inspect,options,reconnect}){
  const {signal,progress}=options;
  const owner=async()=>{
    signal.throwIfAborted();
    const row=await inspect();
    return row.state==='running'&&row.chatId===id&&!row.activeRun&&!options.pausing?.();
  };
  if(!key||!await owner())return false;
  const queue=await rpc.call('thread/queue/list',{threadId:id});
  if(queue.nextCursor||queue.data?.length!==0)return false;
  const last=(await rpc.call('thread/turns/list',{threadId:id,limit:1,itemsView:'summary'})).data?.[0];
  if(!last?.id||last.status!=='completed'||!Array.isArray(last.items)||
    last.items.some(i=>i.type==='userMessage'&&i.content?.some(v=>v.text?.startsWith(receiptRequest))))return false;
  if(reconnect){
    // Only reconnect to Pico's own completed assignment turn. Never send
    // a follow-up to an intervening user message or another application.
    const marker='Pico · 独立执行聊天 · '+key.dispatchId+' 第 '+key.attempt+' 轮';
    const users=last.items.filter(i=>i.type==='userMessage');
    if(users.length!==1||!users[0].content?.some(v=>v.type==='text'&&v.text?.split('\n').includes(marker)&&v.text.includes(key.taskId)))return false;
    if(!await owner()||!await reconnect())return false;
    const fresh=await rpc.call('thread/queue/list',{threadId:id});
    if(fresh.nextCursor||fresh.data?.length!==0)return false;
  }
  const latest=await desktopTurn(rpc.call,id);
  if(latest?.id!==last.id||latest.status!=='completed'||!await owner())return false;
  signal.throwIfAborted();
  progress({step:'核对原会话回执',dispatchPending:true,note:'执行会话已结束，正在请原会话补交已有结果，不重复测试。'});
  const text=[receiptRequest,JSON.stringify({taskId:key.taskId,dispatchId:key.dispatchId,attempt:key.attempt}),
    '这张派单仍由本会话持有。只核对自己的本轮状态和已有操作、证据，若已交回直接结束。不要重新接单、执行测试、访问页面、操作设备、造单或重做任何业务步骤。只可按原项目协议用本轮持有的凭证提交一份真实结果信封。证据不足时保留未验项、原因和恢复条件，禁止虚报通过。',
    '若实际操作尚在进行、归属不符、凭证缺失或结果未明，保留现场，仅说明缺口。不得改动原始记录、强制释放占用或读取其他会话的凭证。'].join('\n');
  await rpc.run({threadId:id,effort:'medium',input:[{type:'text',text}]});
  return true;
}

async function readGroup(workspace,id){
  const path=join(workspace,'outputs','tasks',id,fileName);
  const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!info)return null;
  if(!info.isFile()||info.nlink!==1||info.size>8192||relative(path,await realpath(path)))throw mismatch();
  const row=JSON.parse(await readFile(path,'utf8'));
  if(row.version!==1||row.taskId!==id||!uuid(row.sectionId)||typeof row.name!=='string'||
    row.lead&&!uuid(row.lead)||!uuid(row.anchor)||row.draft&&!uuid(row.draft))throw mismatch();
  return row;
}

async function sections(call){
  const out=[],seen=new Set();
  let cursor;
  do{
    if(seen.has(cursor)||seen.size>100)throw mismatch();
    seen.add(cursor);
    const data=await call('threadSection/list',{limit:100,...(cursor?{cursor}:{})});
    if(!Array.isArray(data?.data))throw mismatch();
    out.push(...data.data);
    cursor=data.nextCursor;
  }while(cursor);
  return out;
}
const read=async(call,threadId)=>(await call('thread/read',{threadId,includeTurns:false}))?.thread;
const sourceFor=(id,role)=>'pico:'+id+':'+role;
function verifyThread(row,id,dir,tag,section){
  if(!row||row.id!==id||!uuid(row.id)||row.ephemeral||!same(row.cwd,dir)||row.threadSource!==tag||
    section&&row.section?.id!==section)throw mismatch();
}

export function visibleRequirement({config,title,checkThread,connect=connectCodex}){
  const cwd=config.workspace,draft='draft-'+randomUUID();
  let taskId,folder,group,previous,subject='',serial=0;
  const prep=[];
  let legacy=[];
  const save=async()=>{
    if(folder&&group?.anchor){
      await atomic(join(folder,fileName),JSON.stringify({version:1,taskId,sectionId:group.sectionId,
        name:group.name,anchor:group.anchor,lead:group.lead||null,...(group.draft?{draft:group.draft}:{})}));
    }
  };
  const savePrep=async row=>{
    if(!taskId)return;
    const dest=await localFolder(cwd,'outputs','tasks',taskId,'pico-chats');
    // An attachment transcript can contain the entire PRD. Keep a link only.
    await atomic(join(dest,row.threadId+'.json'),JSON.stringify({version:1,taskId,...row,messages:[]}));
  };
  async function bind(plan){
    if(!task(plan.taskId)||taskId&&taskId!==plan.taskId)throw mismatch();
    taskId=plan.taskId;
    folder=await localFolder(cwd,'outputs','tasks',taskId);
    subject=plan.scope?.subject||'';
    title=plan.title||title;
    const saved=await readGroup(cwd,taskId);
    if(saved){
      previous=group;
      group=saved;
    }else if(group&&prep.length){
      group.anchor=prep[0].threadId;
      group.draft=draft.slice(6);
      await save();
    }else{
      legacy=(await projectChats(config,[{id:taskId}])).filter(item=>item.role==='lead').slice(0,3);
    }
    for(const row of prep)await savePrep(row);
  }
  async function chooseGroup(call){
    const available=await sections(call);
    const fallback=taskId?'提测 '+taskId.slice(-6):'新需求';
    let name=nameOf(title,config)||fallback;
    const label=nameOf(subject,config);
    if(label&&!name.includes(label))name+=' · '+label;
    // 1.0.4 did not record the group. Reuse only a task-specific folder
    // that the user already grouped, never a similarly named unrelated chat.
    if(!group&&legacy.length){
      for(const item of legacy){
        const old=await read(call,item.threadId).catch(()=>null);
        if(old?.id!==item.threadId||!same(old.cwd,cwd)||old.source!=='exec'||!old.preview?.includes(taskId)||
          !uuid(old.section?.id)||!nameOf(title,config)||!old.section.name?.startsWith(nameOf(title,config)))continue;
        if(available.some(s=>s.id===old.section.id)){
          group={name:old.section.name,sectionId:old.section.id,adopted:true};break;
        }
      }
      legacy=[];
    }
    if(group){
      const found=available.find(s=>s.id===group.sectionId);
      if(group.anchor){
        const anchor=await read(call,group.anchor);
        const tags=group.draft?[sourceFor('draft-'+group.draft,'prep')]:['lead','worker','prep'].map(role=>sourceFor(taskId,role));
        if(!taskId||!tags.includes(anchor?.threadSource))throw mismatch();
        verifyThread(anchor,group.anchor,cwd,anchor.threadSource,group.sectionId);
      }
      if(!found)throw mismatch();
      group.name=found.name;
      if(!group.adopted&&group.draft&&taskId&&group.name!==name){
        if(available.some(s=>s.id!==found.id&&s.name===name))name+=' · '+taskId.slice(-6);
        await call('threadSection/update',{sectionId:found.id,name});
        group.name=name;
      }
    }else{
      if(available.some(s=>s.name===name))name+=' · '+(taskId||draft).slice(-6);
      const section=(await call('threadSection/create',{name}))?.section;
      if(!uuid(section?.id)||section.name!==name)throw mismatch();
      group={name,sectionId:section.id};
    }
    // Only sessions created by this run can be moved into a pre-existing group.
    if(previous&&previous.sectionId!==group.sectionId){
      for(const item of prep){
        const row=await read(call,item.threadId);
        verifyThread(row,item.threadId,cwd,sourceFor(draft,'prep'),previous.sectionId);
        await call('thread/section/move',{sectionId:group.sectionId,threadId:item.threadId});
        verifyThread(await read(call,item.threadId),item.threadId,cwd,row.threadSource,group.sectionId);
      }
      previous=null;
    }
  }
  async function invoke(options){
    const {signal,prompt,images=[],progress,readOnly=false,resume,chatRole,chatLabel,routine}=options;
    const effort=options.briefWeb===true&&routine&&!readOnly?'low':'medium';
    if(typeof checkThread!=='function'||!same(options.cwd,cwd))throw mismatch();
    const role=readOnly?'prep':chatRole;
    if(!['lead','worker','prep'].includes(role)||!taskId&&role!=='prep'||resume&&role!=='lead')throw mismatch();
    const tag=sourceFor(taskId||draft,role);
    const input=[{type:'text',text:prompt}];
    for(const path of images){
      if(!isAbsolute(path)||!inside(cwd,path)||relative(path,await realpath(path))||!(await lstat(path)).isFile())throw mismatch();
      input.push({type:'localImage',path});
    }
    signal.throwIfAborted();
    const desktopKey=role==='worker'&&options.desktopKey;
    const direct=Boolean(desktopKey&&options.directExtension&&options.browserAccess&&!readOnly);
    const linked=desktopKey&&!direct&&await hasDesktopLink(options);
    const leadResume=role==='lead'&&!!resume&&input.length===1;
    let rpc=await connect(linked||role==='worker'||leadResume?{...options,queueAccess:true,relayOnly:!!linked}:options);
    const {call}=rpc;
    let early,acquireLead;
    try{
      await chooseGroup(call);
      const scope=desktopKey?{cwd}:{cwd,...codexPolicy};
      let id=resume;
      const label=role==='lead'?'主会话':role==='prep'?'材料与环境 '+(++serial):nameOf(chatLabel,config)||'执行会话';
      const matches=desktopKey?(await projectChats(config,[{id:taskId}],{taskId})).filter(row=>
        row.desktopWeb&&row.role==='worker'&&row.dispatchId===desktopKey.dispatchId&&row.attempt===desktopKey.attempt):[];
      const existing=matches[0];
      if(matches.length>1||desktopKey&&(!options.browserAccess||desktopKey.taskId!==taskId||
         options.expectedWorker&&options.expectedWorker!==existing?.threadId))throw mismatch();
      if(existing){
        id=existing.threadId;
        verifyThread(await read(call,id),id,cwd,tag,group.sectionId);
      }else if(id){
        if(group.lead!==id)throw mismatch();
        const prior=await read(call,id);
        verifyThread(prior,id,cwd,tag,group.sectionId);
        if(!leadResume&&prior.status?.type==='active')throw Object.assign(new NeedsInput('主会话仍在运行，未重复发送。','dispatch'),{leadActive:true});
        acquireLead=async()=>{
          let loaded;
          try{loaded=await call('thread/resume',{...scope,threadId:id,excludeTurns:true});}
          catch(e){
            if(leadResume&&e?.rpcCode===-32600&&e.writerThreadId===id)return false;
            throw e;
          }
          verifyThread(loaded?.thread,id,cwd,tag,group.sectionId);
          if(loaded.thread.status?.type==='active')throw mismatch();
          return true;
        };
        if(!leadResume)await acquireLead();
      }else{
        const start={...scope,ephemeral:false,threadSource:tag};
        if(role==='lead'&&!readOnly&&(options.caseLookup||options.caseDesign))
          start.dynamicTools=[options.caseLookup?.spec,options.caseDesign?.spec].filter(Boolean);
        if(linked)start.dynamicTools=[pageToolSpec];
        if(readOnly&&options.reader)start.dynamicTools=[options.reader.spec];
        const started=await call('thread/start',start);
        id=started?.thread?.id;
        verifyThread(started?.thread,id,cwd,tag);
        const name=label+' · '+nameOf(group.name,config);
        await call('thread/name/set',{threadId:id,name});
        await call('thread/section/move',{threadId:id,sectionId:group.sectionId});
        const stored=await read(call,id);
        verifyThread(stored,id,cwd,tag,group.sectionId);
        if(stored.name!==name)throw mismatch();
        if(taskId&&(!group.anchor||group.draft)){group.anchor=id;delete group.draft;}
        if(role==='lead')group.lead=id;
        if(role==='prep'){
          const at=Date.now();
          early={role,threadId:id,started:at,at,state:'running',label};
          prep.push(early);await savePrep(early);
        }
      }
      await save();
      signal.throwIfAborted();
      if(desktopKey){
        await rpc.close();
        rpc=await connect({...options,queueAccess:true,signal:new AbortController().signal});
        const saved=await read(rpc.call,id);
        verifyThread(saved,id,cwd,tag,group.sectionId);
        if(saved.status?.type!=='notLoaded')throw mismatch();
      }
      progress({threadId:id,section:group.name,chatLabel:label});
      try{await checkThread(id);}catch{
        throw new NeedsInput('请安装并打开 Codex 桌面端，再从原任务继续。会话已归组，本轮尚未发送。','version');
      }
      options.checkpoint?.();signal.throwIfAborted();
      const withReceipt=async run=>{
        const result=await run();
        if(role==='worker'&&options.workerKey?.taskId===taskId){
          const key=options.workerKey;
          try{
            await completeReceipt({rpc,id,key,inspect:()=>readDesktopDispatch(cwd,key,{activity:true,owner:id,recordClaim:options.recordClaim}),options});
          }catch{signal.throwIfAborted();} // Project verification still decides the outcome.
        }
        return result;
      };
      if(role==='worker'&&!desktopKey&&options.workerKey?.taskId===taskId)
        await options.onWatch?.({...options.workerKey,chatId:id});
      if(desktopKey){
        const binding={...desktopKey,chatId:id};
        const inspect=()=>readDesktopDispatch(cwd,desktopKey,{owner:id,recordClaim:options.recordClaim});
        const startWorker=async(previous,retry=false)=>{
          // Use this same visible project thread and Codex's own extension
          // tools. No profile, credentials or parent access handles are copied.
          await rpc.close();
          const page=linked&&desktopPage({...options,key:desktopKey,workerId:id,sectionId:group.sectionId,
            call:(...args)=>rpc.call(...args)});
          rpc=await connect({...options,queueAccess:true,desktopPage:page});
          const current=await read(rpc.call,id);
          verifyThread(current,id,cwd,tag,group.sectionId);
          const clear=async()=>{
            const q=await rpc.call('thread/queue/list',{threadId:id});
            const turn=await desktopTurn(rpc.call,id);
            const state=await inspect();
            if(q.nextCursor||q.data?.length!==0||turn?.id!==previous||['inProgress','uncertain'].includes(turn?.status)||
              state.chatId||!['queued','waiting_resource'].includes(state.state))throw mismatch();
          };
          if(current.status?.type!=='notLoaded')throw mismatch();
          await clear();
          const loaded=await rpc.call('thread/resume',{cwd,threadId:id,excludeTurns:true});
          verifyThread(loaded?.thread,id,cwd,tag,group.sectionId);
          if(loaded.thread.status?.type==='active')throw mismatch();
          await clear();
          options.checkpoint?.();signal.throwIfAborted();
          // Rebind proof to this exact worker only after the queue and thread
          // fences. A document read never permits pre-claim page access.
          const warm=page&&await page.prepare(signal);
          const initial=warm?[{type:'text',text:prompt.replace(browserCheck,
            '本轮已由 Pico 在当前执行会话核实 pico_desktop_tab 通道为 connected，复用本轮有效回执，不再 connect、列举浏览器或做设备自检。领取和资源核对仍须完成。领取后的第一条页面请求直接核对本单业务目标；页面通道故障才诊断。')
            .replace('本轮先查桌面浏览器通道，再接单。','本轮桌面浏览器通道已核实。')},...input.slice(1)]:[...input];
          if(retry)initial.unshift({type:'text',text:'已由 Pico 重新核验原单尚未领取。只使用下方生成的 worker-dispatch claim --pico-key= 参数原样调用一次，不使用 PowerShell 管道或转译，不改变原任务、派单、轮次或权限。未成功时只返回 PICO_CLAIM_REQUIRED。'});
          const run=items=>rpc.run({threadId:id,input:items,...(routine?{effort}:{})});
          return withReceipt(()=>existing&&page?
            runExistingPage({run,input:initial,page,warm,signal,inspect,threadId:id,checkpoint:options.checkpoint}):run(initial));
        };
        return await desktopDispatch({call:(...args)=>rpc.call(...args),threadId:id,input,signal,progress,
          linked,direct,startTiming:options.startTiming,mark:options.mark,pausing:options.pausing,
          recoverReceipt:()=>recoverReceipt(options,desktopKey,id),
          checkpoint:options.checkpoint,inspect,startWorker,parkOnly:options.parkOnly,
          onQueued:()=>options.onWatch?.({...binding,desktop:true})});
      }
      const run=clientUserMessageId=>rpc.run({threadId:id,input,...(routine||readOnly?{effort}:{}),
        ...(clientUserMessageId&&{clientUserMessageId})});
      if(leadResume){
        const verify=async request=>{
          const current=await read(request,id);
          verifyThread(current,id,cwd,tag,group.sectionId);
          return current;
        };
        const cleanup=async withdraw=>{
          // The main pipe may already be aborted. The cleanup pipe can only
          // verify the original binding and withdraw the unconsumed request.
          const back=await connect({...options,signal:AbortSignal.timeout(10000),queueAccess:true,progress:()=>{}});
          try{await withdraw(back.call);}finally{await back.close();}
        };
        return await continueLead({call,threadId:id,input,receiptKey:options.leadReceiptKey,
          verify,acquire:acquireLead,run,cleanup,signal,progress,checkpoint:options.checkpoint,pausing:options.pausing});
      }
      const result=await withReceipt(run);
      if(early)early.state='finished';
      return result;
    }finally{
      await rpc.close();
      if(early){if(early.state==='running')early.state=signal.aborted?'stopped':'error';early.at=Date.now();await savePrep(early);}
    }
  }
  async function workerStatus(options,threadId){
    if(!taskId||!group?.sectionId||!uuid(threadId))return;
    const rpc=await connect({...options,queueAccess:true});
    try{
      const row=await read(rpc.call,threadId);
      verifyThread(row,threadId,cwd,sourceFor(taskId,'worker'),group.sectionId);
      return (await desktopTurn(rpc.call,threadId))?.status;
    }finally{await rpc.close();}
  }
  async function recoverReceipt(options,key,id){
    if(!taskId||key?.taskId!==taskId||!group?.sectionId||!uuid(id)||options.pausing?.())return false;
    const entries=await projectChats(config,[{id:taskId}],{taskId,threadId:id});
    if(entries.length!==1||entries[0].role!=='worker'||entries[0].dispatchId!==key.dispatchId||
      entries[0].attempt!==key.attempt||!['running','error','finished'].includes(entries[0].state))return false;
    const rpc=await connect({...options,queueAccess:true,browserAccess:false,desktopPage:undefined});
    const verify=row=>verifyThread(row,id,cwd,sourceFor(taskId,'worker'),group.sectionId);
    try{
      const row=await read(rpc.call,id);
      verify(row);
      if(row.status?.type!=='notLoaded')return false;
      return await completeReceipt({id,key,rpc,options,inspect:()=>readDesktopDispatch(cwd,key,{activity:true,owner:id,recordClaim:options.recordClaim}),
        reconnect:async()=>{
          options.signal.throwIfAborted();
          const current=await read(rpc.call,id);
          verify(current);
          if(current.status?.type!=='notLoaded'||options.pausing?.())return false;
          const loaded=await rpc.call('thread/resume',{threadId:id,cwd,excludeTurns:true});
          verify(loaded.thread);
          return loaded.thread.status?.type==='idle';
        }});
    }finally{await rpc.close();}
  }
  return {invoke,bind,workerStatus,recoverReceipt,get lead(){return group?.lead;},get section(){return group?.name;}};
}
