import {Devices} from './devices.jsx';
import React,{useState,useEffect,useMemo} from 'react';
import {Activity,AppWindow,ArrowRight,ArrowUpRight,BookMarked,BookOpen,Boxes,Braces,Cable,Check,ChevronRight,CircleAlert,CircleCheck,Code2,Command,Cpu,Database,FileJson2,FolderOpen,Globe,Layers,ListChecks,MemoryStick,MonitorSmartphone,Play,Plug,Plus,Radio,RefreshCw,Search,Server,Settings2,ShieldCheck,Smartphone,Square,SquareTerminal,Terminal,Usb,Wifi,Workflow,Wrench} from 'lucide-react';
import {api,cn,useApp,format,short,percent,fmtTime,ago,elapsed,active,channel,labelStatus,tone,Dot,Status,Spinner,Btn,Card,CardTitle,Page,Empty,Note,Tabs,SearchBox,Select,Field,Bar,Modal,useRequest,Breakdown,LabelValue,Pager,TextResult,CopyBtn,envNames} from './core.jsx';

const contains=(q,...args)=>args.join(' ').toLowerCase().includes(q.trim().toLowerCase());
const printable=x=>typeof x==='string'?x:x==null?'':JSON.stringify(x);
export function System({route}){
  const {state:s,go,act,notify,job,open}=useApp();
  const [tab,select]=useState(route.tab||'device'),[q,set]=useState(''),[kind,scope]=useState(''),[sort,order]=useState('cpu');
  const [busy,wait]=useState('');
  const live=s.devices.filter(x=>x.online),p=s.processes.filter(x=>(!kind||x.kind===kind)&&contains(q,x.name,x.pid,x.kind)).sort((a,b)=>b[sort]-a[sort]);
  const items=s.ports.map((v,i)=>({...v,type:['service','mcp','appium','ios'][i],owner:s.jobs.find(j=>j.daemon&&active(j)&&j.port===v.port)}));
  return <Page title="设备与进程" extra={<><Btn icon={Settings2} onClick={()=>go('settings',{tab:'check'})}>环境检查</Btn>
    <Btn icon={RefreshCw} busy={busy==='refresh'} onClick={async()=>{wait('refresh');await act(tab==='device'?'device.refresh':'refresh');wait('');}}>重新检测</Btn></>}>
    <div className="row filter-row"><Tabs options={[['device','设备',s.devices.length],['process','相关进程',s.processes.length],['services','服务与端口',s.ports.filter(x=>x.listening).length]]} value={tab} onChange={select}/><div className="spacer"/>
    <span className="sub">最近采样　{fmtTime(tab==='process'?s.processTime:s.deviceTime)}</span></div>
    {tab==='device'?<Devices/>:
    tab==='process'?<>
      {s.processError&&<Note kind="amber">{s.processError}</Note>}
      <Card className="tight"><div className="row filter-row inside"><SearchBox value={q} onChange={set} placeholder="搜索名称或 PID"/><div className="spacer"/>
      <Select aria-label="进程类别" options={[['','全部类别'],...[...new Set(s.processes.map(v=>v.kind))].map(k=>[k,k])]} onChange={scope} value={kind}/>
      <Select aria-label="进程排序" options={[['cpu','按 CPU 排序'],['memory','按内存排序'],['started','按启动时间排序']]} onChange={order} value={sort}/></div>
      {p.length?<div className="grid-table proc"><div className="table-heading"><span>进程名称</span><span>类型</span><span>PID</span><span>CPU</span><span>内存</span><span>已运行</span></div>
      {p.map(r=>{const owner=s.jobs.find(j=>j.pid===r.pid&&active(j));
        return <div key={r.pid} className="table-row"><span className="row"><Dot kind={owner?'mint':r.cpu>.05?'blue':'dim'}/><b className="ellipsis" title={r.name}>{r.name}</b>{owner&&<Btn small ghost icon={ArrowUpRight} title="查看本地操作" onClick={()=>open('job',{id:owner.id})}/>}</span>
          <span>{r.kind}</span><span className="mono selectable" title={'父进程 '+r.parent}>{r.pid}</span>
          <span className={r.cpu>20?'amber':''}>{r.cpu==null?'—':format(r.cpu)+'%'}</span><span>{format(r.memory)} MB</span><span title={fmtTime(r.started,true)}>{elapsed(r.started)}</span></div>})}</div>:<Empty icon={Cpu} title={s.processTime?'没有匹配的进程':'正在读取系统进程…'}/>}</Card>
      <Note>仅显示 Agent、测试执行器和相关工具。CPU 来自连续两次采样。命令行参数和凭据不会展示在列表中。</Note></>:
    <><Card className="tight"><CardTitle icon={Server} extra={<span className="sub">127.0.0.1</span>}>本机服务</CardTitle>
    {items.length?items.map(v=><div key={v.name} className="device-row"><div className={cn('avatar',v.listening?'mint':'dim')}><Radio size={18}/></div>
      <div className="grow"><strong>{v.name}</strong><div className="sub">端口 {v.port}{v.owner?' · 工作台启动':v.listening?' · 外部进程占用':''}</div></div>
      <Status value={v.owner?.state||(v.listening?'online':'idle')} label={v.owner?labelStatus(v.owner.state):v.listening?'已监听':'未监听'}/>
      {v.owner?<><Btn small onClick={()=>open('job',{id:v.owner.id})}>查看</Btn><Btn small danger busy={v.owner.stopping} icon={Square} onClick={()=>act('stop',{id:v.owner.id})}>停止</Btn></>:
      v.type?<Btn small icon={Play} disabled={v.listening} onClick={()=>job({type:v.type})}>启动</Btn>:<Btn small icon={Settings2} onClick={()=>go('settings',{tab:'mini'})}>配置</Btn>}</div>):<Empty title="正在检查端口…"/>}</Card>
      <Note>日常聊天提测使用项目 MCP 或 CLI 即可。开发服务按需启动，外部服务只能查看监听状态。已监听的端口还需核对进程身份。</Note></>}
  </Page>;
}

