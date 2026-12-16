import {randomUUID} from 'node:crypto';
import {isAbsolute,join,relative} from 'node:path';
import {lstat,realpath,readFile} from 'node:fs/promises';
import {codexPolicy,NeedsInput} from './codex-run.mjs';
import {connectCodex} from './codex-client.mjs';
import {atomic,inside,scrub} from './config.mjs';
import {localFolder} from './materials.mjs';
import {projectChats} from './codex-chats.mjs';

const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const task=id=>typeof id==='string'&&/^chat-prd-[a-f0-9]{64}$/.test(id);
const mismatch=()=>new NeedsInput('未能核对 Codex 需求分组、项目路径或会话归属，已保留本次进度。请在「Codex 会话」检查后继续。','dispatch');
const nameOf=(s,config)=>Array.from(scrub(String(s||''),config).replace(/https?:\/\/\S+/gi,'')
  .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/gu,' ').trim()).slice(0,56).join('');
const same=(dir,workspace)=>typeof dir==='string'&&isAbsolute(dir)&&!relative(dir,workspace);
const fileName='pico-section.json';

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
    const rpc=await connect(options);
    const {call}=rpc;
    let early;
    try{
      await chooseGroup(call);
      const scope={cwd,...codexPolicy};
      let id=resume;
      const label=role==='lead'?'主会话':role==='prep'?'材料与环境 '+(++serial):nameOf(chatLabel,config)||'执行会话';
      if(id){
        if(group.lead!==id)throw mismatch();
        const prior=await read(call,id);
        verifyThread(prior,id,cwd,tag,group.sectionId);
        if(prior.status?.type==='active')throw new NeedsInput('主会话仍在运行，未重复发送。','dispatch');
        const loaded=await call('thread/resume',{...scope,threadId:id,excludeTurns:true});
        verifyThread(loaded?.thread,id,cwd,tag,group.sectionId);
      }else{
        const start={...scope,ephemeral:false,threadSource:tag};
        if(readOnly&&options.reader)start.dynamicTools=[options.reader.spec];
        if(role==='worker'&&options.browserAccess&&options.pageTool)start.dynamicTools=[options.pageTool.spec];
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
      progress({threadId:id,section:group.name,chatLabel:label});
      try{await checkThread(id);}catch{
        throw new NeedsInput('请安装并打开 Codex 桌面端，再从原任务继续。会话已归组，本轮尚未发送。','version');
      }
      options.checkpoint?.();signal.throwIfAborted();
      const result=await rpc.run({threadId:id,input,...(routine||readOnly?{effort:'medium'}:{})});
      if(early)early.state='finished';
      return result;
    }finally{
      await rpc.close();
      if(early){if(early.state==='running')early.state=signal.aborted?'stopped':'error';early.at=Date.now();await savePrep(early);}
    }
  }
  return {invoke,bind,get lead(){return group?.lead;}};
}
