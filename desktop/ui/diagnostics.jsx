import React,{useEffect,useRef,useState} from 'react';
import {Activity,CheckCircle2,ChevronDown,CircleAlert,FolderCheck,Globe,Info,RefreshCw,SquareTerminal,Waypoints} from 'lucide-react';
import {api,cn,useApp,fmtTime,Btn,CopyBtn,Spinner} from './core.jsx';

const icons={storage:FolderCheck,runtime:Waypoints,browser:Globe,codex:SquareTerminal};
const tones={ok:'mint',notice:'blue',warn:'amber'};
const labels={ok:'通过',warn:'需处理',notice:'待确认'};
const statusIcons={ok:CheckCircle2,notice:Info,warn:CircleAlert};
export function safeReport(version,rows,system={}){
  const os=system.platform==='darwin'?'macOS '+(system.architecture==='arm64'?'Apple 芯片':'Intel'):'Windows x64';
  const lines=['Pico '+version+' · '+os+' · 环境自检'];
  for(const row of rows){
    lines.push([row.id==='prd'&&'Codex 读取',row.title,labels[row.state],row.code,
      row.http&&'HTTP '+row.http,row.windowsCode,row.advice].filter(Boolean).join(' · '));
    const trace=row.repair?.trace;
    if(row.reader&&trace&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(trace.request)){
      const phase=({queue:'提交前',pickup:'等待接单',running:'执行中',reply:'核对回执',complete:'已收回执'})[trace.phase];
      if(typeof phase==='string')lines.push(['请求 '+trace.request,phase,
        '已重试 '+(row.repair.retries===1?1:0)+' 次',trace.changed==='no'?'未改变页面':trace.changed==='yes'?'已改变页面':'页面变化未确定'].join(' · '));
    }
  }
  return lines.join('\n');
}
function ResultRows({rows}){
  return <div className="health-rows">{rows.map(row=>{
    const Icon=icons[row.id],Status=statusIcons[row.state];
    return <div key={row.id} className="health-line">
      <Icon size={16}/><div className="grow"><strong>{row.title}</strong>
        <p>{row.advice}</p></div>
      <span className={cn('health-state',tones[row.state])}><Status size={14}/>{labels[row.state]}</span>
    </div>;
  })}</div>;
}
export function HealthPanel({initial=false,storageKey,dirty=false,onScan}){
  const {state}=useApp();
  const [report,set]=useState(null),[checking,wait]=useState(true),[expanded,show]=useState(false);
  const current=useRef(0);
  async function scan(){
    const id=++current.current;
    wait(true);
    try{
      const data=await api('environment.check',{storageKey});
      if(id===current.current)set(data);
    }catch{
      if(id===current.current)set(null);
    }finally{if(id===current.current)wait(false);}
  }
  useEffect(()=>{void scan();return ()=>{current.current++;};},[storageKey,state.storage?.path,state.config?.codex,state.config?.values?.QA_BROWSER_EXECUTABLE]);
  const rows=report?.rows||[];
  const pass=rows.filter(r=>r.state==='ok').length;
  const count=rows.length-pass;
  const color=checking?'blue':!report||rows.some(r=>r.state==='warn')?'amber':count?'blue':'mint';
  const summary=checking?'正在检测本机环境…':!report?'检测未完成，可稍后重试':pass+' 项通过'+(count?' · '+count+' 项待确认':'');
  const head=<><span className={cn('health-symbol',color)}>{checking?<Spinner size={18}/>:<Activity size={18}/>}</span>
    <span className="grow"><strong>环境自检</strong><span className="health-caption" role="status">{summary}
      {!initial&&!checking&&report&&' · '+fmtTime(report.at)}</span></span></>;
  const recheck=<Btn small ghost icon={RefreshCw} busy={checking} onClick={()=>{void scan();onScan?.();}}>重新自检</Btn>;
  const details=<>
    {rows.length>0&&<ResultRows rows={rows}/>}
    <div className="health-foot">
      <small>{initial?'自检不会阻止开始使用。':'报告不含账号、链接、正文和本机路径。'}</small>
      {initial&&recheck}
      {!!rows.length&&<CopyBtn title="复制脱敏诊断" label="复制诊断" text={safeReport(state.updates?.version,rows,state)}/>}
    </div>
  </>;
  if(initial)return <section className="health-welcome"><button type="button" aria-expanded={expanded}
    className="health-head" onClick={()=>show(!expanded)}>{head}<ChevronDown size={15}/></button>
    {expanded&&<div className="health-body">{details}</div>}</section>;
  return <div className="health-panel">
    <div className="health-head">{head}{recheck}</div>
    {dirty&&<small className="amber">使用已保存的配置。保存后可复查新设置。</small>}
    {rows.length>0&&<ResultRows rows={rows}/>}
    <div className="health-foot"><small>报告不含账号、网址、正文和本机路径。</small>
      {(!!rows.length)&&<CopyBtn label="复制诊断" title="复制脱敏诊断" text={safeReport(state.updates?.version,rows,state)}/>}
    </div>
  </div>;
}