const chIcons={app:Smartphone,web:AppWindow,miniapp:Boxes,h5:Globe,api:Braces,source:Code2};
export function Cases(){
  const {state:s,open,act,go}=useApp(),[q,set]=useState(''),[ch,scope]=useState(''),[offset,page]=useState(0);
  const sync=s.projectStatus||{};
  const req=useRequest(()=>api('catalog'),[s.config.workspace,sync.at]);
  const problem=sync.deferred||sync.error||sync.conflicts>0;
  const list=req.data||[],all=[...new Set(list.flatMap(r=>r.channels))];
  const rows=list.filter(r=>(!ch||r.channels.includes(ch))&&contains(q,r.id,r.name,r.subject,r.executor,...r.areas,...r.channels.map(channel)));
  useEffect(()=>page(0),[ch,q]);
  return <Page title="用例库" extra={<><Btn icon={FolderOpen} onClick={()=>act('open',{kind:'cases'})}>用例目录</Btn><Btn icon={RefreshCw} busy={req.busy} onClick={req.reload}>刷新用例</Btn></>}>
    {s.config.mode==='bundled'&&<Card className="tight">
      <div className="row filter-row inside">
        <div className={cn('avatar',problem?'amber':sync.verified?'mint':'dim')}><ShieldCheck size={18}/></div>
        <div className="grow"><strong>{sync.busy?'正在同步团队用例':sync.deferred?'使用本地版本 · 等待空闲':sync.error?'同步未完成，已保留本地文件':sync.conflicts?'有 '+sync.conflicts+' 个文件与团队版不同':sync.revision?'团队用例 · 修订 '+sync.revision:sync.enabled?'团队项目':'团队用例保存在私有 GitLab'}</strong>
          <div className="sub selectable" role="status">{sync.busy?'正在核对签名、Skill、规则与脚本':sync.deferred?'为保护已登记的派单，空闲后将自动重试。':sync.error||
            (sync.conflicts?'已保留本机修改。请在测试工作区查看文件列表。':sync.enabled?
            (sync.verified?'已核验 '+sync.total+' 条用例 · 共 '+sync.files+' 个工程文件 · '+fmtTime(sync.at,true):'启动及新建提测时自动核对流程')
            :list.length?'当前使用本地副本，连接后可获取团队更新。':'使用个人令牌同步团队项目。未连接时仍可新建提测。')}</div></div>
        {!!sync.conflicts&&<Btn small onClick={()=>go('settings',{tab:'workspace'})}>查看文件</Btn>}
        {sync.enabled?<Btn small icon={RefreshCw} busy={sync.busy} onClick={()=>act('project.sync')}>同步用例</Btn>:
          <Btn small primary icon={Plug} onClick={()=>go('settings',{tab:'gitlab'})}>连接 GitLab</Btn>}
      </div>
    </Card>}
    <div className="row filter-row"><SearchBox value={q} onChange={set} placeholder="搜索名称、用例 ID、范围或执行器"/><div className="spacer"/>
    <Select value={ch} aria-label="执行渠道" options={[['','全部渠道 · '+list.length],...all.map(x=>[x,channel(x)+' · '+list.filter(c=>c.channels.includes(x)).length])]} onChange={scope}/></div>
    <Card className="tight">{req.error?<Note kind="coral">{req.error}</Note>:rows.length?<><div className="grid-table cases"><div className="table-heading"><span>用例名称</span><span>适用渠道</span><span>执行器</span><span>步骤</span><span/></div>
    {rows.slice(offset,offset+24).map(c=>{
      const Icon=chIcons[c.channels[0]]||Layers;
      return <button key={c.id} className="table-row" onClick={()=>open('case',{item:c})}><div className="row"><div className={cn('avatar',({app:'blue',miniapp:'mint',web:'violet',h5:'blue',api:'amber'})[c.channels[0]]||'dim')}><Icon size={17}/></div>
      <div className="grow"><strong title={c.name} className="ellipsis">{c.name}</strong><div className="ellipsis sub" title={c.id}>{c.id}</div></div></div>
      <span title={c.channels.map(channel).join('、')} className="ellipsis">{c.channels.map(channel).join(' · ')}</span>
      <span title={c.executor} className="ellipsis">{c.executor||'按平台选择'}</span><span>{c.steps.length||'—'}</span><ChevronRight size={15}/></button>;
    })}</div><Pager total={rows.length} limit={24} offset={offset} change={page}/></>:<Empty icon={ListChecks} title={req.busy?'正在读取用例…':list.length?'未找到匹配的用例':'本地暂无用例'}/>}</Card>
  </Page>;
}
export function CaseView({item:c}){
  const {job,open}=useApp(),[platform,choose]=useState('');
  const run=type=>job({type,caseId:c.id,platform});
  const platforms=c.platforms.filter(x=>['android','ios'].includes(x));
  return <Modal side width={648} icon={ListChecks} title={c.name} subtitle={c.id} footer={<>
    {platforms.length>0&&<Select aria-label="执行平台" value={platform} onChange={choose} options={[['','自动选平台'],...platforms.map(x=>[x,x==='android'?'Android':'iOS'])]}/>}
    <div className="spacer"/><Btn onClick={()=>run('plan')} icon={Workflow}>预览计划</Btn><Btn primary icon={Play} onClick={()=>run('run')}>个人运行</Btn></>}>
    <div className="tag-line">{c.channels.map(v=><span className="tag blue" key={v}>{channel(v)}</span>)}
    {c.subject&&<span className="tag">{c.subject}</span>}{c.environment&&<span className="tag">{envNames[c.environment]||c.environment}</span>}{c.executor&&<span className="tag">{c.executor}</span>}<div className="spacer"/><CopyBtn text={c.id} label="复制编号"/></div>
    <Note>个人运行会使用独立记录。正式提测请在任务中心点击「运行」，Pico 会自动跟进派单。</Note>
    {!!c.areas.length&&<><CardTitle>业务范围</CardTitle><p className="selectable">{c.areas.map(printable).join(' · ')}</p></>}
    {!!c.preconditions.length&&<><CardTitle>前置条件</CardTitle><ul className="bullets selectable">{c.preconditions.map((x,i)=><li key={i}>{printable(x)}</li>)}</ul></>}
    {!!c.steps.length?<><CardTitle count={c.steps.length}>操作与预期</CardTitle><div className="steps selectable">{c.steps.map((r,i)=><div key={i}><i>{i+1}</i><div><b>{printable(r.action)} {printable(r.target)}</b>{r.expectation&&<p>{printable(r.expectation)}</p>}</div></div>)}</div></>:<Note>具体步骤由执行器定义，可先预览运行计划。</Note>}
    {!!c.gaps.length&&<><CardTitle>覆盖限制</CardTitle><ul className="bullets">{c.gaps.map((x,i)=><li key={i}>{printable(x)}</li>)}</ul></>}
  </Modal>;
}

