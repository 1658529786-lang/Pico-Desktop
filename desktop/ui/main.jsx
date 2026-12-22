import {DeviceView,DeviceHelp,DeviceReview} from './devices.jsx';
import {actionItems,targetFor} from '../shared/attention.mjs';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Activity,ArrowRight,ArrowUpRight,BookOpen,Boxes,ChartNoAxesCombined,Check,CheckCircle2,ChevronDown,ChevronRight,CircleAlert,Command,Copy,Files,Folder,FolderOpen,GitFork,Grid2X2,Home,LayoutDashboard,Layers,Library,LibraryBig,ListChecks,MessagesSquare,Minus,MonitorSmartphone,PanelLeft,PanelsTopLeft,Pin,Plus,Power,RefreshCw,Search,Settings2,Square,SquareTerminal,X} from 'lucide-react';
import {api,win,cn,AppContext,useApp,fmtTime,ago,active,envNames,Dot,Spinner,Btn,AppLogo,AppVersion,Status,Modal,SearchBox,Empty,Note} from './core.jsx';
import {Overview} from './overview.jsx';
import {Welcome,Settings} from './settings.jsx';
import {Tasks,TaskDetail,JobDetail,Intake} from './tasks.jsx';
import {KnowledgeReview} from './knowledge.jsx';
import {System,Tools,ToolView,Cases,CaseView} from './project.jsx';
import {Agents,SessionDetail,Relay,Codex} from './agents.jsx';
import {Repos,BranchPicker,CommitDetail,Brief} from './repos.jsx';
import {Team,NoteEditor,Submission} from './team.jsx';
import {Mini} from './hud.jsx';
import {Guide} from './guide.jsx';
import {Conversations} from './conversations.jsx';
import './ui.css';
import './upstream.css';
import './mac.css';

const mini=location.hash==='#mini';
if(mini)document.documentElement.classList.add('mini-window');
const sections=[
  ['overview','运行概览',LayoutDashboard,Overview],['tasks','任务中心',ListChecks,Tasks],['system','设备与进程',MonitorSmartphone,System],
  ['agents','Pico HUD',Activity,Agents],['cases','用例库',LibraryBig,Cases],['tools','项目工具',Boxes,Tools],['git','代码仓库',GitFork,Repos],
  ['team','团队知识库',BookOpen,Team],['settings','偏好设置',Settings2,Settings]
];
const popups={conversations:Conversations,device:DeviceView,'device-help':DeviceHelp,task:TaskDetail,job:JobDetail,knowledge:KnowledgeReview,intake:Intake,case:CaseView,tool:ToolView,session:SessionDetail,codex:Codex,relay:Relay,
  note:NoteEditor,submission:Submission,branch:BranchPicker,commit:CommitDetail,brief:Brief,palette:Palette,confirm:Confirm,guide:Guide};
