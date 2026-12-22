import React,{useState} from 'react';
import {ChevronRight,FolderOpen,KeyRound,RefreshCw,RadioTower,ShieldCheck} from 'lucide-react';
import {useApp,Btn,Card,cn,Dot} from './core.jsx';

const stages={QUEUED:'准备中',BLOCKED:'执行受阻',RUNNING:'已开测',WAITING_FIX:'等待修复',PASSED:'验收通过'};
const executors={team4:'团队队列运行中',desktop:'桌面已接入',needsDesktop:'等待完整项目和 Codex',external:'由外部执行端领取',none:'尚未接入'};
const issues={REVIEW:'等待审核',TEAM:'等待测试端',DEPLOYMENT:'等待部署',NOT_CLAIMED:'等待领取',RESOURCE:'等待执行条件',EVIDENCE:'核对报告或证据',RESULT:'核对回执',DESIGN:'核对用例',DOCUMENTS:'等待材料'};
function Enrollment({form,change,next,reset,busy}){
  const field=(key,label,placeholder,required=true)=><label>{label}
    <input required={required} autoComplete="off" spellCheck="false" value={form[key]||''} maxLength={2048}
      onChange={e=>change({...form,[key]:e.target.value})} placeholder={placeholder}/></label>;
  const flag=(key,label)=><label className="gateway-check"><input type="checkbox" checked={!!form[key]}
    onChange={e=>change({...form,[key]:e.target.checked})}/>{label}</label>;
  return <form className="gateway-enroll" onSubmit={e=>{e.preventDefault();next();}}>
    <strong>首次接入 · 单项目 Web QA</strong>
    <p>使用当前工作区。团队队列、多组件或多个主体可在接入目录使用完整配置。</p>
    <div className="gateway-input-grid">
      {field('client','上游编号','dev-platform')}{field('projectKey','项目编号','clinic')}
      {field('subject','业务主体','填写已授权的主体')}{field('component','组件名','clinic-web')}
      {field('repository','代码仓库','https://git.example.com/clinic/clinic-web.git')}
      {field('service','部署服务名','默认同组件名',false)}
      {field('callback','上游回调','https://dev.example.com/hooks/pico')}
      {field('documents','文档目录','https://docs.example.com/prd/')}
      {field('artifacts','报告与证据目录','https://qa.example.com/reports/')}
      {field('port','本机端口','18767')}
      {field('address','上游访问地址','本机测试可留空，外部使用 https://域名/api/v1',false)}
      {field('host','直连网卡 IP','留空仅本机监听，支持反向代理',false)}
    </div>
    {form.host&&<p>直连将开放指定网卡。请在接入目录的 tls 文件夹放置 private.pem 和 fullchain.pem，并核对地址与证书相符。</p>}
    <p>请提前将 data/reports 对应到受控的报告目录，并准备 data/releases.json 部署记录。没有部署记录的任务将等待部署核对。</p>
    <div className="gateway-choice">{flag('docsAuth','文档需要令牌')}{flag('resultsAuth','报告需要令牌')}</div>
    {flag('approved','授权 Pico 在登记的 QA 主体下自动发起 Web 只读测试')}
    <div className="gateway-actions"><Btn small type="submit" disabled={!form.approved||busy} primary>下一步 · 设置令牌</Btn>
      <Btn small onClick={reset} disabled={busy}>取消</Btn></div>
  </form>;
}
export function Upstream({expanded,setExpanded}={}){
  const {state,act}=useApp(),s=state.upstream;
  const [local,setLocal]=useState(false),[busy,wait]=useState(''),[fields,setFields]=useState(null),[values,setValues]=useState({});
  const opened=expanded??local,open=setExpanded||setLocal;
  const [visible,show]=useState(''),[form,setForm]=useState(null);
  if(!s)return null;
  const active=s.state==='listening'&&s.ready,setup=s.state==='setup';
  const tint=s.state==='retry'?'coral':active&&s.executor!=='needsDesktop'?'mint':'amber';
  const label=active?s.executor==='needsDesktop'?'可接单 · 待执行端':s.local&&!s.publicBaseUrl?'本机已就绪':'已监听':setup?'待配置':s.state==='retry'?'恢复中':s.state==='off'?'已停止':'启动中';
  const address=s.publicBaseUrl||s.url;
  const clear=()=>{setFields(null);setValues({});show('');};
  const reset=()=>{clear();setForm(null);};
  async function run(name,key){
    if(busy)return;
    wait(name);
    try{
      const initial=name==='save'||name==='fields'?form:null;
      const result=await act('upstream.'+name,{...(name==='save'&&{values}),...(initial&&{initial})});
      if(!result)return;
      if(name==='fields'){clear();setFields(result);}
      if(name==='generate'){setValues(v=>({...v,[key]:result}));show(key);}
      if(name==='save'||name==='restart')reset();
    }finally{wait('');}
  }
  return <Card className="upstream">
    <button type="button" className="gateway-head" aria-expanded={opened} onClick={()=>{if(opened)reset();open(!opened);}}>
      <RadioTower size={17}/><strong>上游接入</strong>
      <span className={cn('gateway-state',tint)}><Dot kind={tint}/>{label}</span>
      <span title={address} className="gateway-address ellipsis">{s.message||address||'正在准备接单服务'}</span>
      <span className="gateway-tail">{s.dead?'有 '+s.dead+' 条回调需处理':s.active?'未完成 '+s.active:setup?'完成接入':executors[s.executor]||'查看详情'}</span>
      <ChevronRight size={16} style={{transform:opened?'rotate(90deg)':undefined}}/>
    </button>
    {opened&&<div className="gateway-body">
      <div className="gateway-grid">
        <div><span>本机网卡 IP</span><b>{s.addresses?.join(' · ')||'暂无可用地址'}</b></div>
        <div><span>监听端口</span><b>{s.port||'—'}{s.local?' · 仅回环':s.tls?' · TLS':''}</b></div>
        <div><span>任务执行端</span><b>{executors[s.executor]||'等待服务就绪'}</b></div>
        <div><span>消息回调</span><b>{'待送达 '+(s.pending||0)+' · 失败 '+(s.dead||0)}</b></div>
      </div>
      <div className="gateway-path"><ShieldCheck size={15}/><span>{s.publicBaseUrl?'登记的上游地址 '+s.publicBaseUrl+' · '+(s.lastAccepted?'已收到授权请求':'待上游联调'):
        setup?'已在本机启动。配置项目和回调后才会接收提测。':s.message||'没有登记对外地址。仅在本机联调，勿将回环地址提供给上游。'}</span></div>
      {s.recent?.length>0&&<div className="gateway-orders">{s.recent.map((item,i)=>
        <div key={i}><strong className="ellipsis">{item.requestId}</strong><span>第 {item.round} 轮</span>
          <span>{issues[item.issue]||stages[item.status]||'等待核对'}</span></div>)}</div>}
      {setup&&!form&&<p>可使用首次配置，也可在接入目录按示例创建 pico.config.json，再设置令牌。完成后打开 Pico 即可接单，最小化时继续运行。</p>}
      {s.issue&&<p role="status">{s.issue}</p>}
      <div className="gateway-actions">
        {setup&&!form&&<Btn small primary disabled={!!busy} onClick={()=>{clear();setForm({port:String(s.port||18767)});}}>首次配置</Btn>}
        <Btn small icon={FolderOpen} onClick={()=>run('folder')} disabled={!!busy}>接入目录</Btn>
        {!form&&<Btn small icon={KeyRound} onClick={()=>run('fields')} disabled={!!busy}>设置令牌</Btn>}
        {!form&&<Btn small icon={RefreshCw} onClick={()=>run('restart')} busy={busy==='restart'} disabled={!!busy}>重新加载</Btn>}
        {!!s.restarts&&<span>已自动重启 {s.restarts} 次</span>}
      </div>
      {form&&!fields&&<Enrollment form={form} change={setForm} next={()=>run('fields')} reset={reset} busy={!!busy}/>}
      {fields&&<form autoComplete="off" onSubmit={e=>{e.preventDefault();void run('save');}} className="gateway-keys">
        {form&&<p>{form.projectKey} · {form.subject} · QA 只读 · {form.host||'仅本机'} · {form.port}</p>}
        {fields.map(({key,saved,external,inbound})=><div key={key}><label htmlFor={'key-'+key}>{key}</label>
          <input id={'key-'+key} spellCheck="false" autoComplete="new-password" type={visible===key?'text':'password'} disabled={external} value={values[key]||''}
            onChange={e=>{const v=e.target.value;setValues(old=>{const copy={...old};if(v)copy[key]=v;else delete copy[key];return copy;});}}
            placeholder={external?'使用进程环境变量':saved?'已保存，留空保持不变':inbound?'输入或生成入站令牌':'由对接方安全提供'}/>
          {inbound&&!external&&<Btn small disabled={!!busy} onClick={()=>run('generate',key)}>生成</Btn>}
        </div>)}
        <p>新生成的令牌仅在此处显示。请通过安全渠道单独交付，保存后不会回显。</p>
        <div className="gateway-actions"><Btn small type="submit" primary disabled={!!busy} busy={busy==='save'}>保存并加载</Btn>
          {form&&<Btn small disabled={!!busy} onClick={clear}>上一步</Btn>}<Btn small disabled={!!busy} onClick={reset}>取消</Btn></div>
      </form>}
    </div>}
  </Card>;
}
