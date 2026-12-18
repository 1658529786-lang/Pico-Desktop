// The outbox is durable and independent of the test result. A deterministic
// private branch and immutable content make retries safe after a lost reply.
import {teamServer,inspectText} from './note-policy.mjs';
import {incidentStore} from './compatibility-store.mjs';
import {compatibilityProject} from './compatibility-guides.mjs';
import {solutionFor,solutionId,verificationFor} from './recovery-plans.mjs';
import {submitRecoveryFile} from './recovery-git.mjs';

const root=teamServer+'/api/v4/projects/'+encodeURIComponent(compatibilityProject);
const tokenFor=o=>o.config?.enabled?.includes('gitlab')&&o.config.values?.GITLAB_PAT;
const inFlight=new Map();
const folder=kind=>'guides/verified/'+kind;
const nameFor=(kind,id)=>folder(kind)+'/'+id+'.md';
const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const noteFor=(s,isolated=false)=>[
  '# '+s.kind+' · '+verificationFor(s.kind),'',
  '适用于已登记的非生产测试任务，仅在相同终端和故障阶段复核。','',
  ...(s.cause?['- 原因　'+s.cause]:[]),
  '- 处理　'+s.action,
  '- 复验　'+verificationFor(s.kind)+'，原派单的独立执行会话已越过该故障点。',
  isolated?'- 范围　真实 Codex 主会话在隔离的虚拟终端上执行，未在实体设备验证。只用于排障回归。':
    '- 范围　一次本机环境恢复记录，业务结果单独验收。其他设备须先核实适用条件。',
  '','方法　'+s.via,''
].join('\n');
function validated(solution,config,id){
  const s=solutionFor(solution?.kind,solution?.via,solution,config);
  if(!s||!validId(id)||solutionId(s)!==id||inspectText(nameFor(s.kind,id),noteFor(s),Object.values(config?.values||{})).length)
    throw Error('BAD_RECOVERY_NOTE');
  return s;
}
function client(o,fetcher){
  const token=tokenFor(o);
  const signal=AbortSignal.any([...(o.signal?[o.signal]:[]),AbortSignal.timeout(14000)]);
  return async(path,body,raw=false,optional=false)=>{
    if(!token)throw Error('NO_TOKEN');
    const response=await fetcher(root+path,{method:body?'POST':'GET',redirect:'error',signal,
      headers:{'PRIVATE-TOKEN':token,...(body&&{'Content-Type':'application/json'})},
      ...(body&&{body:JSON.stringify(body)})});
    if(optional&&response.status===404)return;
    if(!response.ok)throw Error('RECOVERY_HTTP_'+response.status);
    if(Number(response.headers.get('content-length'))>131072)throw Error('RECOVERY_SYNC');
    const reader=response.body.getReader(),items=[];
    let size=0;
    try{
      for(;;){
        const {value,done}=await reader.read();if(done)break;
        if((size+=value.length)>131072)throw Error('RECOVERY_SYNC');
        items.push(value);
      }
      const text=Buffer.concat(items).toString('utf8');
      return raw?text:JSON.parse(text);
    }finally{await reader.cancel().catch(()=>{});}
  };
}
async function upload(o,item,fetcher,isolated){
  const s=validated(JSON.parse(item.body),o.config,item.id);
  let api=client(o,fetcher);
  const project=await api('');
  if(project?.visibility!=='private'||project.path_with_namespace!==compatibilityProject||project.default_branch!=='main')
    throw Error('RECOVERY_DESTINATION');
  // Keep integration evidence out of the production retrieval index.
  const branch='knowledge/pico-'+(isolated?'lab-':'')+item.id.slice(0,24);
  const file=isolated?'guides/isolated/'+s.kind+'/'+item.id+'.md':nameFor(s.kind,item.id);
  const content=noteFor(s,isolated);
  const endpoint='/repository/files/'+encodeURIComponent(file);
  const read=ref=>api(endpoint+'/raw?ref='+encodeURIComponent(ref),null,true,true);
  const merged=await read('main');
  if(merged===content)return;
  if(merged!==undefined)throw Error('RECOVERY_NOTE_CONFLICT');
  const title='补充 '+s.kind+(isolated?' 的隔离排障验证记录':' 的已复验兼容性方案');
  const existing=await read(branch);
  if(existing===undefined){
    o.checkpoint?.();
    try{await api(endpoint,{branch,start_branch:'main',content,commit_message:title});}
    catch(error){
      const role=Math.max(project.permissions?.project_access?.access_level||0,project.permissions?.group_access?.access_level||0);
      if(error.message!=='RECOVERY_HTTP_403'||!o.rt||role<30)throw error;
      const head=(await api('/repository/branches/main'))?.commit?.id;
      try{await submitRecoveryFile(o,{branch,head,file,content,title});}
      catch(err){
        api=client(o,fetcher);
        if(await read(branch)!==content)throw err;
      }
      api=client(o,fetcher);
    }
  }
  if((existing??await read(branch))!==content)throw Error('RECOVERY_NOTE_CONFLICT');
  const query='/merge_requests?scope=all&source_branch='+encodeURIComponent(branch)+'&target_branch=main&per_page=10';
  const find=async()=>{
    const rows=await api(query);
    return rows.find(r=>r.source_branch===branch&&r.target_branch==='main'&&Number.isSafeInteger(r.iid)&&
      r.source_project_id===project.id&&r.target_project_id===project.id);
  };
  let request=await find();
  if(!request){
    o.checkpoint?.();
    await api('/merge_requests',{source_branch:branch,target_branch:'main',title,remove_source_branch:true,
      description:'原派单复验已越过故障点。仅含脱敏方法和验证条件，不含现场记录。'});
    request=await find();
  }
  if(!request||!['opened','merged'].includes(request.state))throw Error('RECOVERY_REVIEW');
}
export async function syncRecoveryNotes(options,{fetcher=fetch,isolated=false}={}){
  if(!options.home||!tokenFor(options)||options.signal?.aborted)return {sent:0};
  const key=options.home;
  if(inFlight.has(key))return inFlight.get(key);
  const run=async()=>{
    let sent=0,db,pendingReason;
    try{
      db=await incidentStore(key);
      for(let i=0;i<5;i++){
        if(options.signal?.aborted)break;
        const item=db.reserve();
        if(!item)break;
        try{await upload(options,item,fetcher,isolated);db.settle(item,true);sent++;}
        catch(error){
          db.settle(item,false);
          pendingReason=/^(?:BAD_RECOVERY_NOTE|RECOVERY_(?:HTTP_\d{3}|NOTE_CONFLICT|SYNC|DESTINATION|REVIEW))$/.test(error.message)?
            error.message:'UNAVAILABLE';
          // A conflict or rejected note concerns this item only. Keep it
          // for review without starving verified fixes for other incidents.
          if(!['BAD_RECOVERY_NOTE','RECOVERY_NOTE_CONFLICT','RECOVERY_REVIEW'].includes(pendingReason))break;
        }
      }
      if(sent)options.progress?.({step:'兼容性方案已同步到知识库',note:'已核对私有库提交，合并后供其他设备参考。'});
    }catch{/* A failed knowledge transfer cannot undo an execution receipt. */}
    finally{db?.close();}
    return {sent,...(pendingReason&&{pendingReason})};
  };
  const pending=run().finally(()=>inFlight.delete(key));
  inFlight.set(key,pending);
  return pending;
}

