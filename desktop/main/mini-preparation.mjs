// Prepare an approved simulator in isolation while the coordinator plans.
// A background attempt cannot replace a live worker's prompt, authorization
// dialog, project environment or Codex group. Join before using the simulator.
import {scrub} from './config.mjs';

export function prepareMiniInBackground({plan,options,prepareMini,ready,codex,authorizeIde}){
  const stop=new AbortController();
  const signal=AbortSignal.any([stop.signal,options.signal,options.preparationSignal].filter(Boolean));
  let foreground=false,release,settled=false;
  let stopMeter;
  const resumeMeter=()=>{if(!stopMeter)stopMeter=options.startTiming?.('mini');};
  const pauseMeter=()=>{stopMeter?.();stopMeter=undefined;};
  const gate=new Promise(resolve=>{release=resolve;});
  const cancel=()=>release();
  signal.addEventListener('abort',cancel,{once:true});
  async function interactive(){
    signal.throwIfAborted();
    if(!foreground)pauseMeter();
    await gate;
    resumeMeter();
    signal.throwIfAborted();
    options.checkpoint?.();
  }
  const progress=patch=>{
    if(signal.aborted)return;
    if(foreground)options.progress(patch);
    else if(patch.miniCheck)options.progress({miniCheck:patch.miniCheck});
    else if(patch.step)options.progress({miniNote:[patch.step,patch.note].filter(Boolean).join(' · ')});
  };
  const isolated={...options,signal,progress,env:{...options.env},
    checkpoint:()=>{signal.throwIfAborted();if(foreground)options.checkpoint?.();}};
  delete isolated.miniIssue;
  const task=(async()=>{
    try{
      signal.throwIfAborted();
      resumeMeter();
      const note=await prepareMini({plan,options:isolated,
        ready:async()=>{await interactive();await ready();},
        codex:async request=>{await interactive();return codex(request);},
        authorizeIde:async details=>{
          await interactive();
          pauseMeter();
          try{return await options.measure('confirmation',()=>authorizeIde?.(details,signal));}
          finally{resumeMeter();}
        }});
      return {note,issue:isolated.miniIssue};
    }catch(error){
      if(signal.aborted)return;
      const note='微信小程序环境暂未准备好。'+scrub(error.message||'请复核工程',options.config).slice(0,220);
      return {note,issue:{code:'CHECK',detail:note}};
    }finally{
      signal.removeEventListener('abort',cancel);
      settled=true;pauseMeter();
    }
  })();
  let joined;
  return {
    get settled(){return settled;},
    get joined(){return !!joined;},
    wait(){
      return joined??=(async()=>{
        foreground=true;
        if(!settled)progress({phase:'devices',step:'正在准备小程序派单',note:'核对本轮工程、登录及连接'});
        release();
        const result=await task;
        options.checkpoint?.();signal.throwIfAborted();
        if(result.issue)options.miniIssue=result.issue;
        else{
          delete options.miniIssue;
          for(const [name,value] of Object.entries(isolated.env)){
            if(/^(PICO_MINI_|MINIAPP_|QA_WECHAT_DEVTOOLS_DIR$)/.test(name))options.env[name]=value;
          }
          options.miniPermissionVerified=isolated.miniPermissionVerified;
        }
        options.miniNote=result.note||'小程序运行环境待复核';
        progress({miniNote:options.miniNote});
        return options.miniNote;
      })();
    },
    async cancel(){stop.abort();await task;}
  };
}
