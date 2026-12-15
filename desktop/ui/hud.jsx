import React,{useState,useEffect} from 'react';
import {ArrowUpRight,Activity,Pin,Minus,X,ChevronRight} from 'lucide-react';
import {api,win,AppContext,AppLogo,Provider,Dot,Status,Btn,cn,ago,short,fmtTime,Empty,Spinner} from './core.jsx';
import {ProviderSummary} from './overview.jsx';
import './hud.css';

export function PicoHud(){
  const [state,set]=useState(null),[error,fail]=useState(''),[onlyActive,filter]=useState(false);
  useEffect(()=>{
    document.title='Pico HUD';
    const off=window.qa.on('state',set);
    api('get').then(s=>set(old=>old||s)).catch(e=>fail(e.message));
    const close=e=>{if(e.key==='Escape')win('close');};
    window.addEventListener('keydown',close);
    return()=>{off();window.removeEventListener('keydown',close);};
  },[]);
  useEffect(()=>{
    const scheme=matchMedia('(prefers-color-scheme: dark)');
    const change=()=>{
      const mode=state?.config?.appearance||'dark';
      document.documentElement.dataset.theme=mode==='system'?(scheme.matches?'dark':'light'):mode;
      document.documentElement.classList.toggle('motion-off',state?.config?.motion===false);
    };
    change();scheme.addEventListener('change',change);return()=>scheme.removeEventListener('change',change);
  },[state?.config?.appearance,state?.config?.motion]);
  const a=state?.agent,pinned=!!state?.pinned,online=!!a?.online;
  const sessions=online?[...a.sessions].sort((a,b)=>Number(b.state==='running')-Number(a.state==='running')||Date.parse(b.at)-Date.parse(a.at)):[];
  const running=sessions.filter(s=>s.state==='running');
  const items=onlyActive?running:sessions;
  return <AppContext.Provider value={{state}}>
    <div className="pico-hud">
      <header><AppLogo size={23}/><b>Pico HUD</b><Dot kind={online?'mint':'dim'}/><div className="spacer"/>
        <Btn small ghost icon={Pin} aria-label="置顶" aria-pressed={pinned} className={cn(pinned&&'mint')} title={pinned?'取消置顶':'置顶'} onClick={()=>win('pin')}/>
        <Btn small ghost icon={Minus} aria-label="最小化" onClick={()=>win('minimize')}/>
        <Btn small ghost icon={X} aria-label="关闭悬浮面板" onClick={()=>win('close')}/>
      </header>
      {!state?<div className="hud-wait">{error||<Spinner/>}</div>:!online?
        <Empty icon={Activity} title={state.config.agentHud?(a.connecting?'正在连接 Pico HUD':'暂未连接 Pico HUD'):'尚未启用 Pico HUD'} desc={state.config.agentHud?(a.message||'可在工作台检查插件授权与连接状态。'):'在偏好设置中启用后即可查看会话。'} compact>
          <Btn small onClick={()=>win('show',state.config.agentHud?'sessions':'config')}>{state.config.agentHud?'查看连接':'连接设置'}<ArrowUpRight size={13}/></Btn>
        </Empty>:<>
        <div className="hud-metrics">
          <button onClick={()=>filter(v=>!v)} aria-pressed={onlyActive} title={onlyActive?'显示全部近期会话':'只看进行中的会话'}><small>进行中</small><b className="mint">{running.length}</b></button>
          <button onClick={()=>win('show','sessions')} title="打开会话列表"><small>待授权</small><b className={a.approvals?'amber':''}>{a.approvals||0}</b></button>
          <button onClick={()=>win('show','stats')} title="查看用量统计"><small>近期会话</small><b>{sessions.length}</b></button>
        </div>
        <section className="hud-content">
          {a.providers.length>0&&<button className="hud-sources" title="查看账号与额度" onClick={()=>win('show','quota')}><ProviderSummary limit={4}/></button>}
          <div className="hud-subhead"><b>{onlyActive?'进行中的会话':'最近活动'}</b><div className="spacer"/>
            <button className="link" onClick={()=>filter(v=>!v)}>{onlyActive?'显示全部':'只看进行中'}</button></div>
          {!items.length?<p className="hud-quiet">{onlyActive?'当前没有进行中的会话':'暂无会话记录'}</p>:
            items.slice(0,16).map(s=><button className="hud-thread" title={s.name} key={s.id} onClick={()=>win('show',{id:s.id})}>
              <Provider id={s.source} size={18}/>
              <div className="grow"><strong className="ellipsis">{s.name}</strong>
                <div className="row sub"><span className="ellipsis">{s.project||s.client||s.source}</span>
                  {s.tokens!=null&&<span>· {short(s.tokens)} tokens</span>}</div></div>
              <div className="hud-age"><Status value={s.state} plain/><small>{ago(s.at)}</small></div>
            </button>)}
        </section>
      </>}
      <footer><span>{online?'最近更新 '+fmtTime(a.at):'本机'}</span><span className="spacer"/>
        <button className="link" onClick={()=>win('show','sessions')}>打开工作台 <ChevronRight size={13}/></button></footer>
    </div>
  </AppContext.Provider>;
}
