import React,{useState,useEffect,useMemo,useRef} from 'react';
import {Activity,AlarmClock,ArrowDownRight,ArrowLeftRight,ArrowRight,ArrowUpRight,CheckCircle2,ChevronRight,CircleAlert,CircleCheck,Clock3,Command,Copy,Cpu,FilePlus2,FolderOpen,Layers3,ListChecks,MonitorSmartphone,PanelRight,PauseCircle,Phone,Pin,PinOff,Play,Plus,Radio,RefreshCw,ScanLine,Smartphone,Sparkles,SquareTerminal,Timer,Unplug,Waypoints,Zap} from 'lucide-react';
import {api,win,cn,useApp,format,short,percent,fmtTime,ago,elapsed,envNames,active,activeTask,channel,labelStatus,tone,Dot,Status,Spinner,Btn,Card,CardTitle,Page,Empty,Note,Tabs,Bar,Ring,Provider,useRequest,AppLogo} from './core.jsx';

export function TaskAvatar({task,size=34}){
  const ch=task.channels?.[0];
  const Icon=task.kind==='提测服务'?Layers3:ch==='app'||ch==='ios'||ch==='android'?Smartphone:task.kind==='聊天提测'?ListChecks:ch==='web'?PanelRight:ch==='h5'?Waypoints:SquareTerminal;
  return <div className={cn('avatar',tone(task.status))} style={{width:size,height:size}}><Icon size={Math.round(size*.51)} strokeWidth={1.8}/></div>;
}
export function Scope({task,full=false}){
  return <span className="scope">{[task.subject,envNames[task.environment],...task.channels.slice(0,full?4:2).map(channel)].filter(Boolean).join(' · ')||task.kind}</span>;
}
export function ContinueCase({task,option,small=false}){
  const {job,open}=useApp();
  const [pending,setPending]=useState(false);
  const resume=async()=>{
    if(!option)return open('task',{id:task.id});
    if(pending)return;
    setPending(true);
    try{await job({type:'resumeCase',taskId:task.id,runId:option.runId});}
    finally{setPending(false);}
  };
  return <Btn small={small} primary icon={Play} busy={pending} onClick={resume}
    title={option?'仅重新核验「'+option.name+'」，保留原任务和历史结果':'选择要继续的用例'}>继续任务</Btn>;
}
export function TaskRows({items,compact=false}){
  const {open,state}=useApp();
  return <div className={cn('tasklist',compact&&'short')}>{items.map(t=>{
    const p=percent(t);
    const options=t.resumeCases||[],showResume=!compact&&options.length>0;
    const row=<button key={t.id} className="task-row" onClick={()=>t.runningCase?open('job',{id:t.runningCase}):open('task',{id:t.id})}>
      <TaskAvatar task={t}/><div className="grow"><strong title={t.title} className="ellipsis">{t.id===state.config.pinnedTask&&<Pin className="mint" size={12}/>} {t.title}</strong>
      <div className="sub ellipsis"><Scope task={t}/>{!compact&&<> · {options.some(o=>o.mode!=='retry')?<span className="amber">等待手动登录</span>:t.kind}</>}</div></div>
      {!compact&&<div className="row-progress"><Bar value={p} color={tone(t.status)} indeterminate={p===null&&active(t)}/><small>{p===null?'—':t.done+' / '+t.total}</small></div>}
      <Status value={t.status}/><time title={fmtTime(t.at,true)}>{ago(t.at)}</time>{!showResume&&<ChevronRight className="end-chevron" size={15}/>}</button>;
    return showResume?<div key={t.id} className="job-item">{row}<div className="task-actions">
      <ContinueCase small task={t} option={options.length===1?options[0]:null}/></div></div>:row;
  })}</div>;
}
export function StatChart({data,range='24h',height=86}) {
  const [index,hover]=useState(-1);
  const bars=useMemo(()=>{
    const src=data?.buckets||[];
    const n=range==='24h'?24:range==='7d'?28:30;
    if(!src.length)return [];
    const amount=range==='7d'?6:1;
    const chunks=[];
    for(let i=src.length;i>0&&chunks.length<n;i-=amount){
      const slice=src.slice(Math.max(0,i-amount),i);
      chunks.unshift({at:slice[0].at,value:slice.reduce((a,b)=>a+(b.value||0),0)});
    }
    if(src.length>n*amount)chunks[0].value+=src.slice(0,src.length-n*amount).reduce((a,b)=>a+(b.value||0),0);
    return chunks;
  },[data,range]);
  const high=Math.max(1,...bars.map(x=>x.value));
  const current=bars[index];
  if(!bars.length)return <div className="chart-loader" style={{height}}><Activity size={20}/><span>暂无用量记录</span></div>;
  return <div className="chart" onMouseLeave={()=>hover(-1)}><div className="chart-bars" style={{height}}>{bars.map((r,i)=>
    <div key={i} className={cn('chart-col',index===i&&'highlight')} onMouseEnter={()=>hover(i)}>
      <i className={cn(!r.value&&'zero')} style={{height:Math.max(2,r.value/high*99)+'%'}}/></div>)}
    {current&&<div className="chart-pop" style={{left:Math.max(22,Math.min(78,(index+.5)/bars.length*100))+'%'}}>{fmtTime(current.at,range!=='24h')} · {format(current.value)} tokens</div>}
  </div><div className="chart-axis">{[0,.33,.66,1].map((step,i)=>{
    const d=new Date(bars[Math.round((bars.length-1)*step)].at);return <span key={i}>{i===3?'现在':range==='24h'?String(d.getHours()).padStart(2,'0')+':00':(d.getMonth()+1)+'/'+d.getDate()}</span>;})}</div></div>;
}
export function useStats(range,provider='') {
  const {state}=useApp();
  const connected=state.config?.agentHud&&state.agent?.online;
  const period=Math.floor((state.checkedAt||Date.now())/60000);
  return useRequest(()=>api('agent.stats',{range,provider}),[range,provider,period,connected],{disabled:!connected,keep:true});
}
export function ProviderSummary({limit=6}){
  const {state:{agent}}=useApp();
  const quotas=agent.quotas||[],credits=agent.billing||[];
  const s=agent.sessions||[];
  const rows=agent.providers.filter(p=>p.enabled||p.detected||p.sessions);
  return <div className="provider-summary">{rows.slice(0,limit).map(p=>{
    const q=quotas.find(x=>x.vendor===p.id),b=credits.find(x=>x.vendor===p.id);
    const act=s.filter(x=>x.source===p.id&&x.state==='running').length;
    const display=p.id==='codex'?'Codex':p.id==='claude'?'Claude Code':p.name;
    return <div className="provider-line" key={p.id}><Provider id={p.id} size={18}/><strong className="ellipsis">{display}</strong><div className="spacer"/>
      {q&&q.used!=null?<><span className="sub">{q.label==='Weekly'?'周用量':q.label}</span><Bar value={Math.min(100,q.used)} color={q.used>=85?'amber':'mint'}/><b className={q.used>=85?'amber':'mint'}>{format(q.used)}%</b></>:
      b&&b.amount!=null?<><span className="sub">可用积分</span><b>{format(b.amount)}</b></>:<span className={cn('sub',act&&'mint')}>{act?act+' 个活跃':p.sessions?p.sessions+' 个会话':'暂无用量'}</span>}
    </div>;
  })}</div>;
}
function OverviewStats(){
  const {state:s,go,open}=useApp();
  const rows=s.tasks,online=s.devices.filter(d=>d.online).length;
  const work=rows.filter(t=>t.status==='running').length+s.jobs.filter(j=>active(j)&&!j.daemon&&!rows.find(t=>t.id===j.taskId&&t.status==='running')).length;
  const waiting=rows.filter(t=>['queued','waiting','stale'].includes(t.status)).length;
  const agents=s.agent.sessions.filter(a=>a.state==='running').length;
  return <Card className="metrics">{[
    [ListChecks,'执行中',work,'mint',()=>go('tasks',{filter:'live'})],
    [Clock3,'排队与等待',waiting,'amber',()=>go('tasks',{filter:'waiting'})],
    [Smartphone,'在线设备',s.deviceTime?online:null,'blue',()=>go('system')],
    [Cpu,'相关进程',s.processTime?s.processes.length:null,'violet',()=>go('system',{tab:'process'})]
  ].map(([Icon,title,n,color,click],i)=><button key={title} className="metric" onClick={click}>
    <div className={cn('metric-icon',color)}><Icon size={20} strokeWidth={1.7}/></div>
    <div className="flexcol"><span>{title}</span><strong>{n===null?'—':n}</strong></div>
    <ChevronRight size={15} className="metric-arrow"/></button>)}</Card>;
}
function FocusTask(){
  const {state:s,open,go,pref}=useApp();
  const t=activeTask(s),pct=percent(t),color=tone(t?.status);
  if(!t)return <Card className="focus onboard">
    <div className="welcome-art" aria-hidden="true"><div className="orbit orbit-a"></div><div className="orbit orbit-b"></div><div className="orbit orbit-c"></div><AppLogo size={53}/><div className="float float-a"><Smartphone size={17}/></div><div className="float float-b"><ListChecks size={19}/></div><div className="float float-c"><SquareTerminal size={15}/></div></div>
    <div className="card-title"><span className="mint"><Radio size={16}/></span><h3>任务进度</h3></div>
    <h2>{s.scanning?'正在读取工作区…':'准备好第一次提测了'}</h2><p>粘贴需求或导入附件，点击运行即可开始。</p>
    <div className="actions"><Btn small onClick={()=>go('cases')} icon={ListChecks}>浏览用例</Btn><button className="link" onClick={()=>open('codex',{})}>配置 Codex <ArrowRight size={14}/></button></div>
  </Card>;
  const pinned=t.id===s.config.pinnedTask;
  const count=t.total?t.done+' / '+t.total+' '+t.unit:'尚无可计算的进度';
  return <Card className="focus">
    <div className="card-title"><Dot kind={color} pulse={active(t)}/><h3>{pinned?'固定任务':active(t)?'当前任务':'最近任务'}</h3><span className="spacer"/>
    <Btn small ghost icon={pinned?PinOff:Pin} title={pinned?'取消固定':'固定到桌面进度'} onClick={()=>pref({pinnedTask:pinned?'':t.id})}/></div>
    <button className="focus-body" onClick={()=>open('task',{id:t.id})}>
      <div className="grow"><h2 className="ellipsis" title={t.title}>{t.title}</h2>
      <div className="row"><Status value={t.status}/><Scope task={t} full/></div>
      <div className="focus-step"><span className="ellipsis" title={t.step}>{t.step}</span></div></div>
      <Ring value={pct} color={color} size={83} stroke={6} busy={pct==null&&active(t)}><b>{pct===null?'—':pct}<small>{pct===null?'':'%'}</small></b></Ring>
    </button><div className="focus-foot"><span>{count}</span>{t.receipts>0&&<span> · {t.receipts} 份回执</span>}<span className="spacer"/>
      <button className="link accent" onClick={()=>open('task',{id:t.id})}>查看详情 <ArrowUpRight size={14}/></button></div>
  </Card>;
}
export function Overview(){
  const {state:s,go,open,act}=useApp(),[range,setRange]=useState('24h');
  const stats=useStats(range);
  const sessions=[...s.agent.sessions].sort((a,b)=>Number(b.state==='running')-Number(a.state==='running')).slice(0,4);
  const recent=[...s.tasks].sort((a,b)=>b.at-a.at).slice(0,5);
  return <Page title="运行概览" className="overview" extra={<>
    <Btn icon={SquareTerminal} onClick={()=>open('codex',{})}>Codex 连接</Btn><Btn icon={Plus} primary onClick={()=>open('intake')}>新建提测</Btn></>}>
    {s.projectError&&<Note kind="amber">{s.projectError}</Note>}
    {(s.link?.stale||s.link?.error)&&<Note kind="amber"><div>{s.link.error||'Codex 接入仍指向旧位置。请更新路径，重新载入当前项目。'} <button className="link" onClick={()=>open('codex',{})}>连接管理 <ArrowUpRight size={13}/></button></div></Note>}
    {s.migration?.missing?.length>0&&<Note kind="amber"><div>请核对本机的{s.migration.missing.join('、')}。 <button className="link" onClick={()=>go('settings')}>偏好设置 <ArrowUpRight size={13}/></button></div></Note>}
    <OverviewStats/>
    <div className="overview-grid">
      <div className="col">
        <FocusTask/>
        <Card className="recent-card"><CardTitle more="查看全部" onMore={()=>go('tasks')}>最近任务</CardTitle>
          {recent.length?<TaskRows items={recent} compact/>:<Empty icon={Layers3} title="暂无任务记录" desc="已有项目可以在设置中切换工作目录。"><Btn small icon={FolderOpen} onClick={()=>go('settings',{tab:'workspace'})}>选择已有项目</Btn></Empty>}
        </Card>
      </div>
      <div className="col">
        {s.agent.online?<Card className="usage-card">
          <CardTitle extra={<Tabs className="tiny" options={[['24h','24h'],['7d','7d'],['30d','30d']]} value={range} onChange={setRange}/>}>Token 用量</CardTitle>
          <div className="amount"><b title={format(stats.data?.total)}>{short(stats.data?.total)}</b><span>tokens</span><span className="spacer"/>{stats.busy?<Spinner size={12}/>:<button className="link" onClick={()=>go('agents',{tab:'stats'})}>统计 <ArrowUpRight size={14}/></button>}</div>
          {stats.error?<Note kind="amber">{stats.error}</Note>:<StatChart data={stats.data} range={range} height={67}/>}
          <ProviderSummary limit={4}/>
        </Card>:<Card><CardTitle>Pico HUD</CardTitle><Empty title={s.config.agentHud?(s.agent.connecting?'正在连接 Pico HUD':'Pico HUD 未连接'):'Pico HUD 未启用'} icon={Activity} desc={s.agent.message||'连接后可查看额度、会话和 Token 趋势。'}>
          <Btn small busy={!!s.agent.connecting} icon={ArrowUpRight} onClick={()=>s.config.agentHud?act('agent.reconnect'):go('settings',{tab:'agent'})}>{s.config.agentHud?(s.agent.connecting?'连接中…':'重新连接'):'打开设置'}</Btn></Empty></Card>}
        <Card className="sessions-card"><CardTitle more="会话中心" onMore={()=>go('agents')}>近期会话</CardTitle>
          {sessions.length?<div className="session-rows">{sessions.map(row=><button key={row.id} onClick={()=>open('session',{session:row})}>
            <Provider id={row.source} size={16}/><span className="ellipsis grow" title={row.name}>{row.name}</span>{row.state==='running'&&<Dot/>}<span>{short(row.tokens)}</span></button>)}</div>:
          <Empty compact icon={SquareTerminal} title="没有可展示的会话" desc="连接 Agent 并发起对话后，这里会自动更新。"/>}
        </Card>
      </div>
    </div>
  </Page>;
}

