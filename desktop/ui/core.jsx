import React,{useState,useEffect,useContext,createContext,useRef} from 'react';
import {CircleAlert, LoaderCircle, Search, Inbox, Check, X, ChevronRight, Copy, AlertTriangle, CheckCircle2, Info, ExternalLink, Pin, ListChecks, ChevronDown} from 'lucide-react';
import {statusLabels,channels} from '../shared/schema.mjs';

export const api=window.qa.request;
export const win=window.qa.window;
export const AppContext=createContext(null);
export const useApp=()=>useContext(AppContext);
export const cn=(...c)=>c.filter(Boolean).join(' ');
export const format=n=>!Number.isFinite(n)?'—':n.toLocaleString('zh-CN',{maximumFractionDigits:2});
export const short=n=>!Number.isFinite(n)?'—':n>=1e9?(n/1e9).toFixed(1)+'B':n>=1e6?(n/1e6).toFixed(1)+'M':n>=1000?(n/1000).toFixed(1)+'k':String(Math.round(n));
export const percent=item=>item?.total?Math.min(100,Math.max(0,Math.round(item.done/item.total*100))):null;
export const envNames={qa:'QA',stage:'预发',product:'生产'};
export const channel=c=>channels[c]||c;
export const roleName=id=>({'app-android':'Android','app-ios':'iPhone','wechat-miniapp':'小程序','patient-h5':'患者 H5',
 'operations-web':'运营 Web','source-whitebox':'源码白盒',cc:'Claude Code'})[id]||id;
export const fmtTime=(dt,dates=false)=>{
  const d=new Date(dt);
  return dt&&Number.isFinite(+d)?d.toLocaleString('zh-CN',{...(dates?{month:'2-digit',day:'2-digit'}:{}),hour:'2-digit',minute:'2-digit',hour12:false}):'—';
};
export function ago(date) {
  if(!date)return '—';
  const s=Math.max(0,Math.floor((Date.now()-new Date(date))/1000));
  if(s<50)return '刚刚';
  if(s<3600)return Math.max(1,Math.floor(s/60))+' 分钟前';
  if(s<86400)return Math.floor(s/3600)+' 小时前';
  if(s<604800)return Math.floor(s/86400)+' 天前';
  return fmtTime(date,true).split(' ')[0];
}
export const elapsed=dt=>{
  const s=Math.max(0,Math.floor((Date.now()-new Date(dt))/1000));
  return s>=86400?Math.floor(s/86400)+' 天 '+Math.floor(s%86400/3600)+' 小时':s>=3600?Math.floor(s/3600)+' 时 '+Math.floor(s%3600/60)+' 分':s>=60?Math.floor(s/60)+' 分 '+s%60+' 秒':s+' 秒';
};
export const active=j=>['running','starting','queued','waiting'].includes(j?.state??j?.status);
export const activeTask=s=>s.tasks.find(x=>x.id===s.config?.pinnedTask)||s.tasks.find(t=>t.status==='running')||s.tasks[0];
export const labelStatus=s=>statusLabels[s]||({idle:'空闲',waitingForApproval:'等待授权',busy:'工作中',active:'活跃',done:'已完成',thinking:'思考中'})[s]||s||'未知';
export const tone=s=>({running:'mint',starting:'blue',passed:'mint',finished:'mint',online:'mint',queued:'blue',blocked:'amber',
  paused:'amber',waiting:'amber',waitingForApproval:'amber',failed:'coral',error:'coral',stale:'amber',review:'violet',partial:'blue',active:'mint',busy:'mint'})[s]||'dim';