class Boundary extends React.Component {
  state={error:false};
  static getDerivedStateFromError(){return {error:true};}
  componentDidCatch(error){console.error(error.message);}
  render(){return this.state.error?<div className="failure"><AppLogo size={42}/><h2>未能显示此页面</h2><p>当前项目的文件已保留，可以重新加载工作台。</p><Btn primary onClick={()=>location.reload()}>重新加载</Btn></div>:this.props.children;}
}
function Controls(){
  const {state}=useApp();
  const [max,toggle]=useState(false);
  useEffect(()=>window.qa.on('max',toggle),[]);
  if(state.platform==='darwin')return null;
  return <div className="controls">{[['minimize','最小化',Minus],['maximize',max?'还原':'最大化',max?Copy:Square],['close','关闭',X]].map(([id,label,Icon])=><button key={id} className={id} onMouseEnter={id==='minimize'?()=>win('motion-warm'):undefined} onClick={()=>win(id)} title={label} aria-label={label}><Icon size={id==='maximize'?12:16} strokeWidth={1.6}/></button>)}</div>;
}
function TitleBar(){
  const {state:s,pref,act,notify,go}=useApp(),[busy,wait]=useState(false);
  const refresh=async()=>{
    wait(true);
    try{if(await act('refresh'))notify('已刷新任务、设备和会话');}finally{wait(false);}
  };
  return <div className="titlebar"><span className="row"><Dot kind={s.projectError?'amber':s.scanning?'blue':'mint'} pulse={s.scanning}/>
    {s.projectError?'部分数据不可用':s.scanning?'正在连接':<>自动刷新 <span className="last-time">{fmtTime(s.checkedAt)}</span></>}</span>
    <Btn small ghost icon={RefreshCw} title="刷新数据" aria-label="刷新数据" busy={busy} onClick={refresh}/>
    <span className="spacer"/>
    {s.updates?.available&&<button className="link accent update-badge" title="查看软件更新" onClick={()=>go('settings',{tab:'updates'})}><Dot/>{s.updates.state==='ready'?'更新到':'发现新版'} {s.updates.available}</button>}
    <Controls/></div>;
}
function Sidebar({page}){
  const {state:s,go,open,act}=useApp();
  const c=s.config;
  const count=s.tasks.filter(t=>t.status==='running').length+s.jobs.filter(j=>!j.daemon&&active(j)&&!s.tasks.some(t=>t.status==='running'&&t.id===j.taskId)).length;
  const item=([key,n,Icon])=><button key={key} className={cn('navitem',key===page&&'active')} aria-current={key===page?'page':undefined} onClick={()=>go(key)}>
    <Icon size={17} strokeWidth={1.75}/><span>{n}</span><span className="spacer"/>
    {key==='team'&&s.team?.enabled&&(s.team.error||s.team.conflicts?<Dot kind="amber"/>:s.team.changes>0?<span className="nav-count">{s.team.changes}</span>:null)}
    {key==='tasks'&&count>0&&<span className="nav-count">{count}</span>}{key==='agents'&&s.agent.online&&<Dot/>}</button>;
  return <aside className="sidebar">
    {s.platform==='darwin'&&<div className="mac-window-drag" aria-hidden="true"/>}
    <div className="brand"><AppLogo size={29}/><b>Pico</b><AppVersion/></div>
    <button className="finder" onClick={()=>open('palette')}><Search size={15}/><span className="grow">快速查找</span><kbd>{s.platform==='darwin'?'⌘ K':'Ctrl K'}</kbd></button>
    <nav><div className="section-label">工作台</div>{sections.slice(0,4).map(item)}
    <button className="navitem" onClick={()=>open('conversations')}><MessagesSquare size={17} strokeWidth={1.75}/>Codex 会话<span className="spacer"/>{s.jobs.some(j=>active(j)&&j.type==='codexTest')&&<Dot/>}</button>
    <div className="section-label">测试项目</div>{sections.slice(4,8).map(item)}</nav>
    <div className="spacer"/>
    {s.jobs.some(active)&&<button className="sidebar-activity" onClick={()=>go('tasks',{filter:'jobs'})}><Activity size={15}/>{s.jobs.filter(active).length} 项本地操作 <ChevronRight size={13}/></button>}
    <div className="sidebar-end">{item(sections.at(-1))}</div>
    <div className="workspace-row"><button title={c.workspace} onClick={()=>act('open',{kind:'workspace'})}><div className="workspace-icon"><Folder size={16}/></div><div className="grow">
      <b className="ellipsis">{c.workspace.split(/[\\/]/).at(-1)}</b><small className="ellipsis">{[envNames[c.environment],c.subject||'未指定主体'].join(' · ')}</small></div></button>
      <button title="切换测试工作区" aria-label="切换测试工作区" onClick={()=>go('settings',{tab:'workspace'})}><Settings2 size={14}/></button></div>
  </aside>;
}
function Advisory(){
  const {state,act,open,locate}=useApp();
  if(state.storageError)return <div className="early-check"><CircleAlert className="amber" size={17}/><span>{state.storageError}</span></div>;
  const actions=actionItems(state),first=actions[0];
  if(first)return <div className="early-check pending-action"><CircleAlert className="amber" size={17}/>
    <div className="grow"><b className="ellipsis" title={first.title}>{actions.length>1?actions.length+' 项需处理':'需处理'} · {first.title}</b>
      <div className="ellipsis">{first.label}</div></div>
    <Btn primary small onClick={()=>locate(targetFor(state,first))}>{first.button}</Btn></div>;
  const t=state.tasks.find(x=>x.id===state.advisory?.id);
  if(!t?.deviceCheck?.warnings.length)return null;
  return <div className="early-check"><CircleAlert className="amber" size={17}/><div className="grow"><b className="ellipsis" title={t.title}>运行条件提醒 · {t.title}</b><div className="ellipsis">{t.deviceCheck.warnings.map(r=>r.label+' · '+r.reason).join('，')}。可继续其他步骤。</div></div>
    <Btn small onClick={()=>open('task',{id:t.id,check:true})}>查看检查</Btn><Btn small ghost title="忽略本次提醒" icon={X} onClick={()=>act('advisory.dismiss')}/></div>;
}
function Palette(){
  const {state:s,open,go,dismiss}=useApp();
  const [q,set]=useState(''),[idx,change]=useState(0);
  const items=[['新建提测',Plus,()=>open('intake'),'操作'],['Codex 连接',SquareTerminal,()=>open('codex'),'操作'],['使用指南',BookOpen,()=>open('guide'),'帮助 · F1'],...sections.map(([k,label,Icon])=>[label,Icon,()=>go(k),'页面']),
    ...s.tasks.map(t=>[t.title,ListChecks,()=>open('task',{id:t.id}),t.id]),
    ...s.agent.sessions.map(a=>[a.name,MessagesSquare,()=>open('session',{session:a}),'会话 · '+a.source])]
    .filter(([label,,,d])=>(label+' '+d).toLowerCase().includes(q.trim().toLowerCase())).slice(0,40);
  const key=e=>{
    if(e.nativeEvent.isComposing)return;
    if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();change((idx+(e.key==='ArrowDown'?1:-1)+items.length)%Math.max(items.length,1));}
    if(e.key==='Enter'){e.preventDefault();items[idx]?.[2]();}
  };
  useEffect(()=>{document.querySelector('.palette button.selected')?.scrollIntoView({block:'nearest'});},[idx]);
  return <Modal title="快速查找" width={590}><div className="palette" onKeyDown={key}>
    <SearchBox autoFocus value={q} onChange={v=>{set(v);change(0);}} placeholder="搜索页面、任务、会话…"/>
    <div className="target-list">{items.length?items.map(([label,Icon,click,d],i)=><button key={i} className={cn('row',idx===i&&'selected')} onMouseMove={()=>change(i)} onClick={click}>
      <Icon size={15}/><span className="ellipsis grow">{label}</span><small className="ellipsis">{d}</small></button>):<Empty compact title="没有匹配的内容"/>}</div></div></Modal>;
}
function Confirm({run}) {
  const {dismiss}=useApp();
  return <Modal title="保留刚才的修改？" width={430} footer={<><Btn ghost onClick={run}>放弃修改</Btn><Btn primary onClick={dismiss}>继续编辑</Btn></>}>
    <p>偏好设置还没有保存。离开此页将放弃当前修改。</p></Modal>;
}
function Toast({toast,hide}){
  const ref=useRef();
  useLayoutEffect(()=>{
    const el=ref.current;
    if(el&&toast){el.showPopover();const timer=setTimeout(hide,toast.kind==='mint'?2600:5300);return()=>{clearTimeout(timer);if(el.isConnected)el.hidePopover();};}
  },[toast]);
  return toast?<div ref={ref} popover="manual" role="status" className={cn('toast',toast.kind)} onClick={hide}>
    {toast.kind==='mint'?<CheckCircle2 size={16}/>:<CircleAlert size={16}/>}<span>{toast.text}</span></div>:null;
}
function App(){
  const [state,update]=useState(null),[route,navigate]=useState({page:'overview',key:0}),[dialog,show]=useState(null),[toast,push]=useState(null),[error,fail]=useState('');
  const [incoming,receive]=useState(null),[overlay,front]=useState(null);
  const dirty=useRef(false),draft=useRef(null),seq=useRef(1),main=useRef(),openedFinder=useRef(0);
  const notify=(text,kind='mint')=>push({text,kind});
  const dismiss=()=>{front(null);show(null);};
  const open=(type,props={})=>{front(null);show({type,props,key:++seq.current});};
  const go=(page,extra={})=>{
    const change=()=>{dirty.current=false;dismiss();navigate({...extra,page,key:++seq.current});if(main.current)main.current.scrollTop=0;};
    if(dirty.current)return open('confirm',{run:change});
    change();
  };
  const act=async(name,data={})=>{try{return await api(name,data);}catch(e){if(e.message!=='已取消')notify(e.message,'coral');return null;}};
  const copy=async text=>!!(await act('copy',{text}));
  const pref=async change=>{const c=await act('preference',change);if(c)update(s=>({...s,config:c}));};
  const job=async data=>{const id=await act('job',data);if(id)open('job',{id});return id;};
  function locate(r){
    if(r.expired){
      notify('这条通知对应的任务已移出当前项目。请在任务中心查看最新进度。','amber');
      if(!dialog&&!dirty.current)go('tasks');
      return;
    }
    if(!r.id)return go(r.page||'overview',r);
    const type=r.job?'job':'task';
    const pending=state.jobs.filter(j=>j.review);
    const reviewing=r.job&&pending.some(j=>j.id===r.id);
    if(dialog?.type===type&&dialog.props?.id===r.id&&(!r.check||dialog.props.check)&&
      (reviewing||!pending.length)){front(null);return;}
    const props={id:r.id,check:r.check,behind:reviewing?[]:pending.map(j=>j.review.token)};
    // Keep a material draft or another editor mounted behind the task.
    if(dialog&&!['task','job'].includes(dialog.type)){
      front({type,props,key:++seq.current});
    }else{
      if(!dirty.current&&route.page!=='tasks')go('tasks');
      open(type,props);
    }
  }
  useEffect(()=>{
    const off=window.qa.on('state',update);
    const offIsland=mini?()=>{}:window.qa.on('island',()=>{
      const child=window.open(location.href.split('#')[0]+'#mini','pico-hud');
      if(!child)win('island-failed');
    });
    const offNav=window.qa.on('navigate',receive);
    if(!mini)win('island-ready');
    api('get').then(update).catch(e=>fail(e.message));
    return()=>{off();offNav();offIsland();};
  },[]);
  useEffect(()=>{
    if(!mini&&state)win('navigation-ready');
  },[!!state]);
  useEffect(()=>{
    if(!state||!incoming)return;
    const r=incoming;
    if(r.native&&r.page==='refresh'){void act('refresh');}
    else if((r.native||r.page==='intake')&&(dialog||overlay||state.jobs?.some(j=>j.review))){
      if(dialog?.type!==r.page)notify('请先处理当前窗口，已保留正在编辑的内容。','amber');
    }
    else if(['intake','palette','guide','conversations'].includes(r.page))open(r.page);
    else if(r.fromNotice)locate(r);
    else if(r.id)open(r.job?'job':'task',{id:r.id});
    else go(r.page||'overview',r);
    if(r.navId)win('navigated',r.navId);
    receive(null);
  },[incoming,!!state]);
  useEffect(()=>{
    if(mini||!state?.config||!state.finderCount||dialog||overlay||state.jobs?.some(j=>j.review))return;
    if(state.finderRevision===openedFinder.current)return;
    openedFinder.current=state.finderRevision;
    open('intake');
  },[state?.finderCount,state?.finderRevision,!!state?.config,dialog,overlay,state?.jobs?.some(j=>j.review)]);
  useLayoutEffect(()=>{
    document.documentElement.dataset.platform=state?.platform||'';
  },[state?.platform]);
  useEffect(()=>{
    if(mini)return;
    const hotkey=e=>{
      if(e.key==='F1'&&!document.querySelector('dialog[open]')){e.preventDefault();open('guide');return;}
      if(!state?.config)return;
      if((state.platform==='darwin'?e.metaKey:e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){e.preventDefault();open('palette');}
    };
    document.addEventListener('keydown',hotkey);return()=>document.removeEventListener('keydown',hotkey);
  },[!!state?.config,state?.platform]);
  useEffect(()=>{
    const system=window.matchMedia('(prefers-color-scheme: dark)');
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply=()=>{
      const appearance=state?.config?.appearance||'dark';
      document.documentElement.dataset.theme=appearance==='system'?(system.matches?'dark':'light'):appearance;
      document.documentElement.classList.toggle('motion-off',state?.config?.motion===false||reduce.matches);
      if(!mini)win('motion-reduced',reduce.matches);
    };apply();system.addEventListener('change',apply);reduce.addEventListener('change',apply);
    return()=>{system.removeEventListener('change',apply);reduce.removeEventListener('change',apply);};
  },[state?.config?.appearance,state?.config?.motion]);
  useEffect(()=>{draft.current=null;},[state?.config?.workspace]);
  useEffect(()=>{
    const entry=draft.current;
    if(!entry?.jobId||!state?.jobs?.some(j=>j.id===entry.jobId&&j.taskId))return;
    for(const f of entry.files||[])void act('prd.remove',{id:f.id});
    draft.current=null;
  },[state?.jobs]);
  if(!state)return mini?null:<div className="failure"><AppLogo size={42}/>{error?<><Note kind="coral">{error}</Note><Btn onClick={()=>location.reload()}>重新加载</Btn></>:<Spinner/>}</div>;
  const Page=sections.find(r=>r[0]===route.page)?.[3]||Overview,Popup=dialog&&popups[dialog.type];
  const requested=overlay||dialog;
  const reviews=state.jobs?.filter(j=>j.review)||[];
  const reviewing=reviews.find(j=>requested?.type==='job'&&j.id===requested.props.id)||
    reviews.find(j=>!requested?.props?.behind?.includes(j.review.token)),Front=overlay&&popups[overlay.type];
  const ctx={state,update,go,open,dismiss,act,copy,job,notify,pref,dirty,draft,locate};
  return <AppContext.Provider value={ctx}>{mini?<Mini/>:<>
    {!state.config?<div className="intro"><div className="intro-bar"><Controls/></div><Welcome/></div>:
    <div className="shell"><Sidebar page={route.page}/><div className="stage"><TitleBar/><Advisory/><main ref={main}>
      <Boundary key={route.key}><Page route={route}/></Boundary></main></div></div>}
    {Popup&&(state.config||dialog.type==='guide')&&!(reviewing&&dialog.type==='job')&&<Popup key={dialog.key} {...dialog.props}/>}
    {Front&&!reviewing&&<AppContext.Provider value={{...ctx,dismiss:()=>front(null),
      open:(type,props={})=>front({type,props,key:++seq.current})}}>
      <Front key={overlay.key} {...overlay.props}/>
    </AppContext.Provider>}
    {reviews.map(j=><DeviceReview key={j.review.token} job={j} visible={j===reviewing}/>)}
    <Toast toast={toast} hide={()=>push(null)}/>
  </>}</AppContext.Provider>;
}
createRoot(document.getElementById('root')).render(<Boundary><App/></Boundary>);
