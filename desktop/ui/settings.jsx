import React,{useState,useEffect,useRef} from 'react';
import {Activity,Archive,ArrowLeft,ArrowRight,ArrowUpRight,BookOpen,Boxes,Braces,Check,CheckCircle2,ChevronDown,ChevronRight,Circle,CircleAlert,Code2,Cpu,Database,Download,ExternalLink,Eye,EyeOff,FileCode2,Folder,FolderOpen,GitBranch,GitFork,Globe,HardDrive,Info,KeyRound,Layers,LockKeyhole,Monitor,PackageCheck,PanelTop,Plus,RefreshCw,Save,Scan,Server,Settings2,ShieldCheck,Smartphone,Sparkles,SquareTerminal,Trash2,Wifi,Zap} from 'lucide-react';
import {AppLogo,AppVersion,api,win,cn,useApp,Btn,Card,CardTitle,Page,Dot,Empty,Field,Toggle,Select,Tabs,Note,Provider,Spinner,CopyBtn,TextResult,LabelValue} from './core.jsx';
import {modules,fields,groups} from '../shared/schema.mjs';
import {SoftwareUpdates} from './updates.jsx';
import {HealthPanel} from './diagnostics.jsx';
import {WebAccounts} from './web-accounts.jsx';
import {loginKeys} from '../shared/web-accounts.mjs';
const icons={gitlab:GitFork,android:Smartphone,ios:Smartphone,web:Globe,mini:Scan,source:Code2,data:Database,service:Server,llm:Sparkles};
export const envChoices=[['qa','QA 测试'],['stage','预发'],['product','生产']];
export const subjects=[['','从正文识别'],['海南','海南'],['南京','南京'],['银川','银川']];
export function PathInput({value,field,onChange,type='folder',placeholder,label,disabled=false}){
  const {notify}=useApp();
  async function choose(){
    try { const path=await api('browse',{type,field});if(path)onChange(path); } catch(e){notify(e.message,'coral');}
  }
  return <div className="path-input"><input type="text" disabled={disabled} value={value||''} aria-label={label} onChange={e=>onChange(e.target.value)} placeholder={placeholder||'使用自动检测结果'} spellCheck={false}/>
    <Btn icon={FolderOpen} disabled={disabled} title={'选择'+(label||'路径')} onClick={choose}/></div>;
}
function Secret({enabled,label,name,value,placeholder,change,saved}){
  const [show,toggle]=useState(false);
  return <div className="secret"><input autoComplete="new-password" aria-label={label} spellCheck={false} disabled={!enabled} type={show?'text':'password'} value={value||''} placeholder={saved&&value===undefined?'已加密保存，留空保持不变':placeholder||'可稍后填写'} onChange={e=>change(e.target.value||undefined)}/>
    {saved&&value===undefined?<Btn ghost title="移除已保存的值" icon={Trash2} onClick={()=>change('')}/>:<Btn ghost onClick={()=>toggle(!show)} title={show?'隐藏':'查看'} icon={show?EyeOff:Eye}/>}</div>;
}
function Options({options,set,group,brief=false}){
  const {act,state}=useApp();
  const macHints=state.platform==='darwin'?{
    HOSPITAL_IOS_GO_IOS:'内置 go-ios，可指定本机 ios 程序',QA_WECHAT_DEVTOOLS_DIR:'可直接选择微信开发者工具 1.06.2504010 的 .app',HBUILDERX_HOME:'可直接选择 HBuilderX.app',
    JAVA_HOME:'内置 JDK 17，可直接选择 .jdk',HOSPITAL_WHITEBOX_JAVA_HOME:'内置 JDK 8，可直接选择 .jdk',APPIUM_MCP_NODE_MODULES:'Appium 与驱动所在的 node_modules',
    HOSPITAL_IOS_INSPECTOR_PYTHON:'已安装 pymobiledevice3 的 Python 3',
    MINIAPP_MINIUM_PYTHON:'本机 Minium Python 3',PRD_SPREADSHEET_PYTHON:'本机 Python 3 和 openpyxl'
  }:{};
  const on=options.enabled.includes(group);
  const edit=(k,value)=>{
    const values={...options.values,[k]:value};
    if(value===undefined)delete values[k];
    set({values});
  };
  const [custom,expand]=useState(false);
  const mini=group==='mini';
  const web=group==='web';
  const inputs=fields[group].filter(([k])=>web?!loginKeys.has(k)&&(k==='QA_BROWSER_EXECUTABLE'||custom):
    !mini||custom||options.values[k]||options.saved?.includes(k));
  return <div className={cn('module-content',brief&&'brief')}>
    {group==='gitlab'&&<>
      <div className="repo-links"><button onClick={()=>act('site',{id:'backend'})}><span className="violet"><Server size={16}/></span><div><b>后端</b><small>healthhospital</small></div><ArrowUpRight size={13}/></button>
      <button onClick={()=>act('site',{id:'frontend'})}><span className="blue"><Code2 size={16}/></span><div><b>前端</b><small>hospital-web</small></div><ArrowUpRight size={13}/></button></div>
      <p>内置项目将自动同步已签名的团队用例和执行脚本。读取代码和团队资料需要 <code>read_api</code> 与 <code>read_repository</code>。需要投稿时，选择 <code>read_api</code> 与 <code>write_repository</code>。</p>
    </>}
    {web&&<><WebAccounts options={options} set={set} Secret={Secret}/>
      <button type="button" className="link web-advanced" aria-expanded={custom} onClick={()=>expand(!custom)}>
        <Settings2 size={15}/>{custom?'收起高级配置':'登录态、H5 与窗口设置'} {custom?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button></>}
    <div className={cn('form-grid',inputs.length<4&&'single')}>
    {inputs.map(([k,label,type,defaultHint])=>{
      const hint=macHints[k]||defaultHint;
      const value=options.values[k],saved=options.saved?.includes(k);
      const change=v=>edit(k,v);
      return <Field key={k} className={cn((['folder','file'].includes(type)||group==='gitlab')&&'span2')} label={<span title={k}>{label}</span>} info={k==='GITLAB_PAT'?<button className="link accent" onClick={()=>act('site',{id:'gitlab'})}>创建令牌 <ExternalLink size={12}/></button>:type==='secret'&&saved&&value===undefined?<span className="saved">已保存</span>:null}
        help={value===''&&type==='secret'&&saved?'保存后将移除此项':null}>
        {type==='flag'?<Toggle value={value==='1'} title={label} onChange={v=>change(v?'1':'0')}/>:
        ['folder','file'].includes(type)?<PathInput field={k} label={label} type={type} value={value} onChange={change} placeholder={hint}/>:
        type==='secret'?<Secret value={value} saved={saved} enabled={on} label={label} change={change} placeholder={hint}/>:
        <input aria-label={label} value={value||''} onChange={e=>change(e.target.value)} placeholder={hint||'可选'} autoComplete="off"/>}
      </Field>;
    })}
    {group==='service'&&<Field label="提测服务端口"><input type="number" min="1024" max="65535" value={options.port} onChange={e=>set({port:e.target.value})}/></Field>}
    </div>
    {group==='gitlab'&&<><SwitchRow title="同步团队知识库" value={options.syncNotes} onChange={syncNotes=>set({syncNotes})} desc="health-ai/qa-knowledge · 启动、提测和每 15 分钟检查更新。只在你确认后推送所选笔记。"/><div className="helper"><ShieldCheck size={14}/>内置项目会用同一令牌同步签名的团队用例和脚本。移除令牌后保留本机副本。</div></>}
    {mini&&<><button type="button" className="link" aria-expanded={custom} onClick={()=>expand(!custom)}>{custom?'收起可选设置':'自定义 IDE、工程、端口和账号'} {custom?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>
      <Note>确认小程序测试后，Pico 会用本人 GitLab 令牌核对前端，按主体和环境准备代码。缺少适配的微信开发者工具时，单独征得授权再下载。本轮已核实的工程自动信任并运行。定位等原生授权会自动处理，随后核对模拟器实际页面。</Note></>}
      {group==='service'&&<Note>PMS 令牌仅用于已授权的项目接口。提交 PRD 链接无需填写，Codex 会使用浏览器读取正文。</Note>}
      {group==='ios'&&<Note>电脑需能识别 iPhone。WebView 需开启“Web 检查器”，原生操作另需已签名的 WDA。</Note>}
    {group==='source'&&<Note>仓库根目录用于 GitLab 同步与白盒执行。配置自定义目录后，请先核对已有项目也已支持该路径选项。</Note>}
  </div>;
}
function SwitchRow({title,desc,onChange,value,disabled}){
  return <div className="setting-row"><div className="grow"><strong>{title}</strong>{desc&&<p>{desc}</p>}</div><Toggle title={title} onChange={onChange} disabled={disabled} value={value}/></div>;
}
function DataLocation({initial=false,disabled=false,choice,set}){
  const {state,update,notify,act}=useApp();
  const [pending,wait]=useState(false),[error,show]=useState('');
  const current=state.storage||{},progress=current.progress;
  const path=choice?.path||current.path;
  const locked=disabled||pending||!!progress;
  async function select(mode='new'){
    if(locked)return;
    wait(true);show('');
    try{
      if(mode==='retry'){update(await api('storage.retry'));return;}
      const plan=await api('storage.choose',{mode});
      if(!plan)return;
      if(plan.existing){update(await api('storage.open',{key:plan.key}));return;}
      if(initial){set({storageChoice:plan,storageKey:plan.key});return;}
      const next=await api('storage.move',{key:plan.key});
      update(next);
      if(next.link?.error)notify('数据已迁移。'+next.link.error,'amber');
      else notify('数据已迁移，请在 Codex 中重新打开工作区。');
    }catch(e){if(e.message!=='已取消')show(e.message);}finally{wait(false);}
  }
  if(current.error&&!choice)return <div className="storage-recovery">
    <HardDrive size={30}/><h1>找不到原来的数据位置</h1>
    <p className="selectable">{current.path}</p><p>{current.error}</p>
    <div className="row wrap"><Btn primary busy={pending} onClick={()=>select('retry')}>重新检测</Btn>
      <Btn icon={FolderOpen} disabled={locked} onClick={()=>select('reconnect')}>定位原数据</Btn></div>
    <button className="link" disabled={locked} onClick={()=>select()}>另选位置，创建新的工作区</button>
    {error&&<Note kind="coral">{error}</Note>}
  </div>;
  const percent=progress?.size?Math.round(100*progress.bytes/progress.size):0;
  return <div className={cn('data-location',initial&&'first-location')}>
    <div className="row"><div className="storage-glyph"><HardDrive size={18}/></div>
      <div className="grow"><b>数据位置</b><div className="storage-path selectable" title={path}>{path}</div></div>
      {choice&&<button className="link" disabled={locked} onClick={()=>set({storageChoice:null,storageKey:null})}>还原</button>}
      {!initial&&<button className="link" disabled={locked} onClick={()=>act('storage.folder')}>打开</button>}
      <Btn small icon={FolderOpen} busy={pending} disabled={locked} onClick={()=>select()}>{initial?'更改位置':'迁移数据'}</Btn>
    </div>
    {progress?<div className="storage-progress" role="status"><div className="row"><span className="grow">{progress.step}</span>
      {progress.count>0&&<span>{progress.done} / {progress.count} · {percent}%</span>}</div>
      <progress max={100} value={progress.size?percent:undefined}/></div>:
      <p>{initial?'项目、任务和知识库可保存在任意可写磁盘。':disabled?'请先保存当前设置，再迁移数据。':'包括内置项目、任务和报告、知识库及个人设置。外部项目保持原位。'}</p>}
    {!initial&&current.last&&!progress&&<p className="storage-result selectable">已核验 {current.last.count} 个文件。原件保留在 {current.last.from}</p>}
    {error&&<Note kind="coral">{error}</Note>}
  </div>;
}
function Workspace({options:o,set,initial=false}){
  const {state:s}=useApp();
  const change=(mode,workspace)=>{
    const other=!!s.config&&(mode!==s.config.mode||workspace!==s.config.workspace);
    set({mode,workspace,connectMcp:initial?mode==='bundled':other&&!!s.link?.linked,...(other?{values:{},saved:[],pinnedTask:''}:{})});
  };
  const ready=o.mode==='bundled',bundled=o.storageChoice?.project||s.home;
  return <div className="workspace-form">
    <div className="choice-pair">
      {[[true,PackageCheck,'使用内置项目','新用户推荐'],[false,FolderOpen,'连接已有项目','接续任务和报告']].map(([isBuilt,Icon,title,desc])=>
        <button className={cn('choice',ready===isBuilt&&'selected')} key={title} onClick={()=>{if(isBuilt!==ready)change(isBuilt?'bundled':'existing',isBuilt?s.home:s.config?.mode==='existing'?s.config.workspace:'');}}>
          <span className="row"><Icon size={20}/><span className="spacer"/>{ready===isBuilt?<CheckCircle2 size={16}/>:<Circle size={16}/>}</span>
          <strong>{title}</strong><small>{desc}</small></button>)}
    </div>
    <Field label="工作目录" help={!ready?'选择包含 agent.mjs、cases、work 的受信任目录。运行工具时会执行其中的项目代码。':initial?'首次保存会创建独立工作副本，报告和个人设置仅保存在本机。':'应用升级会保留你的修改、任务和证据。'}>
      {ready?<div className="path-preview selectable"><Folder size={15}/><span title={bundled}>{bundled}</span></div>:<PathInput label="工作目录" value={o.workspace} onChange={v=>change('existing',v)} placeholder="选择 app自动化 项目根目录"/>}
    </Field>
    <div className="form-grid">
      <Field label="默认主体" help="新建任务时可以调整"><input aria-label="默认主体" placeholder="从正文识别" list="subjects" value={o.subject} onChange={e=>set({subject:e.target.value})}/><datalist id="subjects">{subjects.slice(1).map(([k])=><option value={k} key={k}/>)}</datalist></Field>
      <Field label="默认环境"><Select aria-label="默认环境" value={o.environment} onChange={v=>set({environment:v})} options={envChoices}/></Field>
    </div>
    {s.config&&o.workspace!==s.config.workspace&&<><Note kind="amber">切换项目后需重新填写个人凭据。原工作区的文件和报告保持不变。</Note>
      <SwitchRow title="接入项目 MCP" value={!!o.connectMcp} onChange={connectMcp=>set({connectMcp})} desc="保存时使用此电脑和新项目的路径。仅更新 Pico 管理的接入段，改写前先备份。"/></>}
    {o.environment==='product'&&<Note kind="amber">生产环境需单独核对实际授权范围。此设置只预填环境，不授予操作权限。</Note>}
  </div>;
}
function Display({options:o,set}) {
  const {state}=useApp();
  return <div className="settings-block">
    <div className="setting-row"><div className="grow"><strong>外观</strong></div><Tabs options={[['dark','深色'],['light','浅色'],['system','跟随系统']]} value={o.appearance} onChange={appearance=>set({appearance})}/></div>
    <div className="setting-row"><div className="grow"><strong>任务刷新间隔</strong></div><Tabs value={o.refresh} onChange={refresh=>set({refresh})} options={[3,5,10,30].map(x=>[x,x+' 秒'])}/></div>
    <SwitchRow title={state.platform==='darwin'?'关闭窗口时保留在菜单栏':'关闭窗口时保留在托盘'} desc={state.platform==='darwin'?'关闭主窗口后继续接收提测。按 ⌘ Q 可完全退出并停止接单。':undefined} value={o.minimizeTray} onChange={minimizeTray=>set({minimizeTray})}/>
    <SwitchRow title="自动准备设备环境" value={o.autoSetup} onChange={autoSetup=>set({autoSetup})} desc="修复 ADB 和 go-ios，按需联网准备 Apple 设备驱动和开发者镜像。仅为已确认的手机复用签名安装包。"/>
    <SwitchRow title="界面动效" value={o.motion} onChange={motion=>set({motion})}/>
  </div>;
}
function Connections({options:o,set,setup=false}){
  const {state:s,act}=useApp();
  return <div className="settings-block">
    <div className="connection-row"><Provider id="codex" size={22}/><div className="grow"><b>Codex</b><p>{s.env?.codex?'已检测到本机客户端':'未检测到客户端，可稍后安装或指定路径'}</p></div><button className="link" onClick={()=>act('site',{id:'codex'})}>{s.env?.codex?'使用指南':'安装指引'} <ArrowUpRight size={13}/></button></div>
    {setup?<SwitchRow title="接入项目 MCP" value={!!o.connectMcp} onChange={connectMcp=>set({connectMcp})} desc="将 pico 和 pico_gitlab 写到本项目的 .codex/config.toml。需在 Codex 中信任该目录。"/>:
      <Field label="Codex CLI 程序"><PathInput field="codex" type="file" value={o.codex} label="Codex CLI 程序" onChange={codex=>set({codex})} placeholder={s.env?.codex||'选择 Codex CLI 程序'}/></Field>}
  </div>;
}
function EnvironmentCheck({options,brief=false,dirty=false}) {
  const {state,notify}=useApp();
  const [detected,set]=useState(state.env),[busy,toggle]=useState(false);
  const rows=detected?.items?.filter(x=>['node','git','agent','codex'].includes(x.id)||options.enabled.includes(x.id))||[];
  const count=rows.filter(r=>r.ready).length;
  const scan=async()=>{
    toggle(true);try{set(await api('detect',options));}catch(e){notify(e.message,'coral');}finally{toggle(false);}
  };
  return <>{!brief&&<HealthPanel onScan={scan} dirty={dirty}/>}
    <div className={cn('checks',brief&&'brief')}><div className="row"><b>本机组件</b><span className="sub">{count} / {rows.length} 已找到</span><span className="spacer"/>{brief&&<Btn small ghost busy={busy} icon={RefreshCw} onClick={scan}>重新检测</Btn>}</div>
    {!brief&&<p>下列项目只检查程序和文件是否存在，设备授权和实际操作权限在运行时确认。</p>}
    {brief?<div className="check-chips">{rows.map(x=><span key={x.name} title={x.detail}>{x.ready?<Check size={12} className="mint"/>:<CircleAlert size={12} className="amber"/>}{x.name}</span>)}</div>:
    <div className="checkrows">{rows.map(x=><div className="setting-row" key={x.name}><div className="grow"><strong>{x.name}</strong><p>{x.detail}</p></div><span className={cn('row',x.ready?'mint':'amber')}><Dot kind={x.ready?'mint':'amber'}/>{x.ready?'已找到':'待配置'}</span></div>)}</div>}
  </div></>;
}
function useForm(initial=false) {
  const {state,update,notify}=useApp();
  const [o,assign]=useState(()=>({...state.defaults,...state.config,connectMcp:initial,startAgent:false}));
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[dirty,mark]=useState(false);
  useEffect(()=>{if(!initial&&state.config&&!dirty)assign({...state.config,connectMcp:false});},[state.storage?.path]);
  const set=change=>{setError('');assign(old=>({...old,...change}));mark(true);};
  async function save(){
    setBusy(true);setError('');
    try{
      const result=await api('settings',o);
      update(result);
      assign({...result.config,connectMcp:false});mark(false);
      if(result.link?.error)notify('设置已保存。'+result.link.error,'amber');
      else if(result.link?.repaired)notify('已备份并更新项目路径，请在 Codex 中重新载入。');
      else notify(initial?'工作区已就绪':'设置已保存');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return {o,set,error,setError,busy,save,dirty};
}
export function Welcome(){
  const {state,open}=useApp(),form=useForm(true),{o,set,busy,error,save,setError}=form;
  const {act}=useApp();
  const [advanced,toggle]=useState(!!state.initError);
  const token=o.values.GITLAB_PAT;
  if(state.storage?.error&&!o.storageKey)return <div className="storage-lost"><DataLocation initial set={set}/></div>;
  const steps=[[PackageCheck,'测试项目','内置通用项目与运行组件'],[Monitor,'Pico HUD','查看任务、设备和 Agent 状态'],[BookOpen,'团队知识库','从 GitLab 同步用例和笔记']];
  const start=()=>{
    if(o.mode==='existing'&&!o.workspace){toggle(true);setError('请选择已有项目的根目录。');return;}
    save();
  };
  return <div className="welcome">
    <aside className="welcome-side">
      <div className="welcome-brand"><AppLogo size={34}/><span>Pico</span><AppVersion/></div>
      <div className="welcome-preview"><div className="preview-grid"/><div className="preview-pill"><AppLogo size={21}/><div className="preview-ring"><Check size={12}/></div><span className="mint">就绪</span><i/><Smartphone className="blue" size={16}/><Cpu className="violet" size={17}/><Provider id="codex" size={16}/></div>
      <div className="preview-card">{[['mint',76],['blue',47],['violet',64]].map(([kind,w])=><div className={cn('row',kind)} key={kind}><Dot kind={kind}/><i style={{width:w+'%'}}/><b/></div>)}</div></div>
      <ol>{steps.map(([Icon,title,detail])=><li className="complete" key={title}><div><Icon size={15}/></div><span><b>{title}</b><small>{detail}</small></span></li>)}</ol>
      <div className="spacer"/><div className="local"><LockKeyhole size={14}/>个人凭据由本机账户加密</div>
    </aside>
    <div className="welcome-content">
      <div className="wizard-title"><small>首次使用</small>
      <h1>欢迎使用 Pico</h1><p>工作区已预设好。填入个人令牌即可同步团队资料，也可以先在本机使用。</p></div>
      <div className="wizard-scroll">
        {state.initError&&<Note kind="amber">{state.initError}</Note>}
        <DataLocation initial choice={o.storageChoice} set={set} disabled={busy}/>
        <HealthPanel initial storageKey={o.storageKey}/>
        <div className="quick-team">
          <div className="intro-team-title"><div><GitFork size={19}/></div><div className="grow"><b>连接 GitLab</b><p>git.tgnsz.com</p></div><span>可选</span></div>
          <Field label="个人访问令牌" info={<button className="link accent" onClick={()=>act('site',{id:'gitlab'})}>创建令牌 <ArrowUpRight size={13}/></button>}>
            <Secret label="个人访问令牌" value={token} enabled change={v=>set({values:{...o.values,GITLAB_PAT:v||''}})} placeholder="粘贴令牌，或留空稍后配置"/>
          </Field>
          <p>内置项目将自动同步已签名的团队用例和执行脚本。读取代码和团队资料需要 <code>read_api</code> 与 <code>read_repository</code>。需要投稿时，选择 <code>read_api</code> 与 <code>write_repository</code>。</p>
          <SwitchRow title="同步团队知识库" desc="health-ai/qa-knowledge · 上传前由你确认" value={o.syncNotes} onChange={syncNotes=>set({syncNotes})}/>
        </div>
        <button className="advanced-options" aria-expanded={advanced} onClick={()=>toggle(!advanced)}><Settings2 size={17}/><span className="grow"><b>工作区与连接</b><small>
          {[o.mode==='bundled'?'内置项目':'已有项目',o.connectMcp&&'Codex MCP',o.overlay&&'Pico HUD 灵动岛',o.autoSetup&&'设备自动准备'].filter(Boolean).join('  ·  ')}
        </small></span><ChevronDown size={16} className={cn('chevron',advanced&&'turn')}/></button>
        {advanced&&<div className="quick-more">
          <Workspace options={o} set={set} initial/>
          <Connections options={o} set={set} setup/>
          <SwitchRow title="显示 Pico HUD 灵动岛" desc="在桌面查看任务进度、在线设备和会话，可在 Pico HUD 中调整。" value={o.overlay} onChange={overlay=>set({overlay})}/>
          <SwitchRow title="自动准备设备环境" value={o.autoSetup} onChange={autoSetup=>set({autoSetup})} desc="修复 ADB 和 iOS 工具，按需联网准备 Apple 设备驱动和开发者镜像。"/>
          <EnvironmentCheck options={o} brief/></div>}
      </div>
      {error&&<Note kind="coral">{error}</Note>}
      <div className="wizard-actions"><button className="link" onClick={()=>open('guide')}>使用指南 <kbd>F1</kbd></button><div className="spacer"/>
        <Btn primary busy={busy} onClick={start}>{busy?'正在准备项目':'开始使用'}{!busy&&<ArrowRight size={16}/>}</Btn></div>
    </div>
  </div>;
}
export function Settings({route}){
  const {state,act,open,dirty:unsaved}=useApp(),{o,set,error,busy,save,dirty}=useForm();
  useEffect(()=>{unsaved.current=dirty;return()=>{unsaved.current=false;};},[dirty]);
  const [tab,select]=useState(route.tab||'general');
  const pages=[['general','外观与桌面',Monitor],['workspace','测试工作区',Folder],['agent','Agent 接入',SquareTerminal],['check','本机检测',ShieldCheck],['updates','软件更新',Download],
    ...modules.map(([k,n])=>[k,n,icons[k]])];
  const enabled=o.enabled.includes(tab);
  return <Page title="偏好设置" extra={tab==='updates'&&!dirty?<button className="link" onClick={()=>act('site',{id:'releases'})}>查看发行说明 <ArrowUpRight size={13}/></button>:<>{dirty&&<span className="sub">有未保存的更改</span>}<Btn icon={Save} primary busy={busy} disabled={!dirty} onClick={save}>保存设置</Btn></>}>
    {error&&<Note kind="coral">{error}</Note>}
    <div className="settings-layout">
      <div className="sidenav">{pages.map(([key,n,Icon],i)=><React.Fragment key={key}>{i===5&&<div className="section-label">执行模块</div>}
        <button className={cn('navitem',key===tab&&'active')} aria-label={n} title={n} onClick={()=>select(key)}><Icon size={15}/>{key==='gitlab'?'GitLab':n}<span className="spacer"/>{key==='updates'&&state.updates?.available&&<Dot/>}{i>=5&&o.enabled.includes(key)&&<Dot/>}</button>
      </React.Fragment>)}</div>
      <div className="col"><Card className="settings-card" key={tab}><CardTitle extra={groups[tab]&&<Toggle value={enabled} title={groups[tab]} onChange={v=>set({enabled:v?[...o.enabled,tab]:o.enabled.filter(k=>k!==tab)})}/>}>{pages.find(r=>r[0]===tab)?.[1]}</CardTitle>
      {tab==='general'?<Display options={o} set={set}/>:tab==='workspace'?<><DataLocation disabled={dirty||busy}/><Workspace options={o} set={set}/></>:tab==='agent'?<>
        <Connections options={o} set={set}/><div className="setting-row"><div className="grow"><strong>项目 MCP</strong><p>{state.link?.error|| (state.link?.stale?'项目路径已变化，请在连接管理中更新':state.link?.repaired?'已备份并更新接入路径，请在 Codex 中重新载入':state.link?.linked?'当前项目已接入 pico 和 pico_gitlab':'在受信任的目录中向 Codex 提供项目工具')}</p></div><Btn small onClick={()=>open('codex',{})}>连接管理</Btn></div>
      </>:tab==='check'?<EnvironmentCheck options={state.config||o} dirty={dirty}/>:tab==='updates'?<SoftwareUpdates dirty={dirty||busy}/>:enabled?<Options group={tab} options={o} set={set}/>:<Empty icon={icons[tab]} title="尚未启用" desc="打开开关即可编辑此模块。关闭时保留已填写的值，执行器仍可使用原项目自带配置。"><Btn small onClick={()=>set({enabled:[...o.enabled,tab]})}>启用模块</Btn></Empty>}
      </Card>
      {Object.hasOwn(groups,tab)&&<p className="helper"><ShieldCheck size={15}/>凭据按当前系统账户加密。配置变更在保存后用于新进程。</p>}
      {state.migration&&tab==='workspace'&&<Note kind={state.migration.missing.length?'amber':'mint'}><div>
        {!!state.migration.adjusted.length&&<>已适配当前电脑的{state.migration.adjusted.join('、')}。<button className="link" onClick={()=>act('codex.backup')}>查看备份</button></>}
        {!!state.migration.missing.length&&<>请重新选择本机位置 · {state.migration.missing.join('、')}</>}
      </div></Note>}
      {state.modified.length>0&&tab==='workspace'&&<Note kind="amber">有 {state.modified.length} 个文件与团队或内置版本不同，已保留本机内容。{state.modified.join('、')}</Note>}
      {tab==='general'&&<div className="row about"><AppLogo size={21}/><strong>Pico</strong><span>{state.updates.version} · {state.platform==='darwin'?'macOS '+(state.architecture==='arm64'?'Apple 芯片':'Intel'):'Windows x64'}</span><button className="link" onClick={()=>select('updates')}>软件更新 <ChevronRight size={13}/></button><div className="spacer"/><button className="link" onClick={()=>open('guide')}>使用指南</button><button className="link" onClick={()=>act('open',{kind:'rt'})}>第三方声明<ArrowUpRight size={13}/></button></div>}
      </div>
    </div>
  </Page>;
}