// Read only reviewed methods at the already pinned guide revision. A note
// must round-trip through the same schema and content digest as the writer.
export async function recoveryReferences(options,kind,book,{fetcher=fetch}={}){
  if(!verificationFor(kind)||!options.home)return [];
  const methods=new Map();
  let db;
  try{
    db=await incidentStore(options.home);
    for(const row of db.notes()){
      try{
        const s=validated(JSON.parse(row.body),options.config,row.id);
        if(s.kind===kind)methods.set(row.id,s);
        if(methods.size>=3)break;
      }catch{/* A stale note must not hide other independently verified fixes. */}
    }
  }catch{}finally{db?.close();}
  if(!book?.verifiedNotes||!tokenFor(options)||!/^[a-f0-9]{40}$/.test(book.revision))return [...methods.values()];
  try{
    const api=client(options,fetcher),ref=book.revision;
    const rows=await api('/repository/tree?path='+encodeURIComponent(folder(kind))+'&ref='+ref+'&per_page=8');
    for(const row of rows.slice(0,3)){
      const id=row.name?.slice(0,-3);
      if(!validId(id)||row.type!=='blob'||row.path!==nameFor(kind,id)||methods.has(id))continue;
      const body=await api('/repository/files/'+encodeURIComponent(row.path)+'/raw?ref='+ref,null,true);
      const via=/^方法　([A-Z_]+)$/m.exec(body)?.[1];
      const cause=/^- 原因　(.+)$/m.exec(body)?.[1],action=/^- 处理　(.+)$/m.exec(body)?.[1];
      try{
        const s=validated({kind,via,cause,action},options.config,id);
        if(noteFor(s)===body)methods.set(id,s);
      }catch{/* An older method can have a different schema or content digest. */}
    }
  }catch{}
  return [...methods.values()];
}
