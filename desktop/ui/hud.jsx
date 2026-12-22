import React,{useEffect,useRef,useState} from 'react';
import {Activity,ArrowUpRight,Bell,ChevronDown,ChevronUp,Cpu,EyeOff,Settings2,Smartphone} from 'lucide-react';
import {win,Provider,cn,useApp,ago,percent,labelStatus,active,Bar,Card,Tabs,Toggle,Btn} from './core.jsx';
import {IslandMark} from './island-mark.jsx';
import {hudOptions,quotaText} from '../shared/hud-options.mjs';
import {progressState} from './task-progress.mjs';
import './hud.css';

function Pulse({on}) {
  return <span aria-hidden="true" className={cn('island-wave',on&&'on')}>{[5,11,17,10,6].map((n,i)=><i key={i} style={{height:n,animationDelay:(i*.14)+'s'}}/>)}</span>;
}
function Capsule({state:s,wide=false,preview=false}){
  const {task:t,config:c,devicesOnline:n,pending,activeCount:count,quota:q}=s;
  const h=c.hud,p=percent(t),small=c.compact==='small'&&!wide;
  const busy=active(t)||count>0,showDevices=h.showDevices&&(wide||!small||!t);
  const progressCount=s.activeProjectCount??s.projects?.filter(item=>active(item)).length??0;
  const title=pending?'等你确认':s.sleeping?(t?'暂无执行中任务':'暂无任务'):progressCount>1?progressCount+' 项执行中':t?labelStatus(progressState(t)):count?count+' 个会话':'Pico HUD';
  const alt=!showDevices&&h.showQuota&&q&&!small;
  return <div className={cn('island-cap',small&&'slim')}>
    <IslandMark size={small?22:25} motion={c.motion} sleeping={s.sleeping}/>
    <span className={cn('island-live',pending&&'waiting')}>{pending?<Bell size={14}/>:!s.sleeping&&<Pulse on={busy}/>}<b>{title}</b></span>
    {p!=null&&progressCount<2&&!s.sleeping&&<strong className="island-number">{p}%</strong>}
    <span className="spacer"/>
    {showDevices?<span className="island-device"><Smartphone size={14}/>{n??'–'}</span>:
      alt?<span className="island-device">{quotaText(q.used,h.quotaMode)}</span>:
      !small&&count>0?<span className="island-device"><Activity size={14}/>{count}</span>:null}
    {preview&&<ChevronDown size={14}/>}
  </div>;
}
export function Mini(){
  const {state:s}=useApp(),[wide,setWide]=useState(false),[bottom,setBottom]=useState(false);
  const timer=useRef(),drag=useRef(),holdHover=useRef(false);
  const {config:c,quota:q}=s,h=c.hud,projects=s.projects||[];
  const show=(page,options={})=>win('show',{page,...options});
  const settings=()=>show('agents',{tab:'display'});
  useEffect(()=>{
    const off=window.qa.on('wide',v=>{clearTimeout(timer.current);setWide(v.wide);setBottom(v.bottom);});
    return ()=>{off();clearTimeout(timer.current);};
  },[]);
  const enter=e=>{
    clearTimeout(timer.current);
    if(e.target.closest?.('.island-toggle'))return;
    if(h.expand==='hover'&&!drag.current&&!holdHover.current&&!wide&&!(e.buttons&1))
      timer.current=setTimeout(()=>win('expand',true),230);
  };
  const leave=()=>{
    clearTimeout(timer.current);
    if(drag.current)return;
    holdHover.current=false;
    if(h.expand==='hover'&&wide)timer.current=setTimeout(()=>win('expand',false),340);
  };
  const moved=(d,e)=>Math.abs(e.screenX-d.x)+Math.abs(e.screenY-d.y)>4;
  const end=e=>{
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const released=e.type==='pointerup',didMove=d.moved||released&&moved(d,e);
    clearTimeout(timer.current);
    drag.current=null;
    // Capture release can generate a fresh enter while the pointer is still
    // on the island. Only a new hover after leaving should open it.
    holdHover.current=didMove;
    win('drag',released&&didMove?'end':'cancel');
    if(released&&!didMove)win('activate');
  };
  return <div className={cn('island',wide&&'opened',bottom&&'bottom')} onMouseEnter={enter} onMouseLeave={leave}>
    <div className={cn('island-header',c.compact==='small'&&!wide&&'slim')}>
    <button className="island-trigger" aria-label="Pico HUD" onClick={e=>{if(e.detail===0)win('activate');}} onPointerDown={e=>{
       if(e.button!==0||drag.current)return;
       clearTimeout(timer.current);e.currentTarget.setPointerCapture(e.pointerId);
       drag.current={id:e.pointerId,x:e.screenX,y:e.screenY,moved:false};win('drag','start');
    }} onPointerMove={e=>{
       const d=drag.current;if(!d||d.id!==e.pointerId)return;
       if(moved(d,e))d.moved=true;
       if(d.moved)win('drag','move');
    }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
       onContextMenu={e=>{e.preventDefault();settings();}}><Capsule state={s} wide={wide}/></button>
    <button type="button" className="island-toggle" aria-label={wide?'收起需求进度':'展开需求进度'} aria-expanded={wide}
      onMouseEnter={()=>clearTimeout(timer.current)}
      onClick={()=>{clearTimeout(timer.current);win('expand',!wide);}}>
      {wide?<ChevronUp size={15}/>:<ChevronDown size={15}/>}
    </button></div>
    {wide&&<div className="island-main">
      {h.showTask&&<section className={cn('island-projects',projects.length>1&&'multiple')} aria-label="需求进度">
        {projects.length>1&&<button className="island-section" onClick={()=>show('tasks')}>需求进度 · {s.projectCount}<span className="spacer"/>查看全部<ArrowUpRight size={13}/></button>}
        {(projects.length?projects:[null]).map((t,i)=>{
          const p=percent(t),label=t?labelStatus(progressState(t)):'任务中心';
          const hint=t?.step||label;
          return <button key={t?.id||'none'} className="island-task" onClick={()=>show('tasks',t?{id:t.id,job:t.job}:{})}>
            <div><strong className="ellipsis">{t?(h.privateTitles&&projects.length>1?t.title+' '+(i+1):t.title):'暂无测试需求'}</strong>
              {t?.roundCount>1&&<small className="island-rounds">共 {t.roundCount} 轮</small>}
              {t?.actionRequired?<small className="island-action">需处理</small>:p!=null?<b className="island-percent">{p}%</b>:<ArrowUpRight size={14}/>}</div>
            <div><span className="ellipsis">{t?[t.scope,hint].filter(Boolean).join(' · '):'在任务中心查看进度'}</span><small>{t?.total?(t.done??0)+' / '+t.total:hint===label?'':label}</small></div>
            <Bar value={p??0} size={projects.length>1?3:4} color={t?.actionRequired?'amber':'mint'}/>
          </button>;
        })}
      </section>}
      {h.showDevices&&<button className="island-hardware" onClick={()=>show('system')}>
        <Smartphone size={15}/>在线设备 <b>{s.devicesOnline??'–'}</b><i/><Cpu size={15}/>进程 <b>{s.processes??'–'}</b><span className="spacer"/><ArrowUpRight size={14}/>
      </button>}
      {c.agentHud&&h.showSessions&&<div className="island-sessions">
        <button onClick={()=>show('agents')} className="island-section">{h.showTask?'其他会话':'近期会话'}<span className="spacer"/>{s.activeCount?'工作中 '+s.activeCount:'查看全部'}<ArrowUpRight size={13}/></button>
        <div className="island-list" style={{height:Math.max(1,s.sessions.length)*40}}>
          {s.sessions.length?s.sessions.map(r=><button key={r.id} onClick={()=>r.requirementId?show('tasks',{id:r.requirementId}):show('agents',{hudSession:r.id})}>
            <Provider id={r.source} size={17}/><span className="ellipsis">{r.name}</span>{active(r)?<Pulse on/>:<small>{ago(r.at)}</small>}</button>):
            <span className="island-empty">{h.showTask?'暂无其他会话':'暂无近期会话'}</span>}
        </div>
      </div>}
      {c.agentHud&&h.showQuota&&<button className="island-quota" onClick={()=>show('agents',{tab:'quota'})}>
        {q?<><Provider id={q.vendor} size={16}/>{q.label} · {h.quotaMode==='remaining'?'剩余':'已用'}<span className="spacer"/>
          {q.status==='stale'&&<small>待刷新</small>}<strong className={q.used>=85?'amber':'mint'}>{quotaText(q.used,h.quotaMode)}</strong></>:<>额度<span className="spacer"/><small>暂无可用记录</small></>}
      </button>}
      <div className="island-controls">
        <button onClick={settings} aria-label="灵动岛设置"><Settings2 size={15}/>设置</button>
        <button onClick={()=>win('hide')} aria-label="隐藏灵动岛"><EyeOff size={15}/>隐藏</button>
        <span className="spacer"/><button onClick={()=>show('agents')}>Pico HUD<ArrowUpRight size={14}/></button>
      </div>
    </div>}
  </div>;
}

export function HudSettings(){
  const {state:s,act,update}=useApp();
  const c=s.config,h=hudOptions(c.hud);
  const [panel,change]=useState('island'),[saving,setSaving]=useState(false);
  const write=async change=>{
    if(saving)return;
    setSaving(true);
    try{
      const next=await act('preference',change);
      if(next)update(v=>({...v,config:next}));
    }finally{setSaving(false);}
  };
  const save=(key,value)=>write({hud:{...h,[key]:value}});
  const switches=(key,title,note,disabled=false)=><div key={key} className="hud-row">
    <div><b>{title}</b>{note&&<small>{note}</small>}</div>
    <Toggle value={h[key]} title={title} disabled={disabled||saving} onChange={value=>save(key,value)}/>
  </div>;
  const choices=(key,title,options)=><div className="hud-row" key={key}><b>{title}</b>
    <Tabs aria={title} options={options} value={h[key]} onChange={value=>save(key,value)}/></div>;
  const providers=s.agent.providers||[];
  const fake={config:c,devicesOnline:2,activeCount:1,task:h.showTask?{status:'running',done:12,total:16}:null,
    quota:h.showQuota?{used:32}:null};
  return <Card className="hud-options">
    <div className="hud-preview"><div className="hud-sample" style={{opacity:h.opacity/100,width:c.compact==='small'?196:278}}><Capsule state={fake} preview/></div>
      <small>灵动岛预览 · 拖动可移动，右键打开设置</small></div>
    <div className="hud-body">
      <Tabs aria="HUD 设置分类" value={panel} onChange={change} options={[['island','外观与交互'],['content','显示内容'],['source','会话来源'],['alert','提醒']]}/>
      {panel==='island'?<>
        <div className="hud-row"><b>大小</b><Tabs aria="大小" value={c.compact} options={[['normal','标准'],['small','紧凑']]} onChange={compact=>write({compact})}/></div>
        <div className="hud-row"><b>停靠位置</b><div className="row"><Btn small ghost onClick={()=>win('reset')}>重置位置</Btn>
          <Tabs aria="停靠位置" value={h.placement} onChange={v=>v===h.placement?win('reset'):save('placement',v)} options={[['left','左上'],['center','居中'],['right','右上']]}/></div></div>
        {choices('expand','展开方式',[['hover','悬停'],['click','点击']])}
        {choices('opacity','不透明度',[[80,'80%'],[90,'90%'],[100,'100%']])}
        {switches('topmost','窗口置顶','在其他窗口上方显示，不切换输入焦点。')}
      </>:panel==='content'?<>
        {switches('showTask','测试进度','按需求显示，最多 5 条。点击可查看本轮与历史提测。')}
        {switches('showDevices','在线设备与进程')}
        {switches('showSessions','近期会话','同一需求下的会话合并展示，完整记录保留在会话中心。',!c.agentHud)}
        {h.showSessions&&c.agentHud&&choices('sessionCount','会话数量',[[1,'1 条'],[3,'3 条'],[5,'5 条']])}
        {switches('showQuota','账号额度',null,!c.agentHud)}
        {h.showQuota&&c.agentHud&&choices('quotaMode','额度显示',[['remaining','剩余'],['consumed','已用']])}
        {switches('privateTitles','隐藏灵动岛中的标题','共享屏幕时只显示运行状态和来源。')}
      </>:panel==='source'?<>
        <div className="hud-row"><div><b>读取本机会话</b><small>只显示本机可用的会话信息，关闭后仍可查看测试进度。</small></div>
          <Toggle title="读取本机会话" value={c.agentHud} disabled={saving} onChange={agentHud=>write({agentHud})}/></div>
        {c.agentHud&&<>
          {switches('projectOnly','只看当前项目')}
          {choices('range','默认统计周期',[['24h','24 小时'],['7d','7 天'],['30d','30 天']])}
          {providers.map(p=><div key={p.id} className="hud-row"><div className="row"><Provider id={p.id} size={18}/><b>{p.name||p.id}</b></div>
            <Toggle title={p.name||p.id} value={!h.hiddenSources.includes(p.id)} disabled={saving} onChange={on=>save('hiddenSources',on?h.hiddenSources.filter(id=>id!==p.id):[...h.hiddenSources,p.id])}/></div>)}
          {!providers.length&&<p className="sub">发现本机可用的会话后，来源会自动列在这里。</p>}
        </>}
      </>:<>
        {switches('needsInput','等待确认','Pico 在后台时，点击通知可直接核对开测范围、安装选项或待办步骤。')}
        {switches('taskFinished','任务结束','项目完成或失败时，点击通知查看结果。')}
        {choices('quotaAlert','额度已用提醒',[[0,'关闭'],[80,'80%'],[90,'90%'],[95,'95%']])}
      </>}
    </div>
  </Card>;
}
