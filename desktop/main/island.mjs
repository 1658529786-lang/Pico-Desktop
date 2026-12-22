import {requirementRows,recentSessions} from '../shared/requirements.mjs';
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
  const actions=actionItems(s);
  const projects=h.showTask?requirementRows(s,actions):[];
  const rows=projects.slice(0,5).map(({view:t})=>({
    id:t.displayJob||t.id,job:!!t.displayJob,status:t.status,
    title:h.privateTitles?'测试任务':t.title,step:h.privateTitles?'':t.step,
    scope:h.privateTitles?'':[t.subject,({qa:'QA',stage:'预发',product:'生产'})[t.environment]].filter(Boolean).join(' '),
    done:t.done??0,total:t.total,actionRequired:t.actionRequired,roundCount:t.roundCount
  }));
  const task=rows[0]||null;
  const agents=show&&h.showSessions?recentSessions(s,(a.sessions||[]).filter(r=>
    !h.hiddenSources.includes(r.source)&&(!h.projectOnly||r.sameProject||r.displayProject)),h.showTask):[];
  const sessions=agents.slice(0,h.sessionCount).map(r=>({id:r.id,source:r.source,
    name:h.privateTitles?r.client||'本机会话':r.name,state:r.state,context:r.context,at:r.at,
    ...(r.requirementId&&{requirementId:r.requirementId})}));
  const quotas=show&&h.showQuota?(a.quotas||[]).filter(r=>Number.isFinite(r.used)&&!h.hiddenSources.includes(r.vendor)):[];
  const quota=quotas.find(q=>q.vendor==='codex')||quotas[0];
  const pending=!!(h.needsInput&&(actions.length||show&&a.approvals>0));
  const sleeping=!pending&&!actions.length&&!agents.some(active)&&
    !(h.showTask?projects.some(p=>p.live||['paused','review','blocked','partial'].includes(p.view.status)):
      tasks.some(t=>active(t)||['paused','review','blocked','partial'].includes(t.status)))&&
    !jobs.some(j=>!j.finished&&!j.daemon&&active(j));
  return {config:{compact:c?.compact,motion:c?.motion,appearance:'dark',hud:h,agentHud:!!show},
    task,projects:rows,projectCount:projects.length,activeProjectCount:projects.filter(p=>p.live).length,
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
