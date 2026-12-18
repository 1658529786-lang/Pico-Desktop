import React,{useState,useEffect,useMemo} from 'react';
import {ArrowUpRight,Check,CircleCheck,ClipboardCheck,Code2,Database,Download,ExternalLink,Folder,FolderOpen,GitBranch,GitCommitHorizontal,GitFork,KeyRound,MessagesSquare,RefreshCw,Server,ShieldCheck,SquareTerminal,X} from 'lucide-react';
import {api,cn,useApp,format,short,fmtTime,active,Dot,Status,Spinner,Btn,Card,CardTitle,Page,Empty,Note,Tabs,SearchBox,Select,Field,Modal,useRequest,Provider,Breakdown,LabelValue,Pager,TextResult,envNames} from './core.jsx';
import {envChoices,subjects} from './settings.jsx';
import {sourceRef} from '../shared/source-refs.mjs';
const groups={healthhospital:'后端','hospital-web':'前端'};
const defaultRef=(full,subject,environment,channel)=>sourceRef(full,{subject,environment},channel);
function GroupSummary({group,count,local}){
  const {act}=useApp(),back=group==='healthhospital';
  const Icon=back?Database:Code2;
  return <Card className="repo-group"><div className={cn('avatar',back?'violet':'blue')}><Icon size={20}/></div>
    <div className="grow"><div className="row"><b>{group}</b><span className="tag">{groups[group]}</span></div><p>{local} 个本地仓库{count!=null?' · 可访问 '+count+' 个':''}</p></div>
    <Btn small ghost icon={ArrowUpRight} title={'访问 '+group} onClick={()=>act('site',{id:back?'backend':'frontend'})}/></Card>;
}
export function Repos(){
  const {state:s,open,act,go,notify}=useApp();
  const ready=s.config.enabled.includes('gitlab')&&s.config.saved.includes('GITLAB_PAT');
  const last=s.jobs.find(j=>j.type==='git');
  const pending=active(last);
  const local=useRequest(()=>api('git.local'),[s.root,last?.finished],{keep:true});
  const [remote,setRemote]=useState(null),[busy,wait]=useState(false),[q,set]=useState(''),[group,filter]=useState('all'),[offset,page]=useState(0);
  const [marked,mark]=useState({}),[environment,setEnv]=useState(s.config.environment);
  const [subject,setSubject]=useState(s.config.subject||''),[channel,setChannel]=useState('h5');
  const selected=Object.entries(marked).map(([full,branch])=>({full,branch}));
  const changeScope=(region,env,client)=>{
    setSubject(region);setEnv(env);setChannel(client);
    mark(Object.fromEntries(selected.map(r=>[r.full,defaultRef(r.full,region,env,client)])));
  };
  const all=new Map();
  for(const v of remote?.items||[])all.set(v.full,v);
  for(const v of local.data||[])all.set(v.full,{...all.get(v.full),...v});
  const rows=[...all.values()].filter(r=>(group==='all'||group==='local'&&r.exists||group===r.group||group==='selected'&&Object.hasOwn(marked,r.full))&&r.full.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle=r=>{
    const next={...marked};
    if(Object.hasOwn(next,r.full))delete next[r.full];else next[r.full]=defaultRef(r.full,subject,environment,channel);
    mark(next);
  };
  const load=async()=>{
    wait(true);
    try{const r=await api('git.projects');setRemote(r);if(!r.errors.length)notify('已读取 '+r.items.length+' 个可访问仓库');}
    catch(e){notify(e.message,'coral');}finally{wait(false);}
  };
  const sync=async()=>{
    const id=await act('git.sync',{repos:selected});
    if(id)open('job',{id});
  };
  useEffect(()=>page(0),[q,group,remote]);
  useEffect(()=>{if(rows.length<=offset&&offset)page(0);},[rows.length,offset]);
  const allLocal=selected.every(r=>all.get(r.full)?.exists);
  const missing=selected.some(r=>!r.branch.trim());
  return <Page title="代码仓库" extra={<><Btn icon={KeyRound} onClick={()=>go('settings',{tab:'gitlab'})}>{ready?'管理令牌':'配置令牌'}</Btn>
    <Btn icon={RefreshCw} disabled={!ready} busy={busy} primary onClick={load}>{remote?'刷新 GitLab':'加载 GitLab 仓库'}</Btn></>}>
    <div className="two">{Object.keys(groups).map(key=><GroupSummary key={key} group={key} count={remote?.items.filter(x=>x.group===key).length} local={local.data?.filter(x=>x.group===key).length||0}/>)}</div>
    {!ready&&<Note kind="amber">使用自己的 GitLab 个人访问令牌。读取项目与分支需要 read_api，克隆需要 read_repository。已有的本地仓库可以离线核对。</Note>}
    {remote?.errors?.map((v,i)=><Note key={i} kind="amber">{v}</Note>)}
    {local.error&&<Note kind="amber">{local.error}</Note>}
    <div className="row filter-row"><Tabs options={[['all','全部',all.size],['healthhospital','后端'],['hospital-web','前端'],['local','本地'],['selected','已选',selected.length]]} value={group} onChange={filter}/>
      <div className="spacer"/><SearchBox value={q} onChange={set} placeholder="搜索组或项目名称"/></div>
    <Card className="tight repo-card">
      <div className="row inside wrap"><span className="sub">主体</span>
        <Select aria-label="仓库主体" value={subject} options={[['','选择主体'],...subjects.slice(1)]} onChange={v=>changeScope(v,environment,channel)}/>
        <span className="sub">环境</span><Select aria-label="仓库目标环境" value={environment} options={envChoices} onChange={v=>changeScope(subject,v,channel)}/>
        {Object.hasOwn(marked,'hospital-web/hospital-uni')&&<Select aria-label="患者端" value={channel} options={[['h5','患者 H5'],['app','患者 App']]} onChange={v=>changeScope(subject,environment,v)}/>}
        <span className="spacer"/>
      {last&&<Btn small ghost icon={SquareTerminal} onClick={()=>open('job',{id:last.id})}>{pending?'正在同步':'同步记录'}</Btn>}
      <Btn small ghost icon={RefreshCw} busy={local.busy} title="扫描本地仓库" onClick={local.reload}/></div>
      {rows.length?<div className="repo-list">{rows.slice(offset,offset+15).map(r=>{
        const checked=Object.hasOwn(marked,r.full);
        const name=r.full.split('/').at(-1);
        const change=branch=>mark(old=>({...old,[r.full]:branch}));
        return <div key={r.full} className={cn('repo-row',checked&&'selected')}>
          <label className="row grow"><input type="checkbox" aria-label={'选择 '+r.full} checked={checked} onChange={()=>toggle(r)}/>
            <div className="grow"><strong className="ellipsis" title={name}>{name} {r.archived?'· 已归档':''}</strong><div className="sub ellipsis" title={r.full}>{r.full}</div></div></label>
          {checked?<div className="branch-input"><GitBranch size={14}/><input value={marked[r.full]} aria-label={r.full+' 分支'} onChange={e=>change(e.target.value)} placeholder="远端分支"/>
            <Btn small ghost icon={ArrowUpRight} title="选择远端分支" disabled={!ready} onClick={()=>open('branch',{repo:r,change})}/></div>:<span className="sub ellipsis">{r.branch?'默认 '+r.branch:''}</span>}
          <span className={cn('row repo-state',r.exists?'mint':'sub')}><Dot kind={r.exists?'mint':'dim'}/>{r.exists?'本地':'远端'}</span>
          <Btn small ghost icon={GitCommitHorizontal} title="核对本地提交" disabled={!r.exists} onClick={()=>open('commit',{repo:r,branch:marked[r.full]||defaultRef(r.full,subject,environment,channel)})}/>
          <Btn small ghost icon={FolderOpen} title="打开本地目录" disabled={!r.exists} onClick={()=>act('open',{kind:'repo',full:r.full})}/>
        </div>;
      })}</div>:<Empty icon={GitFork} title={busy||local.busy?'正在读取仓库…':all.size?'没有匹配的仓库':remote?'尚未发现仓库':'连接自己的 GitLab 账号'}
        desc={all.size?'调整筛选条件或关键词。':'加载两个组内有权访问的仓库，勾选需要的项目和环境分支。前后端可以一起交给 Claude Code。'}>
        {!all.size&&!remote&&!busy&&<Btn icon={ready?RefreshCw:KeyRound} small onClick={ready?load:()=>go('settings',{tab:'gitlab'})}>{ready?'加载仓库':'填写个人令牌'}</Btn>}</Empty>}
      <Pager offset={offset} limit={15} total={rows.length} change={page}/>
    </Card>
    <div className="repo-footer"><div className="grow"><b>已选 {selected.length} 项</b>
      {selected.length>0&&<button className="link" onClick={()=>mark({})}>清空</button>}
      <div className={cn('sub ellipsis',missing&&'amber')} title={s.root}>{missing?'选择主体或核对未匹配仓库的远端分支':s.root}</div></div>
      <Btn icon={Download} disabled={!ready||!selected.length||missing||pending} onClick={sync}>{pending?'同步中…':'克隆或更新'}</Btn>
      <Btn primary disabled={!selected.length||!allLocal||missing||pending} title={allLocal?'生成可审核的白盒说明':'请先将已选仓库克隆到本机'} onClick={()=>open('brief',{repos:selected,environment,region:subject})}><Provider id="claude" size={16}/>交给 CC</Btn>
    </div><p className="footnote">按主体、环境和仓库匹配分支。只读取远端代码，保留已有分支和工作区。用于白盒分析的提交与实际部署版本需分别核对。</p>
  </Page>;
}
export function BranchPicker({repo,change}){
  const {dismiss}=useApp(),[q,set]=useState('');
  const req=useRequest(()=>api('git.branches',{full:repo.full}),[repo.full]);
  const rows=(req.data||[]).filter(x=>x.name.toLowerCase().includes(q.toLowerCase()));
  return <Modal title="选择远端分支" icon={GitBranch} subtitle={repo.full} width={540}>
    <SearchBox autoFocus value={q} onChange={set} placeholder="筛选分支名称"/>
    {req.error?<Note kind="amber">{req.error}</Note>:rows.length?<div className="target-list">{rows.map(r=><button key={r.name} className="row" onClick={()=>{change(r.name);dismiss();}}>
      <b className="ellipsis">{r.name}</b>{r.default&&<span className="tag mint">默认</span>}<span className="spacer"/><small className="mono">{r.commit?.slice(0,10)}</small></button>)}</div>:
      <Empty compact title={req.busy?'正在读取分支…':'没有匹配的分支'}/>}
  </Modal>;
}
export function CommitDetail({repo,branch}){
  const {act}=useApp();
  const req=useRequest(()=>api('git.inspect',{full:repo.full,branch}),[repo.full,branch]);
  const r=req.data;
  return <Modal title="核对本地提交" icon={GitCommitHorizontal} subtitle={repo.full} width={640}
    footer={<><Btn small icon={RefreshCw} onClick={req.reload}>重新读取</Btn><div className="spacer"/><Btn icon={FolderOpen} onClick={()=>act('open',{kind:'repo',full:repo.full})}>本地目录</Btn></>}>
    {req.error?<Note kind="amber">{req.error}</Note>:!r?<Spinner/>:!r.verified?<Note kind="amber">无法确认仓库的 origin 与指定的 GitLab 项目一致。请检查本地目录与远端地址。</Note>:<>
      <LabelValue label="本地路径"><span className="selectable">{r.dir}</span></LabelValue>
      <LabelValue label="当前分支">{r.branch||'分离的 HEAD'} · {r.dirty?'有本地改动':'已跟踪文件无改动'}</LabelValue>
      <LabelValue label="本地提交"><code className="selectable">{r.commit}</code><CopyBtn text={r.commit}/></LabelValue>
      <LabelValue label="目标引用">origin/{r.ref}</LabelValue>
      <LabelValue label="远端提交">{r.remoteCommit?<><code className="selectable">{r.remoteCommit}</code><CopyBtn text={r.remoteCommit}/></>:'尚未获取'}</LabelValue>
      <Note kind={r.commit===r.remoteCommit&&!r.dirty?'mint':'amber'}>{r.commit===r.remoteCommit&&!r.dirty?'本地已跟踪内容与目标引用一致。':'本地工作树与目标可能存在差异。'} 此处读取本地记录的远端引用，最新提交请先同步。</Note></>}
  </Modal>;
}
export function Brief({repos,environment,region}){
  const {state:s,open,act}=useApp();
  const [subject,set]=useState(region||s.config.subject),[question,write]=useState(''),[taskId,choose]=useState(''),[text,show]=useState(''),[busy,wait]=useState(false);
  const generate=async()=>{
    wait(true);
    try{const r=await act('git.brief',{repos,subject,environment:envNames[environment],question,taskId});if(r)show(r);}finally{wait(false);}
  };
  return <Modal title="Claude Code 白盒核对" subtitle={repos.length+' 个仓库 · '+envNames[environment]} width={710}
    footer={text?<><Btn ghost onClick={()=>show('')}>返回编辑</Btn><span className="spacer"/>
      <Btn primary icon={MessagesSquare} onClick={()=>open('relay',{text,prefer:'claude'})}>由 Codex 转交</Btn></>:<>
      <span className="sub grow">{s.config.enabled.includes('gitlab')&&s.config.saved.includes('GITLAB_PAT')?'将向 GitLab 核对所选分支最新提交':'使用本地记录的远端提交，稍后需核对'}</span><Btn primary busy={busy} disabled={!question.trim()} icon={ClipboardCheck} onClick={generate}>生成并核对</Btn></>}>
    {text?<><TextResult text={text}/><Note>核对分支和提交后，Codex CLI 会通过 Pico HUD 将以上内容发给选定的 Claude Code 会话。</Note></>:<>
    <div className="stack repo-summary">{repos.map(x=><div className="row" key={x.full}><GitBranch size={14}/><span className="grow ellipsis">{x.full}</span><span className="tag">{x.branch}</span></div>)}</div>
    <Field label="关联原任务" info={<small>可选</small>}><Select aria-label="关联原任务" value={taskId} onChange={v=>{choose(v);const t=s.tasks.find(x=>x.id===v);if(t?.subject)set(t.subject);}} options={[['','不关联'],...s.tasks.filter(t=>!t.environment||t.environment===environment).map(t=>[t.id,t.title+' · '+t.id.slice(-8)])]}/></Field>
    <Field label="主体"><input aria-label="主体" value={subject} onChange={e=>set(e.target.value)} placeholder="填写适用地域与业务主体"/></Field>
    <Field label="核对问题与脱敏证据"><textarea rows={6} aria-label="核对问题与脱敏证据" value={question} maxLength="5000" onChange={e=>write(e.target.value)} placeholder="说明要核对的入口、业务预期、现场结果和待查问题。"/></Field>
    <Note>交接内容包含 GitLab 链接、本机绝对路径、目标分支和提交，不包含个人令牌。请先同步并确认部署版本。</Note></>}
  </Modal>;
}
