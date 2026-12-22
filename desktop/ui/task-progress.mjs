// Clicking outside a review dialog must never be treated as a decision.
// Other dialogs still dismiss on the native backdrop, but not on padding.
export function backdropDismissed({target,currentTarget,clientX,clientY},enabled=true){
  if(!enabled||!currentTarget||target!==currentTarget)return false;
  const r=currentTarget.getBoundingClientRect();
  return clientX<r.left||clientX>r.right||clientY<r.top||clientY>r.bottom;
}

// An upstream dependency can outlive the local job. Only an open job owns
// controls such as pause and stop. A saved "waiting" snapshot owns neither.
export function active(item){
  const state=item?.state??item?.status;
  if(state==='waiting')return !item.finished&&item.state==='waiting';
  return ['running','starting','queued'].includes(state);
}

export const executing=task=>['running','starting'].includes(task?.status);

export function needsAction(item){
  if(!item||active(item))return false;
  if(item.actionRequired!=null)return item.actionRequired===true;
  // Older personal case records explicitly identify manual sign-in.
  return !!item.resumeCases?.some(o=>['login','manage','consumer','sms'].includes(o.mode));
}

export function progressState(item){
  const state=item?.state??item?.status;
  if(needsAction(item))return 'blocked';
  return state==='blocked'?'waiting':state;
}

export function jobStep(item){
  if(item.state==='blocked'&&!needsAction(item))return '等待执行条件';
  if(item.parallelItems?.length>1&&!item.pausing&&!item.stopping){
    const live=item.parallelItems.filter(i=>i.state==='running').length;
    return live?live+' 个终端正在运行':'正在核对本批派单';
  }
  return item.step;
}

export function dispatchSummary(job){
  const checked=job.receivedCount||0;
  const returned=job.parallelItems?.filter(row=>row.state==='returned').length||0;
  return ['已分发 '+job.dispatchCount+' 张派单',checked&&'已核对 '+checked+' 份回执',
    returned&&'本批 '+returned+' 个会话已返回，待核对'].filter(Boolean).join(' · ');
}

export function progressHint(job){
  if(job.pausing)return job.role==='worker'?'后续派单已暂停。当前会话正在收尾并释放资源，可以收起窗口。':'已停止后续派单。保存进度后可以继续，当前窗口可以收起。';
  if(job.stopping)return '正在停止本次运行。';
  if(job.dispatchPending||job.desktopWeb==='running')return '收到回执后，Pico 会自动核对并继续后续任务。可以收起这个窗口。';
  if(job.desktopWeb==='queued')return 'Pico 正在自动接续原桌面会话，无需重复打开或派单。';
  return 'Codex 会话按需求归组。Pico 会自动分发就绪的派单、核对回执并汇总进展。';
}
