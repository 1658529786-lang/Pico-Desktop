import {requirementHistory} from '../shared/requirements.mjs';
import {DeviceCheck,Phone} from './devices.jsx';
import {Reply} from './conversations.jsx';
import React,{useEffect,useState,useMemo,useRef} from 'react';
import {ArrowLeft,ArrowRight,ArrowUpRight,BookOpen,Box,ChevronRight,ChevronDown,Check,CheckCircle2,CircleAlert,Clock,FileText,FileSpreadsheet,FolderOpen,History,Image as ImageIcon,Layers,ListChecks,ListTree,Paperclip,Pin,PinOff,Pause,Play,Plus,RotateCcw,RefreshCw,Search,Square,SquareTerminal,Timer,Trash2,Workflow,X} from 'lucide-react';
import {api,cn,useApp,format,percent,fmtTime,ago,elapsed,active,channel,envNames,labelStatus,roleName,tone,Dot,Status,Spinner,Btn,Card,CardTitle,Page,Empty,Note,Tabs,Toggle,SearchBox,Select,Field,Bar,Ring,Modal,useRequest,Breakdown,LabelValue,Pager,TextResult,CopyBtn} from './core.jsx';
import {Scope,TaskRows,TaskAvatar,ContinueCase} from './overview.jsx';
import {subjects,envChoices} from './settings.jsx';
import {safeReport} from './diagnostics.jsx';
import {hasDesktopDocument} from '../shared/prd-links.mjs';
import {Criteria,checkLabel} from './Criteria.jsx';
import {RunTiming} from './run-timing.jsx';
import {executing,needsAction,progressState,jobStep,progressHint,dispatchSummary} from './task-progress.mjs';

const filters={all:()=>true,trash:()=>true,paused:t=>t.status==='paused',live:executing,
  waiting:t=>['queued','waiting','stale'].includes(progressState(t)),needs:needsAction,
  issues:t=>['error','failed','partial'].includes(progressState(t)),closed:t=>['passed','finished'].includes(t.status)};
