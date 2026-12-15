import React,{useState,useEffect,useRef} from 'react';
import {ArrowUpRight,ArrowRight,BookOpen,BookMarked,Check,CheckCircle2,ChevronRight,ChevronDown,Cloud,CloudOff,CloudUpload,FileText,FolderOpen,GitBranch,GitMerge,GitPullRequest,History,KeyRound,Library,LockKeyhole,PenLine,Plus,RefreshCw,RotateCcw,Save,Search,ShieldCheck,TriangleAlert} from 'lucide-react';
import {api,cn,useApp,fmtTime,ago,Dot,Spinner,Btn,Page,Card,CardTitle,Empty,Tabs,SearchBox,Pager,Note,Modal,Field,CopyBtn,useRequest} from './core.jsx';
const labels={clean:'已同步',local:'待提交',conflict:'有冲突',deleted:'本地缺失',invalid:'无法读取',incoming:'待更新',pending:'待合并',retired:'已归档'};
const colors={local:'blue',clean:'mint',pending:'violet',conflict:'amber',deleted:'coral',invalid:'coral',incoming:'amber'};
const mrLabels={opened:'等待合并',locked:'正在合并',closed:'已关闭',merged:'已合并',branch:'查看分支与合并请求'};
const needsReview=r=>['conflict','deleted','invalid'].includes(r.state)||!!r.issues?.length;
const canSend=r=>r.state==='local'&&!needsReview(r)&&!r.submitted;
const isMap=n=>n.endsWith('.canvas');
const template=title=>'# '+title+'\n\n## 适用范围\n\n主体、角色、环境与版本\n\n## 业务规则\n\n入口、前置条件、状态变化与例外\n\n## 来源与核验范围\n\n区分需求、源码与现场结果。只记录脱敏后的证据入口。\n';
function TeamArt(){
  return <div className="book-art" aria-hidden="true"><i/><i/><div><BookOpen size={31} strokeWidth={1.6}/></div><span><Check size={14} strokeWidth={3}/></span></div>;
}
function Disconnected(){
  const {state:s,act,go}=useApp();
  const saved=s.config.saved?.includes('GITLAB_PAT');
  return <Page title="团队知识库" extra={<Btn ghost icon={ArrowUpRight} onClick={()=>act('site',{id:'team'})}>打开 GitLab</Btn>}>
    <Card className="team-off">
      <TeamArt/>
      <h2>{saved?'启用团队知识库':'连接团队知识库'}</h2>
      <p><LockKeyhole size={13}/>health-ai/qa-knowledge</p>
      <p>{saved?'开启同步即可继续使用已保存的个人令牌。':'在设置中填入一次 GitLab 个人访问令牌，即可查阅和维护团队笔记。'}</p>
      <Btn primary icon={saved?BookOpen:KeyRound} onClick={()=>go('settings',{tab:'gitlab'})}>{saved?'前往启用':'设置个人令牌'}<ArrowRight size={15}/></Btn>
    </Card>
    <div className="team-benefits">{[[RefreshCw,'自动更新','启动、提测及每 15 分钟检查共享版本。'],[PenLine,'本地编辑','在 Pico 或 Obsidian 中维护同一份笔记。'],[GitPullRequest,'审核后共享','勾选要提交的笔记，合并后全员可同步。']].map(([I,h,d])=><Card key={h}><I size={17}/><b>{h}</b><p>{d}</p></Card>)}</div>
  </Page>;
}
function Requests({entries}){
  const {act}=useApp();
  if(!entries.length)return <Empty icon={GitPullRequest} title="暂无提交记录" desc="从待提交列表选中笔记，核对后提交到 GitLab。"/>;
  return <div className="note-list">{entries.map(r=><button key={r.branch} className="revision" onClick={()=>act('team.request',{branch:r.branch})}>
    {r.state==='merged'?<GitMerge className="mint" size={17}/>:<GitPullRequest className="violet" size={17}/>}
    <span className="grow"><b className="ellipsis">{r.title}</b><small className="ellipsis">{fmtTime(r.at,true)} · {r.count} 篇 · {r.branch}</small></span>
    <span>{r.iid?'!'+r.iid+' · ':''}{mrLabels[r.state]||r.state}</span><ArrowUpRight size={15}/></button>)}</div>;
}
export function Team(){
  const {state:s,act,open,go,notify}=useApp(),t=s.team;
  const [q,query]=useState(''),[tab,filter]=useState('all'),[offset,setOffset]=useState(0);
  const [picked,pick]=useState([]),[seq,revise]=useState(0);
  const reload=()=>revise(n=>n+1);
  const {data,busy,error}=useRequest(()=>api('team.list',{query:q}),[q,t?.head,t?.at,t?.changes,t?.conflicts,seq],{delay:q?220:0,keep:true,disabled:!t?.enabled});
  useEffect(()=>{setOffset(0);},[q,tab]);
  useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))reload();},30000);return()=>clearInterval(timer);},[]);
  if(!t?.enabled)return <Disconnected/>;
  const all=data?.rows||[];
  const modifications=all.filter(r=>r.state==='local');
  const issues=all.filter(needsReview);
  const list={all,local:modifications,review:issues,history:[]}[tab];
  const page=Math.max(0,Math.min(offset,Math.floor((list.length-1)/10)*10));
  const refresh=async()=>{
    const result=await act('team.sync');
    if(result&&!result.error)notify('团队知识库已是最新版本');
    reload();
  };
  const options=[['all','全部笔记',all.length],['local','待提交',modifications.length],['review','待处理',issues.length],['history','提交记录']];
  const select=r=>pick(current=>current.some(i=>i.name===r.name)?current.filter(i=>i.name!==r.name):[...current,r]);
  const edit=(row)=>open('note',{row,reload});
  const submit=()=>open('submission',{rows:picked,reload:()=>{pick([]);filter('history');query('');reload();}});
  return <Page title="团队知识库" className="team-page" extra={<>
    <Btn icon={FolderOpen} title="打开本地知识库，可直接用 Obsidian 打开此目录" onClick={()=>act('team.open')}>本地目录</Btn>
    <Btn icon={RefreshCw} busy={t.busy} onClick={refresh}>同步</Btn>
    <Btn primary icon={Plus} onClick={()=>edit()} disabled={t.busy}>新建笔记</Btn></>}>
    <Card className="team-head">
      <div className={cn('team-cloud',t.error&&'warning')}>{t.error?<CloudOff size={23}/>:t.busy?<Spinner size={21}/>:<Cloud size={23}/>}</div>
      <div className="grow">
        <button className="team-project" onClick={()=>act('site',{id:'team'})}><LockKeyhole size={13}/>{t.project}<ArrowUpRight size={13}/></button>
        <p>{t.busy?'正在同步':t.error?t.head?'使用上次同步的版本':'尚未完成同步':t.at?'上次同步于 '+fmtTime(t.at,true):'等待第一次同步'}<i/>每 15 分钟自动检查</p>
      </div>
      {t.head&&<span className="team-sha"><GitBranch size={14}/>{t.branch}<code>{t.head.slice(0,8)}</code></span>}
      <Btn small ghost icon={History} onClick={()=>filter('history')}>{t.pending?'待合并 '+t.pending:'提交记录'}</Btn>
    </Card>
    {(error||t.error)&&<Note kind="amber">{error||t.error} <button className="link" onClick={()=>go('settings',{tab:'gitlab'})}>连接设置<ChevronRight size={13}/></button></Note>}
    <div className="team-toolbar">
      <Tabs value={tab} options={options} onChange={filter}/>
      {tab!=='history'&&<SearchBox placeholder="搜索标题、路径和正文" value={q} onChange={query}/>}
    </div>
    {picked.length>0&&tab!=='history'&&<div className="picked"><CheckCircle2 size={16}/><b>已选 {picked.length} 篇</b><button onClick={()=>pick([])}>取消选择</button><span className="spacer"/>
      <Btn small primary icon={CloudUpload} disabled={t.busy||!t.head} onClick={submit}>预览并提交</Btn></div>}
    <Card className="team-table">{tab==='history'?<Requests entries={t.submissions}/>:!data&&busy?<Empty compact title="正在读取笔记…"/>:
      list.length?<><div className="note-list">{list.slice(page,page+10).map(r=>{
        const selected=picked.some(p=>p.name===r.name),issue=r.issues?.[0];
        return <div className="note-item" key={r.name}>
          {canSend(r)?<input type="checkbox" aria-label={'选择 '+r.name} checked={selected} onChange={()=>select(r)}/>:<FileText size={16} className={isMap(r.name)?'blue':'muted'}/>}
          <button title={r.name} onClick={()=>edit(r)}>
            <span className="grow"><b className="ellipsis">{r.heading}</b><small className="ellipsis">{r.name}</small></span>
            <span className={cn('note-status',issue?'amber':colors[r.state])}><Dot kind={issue?'amber':colors[r.state]}/>{issue?'需核对':r.submitted&&r.state==='local'?'投稿后有修改':labels[r.state]}</span>
            <ChevronRight className="muted" size={15}/>
          </button>
        </div>;
      })}</div><Pager total={list.length} limit={10} offset={page} change={setOffset}/></>:<Empty icon={q?Search:tab==='review'?CheckCircle2:BookOpen}
        title={q?'没有匹配的笔记':tab==='review'?'没有待处理的冲突或脱敏项':tab==='local'?'没有待提交的修改':t.busy?'正在同步团队笔记':'尚未加载团队笔记'}
        desc={q?'试试更短的关键词。':tab==='local'?'保存的新笔记或对已有笔记的修改会出现在这里。':'本地草稿只在你确认提交时上传。'}/>}
    </Card>
    <p className="helper"><ShieldCheck size={14}/>提交前请检查笔记内容，移除账号、凭据和原始测试数据。合并后团队成员可以同步。</p>
  </Page>;
}
function Problem({issue}){
  return issue?<Note kind="amber">{issue.line?'第 '+issue.line+' 行 · ':''}{issue.reason}。请先在本地核对并脱敏。</Note>:null;
}
export function NoteEditor({row,reload}){
  const {dismiss,notify}=useApp();
  const [path,name]=useState(row?.name||''),[body,edit]=useState(''),[busy,wait]=useState(false),[error,fail]=useState(''),[confirm,ask]=useState('');
  const [compare,both]=useState(!!row?.remote&&['conflict','deleted','local','pending'].includes(row.state));
  const {data,busy:loading,error:problem}=useRequest(()=>api('team.read',{name:row.name}),[],{disabled:!row});
  useEffect(()=>{if(data)edit(data.text);},[data]);
  const dirty=body!==(data?.text||'')||!row&&path.trim();
  const readonly=!!row&&isMap(row.name);
  const conflict=data?.state==='conflict', canEdit=!readonly&&!problem&&(!row||data);
  const save=async(restore=false)=>{
    wait(true);fail('');ask('');
    try{
      const id=/\.md$/i.test(path.trim())?path.trim():path.trim()+'.md';
      if(!row&&!path.trim())throw Error('请填写笔记名称。');
      await api('team.edit',{name:id,text:body,hash:data?.hash||'',remoteHash:data?.remoteHash||'',restore,resolveConflict:conflict});
      notify(restore?'已恢复共享版本，原稿已备份':'已保存到本地知识库');reload();dismiss();
    }catch(e){fail(e.message);}finally{wait(false);}
  };
  const close=()=>{if(busy)return;if(dirty)ask('leave');else dismiss();};
  return <Modal close={close} icon={BookOpen} title={row?row.heading:'新建笔记'} subtitle={row?.name} width={compare?1010:745}
    footer={confirm?<><span className="grow">{({leave:'放弃未保存的修改？',restore:'用共享版本替换本地笔记？原稿会备份。',resolve:'已将双方改动合并到本地稿中？'})[confirm]}</span><Btn onClick={()=>ask('')}>取消</Btn><Btn primary onClick={()=>confirm==='leave'?dismiss():save(confirm==='restore')}>确认</Btn></>:<>
      {data?.remoteHash&&canEdit&&<Btn ghost icon={RotateCcw} disabled={busy} onClick={()=>ask('restore')}>恢复共享版</Btn>}
      <span className="spacer"/><Btn ghost onClick={close} disabled={busy}>关闭</Btn>
      {canEdit&&<Btn primary icon={Save} busy={busy} disabled={!body.trim()||(!dirty&&!conflict)} onClick={()=>conflict?ask('resolve'):save()}>{conflict?'保存合并稿':'保存到本地'}</Btn>}
    </>}>
    {!row&&<Field label="笔记名称" info={<button className="link" onClick={()=>{if(!body.trim())edit(template(path.replace(/\.md$/i,'').split('/').at(-1)||'业务主题'));}} disabled={!!body.trim()}>使用团队模板</button>}
      help="可用 / 创建分类目录，文件后缀 .md 会自动补齐。"><input aria-label="笔记名称" value={path} placeholder="业务知识/主题名称" onChange={e=>name(e.target.value)}/></Field>}
    {loading&&row&&<Spinner/>}{problem&&<Note kind="coral">{problem}</Note>}
    {conflict&&<Note kind="amber">本地与共享版本都有变化。请对照两版，合并到本地稿再保存。{!data.remoteHash&&' 该笔记已从共享版本移除。'}</Note>}
    {data?.state==='deleted'&&<Note kind="amber">本地文件已移除。可以恢复共享版本，Pico 不会向远端提交删除操作。</Note>}
    <Problem issue={data?.issues?.[0]}/>
    {(!row||data)&&<><div className="row"><strong>{readonly?'业务地图':data?.state==='clean'?'笔记正文':'本地稿'}</strong>
      <span className="sub">{body.length} 字</span><span className="spacer"/>{body&&<CopyBtn text={body} title="复制笔记"/>}
      {data?.remoteHash&&!readonly&&<Btn small onClick={()=>both(!compare)}>{compare?'收起对照':'对照共享版'}</Btn>}</div>
      <div className={cn('note-editor',compare&&'compare')}>
        <textarea aria-label="笔记正文" readOnly={readonly||busy} placeholder="输入已脱敏的 Markdown 笔记…" value={body} onChange={e=>edit(e.target.value)} spellCheck={false}/>
        {compare&&<div><strong>共享版</strong><pre className="selectable">{data?.remote||'暂无共享版本'}</pre></div>}
      </div></>}
    {error&&<Note kind="coral">{error}</Note>}
  </Modal>;
}
export function Submission({rows,reload}){
  const {notify,dismiss}=useApp();
  const [title,describe]=useState(rows.length>1?'更新 '+rows.length+' 篇团队笔记':('更新 '+rows[0].heading).slice(0,90)),[error,fail]=useState(''),[sending,send]=useState(false);
  const {data,busy,error:problem}=useRequest(async()=>{
    const all=[];
    for(const row of rows){
      const item=await api('team.read',{name:row.name});
      if(item.hash!==row.hash||item.remoteHash!==row.remote||item.state!=='local'||item.issues.length)throw Error('选中的笔记已发生变化，请取消选择后重新核对。');
      all.push(item);
    }
    return all;
  },[]);
  const publish=async()=>{
    send(true);fail('');
    try{
      const selection=rows.map(({name,hash,remote})=>({name,hash,remote}));
      const result=await api('team.publish',{rows:selection,title});
      notify(result.state==='branch'?'分支已推送，请在 GitLab 核对合并请求':'已提交，请等待合并');
      reload();dismiss();
    }catch(e){if(e.message!=='已取消')fail(e.message);}finally{send(false);}
  };
  return <Modal title="核对并提交" width={795} icon={GitPullRequest} close={()=>!sending&&dismiss()} subtitle="health-ai/qa-knowledge · 创建贡献分支，并向默认分支请求合并"
    footer={<><span className="grow helper"><ShieldCheck size={15}/>仅提交所选的 {rows.length} 篇笔记</span><Btn ghost onClick={dismiss} disabled={sending}>取消</Btn><Btn primary icon={CloudUpload} busy={sending} disabled={!data||!title.trim()} onClick={publish}>提交审核</Btn></>}>
    <Field label="提交说明"><input value={title} aria-label="提交说明" maxLength={100} onChange={e=>describe(e.target.value)}/></Field>
    {busy&&<Spinner/>}{(problem||error)&&<Note kind="coral">{problem||error}</Note>}
    <div className="send-list">{data?.map((r,i)=><details key={r.name} open={i===0}><summary>{r.remote?'修改':'新增'} · {r.name}</summary>
      <div className={cn('note-editor',r.remote&&'compare')}><div><strong>将要提交的内容</strong><pre className="selectable">{r.text}</pre></div>
      {r.remote&&<div><strong>当前共享版</strong><pre className="selectable">{r.remote}</pre></div>}</div></details>)}</div>
    <Note>请确认内容没有包含真实身份、账号、密钥或原始业务记录。上传后，项目成员可在贡献分支查看。</Note>
  </Modal>;
}