export function Mini(){
  const {state:s}=useApp(),[expanded,expand]=useState(false),[bottom,flip]=useState(false);
  const timer=useRef(),drag=useRef(null);
  useEffect(()=>winOn('wide',v=>{expand(v.wide);flip(v.bottom);}),[]);
  const t=activeTask(s),work=s.jobs.find(j=>active(j)&&!j.daemon);
  const current=work&&(!t||(!active(t)&&!s.config?.pinnedTask))?work:t;
  const p=percent(current),color=tone(current?.status||current?.state||'running');
  const n=s.devices.filter(d=>d.online).length,activeCount=s.tasks.filter(x=>x.status==='running').length;
  const stat=s.agent.quotas?.find(x=>x.vendor==='codex');
  const small=s.config?.compact==='small';
  const show=(page='overview',id)=>win('show',{page,id});
  const enter=()=>{clearTimeout(timer.current);if(!drag.current&&!expanded)timer.current=setTimeout(()=>win('expand',true),240);};
  const leave=()=>{clearTimeout(timer.current);if(!drag.current)timer.current=setTimeout(()=>win('expand',false),330);};
  const clear=()=>{if(drag.current){win('drag','end');drag.current=null;}};
  return <div className={cn('mini-root',expanded&&'expanded',bottom&&'bottom',small&&'reduced')} onMouseEnter={enter} onMouseLeave={leave}>
    <div className="mini-pill" onPointerDown={e=>{
       if(e.button!==0)return; clearTimeout(timer.current);e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.screenX,y:e.screenY,moved:false};win('drag','start');
    }} onPointerMove={e=>{
       if(!drag.current)return;
       if(Math.abs(e.screenX-drag.current.x)+Math.abs(e.screenY-drag.current.y)>4)drag.current.moved=true;
       if(drag.current.moved)win('drag','move');
    }} onPointerUp={()=>{if(!drag.current)return;const moved=drag.current.moved;clear();if(!moved)show();}} onPointerCancel={clear} onContextMenu={e=>{e.preventDefault();show('settings');}}>
      <AppLogo size={small?21:24}/><span className={cn('row',color)}><Ring size={small?20:24} value={p} color={color} busy={p===null&&active(current)} stroke={2.5}><ListChecks size={12}/></Ring>{p==null?(current?'待定':'空闲'):p+'%'}</span>
      <i/><span className="blue"><Smartphone size={16}/>{s.deviceTime?n:'—'}</span>
      <span className="violet"><Cpu size={16}/>{s.processTime?s.processes.length:'—'}</span>
      {!small&&<><i/><span><Provider id="codex" size={17}/>{stat?.used!=null?format(stat.used)+'%':'—'}</span></>}
    </div>
    {expanded&&<div className="mini-panel">
      <div className="row"><b>测试任务</b><span className="spacer"/><span className="mint">{activeCount} 执行中</span></div>
      <button className="mini-focus" onClick={()=>current&&current===work?win('show',{page:'tasks',job:true,id:work.id}):t?show('tasks',t.id):show('intake')}>
        <b className="ellipsis">{current?.title||current?.label||'新建提测'}</b><div className="row"><span className="ellipsis grow">{current?.step||current?.note||'暂无可显示的执行进度'}</span><span>{current?.total?current.done+' / '+current.total:''}</span></div>
        <Bar color={color} value={p} indeterminate={p==null&&active(current)}/></button>
      <div className="mini-stats"><button onClick={()=>show('system')}><Smartphone size={16} className="blue"/>{n} 台在线</button><button onClick={()=>show('system')}><Cpu size={16} className="violet"/>{s.processes.length} 个进程</button></div>
      <div className="row"><b>Pico HUD</b><span className="spacer"/><span className="sub">{s.agent.online?s.agent.sessions.filter(x=>x.state==='running').length+' 活跃':'未连接'}</span></div>
      {s.agent.online?<ProviderSummary limit={3}/>:<p>从工作台连接 Pico HUD。</p>}
      <div className="mini-foot"><button onClick={()=>win('hide')}>隐藏悬浮窗</button><div className="spacer"/><button onClick={()=>show()}>打开工作台 <ArrowUpRight size={13}/></button></div>
    </div>}
  </div>;
}
function winOn(name,fn){return window.qa.on(name,fn);}
