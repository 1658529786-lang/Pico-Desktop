// Update preparation only controls jobs from this instance's Jobs registry.
// Never stop processes by image name, PID from the UI, or a workspace lease.
import {setTimeout as delay} from 'node:timers/promises';

export function updateWork(active=[]){
  const tasks=active.filter(j=>j.type==='codexTest');
  const services=active.filter(j=>j.daemon&&j.type!=='codexTest');
  return {tasks,services,managed:new Set(tasks.map(j=>j.taskId).filter(Boolean)),
    other:active.find(j=>!j.daemon&&j.type!=='codexTest')};
}
export function updateConflict({active=[],tasks=[],devices=[],managed=new Set(),locks=[],ios=false}){
  const {other}=updateWork(active);
  if(other)return '「'+other.label+'」正在执行，请等本次操作结束再更新。';
  if(tasks.some(t=>['running','starting'].includes(t.service?.status)||
    ['running','starting'].includes(t.status)&&!managed.has(t.id)))
    return '还有其他测试或执行聊天正在运行。请在原入口完成或暂停后再更新。';
  if(ios||locks.some(l=>!managed.has(l.taskId))||
    devices.some(d=>d.busy&&!managed.has(d.taskId)))
    return '设备仍由其他测试或会话占用。请先在原入口释放设备，再重试更新。';
  return '';
}

async function within(action,ms,message){
  let timer;
  try{return await Promise.race([action,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms);})]);}
  finally{clearTimeout(timer);}
}

export async function prepareForUpdate({jobs,check,progress,disconnect,waitTask=90000,waitService=20000}){
  const start=updateWork(jobs.active);
  await check(start.managed,false);
  const live=updateWork(jobs.active);
  if(live.other||live.tasks.some(j=>!start.tasks.includes(j))||live.services.some(j=>!start.services.includes(j)))
    throw Error('本地操作发生变化，请重新确认更新。');
  if(live.tasks.length){
    progress(live.tasks.some(j=>j.role==='worker')?'等待当前派单结束，随后暂停':'正在保存提测进度');
    const results=await within(Promise.all(live.tasks.map(j=>jobs.pause(j.id))),waitTask,
      '当前提测仍在收尾，已取消本次更新。请在任务中心确认暂停后再试。');
    if(results.some(j=>!(j.state==='paused'&&j.taskId||j.state==='finished')))
      throw Error('有提测未能保存进度，已取消更新。请查看任务中心的本地操作。');
  }
  // Re-read leases after the worker has acknowledged its final receipt.
  await check(live.managed,true);
  if(live.services.length){
    progress('正在关闭 Pico 启动的本地服务');
    for(const service of live.services)
      if(!service.stopping&&jobs.active.includes(service))jobs.stop(service.id);
    const deadline=Date.now()+waitService;
    while(jobs.active.some(j=>live.services.includes(j))){
      if(Date.now()>=deadline)throw Error('本地服务尚未退出，已保留进度。请在任务中心查看服务状态，稍后重试。');
      await delay(120);
    }
  }
  if(jobs.active.length)throw Error('出现新的本地操作，请稍后重试。');
  progress('正在释放 Pico 组件');
  await within(disconnect(),15000,'Pico 组件仍在退出，请稍后重试。');
  await check(live.managed,true);
  progress('正在交接更新程序');
}