function QuickTools(){
  const {state:s,go,open,act,job}=useApp();
  const [q,set]=useState('');
  const team=s.team?.enabled;
  const [goal,describe]=useState(''),[pending,wait]=useState(false);
  const check=async()=>{
    if(pending)return;
    wait(true);
    try{await job({type:'codexProject',query:goal.trim()});}finally{wait(false);}
  };
  return <div className="two quick-tools"><Card><CardTitle icon={BookOpen} more={team?'团队知识库':'知识目录'} onMore={()=>team?go('team'):act('open',{kind:'knowledge'})}>业务知识</CardTitle>
    <div className="row"><div className="searchbox grow"><Search size={15}/><input aria-label="检索知识" placeholder="输入业务对象、角色或动作" value={q} onChange={e=>set(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&q.trim()&&!e.nativeEvent.isComposing)job({type:'search',query:q});}}/></div><Btn small disabled={!q.trim()} onClick={()=>job({type:'search',query:q})}>检索</Btn></div>
    <p>{team?(s.team.head?'同时检索团队笔记和项目经验，团队版本 '+s.team.head.slice(0,8)+'。':'团队库尚未完成首次同步，可先检索项目内的业务知识。'):'检索项目内的业务知识和已登记经验。可在团队知识库连接 GitLab。'}</p></Card>
    <Card><CardTitle icon={SquareTerminal} more="服务管理" onMore={()=>go('system',{tab:'services'})}>Codex 项目助手</CardTitle>
      <div className="row"><div className="searchbox grow"><SquareTerminal size={15}/><input aria-label="项目检查目标" placeholder="检查 Skill 和流程版本" value={goal} maxLength={1800} onChange={e=>describe(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void check();}}/></div>
        <Btn small busy={pending} onClick={check}>检查</Btn></div>
      <div className="row wrap"><small className="sub grow">Codex CLI 后台只读检查</small><button className="link" onClick={()=>act('open',{kind:'manual'})}>项目手册</button><button className="link" onClick={()=>act('open',{kind:'skills'})}>Skills</button></div></Card></div>;
}
export function Tools(){
  const {state:s,open}=useApp();
  const req=useRequest(()=>api('tools'),[s.config.workspace,s.projectStatus?.catalogRevision]);
  const [q,set]=useState(''),[filter,choose]=useState('all'),[offset,page]=useState(0);
  const rows=(req.data||[]).filter(r=>(filter==='all'||r.query===(filter==='read'))&&contains(q,r.name,r.description));
  useEffect(()=>page(0),[q,filter]);
  return <Page title="项目工具" extra={<Btn icon={RefreshCw} busy={req.busy} onClick={req.reload}>重新加载</Btn>}>
    <QuickTools/>
    <Card className="tight"><CardTitle icon={Boxes} count={req.data?.length} extra={<span className="sub">来自当前项目的 MCP</span>}>工具箱</CardTitle>
    <div className="row filter-row inside"><SearchBox value={q} onChange={set} placeholder="搜索命令或工具说明"/><div className="spacer"/>
    <Tabs value={filter} onChange={choose} options={[['all','全部'],['read','查询'],['write','执行与变更']]}/></div>
    {req.error?<Note kind="coral">{req.error}</Note>:rows.length?<><div className="tool-list">{rows.slice(offset,offset+20).map(t=><button key={t.name} onClick={()=>open('tool',{tool:t})}>
      <div className="grow"><b className="mono">{t.name}</b><p>{t.description}</p></div><span className={cn('tag',t.query?'blue':'amber')}>{t.query?'查询':'执行'}</span><ChevronRight size={15}/></button>)}</div>
      <Pager offset={offset} limit={20} total={rows.length} change={page}/></>:<Empty icon={Boxes} title={req.busy?'正在读取 MCP 工具…':'没有匹配的工具'}/>}</Card>
  </Page>;
}
export function ToolView({tool:t}){
  const {job,open}=useApp();
  const fields=t.schema.properties||{},initial=Object.fromEntries((t.schema.required||[]).map(k=>{
    const field=fields[k]||{};return [k,field.default??field.enum?.[0]??({boolean:false,object:{},array:[],integer:0,number:0})[field.type]??''];
  }));
  const [args,write]=useState(JSON.stringify(initial,null,2)),[busy,wait]=useState(false),[error,explain]=useState('');
  const [mode,choose]=useState('goal'),[goal,describe]=useState('');
  const assist=mode==='goal'&&!!goal.trim(),needs=(t.schema.required||[]).length>0;
  const run=async()=>{
    if(busy)return;
    explain('');wait(true);
    try{
      if(assist){
        const id=await api('job',{type:'codexTool',tool:t.name,query:goal.trim()});
        open('job',{id});return;
      }
      let payload;
      try{payload=mode==='goal'?{}:JSON.parse(args);}catch{throw new Error('请使用有效的 JSON 对象。');}
      if(!payload||Array.isArray(payload)||typeof payload!=='object')throw new Error('参数需要是 JSON 对象。');
      const missing=(t.schema.required||[]).filter(k=>payload[k]==null||payload[k]==='');
      if(missing.length)throw new Error('请补充 '+missing.join('、'));
      const id=await api('invoke',{name:t.name,args:payload});open('job',{id});
    }catch(e){if(e.message!=='已取消')explain(e.message);}finally{wait(false);}
  };
  return <Modal icon={Braces} title={t.name} width={700} footer={<>
    <Btn ghost icon={SquareTerminal} onClick={()=>job({type:'codexReview',tool:t.name})}>让 Codex 说明</Btn>
    <div className="spacer"/><Btn primary icon={Play} busy={busy} disabled={mode==='goal'&&needs&&!assist} onClick={run}>{assist?'用 Codex 运行':t.query?'查询':'检查并执行'}</Btn></>}>
    <p className="selectable">{t.description}</p>
    {!t.query&&<Note kind="amber">可能执行测试或修改数据。请核对原任务、执行角色和授权，独立接单操作请在指定聊天内完成。</Note>}
    <details className="disclosure"><summary><ChevronRight size={14}/>参数定义 <span className="sub">{Object.keys(fields).length} 项</span></summary><TextResult text={JSON.stringify(t.schema,null,2)}/></details>
    <Tabs aria="填写方式" value={mode} onChange={choose} options={[['goal','描述目标'],['manual','高级参数']]}/>
    {mode==='goal'?<Field label="想完成什么" info={<small>{needs?'由 Codex 准备参数':'可留空，直接使用默认参数'}</small>}>
      <textarea rows="4" aria-label="工具操作目标" value={goal} maxLength={1800} placeholder="说明对象和范围，避免填写账号、密码等敏感信息。" onChange={e=>describe(e.target.value)}/></Field>:
      <Field label="JSON 参数" info={<small>仅保留在当前窗口</small>}><textarea rows="8" className="mono" aria-label="JSON 参数" value={args} onChange={e=>write(e.target.value)} spellCheck={false}/></Field>}
    {error&&<Note kind="coral">{error}</Note>}
  </Modal>;
}
