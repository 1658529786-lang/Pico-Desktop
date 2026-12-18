import {hudOptions} from '../shared/hud-options.mjs';
import {actionItems} from '../shared/attention.mjs';

// Use the layout's original DIP sizes throughout the gesture. On fractional
// displays, feeding rounded native bounds back into a move grows the window.
export function draggedIsland({origin,frame,anchor},cursor,area){
  const dx=cursor.x-origin.x,dy=cursor.y-origin.y;
  const translate=r=>{
    const x=r.x+dx,y=r.y+dy;
    if(!area)return {...r,x,y};
    return {...r,
      x:Math.max(area.x,Math.min(x,area.x+area.width-r.width)),
      y:Math.max(area.y,Math.min(y,area.y+area.height-r.height))};
  };
  return {frame:translate(frame),anchor:translate(anchor)};
}

const active=row=>['running','starting','queued','waiting'].includes(row?.state??row?.status);
// The island never receives workspace paths, settings values, command output,
// transcripts or browser details, including while the main window is hidden.
export function islandState(s){
  const {config:c={},agent:a={},tasks=[],jobs=[],devices=[],processes=[]}=s;
  const h=hudOptions(c?.hud),show=c?.agentHud;
  const actions=actionItems(s),queue=new Map(),assigned=new Set();
  if(h.showTask){
    for(const task of tasks)queue.set(task.id,{task});
    for(const job of jobs){
      if(job.daemon||!job.id)continue;
      const key=job.taskId||job.id;
      if(assigned.has(key))continue;
      if(['codexTest','intake','run'].includes(job.type)||job.review)assigned.add(key);
      if(job.finished&&!actions.some(a=>a.jobId===job.id))continue;
      if(queue.get(key)?.job||((job.finished||!active(job))&&!job.actionRequired))continue;
      if(!job.taskId&&!job.review&&!['codexTest','intake','run'].includes(job.type))continue;
      queue.set(key,{...queue.get(key),job});
    }
  }
  const projects=[...queue.entries()].map(([id,{task,job}])=>{
    const action=actions.find(a=>a.taskId===id||a.jobId===id);
    const running=job&&!job.finished&&(active(job)||job.review);
    const current=!!job&&(!!running||action?.jobId===job.id||!task);
    const status=action?'blocked':running?job.state:task?.status||job?.state;
    const row={id:task?id:job.id,job:!task,status,
      title:h.privateTitles?'测试任务':task?.title||job?.section||job?.label||'测试任务',
      done:task?.done??job?.done??0,total:task?.total??job?.total,
      step:h.privateTitles?'':action?.label||(current?job.step:task?.step),
      actionRequired:!!action};
    const rank=action?0:c?.pinnedTask===id?1:running||['starting','running'].includes(status)?2:
      ['queued','waiting','blocked','review','partial','paused'].includes(status)?3:4;
    return {row,rank,at:job?.started||task?.at||0};
  }).sort((a,b)=>a.rank-b.rank||b.at-a.at);
  const rows=projects.slice(0,5).map(({row})=>row);
  const task=rows[0]||null;
  const agents=show&&h.showSessions?(a.sessions||[]).filter(r=>!h.hiddenSources.includes(r.source)&&(!h.projectOnly||r.sameProject))
    .sort((a,b)=>Number(active(b))-Number(active(a))):[];
  const sessions=agents.slice(0,h.sessionCount).map(r=>({id:r.id,source:r.source,
    name:h.privateTitles?r.client||'本机会话':r.name,state:r.state,context:r.context,at:r.at}));
  const quotas=show&&h.showQuota?(a.quotas||[]).filter(r=>Number.isFinite(r.used)&&!h.hiddenSources.includes(r.vendor)):[];
  const quota=quotas.find(q=>q.vendor==='codex')||quotas[0];
  const pending=!!(h.needsInput&&(actions.length||show&&a.approvals>0));
  const sleeping=!pending&&!actions.length&&!agents.some(active)&&
    !tasks.some(t=>active(t)||['paused','review','blocked','partial'].includes(t.status))&&
    !jobs.some(j=>!j.finished&&!j.daemon&&active(j));
  return {config:{compact:c?.compact,motion:c?.motion,appearance:'dark',hud:h,agentHud:!!show},
    task,projects:rows,projectCount:projects.length,activeProjectCount:projects.filter(p=>['running','starting'].includes(p.row.status)).length,
    sessions,activeCount:agents.filter(active).length,sessionCount:agents.length,
    pending,sleeping,
    quota:quota&&{label:quota.label,vendor:quota.vendor,used:quota.used,status:quota.status},
    devicesOnline:s.deviceTime?devices.filter(d=>d.online).length:null,devicesBusy:devices.filter(d=>d.busy).length,
    processes:s.processTime?processes.length:null};
}
export function islandNotices(before,now){
  if(!before)return [];
  const h=now.config.hud;
  const alerts=[];
  if(h.taskFinished){
    const running=new Set((before.projects||[before.task]).filter(active).map(t=>t.id));
    for(const t of now.projects||[now.task]){
      if(!t||!running.has(t.id)||!['finished','passed','failed','error'].includes(t.status))continue;
      const title=!h.privateTitles&&t.title?'Pico · '+t.title.slice(0,40):'Pico · 任务已结束';
      alerts.push({title,body:['error','failed'].includes(t.status)?'有项目需要核对，点击查看结果。':'任务已结束，点击查看结果。',route:{page:'tasks',id:t.id,job:t.job}});
    }
  }
  if(h.quotaAlert&&now.quota&&now.quota.status!=='stale'&&now.quota.used>=h.quotaAlert&&
      before.quota?.vendor===now.quota.vendor&&before.quota?.label===now.quota.label&&before.quota.used<h.quotaAlert)
    alerts.push({title:'Pico · 额度提醒',body:'当前周期已使用 '+h.quotaAlert+'% 以上。',route:{page:'agents',tab:'quota'}});
  return alerts;
}
export function islandNotice(before,now){
  return islandNotices(before,now)[0];
}
