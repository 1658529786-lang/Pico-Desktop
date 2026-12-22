import {reportAppendix} from './case-design.mjs';
import {reportForReading} from '../shared/acceptance.mjs';
import {registeredRequirement,upstreamRequirement} from './requirement-key.mjs';
import {desktopStatus} from './desktop-web.mjs';
import {stat, lstat, readFile, readdir, realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {inside,scrub,hash} from './config.mjs';
import {isId} from '../shared/schema.mjs';
import {savedSelection,deviceFile,mergeSelection} from './device-review.mjs';
import {requirementsFor} from './readiness.mjs';
import {personalTask,continuation,checkCase} from './case-resume.mjs';
import {scenarioBook,parseBook,businessScene,personalTarget} from './business-cases.mjs';

const time=value=>typeof value==='number'?value:Date.parse(value)||0;
const text=v=>typeof v==='string'?v.replace(/\s+/gu,' ').trim().slice(0,500):'';
const list=v=>Array.isArray(v)?v:[];
// A dispatch with multiple checks may contain different verdicts. Resolve
// per case only after matching the same attempt, plan, and (for chat) seal.
export function caseResults(packet,receipt,hasReceipt,config){
  const checks=list(packet?.checks),values=list(receipt?.checks);
  if(!hasReceipt||!checks.length||checks.length!==values.length||checks.length>500)return [];
  const out=[],seen=new Set();
  for(const c of checks){
    if(!isId(c?.criterionId)||!isId(c?.caseId)||!Number.isSafeInteger(c.caseVersion)||c.caseVersion<1||
       typeof c.expected!=='string'||!c.expected.trim())return [];
    const key=JSON.stringify([c.criterionId,c.caseId,c.caseVersion]);
    if(seen.has(key))return [];
    seen.add(key);
    const matches=values.filter(v=>v?.criterionId===c.criterionId&&v.caseId===c.caseId&&
      v.caseVersion===c.caseVersion&&v.expected===c.expected);
    if(matches.length!==1)return [];
    const v=matches[0],status=statusOf(v.status),verified=!!text(v.operation)&&!!text(v.actual)&&
      list(v.evidenceRefs).some(e=>!!text(e?.uri)&&!!text(e?.summary));
    out.push({id:c.criterionId,status,verified,caseId:c.caseId,version:c.caseVersion,
      ...(verified&&{operation:scrub(text(v.operation),config),actual:scrub(text(v.actual),config)})});
  }
  return out;
}
const byTime=(a,b)=>b.at-a.at;
const statusOf=s=>({PASS:'passed',FAIL:'failed',BLOCKED:'blocked',ERROR:'error',NOT_RUN:'idle',RUNNING:'running',SKIP:'blocked',SKIPPED:'blocked'})[s]||'review';
const rank=['running','starting','queued','waiting','paused','stale','idle','blocked','error','failed','review','partial','passed','finished','untracked'];
const live=s=>['running','starting','queued','waiting'].includes(s);
export const prioritize=(a,b)=>(Number(live(b.status))-Number(live(a.status))) || (live(a.status)&&rank.indexOf(a.status)-rank.indexOf(b.status)) || byTime(a,b);
const io=async (arr,fn,limit=10)=>{
  let n=0;
  const res=[];
  await Promise.all(Array.from({length:Math.min(limit,arr.length)},async()=>{
    while(n<arr.length) {const i=n++;res[i]=await fn(arr[i]);}
  }));
  return res;
};
async function folders(path) {
  try { return (await readdir(path,{withFileTypes:true})).filter(f=>f.isDirectory()&&isId(f.name)).map(f=>f.name); }
  catch(e) { if(e.code==='ENOENT')return []; throw e; }
}
function groupBy(items, key) {
  const map=new Map();
  for(const obj of items) {
    const k=obj[key];
    if(!map.has(k))map.set(k,[]);
    map.get(k).push(obj);
  }
  return map;
}
export function summarizeDispatches(rows) {
  // Filter only after selecting the latest attempt. Otherwise canceling
  // a retry would bring the old result back into the current totals.
  const newest=Array.from(groupBy(rows,'id').values()).map(attempts=>attempts.sort((a,b)=>b.attempt-a.attempt)[0]);
  const current=newest.filter(r=>!r.canceled).sort(prioritize);
  const done=current.filter(r=>r.state==='completed'&&r.hasReceipt&&['passed','failed'].includes(r.status)).length;
  return {done,total:current.length,items:current,receipts:current.filter(r=>r.hasReceipt).length,
    canceled:rows.filter(r=>r.canceled).length,ended:current.filter(r=>r.state==='completed').length,
    withEvidence:current.filter(r=>r.hasReceipt&&r.withEvidence).length,
    errors:current.filter(r=>r.hasReceipt&&r.status==='error').length,
    skipped:current.filter(r=>r.hasReceipt&&r.skipped).length,
    blocked:current.filter(r=>!r.stopped&&r.hasReceipt&&r.status==='blocked').length,
    passed:current.filter(r=>r.hasReceipt&&r.status==='passed').length,
    failed:current.filter(r=>r.hasReceipt&&r.status==='failed').length,
    stopped:current.filter(r=>r.stopped).length};
}
// The public projection deliberately omits raw PRD text, claim tokens, session credentials,
// API payloads and full device addresses. It never calls a write-producing report command.
export function taskView({id,requirement,report,reportAt,hasDispatches,dispatches=[],runs=[],service,at,issue}) {
  const q=summarizeDispatches(dispatches);
  const latest=[...groupBy([...runs].sort(byTime),'caseId').values()].map(r=>r[0]);
  const personal=personalTask(id)&&runs.length>0&&!requirement&&!service&&!hasDispatches&&!dispatches.length&&!issue;
  const reportOutdated=!!(personal&&report&&reportAt&&latest[0]?.at>reportAt);
  const verdict=reportOutdated?undefined:/^- (?:业务验收：|当前测试结论 )([A-Z_]+)/m.exec(report)?.[1];
  const channels=new Set([...list(requirement?.criteria).map(c=>c.channel),...q.items.map(d=>d.channel),...latest.map(r=>r.channel)].filter(Boolean));
  const registered=list(requirement?.criteria);
  const planned=new Set([...list(requirement?.plan?.cases),...registered.flatMap(c=>list(c?.plan?.cases))].map(c=>c.id).filter(Boolean));
  const running=q.items.filter(x=>x.status==='running');
  const active=running[0]||q.items.find(x=>live(x.status));
  const problem=q.items.find(x=>['stale','blocked','error','review'].includes(x.status));
  let done=0,total=0,unit='',status='idle',step='',progressKind='unknown';
  if(q.total) {
    done=q.done;total=q.total;unit='派单有结论';progressKind='dispatch';
    status=active?.status||problem?.status||(q.items.some(d=>d.status==='failed')?'failed':done===total?'review':'partial');
    step=running.length>1?'执行中 · '+running.length+' 张派单':(active||problem||q.items[0])?.step;
  } else if(q.canceled&&!latest.length){
    status='stopped';step='派单已取消，保留历史记录';unit='派单有结论';progressKind='dispatch';
  } else if(latest.length||planned.size) {
    unit='用例有结论';progressKind='case';
    const expected=planned.size?planned:new Set(latest.map(x=>x.caseId));
    total=expected.size;
    done=latest.filter(x=>expected.has(x.caseId)&&['passed','failed'].includes(x.status)).length;
    status=['running','error','failed','blocked','stale'].find(s=>latest.some(x=>x.status===s)) || (done===total?'review':done?'partial':'idle');
    step=latest[0]?.step || '等待执行已登记的用例';
  } else if (registered.length) {
    total=registered.length;unit='验收项';progressKind='criteria';step='等待设计用例或派单';
  } else if(report) status='review';
  else if(!requirement&&!service) status='untracked';
  if(!active&&!['running','stale','error','stopped'].includes(status) && verdict) {
    if(verdict==='FAIL')status='failed';
    if(verdict==='PASS' && (!q.total||q.done===q.total)&&!problem && status!=='failed')status='passed';
    if(verdict==='BLOCKED' && status!=='failed' && (runs.length||q.total))status='blocked';
    if(status==='passed'&&progressKind==='criteria')done=total;
  }
  if(status==='review'&&!verdict&&!requirement&&done===total&&total>0)status='finished';
  if(service && (live(service.status)||(!active&&(service.at>=at || !requirement)))) {
    status=service.status;step=service.step;
  }
  if(!active&&!live(status)&&status!=='failed'&&status!=='passed'&&q.items[0]?.stopped&&
    !latest.some(r=>r.at>q.items[0].at)){
    status='stopped';step=q.items[0].step||'已停止，保留原任务和证据';
  }
  if(!step && verdict)step='已生成本地报告';
  if(issue&&!active && status!=='failed')status='stale';
  const resumable=personal&&!live(status)?latest.filter(r=>r.continuation):[];
  return {id,title:text(requirement?.title)||text(/^- 需求 (.+)$/m.exec(report)?.[1])||id,
    ...(personal&&{personal:true,caseBlocks:latest.filter(r=>['blocked','error'].includes(r.status)).length}),
    ...(resumable.length&&{resumeCases:resumable.map(r=>({runId:r.id,caseId:r.caseId,mode:r.continuation.mode}))}),
    ...(reportOutdated&&{reportOutdated}),
    at:Math.max(at||0,service?.at||0,...q.items.map(d=>d.at),runs[0]?.at||0), created:time(requirement?.createdAt),
    status,step:step||'等待下一步',done,total,unit,progressKind,receipts:q.receipts,
    blocked:q.blocked,errors:q.errors,skipped:q.skipped,withEvidence:q.withEvidence,canceled:q.canceled,stoppedCount:q.stopped,
    ended:q.ended,passed:q.passed,failed:q.failed,hasReport:!!report,verdict,issue,
    criterionCount:registered.length,gapCount:list(requirement?.intakeGaps).length,runCount:runs.length,dispatchCount:q.total,
    subject:text(requirement?.scope?.subject)||text(latest[0]?.subject),environment:text(requirement?.scope?.environment)||text(latest[0]?.environment),
    kind:id.startsWith('chat-prd-')?'聊天提测':service?'提测服务':requirement?'需求验收':runs.length?'用例执行':'本地记录',
    channels:[...channels],needs:requirementsFor(requirement,q.items),service};
}
export function readServiceQueue(file) {
  if(!existsSync(file))return [];
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try {
    db.exec('PRAGMA busy_timeout = 300; PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;');
    const tasks=db.prepare('SELECT task_id,status,updated_at FROM qa_tasks ORDER BY updated_at DESC').all();
    const jobs=db.prepare("SELECT id,task_id,status,type,attempt,expires_at,due_at FROM qa_jobs WHERE status IN ('running','queued','retry') ORDER BY (status='running') DESC,id").all();
    const map=groupBy(jobs,'task_id');
    return tasks.filter(t=>isId(t.task_id)).map(t=>{
      const pending=map.get(t.task_id)||[],job=pending[0];
      let status=({running:'running',recovering:'starting',queued:'queued',retry:'queued',waiting:'waiting',completed:'finished',
        failed:'error',needs_reconciliation:'blocked'})[job?.status||t.status]||'review';
      if(status==='running' && job?.expires_at && job.expires_at<Date.now())status='stale';
      return {id:t.task_id,at:t.updated_at,status,step:text(job?.type) || ({finished:'服务事件已处理',error:'服务处理失败',waiting:'等待外部条件',blocked:'需要人工对账'})[status]||'待核对服务记录',
        attempt:job?.attempt,queued:pending.length,dueAt:job?.due_at};
    });
  } finally {db.close();}
}
export class ProjectReader {
  constructor(config) {
    this.config=config;this.root=config.workspace;this.output=join(this.root,'outputs');
    this.cache=new Map();this.finalRuns=new Map();this.tasks=new Map();this.issues=[];
  }
  async file(path,json=true,max=4*1024*1024) {
    const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(!info)return null;
    if(!info.isFile()||info.size>max)throw new Error('文件格式或大小异常。');
    const prev=this.cache.get(path);
    if(prev && prev.at===info.mtimeMs&&prev.size===info.size)return prev;
    if(!inside(this.root,await realpath(path)))throw new Error('跳过项目外的链接。');
    const data=(await readFile(path,'utf8')).replace(/^\uFEFF/,'');
    const row={at:info.mtimeMs,size:info.size,value:json?JSON.parse(data):data};
    this.cache.set(path,row);
    return row;
  }
  // Intake is immutable. Later clarification records live next to it and must
  // be combined for display without rewriting the original or its cached value.
  async effectiveIntake(folder,id,record){
    const base=record?.value,gaps=list(base?.intakeGaps);
    if(!gaps.length||base.picoStarter===1)return base;
    const entries=await io(gaps,async gap=>{
      if(typeof gap?.id!=='string'||!gap.id)return null;
      const key=hash(gap.id.toLowerCase());
      const row=(await this.file(join(folder,'gap-'+key+'.json')))?.value;
      if(!row)return null;
      if(row.schemaVersion!==1||row.taskId!==id||row.gapId!==gap.id||!Array.isArray(row.criteria)||
        (row.criteria.length?Object.hasOwn(row,'contextFor'):!id.startsWith('chat-prd-')||!isId(row.contextFor))||
        row.criteria.some((c,i)=>c?.id!=='resolved-'+key+'-'+(i+1)||typeof c.text!=='string'||!c.text.trim()))
        throw Error('验收项澄清记录不匹配。');
      return row;
    },4);
    const solved=entries.filter(Boolean);
    if(!solved.length)return base;
    const criteria=[...list(base.criteria),...solved.flatMap(r=>r.criteria)];
    const ids=new Set(criteria.map(c=>c.id));
    if(ids.size!==criteria.length||solved.some(r=>r.contextFor&&!ids.has(r.contextFor)))
      throw Error('验收项关联存在重复或缺失。');
    return {...base,criteria,intakeGaps:gaps.filter((_,i)=>!entries[i])};
  }
  async dispatch(dir,id,attempt) {
    const base=join(dir,'dispatches',id,'attempt-'+attempt);
    const state=(await this.file(join(base,'state.json')))?.value;
    if(!state)return null;
    if(state.taskId!==dir.split(/[\\/]/).at(-1)||state.dispatchId!==id||state.attempt!==attempt)throw new Error('派单标识不匹配。');
    const packet=(await this.file(join(base,'context-packet.json')))?.value;
    const result=state.result;
    const finished=state.state==='completed';
    const receipt=finished?(await this.file(join(base,'result-envelope.json')))?.value:null;
    const validDigest=!!packet&&state.packetDigest===hash(JSON.stringify(packet));
    const packetBound=validDigest&&packet.taskId===state.taskId&&packet.dispatchId===id&&packet.attempt===attempt;
    // Old display-only packets can omit all three keys. Never promote a
    // partial/conflicting identity. Only fully bound packets can resume.
    const legacyPacket=validDigest&&!['schemaVersion','taskId','dispatchId','attempt'].some(k=>Object.hasOwn(packet,k));
    const sealed=!state.taskId.startsWith('chat-prd-')||!!(receipt&&(packetBound||legacyPacket)&&
      result?.summary===receipt.summary&&result?.receiptDigest===hash(JSON.stringify([state.packetDigest,state.chatId,state.startedAt,receipt])));
    const hasReceipt=!!(sealed&&finished&&!result?.canceled&&!result?.stopped &&receipt?.taskId===state.taskId&&receipt.dispatchId===id&&receipt.attempt===attempt && receipt.status===result?.status);
    const stop=finished&&result?.canceled===true&&!state.chatId&&packetBound&&!receipt?
      (await this.file(join(base,'stop-receipt.json')))?.value:null;
    const canceled=!!(stop?.canceled===true&&stop.taskId===state.taskId&&stop.dispatchId===id&&stop.attempt===attempt&&
      stop.status==='BLOCKED'&&result.status===stop.status&&result.summary===stop.summary);
    const skipped=hasReceipt&&['SKIPPED','SKIP'].includes(result?.status);
    let status=({running:'running',queued:'queued',waiting_resource:'waiting'})[state.state] || (canceled||result?.stopped?'stopped':skipped?'idle':hasReceipt?statusOf(result?.status):'review');
    const at=time(state.updatedAt)||time(state.startedAt)||time(state.createdAt);
    if(status==='running' && at && Date.now()-at>2*3600e3)status='stale';
    const labels={queued:'待领取',running:'执行聊天已领取',waiting:'等待设备或会话',stale:'两小时未上报进度',review:'待核验回执'};
    const desc=finished?result?.summary:state.progress?.step||state.activeRun?.caseId;
    return {id,attempt,state:state.state,status,at,step:scrub(text(desc)||labels[status]||'等待更新',this.config),
      note:scrub(text(state.progress?.note),this.config),channel:text(packet?.scope?.channel),role:text(packet?.worker?.role),
      withEvidence:!!(hasReceipt&&list(receipt?.checks).some(c=>c.operation&&c.actual&&list(c.evidenceRefs).length)),
      started:time(state.startedAt),pid:state.activeRun?.pid,hasReceipt,canceled,skipped,stopped:result?.stopped===true,
      chatId:/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(state.chatId)&&packetBound?state.chatId:'',
      ...(packetBound&&!state.chatId&&status==='queued'&&['operations-web','patient-h5'].includes(packet.scope?.scenario)&&
        {queuedWeb:true,leadChatId:state.leadChatId}),
      checks:list(packet?.checks).map(c=>c.criterionId).filter(isId),
      ...(packetBound&&hasReceipt&&{outcomes:caseResults(packet,receipt,hasReceipt,this.config)}),
      resources:list(state.requiredResources).map(x=>text(x).split(/[:/@]/)[0]).slice(0,8),
      reportedDone:list(state.progress?.completedCriterionIds).length,reportedPending:list(state.progress?.pendingCriterionIds).length};
  }
  async runs(force) {
    const dir=join(this.output,'runs');
    const ids=await folders(dir);
    const rows=await io(ids,async id=>{
      const cached=this.finalRuns.get(id);
      if(!force&&cached&&Date.now()-cached.checked<60000)return cached.value;
      try {
        const f=await this.file(join(dir,id,'result.json'));
        const r=f?.value;
        if(!isId(r?.taskId)||r.runId && r.runId!==id)return null;
        const status=statusOf(r.status),steps=list(r.steps);
        const value={id,taskId:r.taskId,caseId:text(r.caseId)||id,status,at:time(r.finishedAt)||f.at,
          channel:text(r.scope?.channel)||text(r.platform)||text(list(r.channels)[0]),subject:text(r.scope?.subject),environment:text(r.scope?.environment),
          step:scrub(text(steps.at(-1)?.action||r.message||r.caseId),this.config),steps:steps.length,executor:text(r.executor)};
        const target=continuation(r,id);
        if(target){
          value.continuation=target;
          value.step=scrub(text(r.message)||value.step,this.config);
        }
        if(r.finishedAt)this.finalRuns.set(id,{checked:Date.now(),value});
        return value;
      }catch {this.issues.push('一份用例记录暂不可读');return null;}
    });
    return rows.filter(Boolean).sort(byTime);
  }
  async read(force=false) {
    this.issues=[];
    const dir=join(this.output,'tasks');
    const [ids,runs]=await Promise.all([folders(dir),this.runs(force)]);
    let service=[];
    try {service=readServiceQueue(this.config.enabled.includes('service')&&this.config.values.QA_SERVICE_DB || join(this.output,'qa-service','queue.sqlite'));}
    catch{this.issues.push('服务队列暂不可读，其他记录仍可查看。');}
    const byTask=groupBy(runs,'taskId');
    const book=runs.some(r=>personalTask(r.taskId))?await this.caseBook().catch(()=>{
      this.issues.push('业务场景清单暂不可读，已保留历史任务。');
      return {};
    }):undefined;
    const entries=new Map();
    const entry=caseId=>{
      if(!isId(caseId))return;
      if(!entries.has(caseId))entries.set(caseId,this.file(join(this.root,'cases',caseId+'.json'))
        .then(f=>f?.value?.id===caseId?f.value:null).catch(()=>null));
      return entries.get(caseId);
    };
    const records=new Map(),taskIds=new Set(ids);
    const queued=new Map(service.map(s=>[s.id,s]));
    const rows=await io([...new Set([...ids,...byTask.keys(),...queued.keys()])],async id=>{
      const folder=join(dir,id);
      const item={id,runs:byTask.get(id)||[],service:queued.get(id),at:0,dispatches:[]};
      if(taskIds.has(id)){
        try{
          const [requirement,report,ds,info]=await Promise.all([this.file(join(folder,'requirement.json')),this.file(join(folder,'report.md'),false),
            folders(join(folder,'dispatches')),stat(folder)]);
          if(requirement?.value?.taskId&&requirement.value.taskId!==id)throw new Error('标识不匹配。');
          item.requirement=requirement?.value;
          item.report=report?.value;
          item.reportAt=report?.at;
          if(item.report&&id.startsWith('chat-prd-')&&requirement?.value?.intakeGaps?.length){
            try{
              const file=await this.file(join(folder,'pico-case-notes.json'),true,1024*1024);
              item.appendix=reportAppendix(file?.value,id,requirement.value,this.config,item.report);
              if(file&&!item.appendix&&file.value?.entries?.some(e=>e?.notes?.length))item.noteIssue=true;
            }catch{item.noteIssue=true;}
          }
          item.hasDispatches=!!ds.length;
          if(item.requirement){
            item.requirement=await this.effectiveIntake(folder,id,requirement).catch(()=>{
              item.issue='验收项澄清记录暂不可读，已保留原文';
              return requirement.value;
            });
            if(item.requirement.picoStarter!==1){
              const stamp=async name=>lstat(join(folder,name)).then(s=>s.isFile()?s.mtimeMs+'-'+s.size:'invalid',
                e=>e.code==='ENOENT'?'absent':'unreadable');
              const [receipt,findings]=await Promise.all([stamp('knowledge-receipt.md'),stamp('findings.md')]);
              item.knowledgeRevision=[receipt,findings,report?.at,requirement.at].join('/');
            }
          }
          if(/^chat-prd-[a-f0-9]{64}$/.test(id)){
            const choices=await this.file(join(folder,deviceFile),true,32768).catch(()=>null);
            item.selection=savedSelection(choices?.value,id,item.requirement?.scope);
            const saved=await this.file(join(folder,'pico-run.json'),true,256*1024).catch(()=>null);
            const run=desktopStatus(saved?.value);
            if(run?.version===1&&run.taskId===id){
              item.upstream=run.upstream;
              const legacy=run.state==='blocked'&&['已有执行会话领取派单，请在本需求分组查看进度。','已有执行会话领取派单。请等待它完成，随后沿原任务继续。'].includes(run.summary);
              if(legacy||run.watch&&['running','blocked','waiting'].includes(run.state))
                item.resumeWatch={legacy,watch:run.watch,watches:run.watches,at:run.at,running:run.state==='running',
                  since:Number.isSafeInteger(run.watchSince)&&run.watchSince>0&&run.watchSince<=run.at?run.watchSince:run.at,
                  passive:run.state==='waiting'&&run.awaitingReceipt===true};
              if(['blocked','waiting','error','stopped','paused'].includes(run.state)&&
                 saved.at>=Math.max(requirement?.at||0,report?.at||0)){
                item.background={state:run.state,at:saved.at,actionRequired:run.state==='blocked'&&run.actionRequired===true,
                  step:scrub(text(run.step),this.config)};
              }
            }
          }
          item.at=Math.max(requirement?.at||0,report?.at||0,info.mtimeMs);
          item.dispatches=(await io(ds,async d=>{
            const attempts=(await folders(join(folder,'dispatches',d))).map(s=>Number(/^attempt-(\d+)$/.exec(s)?.[1])).filter(n=>n>0);
            return io(attempts,n=>this.dispatch(folder,d,n).catch(()=>{item.issue='部分派单记录暂不可读';return null;}));
          },4)).flat().filter(Boolean).sort(byTime);
          item.at=Math.max(item.at,item.dispatches[0]?.at||0);
        } catch {item.issue='任务记录正在写入或格式异常，请稍后刷新。';}
      }
      const view=taskView(item);
      if(!item.issue)Object.assign(view,registeredRequirement(this.config,id,item.requirement),upstreamRequirement(this.config,item.upstream));
      if(view.personal){
        const first=item.runs.findLast(r=>r.continuation)||item.runs.at(-1);
        const original=await entry(first.caseId);
        const title=businessScene(original,book,this.config)?.name||text(original?.name)||first.caseId;
        view.title=title+(view.total>1?' 等 '+view.total+' 条用例':'');
        if(view.resumeCases){
          const options=[];
          const runsById=new Map(item.runs.map(r=>[r.id,r]));
          for(const option of view.resumeCases){
            const row=await entry(option.caseId);
            try{
              checkCase(runsById.get(option.runId).continuation,row);
              const scene=businessScene(row,book,this.config);
              if(!scene)throw Error('这条历史用例已不再单独运行，原结果已保留。');
              options.push({...option,name:scene.name});
            }catch(e){view.resumeIssue=e.message;}
          }
          view.resumeCases=options;
          const focus=options.find(o=>o.mode!=='retry')||options[0];
          if(focus)view.step=runsById.get(focus.runId).step;
        }
      }
      if(item.knowledgeRevision)view.knowledgeRevision=item.knowledgeRevision;
      if(item.requirement?.picoStarter===1)view.starter=true;
      if(item.selection?.adjusted){
        view.autoNeeds=view.needs;
        view.needs=mergeSelection(item.selection,view.needs);
        view.deviceAnalysis=scrub(item.selection.analysis,this.config);
      }
      if(item.background&&(item.background.state==='paused'?
        !['running','starting'].includes(view.status)&&!['queued','waiting'].includes(item.service?.status):
        ['idle','partial','review','blocked'].includes(view.status)||item.background.actionRequired&&view.status==='queued')&&
        !(item.dispatches.some(d=>d.at>item.background.at)||item.runs.some(r=>r.at>item.background.at))){
        view.status=item.background.state;
        view.at=Math.max(view.at,item.background.at);
        if(item.background.actionRequired)view.actionRequired=true;
        view.step=item.background.step||({paused:'已暂停，可继续原任务',blocked:'等待验收条件',waiting:'等待验收条件',error:'上次运行中断',stopped:'已停止，可继续运行'})[view.status];
      }
      const watches=item.resumeWatch?.watches??[item.resumeWatch?.watch];
      const running=item.dispatches.filter(d=>d.state==='running');
      if(item.resumeWatch?.passive&&Array.isArray(watches)&&running.length&&running.every(d=>
          d.at<=item.resumeWatch.at&&watches.some(w=>w?.taskId===id&&w.chatId===d.chatId&&w.dispatchId===d.id&&w.attempt===d.attempt))){
        view.status='waiting';view.step='等待原会话回执，到达后自动继续';view.actionRequired=false;
      }
      view.title=scrub(view.title,this.config);
      records.set(id,{...item,view});
      return view;
    });
    this.tasks=records;
    return {tasks:rows.sort(prioritize),issues:[...new Set(this.issues)],runs:runs.map(r=>({at:r.at,status:r.status})),service};
  }
  detail(id) {
    const v=this.tasks.get(id);
    if(!v)throw new Error('未找到任务，请刷新列表。');
    const {items}=summarizeDispatches(v.dispatches);
    const report=scrub(v.report||'',this.config).slice(0,700000);
    const warning=v.noteIssue?'\n\n本次需求附注暂不可核实，请保留原项目记录。':'';
    return {task:v.view,dispatches:items,history:v.dispatches.filter(d=>!items.includes(d)),runs:v.runs.map(({continuation,...r})=>r),
      criteria:list(v.requirement?.criteria).map(c=>({id:text(c.id),text:scrub(typeof c.text==='string'?c.text:'',this.config).slice(0,12000),channel:text(c.channel),verification:text(c.verification)})),
      gaps:list(v.requirement?.intakeGaps).map(g=>scrub(typeof g?.sourceRange?.original==='string'?g.sourceRange.original:'',this.config).slice(0,1200)),
      // effectiveIntake removes resolved gaps. Even when all are resolved,
      // this is still the same registered requirement and its report.
      report:id.startsWith('chat-prd-')&&v.requirement?.taskId===id
        ?reportForReading(report,v.appendix,warning):report+(v.appendix||'')+warning};
  }
  async caseBook(){
    const file=await this.file(join(this.root,'config',scenarioBook),true,2_000_000);
    return file?parseBook(file.value):undefined;
  }
  async personalCase({caseId,stamp,platform}){
    if(!isId(caseId))throw Error('请从用例库选择业务场景。');
    const [book,file]=await Promise.all([this.caseBook(),this.file(join(this.root,'cases',caseId+'.json'))]);
    const c=file?.value;
    const scene=c?.id===caseId&&businessScene(c,book,this.config);
    return {scene,target:personalTarget(c,scene,{stamp,platform})};
  }
  async catalog() {
    const book=await this.caseBook();
    const order=book&&new Map(Object.keys(book).map((id,i)=>[id,i]));
    const entries=await readdir(join(this.root,'cases'));
    const rows=await io(entries.filter(f=>f.endsWith('.json')),async f=>{
      try {
        const c=(await this.file(join(this.root,'cases',f)))?.value;
        if(!c||!isId(c.id)||c.id+'.json'!==f)return null;
        return businessScene(c,book,this.config);
      } catch {return null;}
    });
    return rows.filter(Boolean).sort((a,b)=>order?order.get(a.id)-order.get(b.id):a.name.localeCompare(b.name,'zh-CN'));
  }
}
