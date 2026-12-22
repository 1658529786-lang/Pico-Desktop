// Presentation only. Keep each original task, job, action and chat addressable.
// Group the full input before limiting either screen's number of rows.
import {actionItems} from './attention.mjs';

const active=r=>['running','starting','queued','waiting'].includes(r?.state??r?.status);
const primary=job=>!job.daemon&&(job.review||['codexTest','intake','run'].includes(job.type));
const live=job=>job&&!job.finished&&(active(job)||!!job.review);
const clock=row=>Number.isFinite(row?.at)?row.at:0;
const newest=(a,b)=>(b.created||clock(b))-(a.created||clock(a))||clock(b)-clock(a);
const key=(id,item)=>/^[0-9a-f]{64}$/.test(item?.requirementKey)?'source:'+item.requirementKey:'task:'+id;

export function requirementHistory(tasks,current){
  if(!current?.requirementKey)return [];
  const group=key(current.id,current);
  return tasks.filter(t=>key(t.id,t)===group).sort(newest);
}

export function requirementRows(state,actions=actionItems(state)){
  const {tasks=[],jobs=[],config={}}=state;
  const byTask=new Map(),byJob=new Map(),queue=new Map(),groups=new Map(),assigned=new Set();
  for(const a of actions){
    if(a.jobId&&!byJob.has(a.jobId))byJob.set(a.jobId,a);
    if(a.taskId&&!byTask.has(a.taskId))byTask.set(a.taskId,a);
  }
  for(const task of tasks)if(task.id)queue.set(task.id,{task});
  // Jobs.list() is newest first. A completed run cannot resurrect an
  // older job or turn the next run into a second requirement.
  for(const job of jobs){
    if(!job.id||!primary(job))continue;
    const id=job.taskId||job.id;
    if(assigned.has(id))continue;
    assigned.add(id);
    if(!live(job)&&!byJob.has(job.id))continue;
    queue.set(id,{...queue.get(id),job});
  }
  for(const [id,{task,job}] of queue){
    const groupKey=key(id,task||job);
    const action=byJob.get(job?.id)||byTask.get(id);
    const running=!!live(job)||['running','starting'].includes(task?.status);
    const pinned=config.pinnedTask===id;
    const status=action?'blocked':live(job)?job.state:task?.status||job?.state;
    const row={task,job,action,running,pinned,status,
      at:Math.max(clock(task),job?.started||0),created:task?.created||job?.started||clock(task),
      title:task?.requirementTitle||task?.title||job?.requirementTitle||job?.section||job?.label||'测试任务',
      step:action?.label||job?.step||task?.step,
      order:running&&action?0:running?1:action?2:pinned?3:4};
    let group=groups.get(groupKey);
    if(!group){group=[];groups.set(groupKey,group);}
    group.push(row);
  }
  const result=[];
  for(const group of groups.values()){
    group.sort((a,b)=>a.order-b.order||newest(a,b));
    const r=group[0],{task,job,action,status,running,pinned,title,step}=r;
    const directJob=!!job&&(!task||!!job.review);
    const count=group.filter(x=>!!x.task).length;
    const rank=action?0:pinned?1:running?2:
      ['queued','waiting','blocked','review','partial','paused'].includes(status)?3:4;
    // Progress always describes one real round. Never sum historical results.
    const view={...(task||{id:job.id,kind:'正在提测',done:job.done??0,total:job.total}),
      title,status,step,at:r.at,roundCount:count,actionRequired:!!action,
      ...(directJob&&{displayJob:job.id})};
    result.push({view,rank,live:running,pinned,action:!!action});
  }
  return result.sort((a,b)=>a.rank-b.rank||clock(b.view)-clock(a.view));
}

// Session centre keeps the unfiltered index. The compact lists can omit
// component chats already represented in the requirements section.
export function recentSessions({tasks=[],jobs=[],agent={}},sessions=agent.sessions||[],showRequirements=true){
  const byId=new Map(tasks.map(t=>[t.id,t]));
  const links=new Map();
  for(const job of jobs)if(primary(job)&&job.threadId&&!links.has(job.threadId))
    links.set(job.threadId,job.taskId||job.id);
  const forDisplay=s=>s.source==='codex'&&(s.sameProject!==false||s.displayProject===true);
  const mapped=new Map();
  for(const s of sessions){
    if(!forDisplay(s))continue;
    if(s.picoRelay){mapped.set(s.id,null);continue;}
    const id=s.picoTaskId||links.get(s.id);
    if(id)mapped.set(s.id,id);
  }
  const selected=[],seen=new Set();
  const rows=[...sessions].sort((a,b)=>Number(active(b))-Number(active(a))||
    (Date.parse(b.at)||0)-(Date.parse(a.at)||0));
  for(const s of rows){
    const codex=forDisplay(s);
    const ref=codex&&(mapped.has(s.id)?s.id:mapped.has(s.parent)?s.parent:undefined);
    if(!ref){selected.push(s);continue;}
    const id=mapped.get(ref);
    if(!id)continue;
    const task=byId.get(id);
    const job=jobs.find(j=>(j.taskId||j.id)===id&&primary(j));
    if(!task&&!job){selected.push(s);continue;}
    if(showRequirements&&(task||live(job)))continue;
    const k=key(id,task||job);
    if(seen.has(k))continue;
    seen.add(k);
    selected.push({...s,name:task?.requirementTitle||task?.title||job?.requirementTitle||job?.section||job?.label||s.name,
      ...(task&&{requirementId:task.id})});
  }
  return selected;
}

export function overviewRequirements(state){
  const rows=requirementRows(state);
  const latest=[...rows].sort((a,b)=>clock(b.view)-clock(a.view));
  const focus=rows.find(g=>g.pinned)||rows.find(g=>g.live)||rows.find(g=>g.action)||latest[0];
  return {requirements:rows.map(g=>g.view),focus:focus?.view,recent:latest.filter(g=>g!==focus).slice(0,5).map(g=>g.view),
    count:rows.length,sessions:recentSessions(state).slice(0,4)};
}
