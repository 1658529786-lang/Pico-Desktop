import {createHash} from 'node:crypto';
import {actionItems,targetFor} from '../shared/attention.mjs';
import {islandNotices} from './island.mjs';

const clean=text=>String(text||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim();
const xml=s=>clean(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const tagPattern=/^(?:pico-update|pico-quota|p[cta][0-9a-f]{14})$/;
const hash=(scope,key)=>createHash('sha256').update(JSON.stringify([scope,key])).digest('hex').slice(0,14);
export function noticeTag(state,target){
  const kind=target.kind==='check'?'c':target.taskId?'t':'a';
  return 'p'+kind+hash(state.config?.workspace||'',target.taskId||target.jobId);
}
export function toastOptions({title,body,icon,id,button}){
  const options={title,body,icon,id,silent:true};
  if(process.platform!=='win32'||!tagPattern.test(id))return options;
  // Embed only an opaque tag. Windows can reactivate a toast after the
  // original window, its Notification object, or the entire process is gone.
  const args='type=click&amp;tag='+id;
  options.toastXml='<toast launch="'+args+'"><visual><binding template="ToastGeneric"><text>'+xml(title)+
    '</text><text>'+xml(body)+'</text></binding></visual>'+
    (button?'<actions><action activationType="foreground" content="'+xml(button)+'" arguments="type=action&amp;action=0&amp;tag='+id+'"/></actions>':'')+
    '<audio silent="true"/></toast>';
  return options;
}
export function activatedTag(details){
  if(!details||!['click','action'].includes(details.type)||typeof details.arguments!=='string'||details.arguments.length>160)return;
  const args=new URLSearchParams(details.arguments),tags=args.getAll('tag');
  if(tags.length===1&&tagPattern.test(tags[0]))return tags[0];
}
export function noticeRoute(state,tag){
  if(tag==='pico-update')return {page:'settings',tab:'updates'};
  if(tag==='pico-quota')return {page:'agents',tab:'quota'};
  if(!tagPattern.test(tag))return;
  const jobs=state.jobs||[],tasks=state.tasks||[];
  const target={kind:tag[1]==='c'?'check':'task'};
  if(tag[1]==='a'){
    target.jobId=jobs.find(j=>noticeTag(state,{jobId:j.id})===tag)?.id;
  }else{
    const ids=new Set([...tasks.map(t=>t.id),...jobs.map(j=>j.taskId).filter(Boolean)]);
    target.taskId=[...ids].find(taskId=>noticeTag(state,{...target,taskId})===tag);
  }
  return {...targetFor(state,target),fromNotice:true};
}
export function notificationCenter({Notification,icon,open,flash=()=>{},clock=Date.now}){
  const posted=new Map(),seen=new Set();
  let last,previous,workspace;
  const activate=tag=>{
    if(!tagPattern.test(tag)||last?.tag===tag&&clock()-last.at<800)return;
    last={tag,at:clock()};
    posted.delete(tag);
    open(tag);
  };
  const connect=()=>{
    try{
      Notification.handleActivation?.(details=>{
        const tag=activatedTag(details);
        if(tag)activate(tag);
      });
    }catch{/* The individual click handler also supports older clients. */}
  };
  const send=({title,body,button},tag)=>{
    try{
      if(!Notification.isSupported()){flash();return;}
      const current=new Notification(toastOptions({title,body,button,id:tag,icon}));
      const retire=()=>{if(posted.get(tag)===current)posted.delete(tag);};
      current.once('click',()=>activate(tag));
      current.once('action',()=>activate(tag));
      current.once('failed',retire);
      current.once('close',(_event,reason)=>{if(reason!=='timedOut')retire();});
      const old=posted.get(tag);
      posted.set(tag,current);
      if(posted.size>64)posted.delete(posted.keys().next().value);
      old?.close?.();
      current.show();
    }catch{/* A native toast must never stop job state delivery. */}
  };
  const update=(state,island,focused,hidden)=>{
    if(workspace!==state.config?.workspace){workspace=state.config?.workspace;seen.clear();previous=undefined;}
    const h=island.config.hud,actions=actionItems(state);
    const first=(key)=>{
      if(seen.has(key))return false;
      seen.add(key);if(seen.size>512)seen.delete(seen.keys().next().value);
      return true;
    };
    for(const action of actions){
      const job=action.jobId&&state.jobs.find(j=>j.id===action.jobId);
      const stamp=job?.review?.token||action.jobId||action.taskId;
      if(!first(action.kind+':'+stamp)||!h.needsInput||focused)continue;
      const detail=action.kind==='review'?'点击核对设备、部署和订单范围。':action.kind==='install'?
        '点击查看微信开发者工具的安装选项。':'点击查看处理步骤，完成后从原任务继续。';
      const name=h.privateTitles?'':clean(action.title).slice(0,42);
      send({title:'Pico · '+(action.kind==='action'?'需处理':action.label),
        body:[name,action.kind==='action'&&!h.privateTitles?clean(action.label).slice(0,55):'',detail].filter(Boolean).join(' · '),
        button:action.button},noticeTag(state,action));
    }
    const advice=state.advisory;
    if(advice&&first('check:'+advice.key)&&hidden&&!actions.some(a=>a.taskId===advice.id)){
      send({title:'Pico · 运行条件提醒',body:'设备或工具尚未就绪，其他用例可以继续。',button:'查看检查'},
        noticeTag(state,{taskId:advice.id,kind:'check'}));
    }
    // A just-finished project can immediately fall below the five visible
    // rows. Track its status separately from the HUD's presentation limit.
    const projects=new Map((state.tasks||[]).map(({id,status,title})=>[id,{id,status,title}]));
    for(const item of island.projects||[])projects.set(item.id,item);
    const current={config:island.config,projects:[...projects.values()],quota:island.quota};
    const alerts=islandNotices(previous,current);
    previous={projects:current.projects.map(({id,status})=>({id,status})),quota:island.quota};
    if(!focused)for(const alert of alerts){
      const route=alert.route;
      if(route.tab==='quota')send({...alert,button:'查看额度'},'pico-quota');
      else if(!actions.some(a=>a.jobId===route.id||a.taskId===route.id)){
        send({...alert,button:'查看结果'},noticeTag(state,route.job?{jobId:route.id}:{taskId:route.id}));
      }
    }
  };
  return {connect,update,activate};
}
