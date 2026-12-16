import {hudOptions} from '../shared/hud-options.mjs';
const active=row=>['running','starting','queued','waiting'].includes(row?.state??row?.status);
// The island never receives workspace paths, settings values, command output,
// transcripts or browser details, including while the main window is hidden.
export function islandState(s){
  const {config:c={},agent:a={},tasks=[],jobs=[],devices=[],processes=[]}=s;
  const h=hudOptions(c?.hud),show=c?.agentHud;
  const pinned=tasks.find(t=>t.id===c?.pinnedTask);
  const current=pinned||tasks.find(active)||jobs.find(j=>active(j)&&!j.daemon)||tasks[0];
  const task=h.showTask&&current?{
    id:current.id,job:!!jobs.includes(current),title:h.privateTitles?'测试任务':current.title||current.name||'测试任务',
    status:current.status||current.state,done:current.done,total:current.total,
    step:h.privateTitles?'':current.step
  }:null;
  const agents=show&&h.showSessions?(a.sessions||[]).filter(r=>!h.hiddenSources.includes(r.source)&&(!h.projectOnly||r.sameProject))
    .sort((a,b)=>Number(active(b))-Number(active(a))):[];
  const sessions=agents.slice(0,h.sessionCount).map(r=>({id:r.id,source:r.source,
    name:h.privateTitles?r.client||'本机会话':r.name,state:r.state,context:r.context,at:r.at}));
  const quotas=show&&h.showQuota?(a.quotas||[]).filter(r=>Number.isFinite(r.used)&&!h.hiddenSources.includes(r.vendor)):[];
  const quota=quotas.find(q=>q.vendor==='codex')||quotas[0];
  const waiting=jobs.some(j=>!!j.review||!j.finished&&j.state==='waiting');
  return {config:{compact:c?.compact,motion:c?.motion,appearance:'dark',hud:h,agentHud:!!show},
    task,sessions,activeCount:agents.filter(active).length,sessionCount:agents.length,
    pending:h.needsInput&&(waiting||show&&a.approvals>0||['blocked','waiting','review'].includes(task?.status)),
    quota:quota&&{label:quota.label,vendor:quota.vendor,used:quota.used,status:quota.status},
    devicesOnline:s.deviceTime?devices.filter(d=>d.online).length:null,devicesBusy:devices.filter(d=>d.busy).length,
    processes:s.processTime?processes.length:null};
}
export function islandNotice(before,now){
  if(!before)return;
  const h=now.config.hud,t=now.task;
  if(h.taskFinished&&t&&before.task?.id===t.id&&active(before.task)&&
      ['finished','passed','failed','error'].includes(t.status))
    return {title:'Pico · 任务已结束',body:['error','failed'].includes(t.status)?'有项目需要核对，点击查看结果。':'点击查看任务结果。',route:{page:'tasks',id:t.id,job:t.job}};
  if(h.quotaAlert&&now.quota&&now.quota.status!=='stale'&&now.quota.used>=h.quotaAlert&&
      before.quota?.vendor===now.quota.vendor&&before.quota?.label===now.quota.label&&before.quota.used<h.quotaAlert)
    return {title:'Pico · 额度提醒',body:'当前周期已使用 '+h.quotaAlert+'% 以上。',route:{page:'agents',tab:'quota'}};
}
