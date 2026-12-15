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
  const sources=s.agent.providers.map(p=>[p.id,providerName(p.id,p.name)]);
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
      <Pager total={total} limit={50} offset={offset} change={page}/></>:<Empty icon={History} title={req.busy?'正在读取会话…':'没有匹配的会话'} desc="可在插件设置中管理会话来源和索引。"/>}
  </Card>;
}
function Usage(){
  const {state:{agent}}=useApp();
  const [range,change]=useState('24h'),[provider,choose]=useState('');
  const req=useStats(range,provider);
  const r=req.data;
  const sources=agent.providers.map(p=>[p.id,providerName(p.id,p.name)]);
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
  const {state:{agent},act}=useApp();
  const list=new Set([...agent.providers.map(p=>p.id),...agent.accounts.map(a=>a.provider),...agent.quotas.map(q=>q.vendor),...agent.billing.map(b=>b.vendor)]);
  return <><div className="quota-grid">{[...list].filter(Boolean).map(id=>{
    const p=agent.providers.find(p=>p.id===id),accounts=agent.accounts.filter(a=>a.provider===id),billing=agent.billing.filter(b=>b.vendor===id);
    const qs=agent.quotas.filter(q=>q.vendor===id);
    return <Card key={id}><div className="row"><Provider id={id} size={23}/><h3>{providerName(id,p?.name)}</h3><span className="spacer"/><span className="sub">{p?.sessions??0} 个会话</span></div>
    {!!accounts.length&&<div className="tag-line">{accounts.map((a,i)=><span className={cn('tag',a.stale?'amber':a.current?'mint':'dim')} key={i}>{a.plan||'已接入'}{a.current?' · 当前':''}{a.stale?' · 待刷新':''}{a.resetCredits?' · '+a.resetCredits+' 次重置':''}</span>)}</div>}
    {qs.map((q,i)=><div className="quota" key={i}>
      <div className="row"><b>{q.label||'用量'}</b><span className="spacer"/><small>{q.reset?fmtTime(q.reset,true)+' 重置':''}</small><span className={q.used>=85?'amber':'mint'}>{q.used==null?'—':'已用 '+format(q.used)+'%'}</span></div>
      <Bar size={5} color={q.used>=85?'amber':'mint'} value={Math.min(100,q.used||0)}/></div>)}
    {billing.map((b,i)=><LabelValue label={b.label||'积分'} key={i}><b>{format(b.amount)} {b.currency}</b>{b.reset&&<small>　{fmtTime(b.reset,true)} 重置</small>}</LabelValue>)}
    {!qs.length&&!billing.length&&<p>此来源尚无额度记录。</p>}
    </Card>;
  })}</div><Note>数据来自本机 Pico HUD。账号授权、刷新策略和显示偏好可在插件设置中管理。</Note></>;
}
export function Agents({route}){
  const {state:s,go,open,act,notify}=useApp();
  const [tab,set]=useState(route.tab||'sessions');
  const a=s.agent;
  useEffect(()=>{
    const item=route.hudSession&&a.sessions.find(s=>s.id===route.hudSession);
    if(item)open('session',{session:item});
  },[route.hudSession]);
  const launch=async()=>{const msg=await act('agent.open');if(msg)notify(msg);};
  const reconnect=async()=>{if(await act('agent.reconnect'))notify('已连接 Pico HUD');};
  const status=a.connecting?'正在连接 Pico HUD':a.reason==='permission'?'需要开启 HUD 工具服务':a.reason==='missing'?'找不到会话程序':'暂未连接 Pico HUD';
  return <Page title="Pico HUD" extra={<><Btn icon={PanelTop} onClick={()=>win('hud')}>打开悬浮面板</Btn>
    <Btn icon={MessagesSquare} primary disabled={!a.online} onClick={()=>open('relay')}>会话交接</Btn></>}>
    {a.online?<><Card className="agent-top">
      <div className="row"><div className="provider-stack">{a.providers.slice(0,5).map(p=><div key={p.id} title={p.name}><Provider id={p.id} size={21}/></div>)}</div>
        <div className="grow"><b>Pico HUD 已连接</b><div className="sub">{a.indexing?'正在建立索引':'最近更新 '+fmtTime(a.at)} · {a.providers.length} 个来源</div></div></div>
      <Breakdown items={[[ '正在工作',a.sessions.filter(s=>s.state==='running').length,'mint'],['待授权',a.approvals,a.approvals?'amber':''],['近期会话',a.sessions.length]]}/>
    </Card>
    <div className="row filter-row"><Tabs options={[['sessions','会话'],['stats','用量统计'],['quota','账号与额度']]} value={tab} onChange={set}/><span className="spacer"/>
    <button className="link" onClick={()=>open('codex')}>Codex 项目接入 <ArrowUpRight size={14}/></button></div>
    {tab==='sessions'?<Sessions/>:tab==='stats'?<Usage/>:<Quotas/>}</>:<Card>
      <Empty icon={Activity} title={s.config.agentHud?<span role="status">{status}</span>:'尚未启用 Pico HUD'} desc={a.message||'连接后即可查看会话、用量和账号额度，或向其他会话交接任务。'}>
        <Btn icon={Settings2} onClick={()=>go('settings',{tab:'agent'})}>连接设置</Btn>{s.config.agentHud&&<Btn primary icon={RefreshCw} busy={!!a.connecting} onClick={reconnect}>{a.connecting?'连接中…':'重新连接'}</Btn>}</Empty></Card>}
    <div className="row footnote wrap"><button className="link" disabled={a.connecting} onClick={launch}><Settings2 size={14}/>插件与设置 <ArrowUpRight size={13}/></button><span className="spacer"/>
    <button className="link" onClick={()=>act('site',{id:'agent'})}>第三方组件与许可 <ExternalLink size={12}/></button></div>
  </Page>;
}
export function SessionDetail({session}){
  const {state:s,act,open}=useApp(),r=s.agent.sessions.find(x=>x.id===session.id)||session;
  return <Modal title={r.name} subtitle={r.project} width={570} footer={<>
    <CopyBtn text={r.id} label="复制会话 ID"/><span className="spacer"/>
    {r.sameProject&&r.source==='codex'&&<Btn icon={Send} onClick={()=>open('codex',{target:r.id})}>交给此会话</Btn>}
    {r.jump?<Btn icon={ArrowUpRight} primary onClick={()=>act('agent.jump',{id:r.id})}>打开会话</Btn>:<Btn icon={ArrowUpRight} onClick={()=>act('agent.open')}>插件设置</Btn>}</>}>
    <div className="row"><Provider id={r.source}/><b>{r.client||providerName(r.source)}</b><span className="sub">{r.model}</span><span className="spacer"/><Status value={r.state}/></div>
    <Breakdown items={[['总 Tokens',short(r.tokens)],['上下文',r.context==null?'—':format(r.context)+'%','mint'],['已定价预估',dollars(r.cost)]]}/>
    <LabelValue label="最近活动">{fmtTime(r.at,true)}</LabelValue>
    <LabelValue label="所属项目">{r.project||'—'}{r.sameProject?' · 当前项目':''}</LabelValue>
    <LabelValue label="会话 ID"><span className="selectable mono">{r.id}</span></LabelValue>
    {r.parent&&<LabelValue label="父会话"><span className="selectable mono">{r.parent}</span></LabelValue>}
    {!!r.unpriced&&<Note>有 {format(r.unpriced)} tokens 暂未定价。</Note>}
  </Modal>;
}
export function Codex({id,prompt,target}){
  const {state:s,act,notify,copy}=useApp(),link=s.link||{};
  const [text,write]=useState(prompt||''),[selected,choose]=useState(target||''),[pending,wait]=useState('');
  const [feedback,info]=useState(''),[error,fail]=useState('');
  const [checks,setChecks]=useState(null);
  const fetch=useRequest(()=>api('codex.prompt',{id}),[id],{disabled:!!prompt});
  useEffect(()=>{if(fetch.data)write(fetch.data);},[fetch.data]);
  const sessions=s.agent.sessions.filter(a=>a.source==='codex'&&a.sameProject);
  const perform=async (key,data={})=>{
    fail('');info('');wait(key);
    try{
      const r=await api('codex.'+key,data);
      if(key==='check'){setChecks(r);return;}
      setChecks(null);
      if(key==='repair')info('已备份并重新创建接入配置。请重新载入 Codex 后再次检查。');
      else if(key==='link')info(data.on?'已写入项目配置。请在 Codex 中信任该项目并重新载入。':'已移除本应用管理的接入配置。');
      else if(r)info(r);
    }catch(e){if(e.message!=='已取消')fail(e.message);}finally{wait('');}
  };
  return <Modal title="交给 Codex" icon={SquareTerminal} subtitle={id||'在选定的项目与会话中继续工作'} width={705} footer={<>
    <CopyBtn small={false} text={text} label="复制指令"/><div className="spacer"/>
    {s.env.codex?<><Btn primary={!selected} busy={pending==='open'} disabled={!!pending||!text} icon={ArrowUpRight} onClick={async()=>{if(await copy(text))perform('open');}}>复制并打开 Codex</Btn>
      {!!selected&&<Btn primary icon={Send} busy={pending==='queue'} disabled={!!pending||!text.trim()||!sessions.some(r=>r.id===selected)} onClick={()=>perform('queue',{id:selected,text})}>确认入队…</Btn>}</>:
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
      {pending==='check'?<div className="project-check sub" role="status">正在检查项目权限、受限沙箱和两个本机通道…</div>:checks&&<div className="project-check selectable" aria-live="polite">
        {checks.map(row=><div key={row.name}><span className="row"><Dot kind={row.ok===null?'muted':row.ok?'mint':'amber'}/>{row.name}</span><span className={row.ok===false?'amber':'sub'}>{row.detail}{row.log&&<small>日志 · {row.log}</small>}</span></div>)}
      </div>}</div>
    {link.error&&<Note kind="amber">{link.error}</Note>}
    <Field label="给 Codex 的指令" info={<small>可编辑</small>}><textarea rows="6" aria-label="给 Codex 的指令" value={text} maxLength="10000" onChange={e=>write(e.target.value)} placeholder="正在准备项目指令…"/></Field>
    {s.env.codex&&sessions.length>0&&<Field label="目标会话" help="只列出当前目录的近期 Codex 会话。选择后仍需在系统对话框中确认发送。">
      <Select aria-label="目标会话" value={selected} onChange={choose} options={[['','手动粘贴到 Codex'],...sessions.map(a=>[a.id,a.name+' · '+a.id.slice(-6)])]}/></Field>}
    {feedback?<Note kind="mint">{feedback}</Note>:<Note>在 Codex 中登录并打开上方项目，信任后重新载入配置。复制指令后可粘贴到项目聊天中继续。跨 Agent 交接还需启用 Pico HUD 的 Codex 插件。</Note>}
    {(error||fetch.error)&&<Note kind="coral">{error||fetch.error}</Note>}
    <div className="row wrap"><button className="link" onClick={()=>act('site',{id:'mcp'})}>查看 MCP 使用说明 <ArrowUpRight size={13}/></button><span className="spacer"/>
    {link.cli&&<CopyBtn text={link.cli} label="复制 CLI 入口"/>}</div>
  </Modal>;
}
export function Relay({text='',prefer=''}){
  const {open,act,state:s}=useApp();
  const req=useRequest(()=>api('agent.targets'),[],{disabled:!s.agent.online});
  const [q,set]=useState(prefer),[id,choose]=useState(''),[body,write]=useState(text);
  const rows=(req.data||[]).filter(r=>[r.client,r.name,r.project].join(' ').toLowerCase().includes(q.toLowerCase()));
  const selected=rows.find(r=>r.id===id&&r.reachable!==false);
  const next=async()=>{
    const prompt=await act('agent.route',{id,text:body});
    if(prompt)open('codex',{prompt});
  };
  return <Modal icon={MessagesSquare} title="跨 Agent 交接" subtitle="由真实的 Codex 会话通过 Pico HUD 转交消息" width={675} footer={<>
    <CopyBtn text={body} label="复制内容"/><span className="spacer"/>
    <Btn primary disabled={!body.trim()||!selected} icon={ArrowRight} onClick={next}>在 Codex 中核对</Btn></>}>
    <div className="row"><SearchBox value={q} onChange={set} placeholder="搜索接收方、项目或会话"/><div className="spacer"/><Btn small icon={RefreshCw} busy={req.busy} disabled={!s.agent.online} onClick={req.reload}>刷新</Btn></div>
    {rows.length?<div className="target-list">{rows.map(r=><button className={cn('row',r.id===id&&'selected')} key={r.id} onClick={()=>choose(r.id)} disabled={r.reachable===false} title={r.reason||r.id}>
      <div className="grow"><strong className="ellipsis">{r.name}</strong><div className="sub ellipsis">{[r.client,r.project,r.id.slice(-8)].filter(Boolean).join(' · ')}</div></div>
      {r.id===id?<Check size={17} className="mint"/>:<span className="sub">{r.reachable===false?'不可达':labelStatus(r.state)}</span>}</button>)}</div>:
      <Empty compact title={req.busy?'正在查询可达会话…':'没有匹配的接收方'} desc={req.error||'请检查 Pico HUD 的消息设置，启动目标 Agent 并允许接收消息。也可直接复制内容。'}>
      <Btn small icon={ArrowUpRight} onClick={()=>act('agent.open')}>插件与设置</Btn></Empty>}
    <Field label="交接内容" info={<small>请先检查敏感信息</small>}><textarea rows="6" aria-label="交接内容" value={body} onChange={e=>write(e.target.value)} maxLength={9000} placeholder="交代目标、范围、证据和期望的回执…"/></Field>
    <Note>先生成交接指令，再由选定的 Codex 会话核对接收方并发送。此页不会直接发信。</Note>
  </Modal>;
}
