// Notifications, the task list and the island must agree about who owns a
// pending decision. Never expose a confirmation token to a notification.
const live=j=>j&&!j.finished&&!j.stopping&&!j.pausing&&['running','starting','queued','waiting'].includes(j.state);
const primary=j=>j.type==='codexTest'||j.type==='intake'||j.type==='run'||!!j.review;
const manual=t=>t.actionRequired===true||t.actionRequired==null&&t.resumeCases?.some(o=>['login','manage','consumer','sms'].includes(o.mode));
const latest=(jobs,taskId)=>taskId&&jobs.find(j=>j.taskId===taskId&&primary(j));
export function actionItems({tasks=[],jobs=[]}={}){
  const items=[],seen=new Set(),byId=new Map(tasks.map(t=>[t.id,t]));
  for(const j of jobs){
    if(!primary(j)||j.taskId&&seen.has(j.taskId))continue;
    if(j.taskId)seen.add(j.taskId);
    const t=byId.get(j.taskId);
    const review=live(j)&&j.review&&!j.review.analyzing;
    const personal=!!j.finished&&j.actionRequired===true&&j.state==='blocked'&&
      (!t||!['running','starting','finished','passed','paused','stopped'].includes(t.status)&&
        (!t.at||t.at<=j.finished||t.actionRequired===true));
    if(!review&&!personal)continue;
    const install=review&&j.review.kind==='wechat';
    const kind=install?'install':review?'review':'action';
    const label=install?'确认是否安装微信开发者工具':review?(j.review.change?'确认范围变更':j.review.extra?'确认新增测试设备':'确认开测范围'):
      j.step||'查看处理步骤';
    items.push({kind,jobId:j.id,taskId:j.taskId,title:t?.title||j.section||j.label||'测试任务',label,
      button:install?'查看安装选项':review?'核对范围':'查看处理步骤'});
  }
  for(const t of tasks){
    if(!manual(t)||['running','starting','paused','finished','passed','stopped'].includes(t.status))continue;
    const j=latest(jobs,t.id);
    if(j&&(live(j)||j.finished>=t.at||items.some(item=>item.taskId===t.id)))continue;
    items.push({kind:'action',taskId:t.id,title:t.title||'测试任务',label:t.step||'查看待办',button:'查看处理步骤'});
  }
  return items.sort((a,b)=>Number(a.kind==='action')-Number(b.kind==='action'));
}

// Resolve on click, never re-run the operation that produced the notification.
export function targetFor({jobs=[],tasks=[]},target){
  const original=target.jobId&&jobs.find(j=>j.id===target.jobId);
  const taskId=target.taskId||original?.taskId;
  const job=latest(jobs,taskId)||original;
  const task=taskId&&tasks.find(t=>t.id===taskId);
  const progress=job&&(live(job)||!task||job.actionRequired&&!['running','starting','finished','passed','paused','stopped'].includes(task.status)&&
    (task.actionRequired||job.finished>=task.at));
  if(progress&&(!task||target.kind!=='check'||job.review))return {page:'tasks',id:job.id,job:true};
  if(task)return {page:'tasks',id:task.id,job:false,check:target.kind==='check'};
  if(job)return {page:'tasks',id:job.id,job:true};
  return {page:'tasks',expired:true};
}
