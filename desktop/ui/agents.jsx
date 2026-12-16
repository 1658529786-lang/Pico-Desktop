import {HudSettings} from './hud.jsx';
import React,{useEffect,useState} from 'react';
import {Activity,ArrowRight,ArrowUpRight,BookOpen,ChartColumn,Check,ChevronRight,CircleAlert,ClipboardCheck,Clock,Code2,Copy,Download,ExternalLink,Fingerprint,Folder,History,Inbox,Link,MessagesSquare,MessageSquareText,PanelTop,PlugZap,RefreshCw,Send,Settings2,ShieldCheck,SquareTerminal,Workflow,Zap} from 'lucide-react';
import {api,win,cn,useApp,format,short,percent,fmtTime,ago,elapsed,active,channel,labelStatus,tone,Dot,Status,Spinner,Btn,Card,CardTitle,Page,Empty,Note,Tabs,Toggle,SearchBox,Select,Field,Bar,Ring,Modal,useRequest,Provider,Breakdown,LabelValue,Pager,TextResult,CopyBtn} from './core.jsx';
import {useStats,StatChart,ProviderSummary} from './overview.jsx';

const names={codex:'Codex',claude:'Claude Code',workbuddy:'WorkBuddy',copilot:'Copilot'};
const providerName=(id,name)=>names[id]||name||id;
const dollars=n=>Number.isFinite(n)?'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:3}):'—';
function Sessions(){
  const {state:s,open}=useApp();
  const [q,query]=useState(''),[scope,set]=useState('recent'),[offset,page]=useState(0),[source,choose]=useState('');
  const req=useRequest(()=>api('agent.sessions',{scope,search:q,offset,source}),[scope,q,offset,source,Math.floor((s.checkedAt||Date.now())/30000)],{delay:q?270:50,keep:true});
  const rows=req.data?.items||[], total=req.data?.total;
  const sources=s.agent.providers.filter(p=>p.enabled!==false).map(p=>[p.id,providerName(p.id,p.name)]);
  useEffect(()=>page(0),[q,scope,source]);
  return <Card className="tight">
    <div className="row filter-row inside"><SearchBox value={q} onChange={query} placeholder="搜索会话、项目或模型"/><div className="spacer"/>
      <Select aria-label="Agent 来源" value={source} onChange={choose} options={[['','所有 Agent'],...sources]}/>
      <Tabs options={[['recent','最近'],['active','活跃'],['all','全部历史']]} value={scope} onChange={set}/><Btn small ghost title="刷新会话" busy={req.busy} icon={RefreshCw} onClick={req.reload}/></div>
    {req.error&&<Note kind="amber">{req.error}</Note>}
    {rows.length?<><div className="grid-table sessions"><div className="table-heading"><span>会话 · {total}</span><span>状态</span><span>上下文</span><span>Tokens</span><span>最近活动</span><span/></div>
    {rows.map(r=><button key={r.id} className="table-row" onClick={()=>open('session',{session:r})}>
      <div className="row"><Provider id={r.source} size={22}/><div className="grow"><strong className="ellipsis" title={r.name}>{r.name}</strong>
        <div className="sub ellipsis">{[r.client||providerName(r.source),r.project,r.model].filter(Boolean).join(' · ')}</div></div></div>
      <span><Status value={r.state} plain/></span>
      <span className="context-meter">{r.context!=null?<><Bar color={r.context>80?'amber':'blue'} value={Math.min(100,r.context)}/>{format(r.context)}%</>:'—'}</span>
      <span title={format(r.tokens)}>{short(r.tokens)}</span><span title={fmtTime(r.at,true)}>{ago(r.at)}</span><ChevronRight size={14}/></button>)}</div>
      <Pager total={total} limit={50} offset={offset} change={page}/></>:<Empty icon={History} title={req.busy?'正在读取会话…':'没有匹配的会话'} desc="在 HUD 设置中可以选择会话来源，或切换到全部历史。"/>}
  </Card>;
}
function Usage(){
  const {state:{agent,config}}=useApp();
  const [range,change]=useState(config.hud?.range||'24h'),[provider,choose]=useState('');
  const req=useStats(range,provider);
  const r=req.data;
  const sources=agent.providers.filter(p=>p.enabled!==false).map(p=>[p.id,providerName(p.id,p.name)]);
  const delta=r?.previous!=null?r.total-r.previous:null;
  return <>
    <Card className="usage-detail">
      <CardTitle icon={ChartColumn} extra={<><Select value={provider} aria-label="用量来源" options={[['','全部来源'],...sources]} onChange={choose}/><Tabs options={[['24h','24 小时'],['7d','7 天'],['30d','30 天']]} value={range} onChange={change}/></>}>Token 趋势</CardTitle>
      {req.error&&<Note kind="amber">{req.error}</Note>}
      <div className="amount"><b title={format(r?.total)}>{short(r?.total)}</b><span>tokens</span>
        {delta!==null&&<span className="tag">较上期 {delta>=0?'+':'−'}{short(Math.abs(delta))}</span>}<span className="spacer"/>{req.busy?<Spinner/>:<span>{fmtTime(r?.from,true)} — {fmtTime(r?.to,true)}</span>}</div>
      <StatChart data={r} range={range} height={118}/>
      {r&&<Breakdown items={[['输入',short(r.kinds?.input),'blue'],['缓存读取',short(r.kinds?.cacheRead),'mint'],['输出',short(r.kinds?.output),'violet'],['会话数',format(r.sessions)],['已定价预估',dollars(r.cost)]]}/>}
      {!!(r?.unpriced||r?.partial)&&<p className="sub">{r.partial?'当前时段的索引尚不完整。 ':''}{r.unpriced?format(r.unpriced)+' tokens 未定价，费用仅覆盖有价格记录的部分。':''}</p>}
    </Card>
    {r&&<div className="two">{[['providers','按来源'],['models','按模型']].map(([key,title])=>
      <Card key={key}><CardTitle count={r[key].length}>{title}</CardTitle>
        {r[key].length?<div className="usage-rows">{r[key].map((item,i)=><div key={i}>
          <div className="row">{(key==='providers'||item.provider)&&<Provider size={17} id={item.provider||item.id}/>}
            <b className="ellipsis grow" title={item.name}>{item.name||item.id}</b><span title={format(item.total)}>{short(item.total)}</span><small>{dollars(item.cost)}</small></div>
          <Bar value={r.total?Math.min(100,item.total/r.total*100):0} color={i%2?'blue':'mint'}/></div>)}</div>:<Empty compact title="暂无记录"/>}</Card>)}</div>}
  </>;
}
function Quotas(){
  const {state:{agent,config}}=useApp();
  const list=new Set([...agent.providers.map(p=>p.id),...agent.accounts.map(a=>a.provider),...agent.quotas.map(q=>q.vendor),...agent.billing.map(b=>b.vendor)]);
  if(![...list].some(id=>id&&!config.hud?.hiddenSources?.includes(id)))return <Card><Empty title="暂无账号额度" desc="使用已授权的客户端后，本机可用的额度记录会显示在这里。"/></Card>;
  return <><div className="quota-grid">{[...list].filter(id=>id&&!config.hud?.hiddenSources?.includes(id)).map(id=>{
    const p=agent.providers.find(p=>p.id===id),accounts=agent.accounts.filter(a=>a.provider===id),billing=agent.billing.filter(b=>b.vendor===id);
    const qs=agent.quotas.filter(q=>q.vendor===id);
    return <Card key={id}><div className="row"><Provider id={id} size={23}/><h3>{providerName(id,p?.name)}</h3><span className="spacer"/><span className="sub">{p?.sessions??0} 个会话</span></div>
    {!!accounts.length&&<div className="tag-line">{accounts.map((a,i)=><span className={cn('tag',a.stale?'amber':a.current?'mint':'dim')} key={i}>{a.plan||'已接入'}{a.current?' · 当前':''}{a.stale?' · 待刷新':''}{a.resetCredits?' · '+a.resetCredits+' 次重置':''}</span>)}</div>}
    {qs.map((q,i)=><div className="quota" key={i}>
      <div className="row"><b>{q.label||'用量'}</b><span className="spacer"/><small>{(q.status==='stale'?'上次记录 · ':'')+(q.reset?fmtTime(q.reset,true)+' 重置':'')}</small><span className={q.used>=85?'amber':'mint'}>{q.used==null?'—':'已用 '+format(q.used)+'%'}</span></div>
      <Bar size={5} color={q.used>=85?'amber':'mint'} value={Math.min(100,q.used||0)}/></div>)}
    {billing.map((b,i)=><LabelValue label={b.label||'积分'} key={i}><b>{format(b.amount)} {b.currency}</b>{b.reset&&<small>　{fmtTime(b.reset,true)} 重置</small>}</LabelValue>)}
    {!qs.length&&!billing.length&&<p>此来源尚无额度记录。</p>}
    </Card>;
  })}</div><Note>仅显示本机可用的额度记录。用量可能有延迟，未定价部分不计入费用。</Note></>;
}
export function Agents({route}){
  const {state:s,open,act,pref}=useApp(),a=s.agent,c=s.config;
  const [tab,set]=useState(route.tab||(!c.agentHud?'display':'sessions'));
  useEffect(()=>{
    const item=route.hudSession&&a.sessions.find(row=>row.id===route.hudSession);
    if(item)open('session',{session:item});
  },[route.hudSession]);
  const sources=a.providers.filter(p=>p.enabled!==false);
  return <Page title="Pico HUD" extra={<>
    <div className="row hud-toggle"><span>桌面灵动岛</span><Toggle title="桌面灵动岛" value={c.overlay} onChange={overlay=>pref({overlay})}/></div>
    <Btn icon={MessagesSquare} primary disabled={!a.online} onClick={()=>open('relay')}>会话交接</Btn>
  </>}>
    {a.online&&<Card className="agent-top">
      <div className="row"><div className="provider-stack">{sources.slice(0,5).map(p=><div key={p.id} title={p.name}><Provider id={p.id} size={21}/></div>)}</div>
        <div className="grow"><b>本机会话</b><div className="sub">{a.indexing?'正在建立索引':'最近更新 '+fmtTime(a.at)} · {sources.length} 个来源</div></div></div>
      <Breakdown items={[[ '正在工作',a.sessions.filter(s=>s.state==='running').length,'mint'],['待授权',a.approvals,a.approvals?'amber':''],['近期会话',a.sessions.length]]}/>
    </Card>}
    <div className="row filter-row"><Tabs options={[['sessions','会话'],['stats','用量统计'],['quota','账号与额度'],['display','HUD 设置']]} value={tab} onChange={set}/>
      <span className="spacer"/><button className="link" onClick={()=>open('codex')}>Codex 项目接入 <ArrowUpRight size={14}/></button></div>
    {tab==='display'?<HudSettings/>:a.online?(tab==='sessions'?<Sessions/>:tab==='stats'?<Usage/>:<Quotas/>):<Card>
      <Empty icon={Activity} title={c.agentHud?'读取本机会话':'会话显示已关闭'} desc={a.message||(c.agentHud?'正在读取本机会话索引。':'在 HUD 设置的「会话来源」中开启，桌面灵动岛可独立显示任务。')}>
        <Btn icon={Settings2} onClick={()=>set('display')}>HUD 设置</Btn>
        {c.agentHud&&<Btn icon={RefreshCw} onClick={()=>act('agent.reconnect')}>刷新会话</Btn>}</Empty></Card>}
    <div className="row footnote wrap"><span className="spacer"/><button className="link" onClick={()=>act('site',{id:'agent'})}>第三方组件与许可 <ExternalLink size={12}/></button></div>
  </Page>;
}
export function SessionDetail({session}){
  const {state:s,act,open}=useApp(),r=s.agent.sessions.find(x=>x.id===session.id)||session;
  return <Modal title={r.name} subtitle={r.project} width={570} footer={<>
    <CopyBtn text={r.id} label="复制会话 ID"/><span className="spacer"/>
    {r.sameProject&&r.source==='codex'&&<Btn icon={Send} onClick={()=>open('codex',{target:r.id})}>交给此会话</Btn>}
    {r.jump?<Btn icon={ArrowUpRight} primary onClick={()=>act('agent.jump',{id:r.id})}>打开会话</Btn>:null}</>}>
    <div className="row"><Provider id={r.source}/><b>{r.client||providerName(r.source)}</b><span className="sub">{r.model}</span><span className="spacer"/><Status value={r.state}/></div>
    <Breakdown items={[['总 Tokens',short(r.tokens)],['上下文',r.context==null?'—':format(r.context)+'%','mint'],['已定价预估',dollars(r.cost)]]}/>
    <LabelValue label="最近活动">{fmtTime(r.at,true)}</LabelValue>
    <LabelValue label="所属项目">{r.project||'—'}{r.sameProject?' · 当前项目':''}</LabelValue>
    <LabelValue label="会话 ID"><span className="selectable mono">{r.id}</span></LabelValue>
    {r.parent&&<LabelValue label="父会话"><span className="selectable mono">{r.parent}</span></LabelValue>}
    {!!r.unpriced&&<Note>有 {format(r.unpriced)} tokens 暂未定价。</Note>}
  </Modal>;
}
export function Codex({target}){
  const {state:s,act,open,job}=useApp(),link=s.link||{};
  const [text,write]=useState(''),[selected,choose]=useState(target||''),[pending,wait]=useState('');
  const [feedback,info]=useState(''),[error,fail]=useState('');
  const [checks,setChecks]=useState(null);
  const sessions=s.agent.sessions.filter(a=>a.source==='codex'&&a.sameProject);
  const perform=async (key,data={})=>{
    fail('');info('');wait(key);
    try{
      const r=await api('codex.'+key,data);
      if(key==='check'){setChecks(r);return;}
      setChecks(null);
      if(key==='repair')info('已备份并重新创建接入配置。请重新载入 Codex 后再次检查。');
      else if(key==='link')info(data.on?'已写入项目配置。请在 Codex 中信任该项目并重新载入。':'已移除本应用管理的接入配置。');
      else if(r){info(r);if(key==='queue')write('');}
    }catch(e){if(e.message!=='已取消')fail(e.message);}finally{wait('');}
  };
  return <Modal title={target?'发送到 Codex 会话':'Codex 项目接入'} icon={SquareTerminal} subtitle={target?'仅向所选项目会话排队发送一次':'管理当前项目连接与本机检测'} width={705} footer={<>
    {s.env.codex?<><Btn busy={pending==='open'} disabled={!!pending} icon={ArrowUpRight} onClick={()=>perform('open')}>打开 Codex</Btn>
      <div className="spacer"/>
      {target?<Btn primary icon={Send} busy={pending==='queue'} disabled={!!pending||!text.trim()||!sessions.some(r=>r.id===selected)} onClick={()=>perform('queue',{id:selected,text})}>确认入队…</Btn>:
        <Btn primary disabled={!!pending} icon={ArrowRight} onClick={()=>open('intake')}>新建提测</Btn>}</>:
      <Btn primary icon={Download} onClick={()=>act('site',{id:'codex'})}>获取 Codex</Btn>}</>}>
    <div className="codex-block"><div className="row"><Provider id="codex" size={22}/><b>app自动化</b><span className="spacer"/>
      <span className={cn('row sub',s.env.codex&&'mint')}><Dot kind={s.env.codex?'mint':'amber'}/>{s.env.codex?'已检测到 Codex CLI':'待连接 Codex'}</span></div>
      <div className="row"><code className="grow ellipsis selectable" title={s.config.workspace}>{s.config.workspace}</code><CopyBtn title="复制项目目录" text={s.config.workspace}/></div>
      <div className="row wrap"><span className={cn('sub',link.linked&&'mint')}>{link.stale?'接入目录已变化':link.linked?'已接入 pico 与 pico_gitlab':'项目配置 · .codex/config.toml'}</span>
        <div className="spacer"/>
        <Btn small icon={ShieldCheck} busy={pending==='check'} disabled={!!pending} onClick={()=>perform('check')}>检查连接</Btn>
        {link.repairable?<Btn small icon={PlugZap} busy={pending==='repair'} disabled={!!pending} onClick={()=>perform('repair')}>修复接入…</Btn>:
          <Btn small icon={PlugZap} busy={pending==='link'} disabled={!!pending} onClick={()=>perform('link',{on:!link.linked})}>{link.stale?'更新路径':link.linked?'移除接入':'接入项目 MCP'}</Btn>}</div>
      {link.backup&&<div className="row wrap"><small className="sub">{link.repaired?'已按当前电脑和项目更新路径，请重新载入 Codex。':'修改前已保留原配置。'}</small><button className="link" onClick={()=>act('codex.backup')}>查看备份 <Folder size={13}/></button></div>}
      {pending==='check'?<div className="project-check sub" role="status">正在核对项目目录、Codex 提测权限和两个本机通道…</div>:checks&&<div className="project-check selectable" aria-live="polite">
        {checks.map(row=><div key={row.name}><span className="row"><Dot kind={row.ok===null?'muted':row.ok?'mint':'amber'}/>{row.name}</span><span className={row.ok===false?'amber':'sub'}>{row.detail}{row.log&&<small>日志 · {row.log}</small>}</span></div>)}
      </div>}</div>
    {link.error&&<Note kind="amber">{link.error}</Note>}
    {target&&<><Field label="目标会话" help="仅显示当前项目的 Codex 会话。">
      {sessions.some(a=>a.id===selected)?<Select aria-label="目标会话" value={selected} onChange={choose} options={sessions.map(a=>[a.id,a.name+' · '+a.id.slice(-6)])}/>:<Note kind="amber">所选会话已离线，请重新选择。</Note>}</Field>
      <Field label="发送内容"><textarea rows="5" aria-label="发送内容" value={text} maxLength="10000" onChange={e=>write(e.target.value)} placeholder="写下发给此会话的消息…"/></Field></>}
    {feedback?<Note kind="mint">{feedback}</Note>:!target&&<Note>首次使用请登录 Codex 并信任当前项目。日常提测只需提供 PRD，点击「运行」后由 Pico 自动分发和跟进。</Note>}
    {error&&<Note kind="coral">{error}</Note>}
    <div className="row wrap"><button className="link" onClick={()=>act('site',{id:'mcp'})}>查看 MCP 使用说明 <ArrowUpRight size={13}/></button><span className="spacer"/>
    {!target&&<Btn small icon={SquareTerminal} disabled={!!pending} busy={pending==='project'} onClick={async()=>{
      wait('project');try{await job({type:'codexProject'});}finally{wait('');}
    }}>用 Codex 检查流程</Btn>}</div>
  </Modal>;
}
export function Relay({text='',prefer=''}){
  const {open,act,notify,dismiss,go,state:s}=useApp();
  const cc=prefer==='claude';
  const req=useRequest(()=>api('agent.targets'),[s.config.workspace],{disabled:!s.agent.online});
  useEffect(()=>{
    if(cc&&!s.agent.online&&s.config.agentHud&&!s.agent.connecting)void act('agent.reconnect');
  },[cc,s.config.workspace]);
  const [q,set]=useState(''),[id,choose]=useState(''),[body,write]=useState(text);
  const choices=(req.data||[]).filter(r=>!cc||/^claude(?:[ _-]?code)?(?:[ _-]cli)?$/i.test(r.client));
  const online=choices.filter(r=>r.reachable!==false);
  const rows=choices.filter(r=>[r.client,r.name,r.project].join(' ').toLowerCase().includes(q.toLowerCase()));
  const current=id||(cc&&online.length===1?online[0].id:'');
  const selected=rows.find(r=>r.id===current&&r.reachable!==false);
  const [sending,wait]=useState(false);
  const next=async()=>{
    if(sending||!selected)return;
    wait(true);
    try{
      const jobId=await act('agent.route',{id:selected.id,text:body,whitebox:cc});
      if(jobId?.queued){dismiss();notify('已加入所选 Codex 会话');}
      else if(jobId)open('job',{id:jobId});
    }finally{wait(false);}
  };
  return <Modal icon={MessagesSquare} title={cc?'交给 Claude Code':'跨 Agent 交接'} subtitle={cc?'Codex CLI 将通过 Pico HUD 转交已核对的仓库和问题':'由真实的 Codex 会话通过 Pico HUD 转交消息'} width={675} footer={<>
    <span className="spacer"/>
    <Btn primary busy={sending} disabled={sending||!body.trim()||!selected} icon={Send} onClick={next}>通过 Codex 发送</Btn></>}>
    <div className="row"><SearchBox value={q} onChange={set} placeholder="搜索接收方、项目或会话"/><div className="spacer"/><Btn small icon={RefreshCw} busy={req.busy} disabled={!s.agent.online} onClick={req.reload}>刷新</Btn></div>
    {rows.length?<div className="target-list">{rows.map(r=><button className={cn('row',r.id===current&&'selected')} key={r.id} onClick={()=>choose(r.id)} disabled={r.reachable===false} title={r.reason||r.id}>
      <div className="grow"><strong className="ellipsis">{r.name}</strong><div className="sub ellipsis">{[r.client,r.project,r.id.slice(-8)].filter(Boolean).join(' · ')}</div></div>
      {r.id===current?<Check size={17} className="mint"/>:<span className="sub">{r.reachable===false?'不可达':labelStatus(r.state)}</span>}</button>)}</div>:
      <Empty compact title={req.busy||s.agent.connecting?'正在查询可达会话…':cc?'未找到 Claude Code 会话':'没有匹配的接收方'} desc={req.error||(cc?'交接内容保留在本窗口。请确认 Claude Code 已开启消息接收。':'请先在当前项目打开 Codex 会话，或核对接收方的消息授权。')}>
      {!s.agent.online&&s.config.agentHud&&<Btn small icon={RefreshCw} busy={s.agent.connecting} onClick={()=>act('agent.reconnect')}>重新连接</Btn>}
      <Btn small icon={ArrowUpRight} onClick={()=>go('agents',{tab:'display'})}>HUD 设置</Btn></Empty>}
    <Field label="交接内容" info={<small>请先检查敏感信息</small>}><textarea rows="6" aria-label="交接内容" value={body} onChange={e=>write(e.target.value)} maxLength={9000} placeholder="交代目标、范围、证据和期望的回执…"/></Field>
    <Note>确认后，Pico 会在后台调用 Codex 核对接收方并排队发送一次。可在本地执行记录中查看结果。</Note>
  </Modal>;
}
