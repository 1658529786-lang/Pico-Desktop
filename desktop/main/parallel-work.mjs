// The project queue has already checked the current resource holders. Bind
// each visible chat in order, then let the disjoint sessions run together.
// A failed session must not abandon another session's in-flight receipt.
const labels={android:'Android',ios:'iPhone',web:'浏览器',mini:'微信开发者工具'};
export async function executeBatch(items,{start,progress,signal,checkpoint,pausing}){
  const state=items.map(({key,terminal})=>({dispatchId:key.dispatchId,attempt:key.attempt,
    label:labels[terminal]||'执行会话',step:'等待启动',state:'pending'}));
  const emit=(i,patch)=>{
    const item=state[i];
    if(patch.threadId)item.threadId=patch.threadId;
    if(patch.step)item.step=patch.step;
    if(patch.state)item.state=patch.state;
    if(patch.actions)item.actions=patch.actions;
    const live=state.filter(row=>row.state==='running').length;
    const done=state.filter(row=>row.state==='returned').length;
    progress({role:'worker',dispatchPending:live>0,threadId:state.find(row=>row.state==='running'&&row.threadId)?.threadId||null,
      parallelItems:state.map(r=>({...r})),desktopWeb:null,
      step:live?live+' 个终端正在运行':'核对并行派单',
      note:done?'其余会话结束后，Pico 会按原派单和轮次核对回执，自动继续后续任务。':'Pico 正在分端执行，回执核对完成后主会话会自动继续。'});
  };
  let tail=Promise.resolve();
  const jobs=items.map((item,i)=>{
    const before=tail;
    let bound;
    tail=new Promise(resolve=>{bound=resolve;});
    return (async()=>{
      await before;
      try{
        signal.throwIfAborted();
        if(pausing?.()){
          emit(i,{state:'waiting',step:'暂停前未启动'});
          return {deferred:true};
        }
        checkpoint?.();
        emit(i,{state:'running',step:'启动会话'});
        const value=await start(item,p=>{
          if(p.threadId)bound();
          emit(i,p);
        });
        emit(i,{state:'returned',step:'已返回，待核对'});
        return {key:item.key,worker:value};
      }catch(e){
        emit(i,{state:'waiting',step:signal.aborted?'已停止':'等待接续'});
        throw e;
      }finally{bound();}
    })();
  });
  const results=await Promise.allSettled(jobs);
  progress({parallelItems:null,dispatchPending:false,threadId:null,desktopWeb:null});
  signal.throwIfAborted();
  return results;
}