const matches=(q,arr)=>!q.trim()||arr.join(' ').toLowerCase().includes(q.trim().toLowerCase());
function TaskActions({run,task,compact=false,modal=false}){
  const {act,notify,dismiss}=useApp();
  const [pending,set]=useState('');
  const waiting=run?.pausing,disabled=!!(pending||waiting||run?.stopping);
  async function perform(action){
    if(disabled)return;
    set(action);
    try{
      const ok=await act('task.'+action,run?{jobId:run.id}:{id:task.id});
      if(!ok)return;
      if(action==='trash'&&modal)dismiss();
      notify(action==='pause'?'已暂停派单，进度保存后可继续':'已移入本机回收站');
    }finally{set('');}
  }
  return <div className="row task-actions">
    {run&&<Btn small={compact} busy={!waiting&&pending==='pause'} disabled={disabled} icon={Pause} onClick={()=>perform('pause')}
      title={waiting?'已停止后续派单。当前操作收尾并释放资源后可继续。':'保留当前提测，稍后继续'}>{waiting?'已暂停派单':'暂停'}</Btn>}
    <Btn small={compact} ghost icon={Trash2} className="remove-task" disabled={disabled} busy={pending==='trash'} title={run?'暂停并删除任务':'移入本机回收站'}
      aria-label="删除任务" onClick={()=>perform('trash')}>{compact?null:'删除'}</Btn>
  </div>;
}
function RecycledTasks({items}){
  const {act,notify}=useApp();
  const [busy,set]=useState('');
  async function restore(id){
    set(id);
    try{if(await act('task.restore',{id}))notify('任务已恢复，运行状态保持不变');}finally{set('');}
  }
  return <div className="tasklist">{items.map(t=><div key={t.id} className="task-row recycled-task">
    <TaskAvatar task={t}/><div className="grow"><strong className="ellipsis" title={t.title}>{t.title}</strong>
      <div className="sub ellipsis"><Scope task={t}/> · {fmtTime(t.deletedAt,true)} 删除</div></div>
    <Status value={progressState(t)}/><Btn small icon={RotateCcw} disabled={!!busy} busy={busy===t.id} onClick={()=>restore(t.id)}>恢复</Btn>
  </div>)}</div>;
}
function JobRows({items}){
  const {open}=useApp();
  return <div className="tasklist jobrows">{items.map(j=><div key={j.id} className="job-item"><button className="task-row" onClick={()=>open('job',{id:j.id})}>
    <div className={cn('avatar',tone(j.state))}>{active(j)?<Spinner size={17}/>:<SquareTerminal size={17}/>}</div>
    <div className="grow"><strong className="ellipsis">{j.label}</strong>
    <div className="sub ellipsis">{[j.pid?'PID '+j.pid:'',j.port?'端口 '+j.port:'',jobStep(j),j.note].filter(Boolean).join(' · ')||fmtTime(j.started,true)}</div></div>
    {j.percent!=null&&<span className="mint">{j.percent}%</span>}<Status value={progressState(j)}/><time>{ago(j.finished||j.started)}</time><ChevronRight size={14} className="end-chevron"/></button>
    {j.type==='codexTest'&&active(j)&&<TaskActions run={j} compact/>}</div>)}</div>;
}
export function Tasks({route}){
  const {state:s,open,act}=useApp();
  const [filter,choose]=useState(route.filter||'all'),[q,set]=useState(''),[offset,page]=useState(0),[kind,scope]=useState('');
  const busy=s.jobs.filter(active);
  const trash=filter==='trash';
  const rows=(trash?s.trash||[]:s.tasks).filter(t=>(trash||!kind||kind===t.kind)&&matches(q,[t.title,t.id,t.step,t.subject,...t.channels.map(channel)]));
  const filtered=filter==='jobs'?s.jobs.filter(j=>matches(q,[j.label,j.step,j.note,j.taskId,j.pid])):rows.filter(filters[filter]);
  const list=filtered.slice(offset,offset+25);
  const tabs=[['all','全部',rows.length],['live','执行中'],['paused','已暂停',rows.filter(filters.paused).length||undefined],['waiting','排队与等待'],['needs','需处理',rows.filter(needsAction).length||undefined],['issues','未通过与异常'],['closed','已完成'],['jobs','本地操作',s.jobs.length]];
  useEffect(()=>page(0),[q,kind,filter]);
  useEffect(()=>{if(offset>=filtered.length&&offset>0)page(0);},[filtered.length,offset]);
  const jobs=busy.filter(j=>filter!=='live'||!j.daemon&&progressState(j)!=='waiting').filter(j=>matches(q,[j.label,j.step,j.note,j.taskId,j.pid]));
  return <Page title={trash?'回收站':'任务中心'} extra={<><Btn ghost icon={trash?ArrowLeft:Trash2} onClick={()=>{choose(trash?'all':'trash');set('');scope('');}}>{trash?'返回任务中心':'回收站'+(s.trash?.length?' · '+s.trash.length:'')}</Btn>
    <Btn icon={FolderOpen} onClick={()=>act('open',{kind:'outputs'})}>输出目录</Btn>
    <Btn primary icon={Plus} onClick={()=>open('intake')}>新建提测</Btn></>}>
    {s.taskError&&<Note kind="amber">{s.taskError}</Note>}
    {(s.projectError||s.issues.length>0)&&<Note kind="amber">{s.projectError||s.issues.join(' · ')}</Note>}
    {jobs.length>0&&['all','live'].includes(filter)&&<Card className="tight"><CardTitle icon={SquareTerminal} count={jobs.length} more="操作记录" onMore={()=>choose('jobs')}>本地操作</CardTitle><JobRows items={jobs}/></Card>}
    {trash?<Note>仅从这台电脑的任务列表移除。原始需求、附件和报告仍然保留，恢复后不会自动运行。</Note>:<div className="row filter-row task-filters"><Tabs value={filter} options={tabs} onChange={choose}/><div className="spacer"/>
      {filter!=='jobs'&&<Select aria-label="任务来源" value={kind} onChange={scope} options={[['','所有来源'],...[...new Set(s.tasks.map(t=>t.kind))].map(v=>[v,v])]}/>}
    </div>}
    <Card className="tight">
      <div className="row filter-row inside"><SearchBox value={q} onChange={set} placeholder={filter==='jobs'?'搜索操作、进程号':'搜索标题、任务 ID、主体或渠道'}/><div className="spacer"/><span className="sub">{s.scanning?'正在扫描…':filter==='jobs'?'本次使用期间 · '+filtered.length+' 条':(trash?'最近删除 · ':'优先展示进行中的任务 · ')+filtered.length+' 项'}</span></div>
      {list.length?(trash?<RecycledTasks items={list}/>:filter==='jobs'?<JobRows items={list}/>:<TaskRows items={list}/>):<Empty icon={ListChecks} title={s.scanning?'正在读取…':q?'没有匹配结果':trash?'回收站为空':filter==='paused'?'暂无已暂停的任务':filter==='jobs'?'暂无本地操作':'这里还没有任务'} desc={q?'尝试更短的关键词。':trash?'删除的任务可以在这里恢复。':filter==='paused'?'运行中点「暂停」，稍后可以从这里继续。':filter==='all'?'从需求原文开始，登记验收项并跟进派单。':'任务和本地进程的变化会自动更新。'}>
        {q?<Btn small onClick={()=>set('')}>清空搜索</Btn>:filter==='all'?<Btn small icon={Plus} onClick={()=>open('intake')}>新建提测</Btn>:<Btn small onClick={()=>choose('all')}>{trash?'返回任务中心':'显示全部'}</Btn>}</Empty>}
      <Pager total={filtered.length} limit={25} offset={offset} change={page}/>
    </Card>
  </Page>;
}
function intakeBody(form){
  const {files=[],jobId,needsScope,...fields}=form;
  const sheet=files.length===1&&files[0].kind==='sheet'&&!form.text?.trim();
  return {...fields,fileIds:files.map(f=>f.id),...(!sheet&&{sheet:'',range:''})};
}
export function Intake({reason}){
  const {state:s,dismiss,job,act,draft}=useApp();
  const [form,update]=useState(()=>({text:'',files:[],title:'',subject:s.config.subject,environment:s.config.environment,fresh:false,...draft.current,needsScope:reason==='scope'}));
  const set=p=>update(old=>({...old,...p,jobId:undefined}));
  const [pending,wait]=useState(false),[drop,highlight]=useState(false),[error,show]=useState('');
  const files=form.files||[],text=form.text||'';
  const mac=s.platform==='darwin',taking=useRef(false),attempt=useRef(0);
  useEffect(()=>{
    if(!mac||pending||taking.current||!s.finderCount||attempt.current===s.finderRevision)return;
    attempt.current=s.finderRevision;
    taking.current=true;wait(true);show('');
    void api('prd.finder',{ids:files.map(f=>f.id)}).then(rows=>{
      if(rows?.length)set({files:[...files,...rows],sheet:'',range:''});
    }).catch(e=>show(e.message)).finally(()=>{taking.current=false;wait(false);});
  },[mac,s.finderCount,s.finderRevision,pending]);
  useEffect(()=>{draft.current=form;},[form]);
  function discard(){
    for(const f of files)void act('prd.remove',{id:f.id});
    draft.current=null;dismiss();
  }
  const ready=!!files.length||!!text.trim();
  const env=envChoices.find(([id])=>id===form.environment)?.[1];
  const sheet=files.length===1&&files[0].kind==='sheet'&&!text.trim();
  const desktopDocument=useMemo(()=>hasDesktopDocument(text),[text]);
  const only=files.some(f=>f.kind==='image')||/https?:\/\/\S+/i.test(text)||text.length>250000;
  async function add(items){
    if(pending)return;
    show('');wait(true);
    try{
      const picked=items?await window.qa.files(Array.from(items)):await api('prd.pick');
      if(!picked?.length)return;
      if(files.length+picked.length>12){
        for(const f of picked)await act('prd.remove',{id:f.id});
        throw Error('一次最多选择 12 份附件。');
      }
      set({files:[...files,...picked],sheet:'',range:''});
    }catch(e){show(e.message);}finally{wait(false);}
  }
  function remove(f){
    set({files:files.filter(x=>x.id!==f.id),sheet:'',range:''});
    void act('prd.remove',{id:f.id});show('');
  }
  const webChoice=form.environment==='qa'&&!!form.subject?.trim();
  async function submit(registerOnly=false,readWeb=false){
    if(pending||!ready)return;
    const body=intakeBody(form);
    draft.current={...form};wait(true);
    try{const id=await job({type:registerOnly?'intake':'codexTest',body,...(webChoice&&readWeb&&!registerOnly&&{webReadOnly:true})});if(id&&draft.current)draft.current.jobId=id;}finally{wait(false);}
  }
  return <Modal title="新建提测" icon={FileText} close={()=>{if(!taking.current)dismiss();}} subtitle="运行后，Pico 将以完全访问模式调用 Codex，自动派单并汇总回执。" width={702} footer={<>
    <Btn ghost onClick={discard} disabled={pending}>取消</Btn><div className="spacer"/>
    {webChoice&&<Btn disabled={!ready||pending} title="本次直接确认 QA、仅 Web、已有登录、存量数据。其他范围需复核。" onClick={()=>submit(false,true)}>Web 只读开测</Btn>}
    <Btn icon={Play} primary busy={pending} disabled={!ready||pending} onClick={()=>submit()}>运行</Btn></>}>
    <div className={cn('prd-composer',drop&&'dragging')} onDragOver={e=>{e.preventDefault();highlight(true);}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))highlight(false);}}
      onDrop={e=>{e.preventDefault();highlight(false);if(e.dataTransfer.files.length)void add(e.dataTransfer.files);
        else{const value=e.dataTransfer.getData('text/plain');if(value)set({text:[text,value].filter(Boolean).join('\n')});}}}>
      <textarea autoFocus={!form.needsScope} aria-label="需求正文" placeholder={'粘贴需求正文、文档链接或截图，也可以把文件拖到这里。'} value={text} maxLength={1200000}
        onChange={e=>set({text:e.target.value})}
        onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();void add(e.clipboardData.files);}}}
        onKeyDown={e=>{if((mac?e.metaKey:e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
      {files.length>0&&<div className="prd-files">{files.map(f=><div key={f.id} className="row">
        {f.kind==='sheet'?<FileSpreadsheet size={16}/>:f.kind==='image'?<ImageIcon size={16}/>:<FileText size={16}/>}
        {mac&&f.preview?<button type="button" className="ellipsis grow mac-preview" disabled={pending} title={f.name+' · 空格键快速查看'} aria-label={'快速查看 '+f.name}
          onClick={()=>act('prd.preview',{id:f.id})}>{f.name}</button>:<span className="ellipsis grow" title={f.name}>{f.name}</span>}<small>{Math.max(1,Math.ceil(f.size/1024))} KB</small>
        <button disabled={pending} className="icon-btn" aria-label={'移除 '+f.name} onClick={()=>remove(f)}><X size={14}/></button>
      </div>)}</div>}
      <div className="prd-actions row"><Btn small ghost icon={Paperclip} disabled={pending} onClick={()=>add()}>添加附件</Btn>
        <small className="sub ellipsis grow">{files.length?files.length+' 份附件':'Word、PDF、Excel、PPT、图片、文本'}</small>
        {text&&<small className="sub">{text.length} 字</small>}<kbd>{mac?'⌘ ↵':'Ctrl ↵'}</kbd>
      </div>
    </div>
    {desktopDocument&&<Note>点击运行后，Codex 会在已登录的 Chrome 或 Edge 中读取链接。优先使用原标签，缺页时在同一窗口打开。</Note>}
    {webChoice&&<p className="sub">选择“Web 只读开测”即确认本次 {form.subject.trim()} QA 范围，自动接入 Codex，仅查看已授权的存量数据。其他终端或范围变化仍需确认。</p>}
    {pending&&s.projectStatus?.busy&&<Note>正在核对团队 Skill、规则和脚本，完成后自动继续。</Note>}
    {error&&<Note kind="coral">{error}</Note>}
    {form.needsScope&&<Note kind="amber">已保留原材料。请核对主体和环境，确认后再次运行。</Note>}
    <details className="prd-options" open={form.needsScope||undefined} onToggle={e=>{if(form.needsScope&&!e.currentTarget.open)set({needsScope:false});}}><summary><ChevronRight size={15}/><strong>提测选项</strong><span className="spacer"/>
      <span className="ellipsis">{form.subject||'自动识别主体'} · {env}{form.fresh?' · 新一轮':''}</span></summary>
      <div className="form-grid"><Field label="标题" info={<small>可选</small>}><input value={form.title||''} aria-label="标题" onChange={e=>set({title:e.target.value})} placeholder="从材料提取" maxLength="160"/></Field>
        <Field label="主体"><input autoFocus={!!form.needsScope} list="intake-subjects" aria-label="主体" placeholder="从正文识别" value={form.subject||''} onChange={e=>set({subject:e.target.value})}/><datalist id="intake-subjects">{subjects.slice(1).map(([x])=><option value={x} key={x}/>)}</datalist></Field>
        <Field label="目标环境"><Select aria-label="目标环境" options={envChoices} value={form.environment} onChange={v=>set({environment:v})}/></Field></div>
      {sheet&&<div className="two"><Field label="工作表"><input placeholder="默认读取可见工作表" value={form.sheet||''} onChange={e=>set({sheet:e.target.value})}/></Field>
        <Field label="单元格范围"><input placeholder="例如 A1:H32" value={form.range||''} onChange={e=>set({range:e.target.value})}/></Field></div>}
      <div className="setting-row"><div className="grow"><strong>作为新一轮提测</strong><p>默认沿用相同材料和范围的任务。</p></div><Toggle title="作为新一轮提测" value={form.fresh} onChange={fresh=>set({fresh})}/></div>
      {!only&&<div className="setting-row"><span className="sub grow">只保存需求，稍后从任务详情运行。</span><Btn small disabled={!ready||pending} onClick={()=>submit(true)}>仅登记</Btn></div>}
    </details>
    <p className="prd-notice"><SquareTerminal size={15}/>{form.environment==='product'?'生产环境仅核对已授权的只读内容，运行前需要确认。':/https?:\/\//i.test(text)?'Codex 会用已授权的浏览器打开链接并读取正文。请勿附带密码或令牌。':'运行时使用本人的 Codex 账号处理材料。请勿附带密码或令牌。'}</p>
  </Modal>;
}
function CodexFlow({job,live}){
  const steps=[['读取材料',['prepare','analyze']],['登记与检查',['register','devices']],['后台测试',['sync','test']],['核对报告',['review']]];
  const index=job.phase==='login'?(job.taskId?2:0):steps.findIndex(([,phases])=>phases.includes(job.phase));
  const at=live?Math.max(0,index):job.lastStage??0;
  return <div className="codex-flow">{steps.map(([name],i)=>{
    const ok=at>i||!live&&at===i&&job.state==='finished',current=at===i;
    return <div className={cn('flow-item',ok&&'done',current&&live&&'current',current&&!live&&!ok&&'halt')} key={name}>
      <span>{ok?<Check size={13}/>:current&&live?job.pausing?<Pause size={13}/>:<Spinner size={13}/>:i+1}</span>{name}</div>;
  })}</div>;
}
function DispatchRows({items,criteria}){
  return <div className="stack">{items.map(d=><details key={d.id+d.attempt} className="disclosure">
    <summary><ChevronRight size={14}/><div className="grow"><strong className="ellipsis">{roleName(d.role)||channel(d.channel)||'执行派单'} <span className="sub">· 第 {d.attempt} 轮</span></strong>
      <div className="sub ellipsis" title={d.step}>{d.step}</div></div><Status value={d.status} label={d.canceled?'已取消':d.status==='blocked'?'受阻':undefined}/></summary>
    <div className="details-body selectable">
      <LabelValue label="最新动作">{d.step}</LabelValue>
      {d.note&&<LabelValue label="进度备注">{d.note}</LabelValue>}
      {d.checks.length>0&&<LabelValue label="验收项">{d.checks.map(id=>checkLabel(id,criteria)).join('、')}</LabelValue>}
      {(d.reportedDone+d.reportedPending)>0&&<LabelValue label="进度上报">{d.reportedDone} 已完成 · {d.reportedPending} 待办</LabelValue>}
      {!!d.resources.length&&<LabelValue label="资源">{d.resources.join(' · ')}</LabelValue>}
      <LabelValue label="回执">{d.canceled?'未领单，已取消':d.hasReceipt?'本轮已收到':'尚无有效回执'} · {fmtTime(d.at,true)}</LabelValue>
      <details><summary>技术信息</summary>
        <LabelValue label="派单编号">{d.id} <CopyBtn text={d.id}/></LabelValue>
        {d.chatId&&<LabelValue label="执行聊天">{d.chatId} <CopyBtn text={d.chatId}/></LabelValue>}
      </details>
    </div></details>)}</div>;
}
function CaseGuide({task,options}){
  if(!options.length)return null;
  const option=options.length===1?options[0]:null;
  const message=!option?'选一条用例继续。':option.mode==='sms'?'点「继续任务」，在打开的 H5 窗口完成短信登录。':
    ['manage','consumer'].includes(option.mode)?'登录后点「继续任务」。如果登录窗口已关闭，可先点「继续任务」重新打开。':
    option.mode==='login'?'请在测试窗口或设备上完成登录，再点「继续任务」。':'处理完阻塞后，点「继续任务」。';
  return <div className="stack">
    <Note>{message} Pico 只会从头核验所选用例，保留原任务和历史结果。</Note>
    {options.length>1&&options.map(o=><div className="row" key={o.runId}>
      <strong className="ellipsis grow" title={o.name}>{o.name}</strong>
      {o.mode!=='retry'&&<small className="amber">{o.mode==='sms'?'短信登录':'手动登录'}</small>}
      <ContinueCase small task={task} option={o}/>
    </div>)}
  </div>;
}
export function TaskDetail({id,check=false}){
  const {state:s,open,pref,act,job}=useApp();
  const live=s.tasks.find(t=>t.id===id);
  const running=s.jobs.find(j=>j.type==='codexTest'&&j.taskId===id&&active(j));
  const req=useRequest(()=>api('detail',{id}),[id,s.checkedAt],{keep:true});
  const data=req.data,t=live||data?.task,p=percent(t),pinned=s.config.pinnedTask===id;
  const [tab,choose]=useState('main'),[limit,more]=useState(25);
  if(!t)return <Modal title="任务详情">{req.error?<Note kind="amber">{req.error}</Note>:<Spinner/>}</Modal>;
  const shown=data?.task?.id===id?data:null;
  const rounds=requirementHistory(s.tasks,t);
  // A paused draft can still be in the job list before it has a saved report.
  const timedJob=running||s.jobs.find(j=>j.taskId===id&&j.timing);
  const savedTiming=shown?.background?.timing??shown?.timing;
  const currentTiming=active(timedJob);
  const timing=currentTiming||timedJob?.timing?.startedAt>=(savedTiming?.startedAt??0)?timedJob?.timing:savedTiming;
  const timingPanel=<RunTiming timing={timing} live={currentTiming} history={!currentTiming}/>;
  const opts=[['main','概览'],...t.personal?[]:[['queue','派单',shown?.dispatches?.length??t.dispatchCount],['criteria','验收项',shown?.criteria?.length??t.criterionCount]],['runs','执行',t.runCount],['report','报告']];
  const commands=[...(id.startsWith('chat-prd-')?[['resume','核对提测计划',RefreshCw]]:[]),
    ...(t.knowledgeRevision?[['queue','派单状态',Workflow],['candidates','候选用例',ListChecks],['knowledge','知识回执',BookOpen]]:[]),
    ['report','生成累计报告',FileText]];
  const external=!running&&!t.runningCase&&(executing(t)||['running','starting','queued','waiting'].includes(t.service?.status)||s.jobs.some(j=>j.taskId===id&&active(j)));
  const options=external||running?[]:t.resumeCases||[];
  const action=needsAction(t)&&!running&&!external&&!data?.background?.historical;
  if(t.draft)return <Modal title="提测草稿" subtitle={fmtTime(t.at,true)} icon={FileText} width={520} footer={<>
    <TaskActions run={running} task={t} modal/><div className="spacer"/>
    <Btn primary icon={Play} onClick={()=>running?open('job',{id:running.id}):job({type:'codexTest',taskId:id})}>{running?'查看进度':'继续运行'}</Btn></>}>
    <div className="row"><Status value={progressState(t)}/><span>{t.step}</span></div>
    <p>本次提测在登记前暂停。原文和附件副本保存在本机，继续时会重新读取并登记。</p>
    {timingPanel}
  </Modal>;
  return <Modal side title={t.title===t.id?t.kind:t.title} subtitle={[t.kind,fmtTime(t.created||t.at,true)].filter(Boolean).join(' · ')} width={665} footer={<><Btn ghost small icon={FolderOpen} onClick={()=>act('open',{kind:'task',id})}>任务目录</Btn>
    <Btn ghost small icon={pinned?PinOff:Pin} onClick={()=>pref({pinnedTask:pinned?'':id})}>{pinned?'取消固定':'固定到桌面'}</Btn><div className="spacer"/>
    {id.startsWith('chat-prd-')&&!t.draft&&<Btn ghost small icon={SquareTerminal} onClick={()=>open('conversations',{taskId:id})}>需求会话</Btn>}
    {!id.startsWith('chat-prd-')&&<Btn icon={SquareTerminal} small onClick={()=>job({type:'codexReview',taskId:id})}>Codex 核对</Btn>}
    {t.runningCase?<Btn primary icon={Play} onClick={()=>open('job',{id:t.runningCase})}>查看进度</Btn>:
      options.length===1&&<ContinueCase task={t} option={options[0]}/>}
    {running?.desktopWeb==='queued'&&running.threadId&&!running.stopping&&!running.pausing?
      <Btn primary icon={SquareTerminal} onClick={()=>act('prd.openThread',{taskId:id,threadId:running.threadId})}>查看接单会话</Btn>:
      id.startsWith('chat-prd-')&&!external&&<Btn primary icon={Play} onClick={()=>running?open('job',{id:running.id}):job({type:'codexTest',taskId:id})}>{running?'查看进度':t.status==='paused'||data?.background?'继续运行':'运行'}</Btn>}</>}>
    <div className="row task-summary"><Ring size={61} stroke={4.5} value={p} color={tone(t.status)} busy={p===null&&active(t)}><b>{p===null?'—':p+'%'}</b></Ring>
      <div className="grow"><div className="row"><Status value={progressState(t)}/><Scope task={t} full/></div><p className="selectable">{running?.dispatchPending?running.note:t.step}</p></div>
      {!external&&!t.runningCase&&<TaskActions run={running} task={t} modal/>}</div>
    {rounds.length>1&&<details className="disclosure requirement-history" key={'history-'+id}>
      <summary><ChevronRight size={14}/><strong className="grow">提测历史 · 共 {rounds.length} 轮</strong><small>正在查看第 {rounds.length-rounds.findIndex(row=>row.id===id)} 轮</small></summary>
      <div className="requirement-rounds">{rounds.map((row,i)=><button key={row.id} title={row.title}
        aria-current={row.id===id?'true':undefined} disabled={row.id===id} onClick={()=>open('task',{id:row.id})}>
        <span>第 {rounds.length-i} 轮</span><time>{fmtTime(row.created||row.at,true)}</time>
        <span className="ellipsis">{row.step||row.kind}</span><Status value={progressState(row)}/>
      </button>)}</div>
    </details>}
    {action&&data?.background?.summary&&<Note kind="amber"><Reply text={data.background.summary}/></Note>}
    {check&&<DeviceCheck task={t}/>}
    <CaseGuide task={t} options={options}/>
    {t.resumeIssue&&<Note kind="amber">{t.resumeIssue}</Note>}
    {t.reportOutdated&&<Note>已有新的执行记录。历史报告仍保留，可在「报告」中重新生成。</Note>}
    {external&&<Note>{id.startsWith('chat-prd-')?'执行会话正在处理这张派单。可通过「需求会话」查看进度，无需再启动。':'任务已由其他进程接管，可在原入口查看进度。'}</Note>}
    {t.status==='paused'&&<Note>已保留任务编号和回执。继续时会先核对进度，再处理剩余步骤。</Note>}
    {!check&&<DeviceCheck task={t}/>}
    {!!t.gapCount&&<Note kind="amber">还有 {t.gapCount} 处原文待核对。Codex 运行时会先核对原文，在「验收项」中可查看详情。</Note>}
    <Tabs className="full" value={tab} options={opts} onChange={choose}/>
    {req.error&&<Note kind="amber">{req.error}</Note>}
    {data?<>{tab==='main'?<>
      {running?<button className="live-codex row" onClick={()=>open('job',{id:running.id})}><Spinner size={15}/><b>Codex</b><span className="grow ellipsis">{running.step}</span>查看进度 <ChevronRight size={14}/></button>:!action&&data.background&&<details className="disclosure"><summary><ChevronRight size={14}/><strong className="grow">{data.background.historical||external?'历史记录 · 派单已有新进展':'上次运行记录'}</strong>{!external&&!data.background.historical&&<Status value={progressState(data.background)}/>}<small>{ago(data.background.at)}</small></summary><div className="details-body"><Reply text={data.background.summary}/></div></details>}
      {timingPanel}
      <Breakdown items={[[t.unit||'完成进度',t.total?t.done+' / '+t.total:'—','mint'],
        ...t.personal?[['执行记录',t.runCount],['待处理用例',t.caseBlocks,t.caseBlocks?'amber':'dim']]:
          [['已收回执',t.receipts],['受阻派单',t.blocked,t.blocked?'amber':'dim']],['报告结论',t.verdict||'—']]}/>
      {t.progressKind==='dispatch'&&<div className="row wrap sub"><span>已结束 {t.ended??0}</span><span>附证据引用 {t.withEvidence??0}</span>
        <span className="mint">通过 {t.passed??0}</span><span>未通过 {t.failed??0}</span>
        {!!t.errors&&<span>异常 {t.errors}</span>}{!!t.skipped&&<span>已跳过 {t.skipped}</span>}
        {!!t.stoppedCount&&<span>已停止 {t.stoppedCount}</span>}{!!t.canceled&&<span>历史取消 {t.canceled} · 不计入当前范围</span>}</div>}
      <Note>{t.progressKind==='dispatch'?'每张派单只计最新一轮。收到有效通过或失败回执才算有结论。':t.progressKind==='case'?'按计划内用例的最新执行结论统计进度。':'验收项等待拆解或补充。'} 进度和业务验收结论分开统计。</Note>
      {t.service&&<LabelValue label="服务队列">{t.service.step} · 待处理 {t.service.queued}</LabelValue>}
      <CardTitle>常用操作</CardTitle><div className="action-grid">{commands.map(([type,label,Icon])=><Btn icon={Icon} key={type} onClick={()=>type==='knowledge'?open('knowledge',{id}):job({type,taskId:id})}>{label}</Btn>)}</div>
      {data.dispatches.length>0&&<><CardTitle more="全部派单" onMore={()=>choose('queue')}>最新进展</CardTitle><DispatchRows items={data.dispatches.slice(0,4)} criteria={data.criteria}/></>}
      {!!data.criteria.length&&<><CardTitle more="全部验收项" onMore={()=>choose('criteria')}>验收范围</CardTitle><Criteria data={data} compact/></>}
      <details className="disclosure"><summary><ChevronRight size={14}/><strong>技术信息</strong></summary>
        <div className="details-body selectable"><LabelValue label="任务编号">{t.id} <CopyBtn text={t.id}/></LabelValue></div>
      </details>
      </>:tab==='queue'?<>{data.dispatches.length?<DispatchRows items={data.dispatches} criteria={data.criteria}/>:<Empty icon={ListTree} title="暂无派单" desc="运行后，Pico 会自动分发已就绪的团队派单，收到回执后继续下一张。"/>}
        {!!data.history.length&&<><CardTitle icon={History}>历次派单</CardTitle><DispatchRows items={data.history} criteria={data.criteria}/></>}</>:
      tab==='criteria'?<Criteria data={data}/>:
      tab==='runs'?data.runs.length?<><div className="line-items">{data.runs.slice(0,limit).map(r=><div key={r.id}>
        <div className="row"><Status value={r.status} label={r.status==='blocked'?'受阻':undefined}/><b className="ellipsis grow selectable" title={r.caseId}>{r.caseId}</b><Btn small ghost icon={FolderOpen} title="打开执行证据" onClick={()=>act('open',{kind:'run',run:r.id,id})}/></div>
        <p className="selectable">{r.step}</p><small>{fmtTime(r.at,true)} · {channel(r.channel)||r.executor} · {r.steps} 步</small></div>)}</div>
        {data.runs.length>limit&&<Btn onClick={()=>more(limit+25)}>显示更多</Btn>}</>:<Empty title="暂无用例执行记录"/>:
        data.report?<><div className="row"><b>本地报告</b><div className="spacer"/><CopyBtn text={data.report} label="复制报告"/><Btn small icon={RefreshCw} onClick={()=>job({type:'report',taskId:id})}>重新生成</Btn></div><TextResult text={data.report}/></>:<Empty icon={FileText} title="还没有报告"><Btn small icon={FileText} onClick={()=>job({type:'report',taskId:id})}>生成累计报告</Btn></Empty>}</>:<Spinner/>}
  </Modal>;
}
function ConnectionResult({job:j,text,device}){
  const ios=j.type==='checkIos',live=active(j);
  let data;
  try{data=JSON.parse(text);}catch{}
  const ok=!live&&j.state==='finished'&&data?.status==='PASS';
  const platform=ios?'iOS':'Android',version=data?.iosVersion||data?.androidVersion||device?.version||'';
  const current=Math.max(0,['session','window','release'].indexOf(j.phase));
  const preparing={helpers:'核对已安装组件',settings:'安装 Appium Settings',server:'安装 UiAutomator2 Server',runner:'安装 UiAutomator2 Server Test'}[j.phase];
  const steps=[preparing?'准备测试组件':'建立 Appium 会话','核对原生窗口','释放本次会话'];
  return <div className="connection-result">
    <div className="native-result-head">
      <Phone platform={ios?'ios':'android'} size={85} mood={live?'busy':ok?'online':'offline'}/>
      <div className="grow"><h3>{live?preparing||steps[current]:ok?'原生连接验证通过':text?'原生连接未通过':'正在读取结果…'}</h3>
        <span className="sub">{device?.name||data?.model||platform} · {device?.harmony?'HarmonyOS '+device.harmony:platform+' '+version} · {ios?'WebDriverAgent':'UiAutomator2'}</span>
      </div>
      {ok&&data.window&&<div className="native-size"><b>{data.window.width} × {data.window.height}</b><small>原生窗口</small></div>}
    </div>
    {(live||ok)&&<div className="native-flow">{steps.map((step,i)=>{
      const done=ok||i<current,now=live&&i===current;
      return <div className={cn('row',done?'mint':now?'amber':'sub')} key={step}>
        {done?<CheckCircle2 size={15}/>:now?<Spinner/>:<Clock size={14}/>}{step}</div>;
    })}</div>}
    {live?<span className="sub">请保持手机解锁和连接。{ios?'请留意设备上的开发者信任提示。':preparing?'按顺序检查三个组件，已就绪的会直接复用。请在手机上确认当前组件。':'即将读取原生窗口，无需再次点验证。'}</span>:
      ok?<p>已读取 <code>{data.nativeElement}</code>，会话已释放。本次未测试点击和滑动。</p>:
      text?<Note kind="amber">{data?.message||'请查看技术详情，检查设备授权及运行环境。'}</Note>:null}
    {ok&&!ios&&data?.helpers?.length===3&&<p>{data.helpers.every(x=>x.state==='reused')?'三个测试组件均已复用，无需再次安装。':`本次安装或更新 ${data.helpers.filter(x=>x.state!=='reused').length} 个组件，后续连接会复用。`}</p>}
    {!live&&!ios&&/^(?:M2012K11AC|Xiaomi|Redmi|POCO)/i.test(device?.name||data?.model||'')&&
      <p>部分小米系统需要插入 SIM 卡才允许开启「USB 调试（安全设置）」。普通 USB 识别可以单独使用，模拟点击仍受系统权限限制。</p>}
    {text&&<details><summary>技术详情</summary><TextResult text={text}/></details>}
  </div>;
}
function CaseRunResult({job,text}){
  if(active(job))return <div className="connection-result">
    {job.phase==='web-login'?<Note kind="amber">{job.note}</Note>:!job.note&&<span className="sub" role="status">正在执行已确认的用例。需要本人授权时请留意测试窗口。</span>}
  </div>;
  let report;
  try{report=JSON.parse(text);}catch{}
  if(!Array.isArray(report?.results)||!report.results.length||report.taskId!==job.taskId)
    return <TextResult text={text} empty="正在读取用例结果…"/>;
  const names=new Map((Array.isArray(report.plan?.cases)?report.plan.cases:[]).map(r=>[r?.id,r?.name]));
  const states={PASS:'passed',FAIL:'failed',ERROR:'error',BLOCKED:'blocked',SKIPPED:'idle'};
  const label=v=>typeof v==='string'?v:'';
  return <div className="connection-result">
    {report.results.filter(Boolean).map((r,i)=>{
      const message=label(r.message);
      return <div key={i} className="stack">
        <div className="row"><strong className="grow">{label(names.get(r.caseId))||label(r.caseId)||'用例 '+(i+1)}</strong>
          <Status value={Object.hasOwn(states,r.status)?states[r.status]:'review'} label={r.status==='BLOCKED'?'受阻':undefined}/></div>
        <div className="sub selectable">{[label(r.scope?.subject),Object.hasOwn(envNames,r.scope?.environment)?envNames[r.scope.environment]:label(r.scope?.environment),label(r.runId)].filter(Boolean).join(' · ')}</div>
        {message&&<Note kind={r.status==='PASS'?'mint':'amber'}>{message}</Note>}
        {message==='无法完成独立浏览器核验。'&&<p>旧版记录没有具体原因。接续时由 Pico 自动核对原执行会话与浏览器连接。</p>}
      </div>;
    })}
    <details><summary>技术详情</summary><TextResult text={text}/></details>
  </div>;
}
function MiniCheck({check}){
  const {stage,message}=check;
  const titles={discover:'查找微信开发者工具',checking:'检查小程序环境',connecting:'验证调试连接',
    repair:'Codex 正在检查环境',ready:'小程序环境可用',attention:'小程序环境待处理',skipped:'暂未安装开发者工具'};
  return <div className="mini-check" role="status"><b>{titles[stage]}</b>
    <div>{[['ide','开发工具'],['source','前端版本'],['login','微信登录'],['runtime','模拟器页面']].map(([key,label])=>
      <span key={key} className={check[key]||''}><i/>{label}<small>{check[key]==='ok'?'通过':check[key]==='warn'?'待处理':'待查'}</small></span>)}</div>
    {message&&<p>{message}</p>}
    {check.paths&&<details><summary>查看本轮工程和工具</summary><p>前端工程　{check.paths.project}</p>
      <p>开发工具　{check.paths.ide}</p><p>可选自动化解释器　{check.paths.python}</p></details>}
  </div>;
}
export function JobDetail({id}){
  const {state:s,open,dismiss,act,job,draft}=useApp();
  const [trying,retrying]=useState(false);
  const j=s.jobs.find(x=>x.id===id),live=active(j);
  const output=useRequest(()=>api('result',{id}),[id,j?.state,live?s.checkedAt:0],{keep:true});
  const auto=j?.type==='codexTest',isNew=j?.type==='intake',ready=j?.taskId&&s.tasks.find(t=>t.id===j.taskId);
  const owner=(auto||isNew)&&j.taskId&&!live&&s.jobs.find(x=>x.taskId===j.taskId&&x.type==='codexTest'&&active(x));
  const claimed=(auto||isNew)&&!live&&(!!owner||executing(ready));
  const action=(auto||isNew)&&!claimed&&needsAction(j);
  const openDesktop=j?.desktopWeb==='queued'||action&&j.reason==='desktop';
  const step=j&&jobStep(j);
  const canRetry=auto&&!live&&!j.taskId&&j.documentIssue&&draft.current?.jobId===id;
  async function retryRead(){
    if(trying||!canRetry||draft.current?.jobId!==id)return;
    retrying(true);
    try{
      const next=await job({type:'codexTest',body:intakeBody(draft.current)});
      if(next&&draft.current?.jobId===id)draft.current.jobId=next;
    }finally{retrying(false);}
  }
  const options=j?.type==='run'&&!live&&ready?.resumeCases?.filter(o=>j.resultRuns?.includes(o.runId))||[];
  const pct=j?.percent??percent(j);
  return <Modal icon={SquareTerminal} title={j?.label||'本地操作'} subtitle={j?fmtTime(j.started,true)+' 启动'+(j.pid?' · PID '+j.pid:'')+(j.port?' · 127.0.0.1:'+j.port:''):''} width={auto?730:680}
    footer={<><Btn ghost onClick={dismiss}>{live?auto?'收起':'在后台继续':'关闭'}</Btn><div className="spacer"/>
      {auto&&j.threadId&&<Btn ghost icon={SquareTerminal} onClick={()=>open('conversations',{threadId:j.threadId})}>查看会话</Btn>}
      {auto&&!live&&j.documentIssue&&<CopyBtn label="复制诊断" title="复制脱敏诊断" text={safeReport(s.updates?.version,[j.documentIssue])}/>}
      {!auto&&!j?.type?.startsWith('codex')&&output.data&&<CopyBtn text={output.data} label="复制输出"/>}
      {auto&&live&&<TaskActions run={j} modal/>}
      {auto&&live&&<Btn danger icon={Square} disabled={!!j.pausing} busy={j.stopping} onClick={()=>act('stop',{id})}>停止运行</Btn>}
      {live&&j?.daemon&&<Btn danger busy={j.stopping} icon={Square} onClick={()=>act('stop',{id})}>停止服务</Btn>}
      {auto&&!live&&j.reason==='version'&&<Btn onClick={()=>act('site',{id:'codex'})}>获取 Codex</Btn>}
      {(auto||isNew)&&!live&&!j?.taskId&&<Btn primary={!canRetry} disabled={trying} onClick={()=>open('intake',{reason:j?.reason})}>{j?.reason==='scope'?'核对范围':j?.reason==='login'?'返回重试':'补充材料'}</Btn>}
      {canRetry&&<Btn primary icon={RefreshCw} busy={trying} onClick={retryRead}>{j.documentIssue.code==='LOGIN'?'登录后继续':'重新读取'}</Btn>}
      {ready&&<Btn icon={ListChecks} onClick={()=>open('task',{id:j.taskId})}>任务详情</Btn>}
      {options.length===1&&<ContinueCase task={ready} option={options[0]}/>}
      {ready&&!live&&owner&&<Btn primary icon={ChevronRight} onClick={()=>open('job',{id:owner.id})}>查看进度</Btn>}
      {ready&&!live&&!claimed&&(isNew||auto&&j.state!=='finished')&&<Btn primary icon={Play} onClick={()=>job({type:'codexTest',taskId:j.taskId})}>{isNew?'运行':'继续运行'}</Btn>}</>}>
    {j?<><div className="row" role="status"><Status value={owner?progressState(owner):claimed?'running':progressState(j)} label={j.pausing?'已暂停派单':undefined}/><span className="sub grow">{claimed?owner?.note||owner?.step||'已有会话接单，无需再次启动':step==='执行中'&&j.dispatchPending?'等待本轮回执':step||j.note||(j.daemon&&live?'常驻服务':'')}</span>
      {!claimed&&pct!=null&&<b>{pct}%</b>}{!j.timing&&(j.finished?<small>{claimed?'上次用时':'用时'} {Math.max(.1,(j.finished-j.started)/1000).toFixed(1)} 秒</small>:<small>{elapsed(j.started)}</small>)}</div>
    {action&&output.data&&<Note kind="amber"><Reply text={output.data}/></Note>}
    {claimed&&<Note>以下为历史记录。当前进度请查看正在运行的会话。</Note>}
    {auto&&!claimed&&<CodexFlow job={j} live={live}/>}
    <RunTiming timing={j.timing} live={live} history={claimed}/>
    {auto&&!!j.dispatchCount&&<div className="row sub" role="status"><Workflow size={14}/>{dispatchSummary(j)}</div>}
    {auto&&live&&j.parallelItems?.length>1&&<div className="parallel-progress" aria-label="各终端执行进度">
      {j.parallelItems.map(item=><div key={item.dispatchId+'-'+item.attempt}>
        <b>{item.label}</b>
        <span className={item.state==='returned'?'mint':item.state==='waiting'?'amber':'sub'}>
          {item.step||'执行中'}
        </span>
      </div>)}
    </div>}
    {!j.pausing&&j.step&&j.note&&!j.dispatchPending&&j.phase!=='web-login'&&<span className="sub">{j.note}</span>}
    {live&&!j.pausing&&<Bar value={pct} indeterminate={pct===null} color={tone(j.state)}/>}
    {output.error&&<Note kind="coral">{output.error}</Note>}
    {auto&&(j.section||j.threadId&&j.taskId)&&<div className="chat-live-bar"><FolderOpen size={16}/><b className="grow ellipsis">{j.section||ready?.title||'执行会话'}</b>
      <span className="sub ellipsis">{j.chatLabel}</span>
      {j.threadId&&j.taskId&&<Btn small primary={openDesktop} icon={SquareTerminal} onClick={()=>act('prd.openThread',{taskId:j.taskId,threadId:j.threadId})}>{openDesktop?'查看接单会话':'在 Codex 中打开'}</Btn>}</div>}
    {auto&&live?<div className="prd-notice"><SquareTerminal size={15}/>{j.dispatchPending&&j.note&&!j.pausing&&!j.stopping?j.note:progressHint(j)}</div>:action?null:['checkAndroid','checkIos'].includes(j.type)?
      <ConnectionResult job={j} text={output.data} device={s.devices.find(d=>d.id===j.device)}/>:
      j.type==='run'?<CaseRunResult job={j} text={output.data}/>:
      auto&&output.data?<Reply text={output.data}/>:<TextResult text={output.data} empty={live?(j.daemon&&j.state==='running'?'服务已启动，等待客户端连接。':'正在执行…'):'正在读取输出…'}/>}
    {j.workflow&&<div role="status" className={cn('row','sub',!j.workflow.verified&&'amber')}><Dot kind={j.workflow.verified?'mint':'amber'}/>{j.workflow.text}</div>}
    {auto&&j.deviceAnalysis&&<details className="disclosure"><summary><ChevronRight size={14}/><strong>设备复核</strong></summary><div className="details-body review-analysis"><p>{j.deviceAnalysis}</p></div></details>}
    {auto&&j.miniCheck&&<MiniCheck check={j.miniCheck}/>}
    {auto&&j.repair?.label&&<div className="row wrap sub" role="status">
      <Dot kind={j.repair.state==='verified'?'mint':j.repair.state==='manual'?'amber':'dim'}/>
      <strong>{j.repair.label}</strong>
      <span>{({diagnosing:live?'正在排查':'排查已暂停',verified:'连接已复验',manual:'等待本人操作',waiting:'等待恢复'})[j.repair.state]||'保留原任务'}</span>
      {j.repair.count>1&&<span>{j.repair.count} 项共用一次排查</span>}
      {j.repair.guide&&<span>参考 {j.repair.guide}</span>}
    </div>}
    <CaseGuide task={ready} options={options}/>
    {j.type==='run'&&!live&&ready?.resumeIssue&&<Note kind="amber">{ready.resumeIssue}</Note>}
    {(isNew||auto)&&ready&&<DeviceCheck task={ready} compact/>}
    {isNew&&j.taskId&&!claimed&&!action&&(ready?.gapCount?<Note kind="amber">已登记，还有 {ready.gapCount} 处原文待核对。可在「任务详情 → 验收项」查看，点击运行后继续核对。</Note>:
      <Note kind="mint">需求已登记。点击「运行」即可从当前任务启动测试。</Note>)}</>:<Spinner/>}
  </Modal>;
}