export function Dot({kind='mint',pulse=false}){return <span className={cn('dot',kind,pulse&&'pulse')}/>;}
export function Status({value,label,plain=false}){
  return <span className={cn('status',tone(value),plain&&'plain')}><Dot kind={tone(value)} pulse={value==='running'}/>{label||labelStatus(value)}</span>;
}
export function Spinner({size=16}){return <LoaderCircle size={size} className="spin"/>;}
export function Btn({icon:Icon,children,primary=false,danger=false,small=false,ghost=false,busy=false,className,disabled=false, ...props}){
  return <button type="button" disabled={disabled||busy} className={cn('btn',primary&&'primary',danger&&'danger',small&&'small',ghost&&'ghost',!children&&'icon-btn',className)} {...props}>
    {busy?<Spinner size={small?14:16}/>:Icon&&<Icon size={small?14:16} strokeWidth={1.85}/>}{children}</button>;
}
export function CopyBtn({text,label='',title='复制',small=true}){
  const [ok,set]=useState(false); const {copy}=useApp();
  return <Btn icon={ok?Check:Copy} small={small} ghost={!label} title={title} aria-label={title} onClick={async()=>{if(await copy(text)){set(true);setTimeout(()=>set(false),1600);}}}>{ok&&label?'已复制':label}</Btn>;
}
export function Card({children,className='',...p}){return <section className={cn('card',className)} {...p}>{children}</section>;}
export function CardTitle({icon:Icon,children,extra,more,count,onMore}){
  return <div className="card-title">{Icon&&<Icon size={17}/>}<h3>{children}</h3>{count!=null&&<b className="number">{count}</b>}<span className="spacer"/>{extra}{more&&<button className="link" onClick={onMore}>{more}<ChevronRight size={14}/></button>}</div>;
}
export function Page({title,subtitle,extra,children,className=''}){
  return <div className={cn('page view-in',className)}><div className="heading"><div className="flexcol"><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div><div className="actions">{extra}</div></div>{children}</div>;
}
export function Empty({icon:Icon=Inbox,title,desc,children,compact=false}){
  return <div className={cn('empty',compact&&'compact')}><div className="empty-icon"><Icon size={compact?18:23} strokeWidth={1.6}/></div><strong>{title}</strong>{desc&&<p>{desc}</p>}{children&&<div className="actions">{children}</div>}</div>;
}
export function Note({children,kind='dim'}){
  const Icon=kind==='mint'?CheckCircle2:kind==='amber'?AlertTriangle:kind==='coral'?CircleAlert:Info;
  return <div className={cn('note',kind)}><Icon size={15}/><div>{children}</div></div>;
}
export function Tabs({value,options,onChange,className='',aria='选项'}){
  return <div className={cn('tabs',className)} aria-label={aria}>{options.map(([id,name,count])=>
    <button type="button" key={id} className={cn(id===value&&'selected')} onClick={()=>onChange(id)} aria-pressed={id===value}>{name}{count!=null&&<small>{count}</small>}</button>)}</div>;
}
export function Toggle({value,onChange,title,disabled}){
  return <button type="button" role="switch" aria-label={title} aria-checked={!!value} className={cn('toggle',value&&'on')} disabled={disabled} onClick={()=>onChange(!value)}><i/></button>;
}
export function SearchBox({value,onChange,placeholder,autoFocus=false}){
  return <div className="searchbox"><Search size={15}/><input autoFocus={autoFocus} value={value} aria-label={placeholder} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/>{!!value&&<button className="clear" aria-label="清空" onClick={()=>onChange('')}><X size={14}/></button>}</div>;
}
export function Select({value,onChange,options,...props}){
  return <div className="select"><select value={value||''} onChange={e=>onChange(e.target.value)} {...props}>{options.map(o=><option value={o[0]} key={o[0]}>{o[1]}</option>)}</select><ChevronDown size={14}/></div>;
}
export function Field({label,info,help,children,className=''}){
  return <div className={cn('field',className)}><div className="field-label"><span>{label}</span>{info}</div>{children}{help&&<small>{help}</small>}</div>;
}
export function Bar({value,color='mint',size=4,indeterminate=false}){
  return <div className={cn('bar',color,indeterminate&&'indeterminate')} style={{height:size}}><i style={{width:(value??0)+'%'}}/></div>;
}
export function Ring({value,color='mint',size=72,stroke=5,children,busy=false}){
  const r=(size-stroke)/2,per=2*Math.PI*r;
  return <div className={cn('ring',color,busy&&'busy')} style={{width:size,height:size}}>
    <svg width={size} height={size} viewBox={'0 0 '+size+' '+size}><circle cx={size/2} cy={size/2} r={r} fill="none" strokeWidth={stroke} className="ring-track"/>
    <circle cx={size/2} cy={size/2} r={r} fill="none" strokeWidth={stroke} stroke="currentColor" strokeLinecap="round" strokeDasharray={per} strokeDashoffset={per*(1-(busy?22:value??0)/100)} opacity={value||busy?1:0}/></svg>{children}</div>;
}
export function Provider({id='codex',size=20}){
  const source=String(id).toLowerCase().replace('claude code','claude').replace('github copilot','copilot').replace('openai','codex');
  const img=({codex:'chatgpt',openai:'chatgpt','trae-cn':'trae','codebuddy-cn':'codebuddy',kimi:'kimi'})[source]||source;
  const valid=/^(?:antigravity|ark|chatgpt|claude|cline|codebuddy|copilot|cursor|deepseek|devin|glm|goose|grok|hermes|kilocode|kimi|minimax|openclaw|opencode|pi|qoder|qwen|roo-code|teleagent|trae|workbuddy|xiaomimimo|zcode)$/.test(img);
  return <span className={cn('provider',img)} style={{width:size,height:size}}>{valid?<img src={'../assets/providers/'+img+'.png'} draggable="false"/>:source[0]?.toUpperCase()}</span>;
}
export function AppVersion(){
  const {state}=useApp();
  const version=state.updates?.version;
  return version?<span className="app-version" aria-label={'当前版本 '+version}>v{version}</span>:null;
}
export const AppLogo=({size=29})=><img draggable="false" className="mark" width={size} height={size} alt="" src="../assets/mark.svg"/>;
export function Modal({title,subtitle,children,footer,width=600,close,side=false,icon:Icon}){
  const ref=useRef(null);
  const {dismiss}=useApp();
  const back=close||dismiss;
  useEffect(()=>{const el=ref.current;el.showModal();return()=>el.close();},[]);
  return <dialog ref={ref} aria-label={typeof title==='string'?title:'详情'} className={cn('modal',side&&'drawer')} style={{width}}
    onCancel={e=>{e.preventDefault();back();}} onMouseDown={e=>{if(e.target===e.currentTarget){const r=ref.current.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)back();}}}>
    <div className="modal-head"><div className="grow"><h2>{Icon&&<Icon size={18}/>}{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>
    <Btn icon={X} ghost onClick={back} title="关闭" aria-label="关闭"/></div><div className="modal-body">{children}</div>{footer&&<div className="modal-foot">{footer}</div>}</dialog>;
}
export function useRequest(fn,deps,options={}) {
  const [state,set]=useState({busy:true,data:null,error:''});
  const [seq,refresh]=useState(0);
  useEffect(()=>{
    let relevant=true;
    if(options.disabled){set({busy:false,data:null,error:''});return;}
    set(s=>({busy:true,data:options.keep?s.data:null,error:''}));
    const timer=setTimeout(()=>Promise.resolve().then(fn).then(data=>{if(relevant)set({busy:false,data,error:''});})
      .catch(e=>{if(relevant)set(s=>({...s,busy:false,error:e.message}));}),options.delay||0);
    return()=>{relevant=false;clearTimeout(timer);};
  },[...deps,seq,!!options.disabled]);
  return {...state,reload:()=>refresh(n=>n+1)};
}
export function Breakdown({items}){
  return <div className="breakdown">{items.map(([label,val,color])=><div key={label}><span>{label}</span><b className={color}>{val}</b></div>)}</div>;
}
export function TextResult({text,empty='暂无输出'}){
  return <pre className="result selectable">{text||empty}</pre>;
}
export function LabelValue({label,children}){return <div className="kv"><span>{label}</span><div>{children}</div></div>;}
export function Pager({total,limit,offset,change}){
  return total>limit&&<div className="pager"><span>{offset+1}–{Math.min(offset+limit,total)} / {total}</span><span className="spacer"/>
    <Btn small disabled={!offset} onClick={()=>change(Math.max(0,offset-limit))}>上一页</Btn>
    <Btn small disabled={offset+limit>=total} onClick={()=>change(offset+limit)}>下一页</Btn></div>;
}
