import React,{useMemo,useState} from 'react';
import {ChevronRight,FileText,MessagesSquare,Play,RefreshCw,SquareTerminal,Workflow} from 'lucide-react';
import {api,cn,active,ago,fmtTime,Modal,Btn,Empty,Note,Spinner,Status,useApp,useRequest} from './core.jsx';

// Render a deliberately small Markdown subset as React text. No HTML, embedded
// images, active links, automatic file navigation or fetches from a response.
function inline(s){
  return s.split(/(\*\*[^*\n]{1,512}\*\*|\x60[^\x60\n]{1,512}\x60)/).map((v,i)=>
    !i||i%2===0?v:v.startsWith('**')?<strong key={i}>{v.slice(2,-2)}</strong>:<code key={i}>{v.slice(1,-1)}</code>);
}
const cells=line=>line.replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
function formatMessage(text){
  const rows=text.replaceAll('\r','').trim().split('\n'),nodes=[];
  for(let i=0;i<rows.length;i++){
    const line=rows[i].trim(),key=i;
    if(!line)continue;
    if(/^\x60{3}/.test(line)){
      const code=[];while(++i<rows.length&&!/^\s*\x60{3}/.test(rows[i]))code.push(rows[i]);
      nodes.push(<pre key={key}>{code.join('\n')}</pre>);
    }else if(line.includes('|')&&rows[i+1]?.includes('|')&&cells(rows[i+1].trim()).every(cell=>/^:?-{2,}:?$/.test(cell))){
      const head=cells(line),body=[];i++;
      while(rows[i+1]?.includes('|'))body.push(cells(rows[++i].trim()));
      nodes.push(<div className="reply-table" key={key}><table><thead><tr>{head.map((v,k)=><th key={k}>{inline(v)}</th>)}</tr></thead>
        <tbody>{body.map((row,j)=><tr key={j}>{row.map((v,k)=><td key={k}>{inline(v)}</td>)}</tr>)}</tbody></table></div>);
    }else if(/^#{1,6}\s+/.test(line))nodes.push(<h4 key={key}>{inline(line.replace(/^#{1,6}\s+/,''))}</h4>);
    else nodes.push(<p key={key}>{inline(line.replace(/^[-*]\s+/,'• '))}</p>);
  }
  return nodes;
}
export function Reply({text}){
  const nodes=useMemo(()=>formatMessage(text||''),[text]);
  return <article className="codex-reply selectable">{nodes}</article>;
}
export function Conversations({threadId}){
  const {state:s,open,dismiss,job}=useApp();
  const [chosen,select]=useState(threadId);
  const running=s.jobs.find(j=>j.type==='codexTest'&&active(j));
  const history=useRequest(()=>api('prd.chats'),[s.checkedAt,running?.threadId,s.config.workspace],{keep:true});
  const rows=history.data?[...history.data]:[];
  if(running?.chat&&!rows.some(r=>r.threadId===running.threadId)){
    rows.unshift({...running.chat,title:s.tasks.find(t=>t.id===running.taskId)?.title||'新建提测'});
  }
  const current=rows.find(r=>r.threadId===chosen)||rows[0];
  const live=!!running?.threadId&&running.threadId===current?.threadId;
  const chat=useRequest(()=>api('prd.chats',{taskId:current.taskId,threadId:current.threadId}),
    [current?.threadId,current?.at,live],{disabled:!current,keep:true});
  const entry=chat.data?.[0]?.threadId===current?.threadId?chat.data?.[0]:null;
  const owner=current&&s.jobs.find(j=>j.type==='codexTest'&&active(j)&&j.taskId===current.taskId);
  return <Modal title="Codex 会话" subtitle="当前项目 · 后台提测" icon={MessagesSquare} width={860}
    footer={<><Btn ghost onClick={dismiss}>关闭</Btn><div className="spacer"/>
      {current?<><Btn icon={FileText} onClick={()=>open('task',{id:current.taskId})}>任务详情</Btn>
      {owner?<Btn primary icon={ChevronRight} onClick={()=>open('job',{id:owner.id})}>查看进度</Btn>:
        <Btn primary icon={Play} disabled={!!running} onClick={()=>job({type:'codexTest',taskId:current.taskId})}>继续提测</Btn>}</>:
        <Btn primary icon={Play} onClick={()=>open('intake')}>新建提测</Btn>}</>}>
    {history.error&&<Note kind="amber">{history.error}</Note>}
    {current?<div className="conversation-split">
      <div className="conversation-list">
        <div className="row"><strong className="grow">项目会话 · {rows.length}</strong><Btn ghost small icon={RefreshCw} title="刷新会话" onClick={()=>{history.reload();chat.reload();}}/></div>
        {rows.map(row=><button key={row.threadId} onClick={()=>select(row.threadId)}
          className={cn('conversation-entry',current.threadId===row.threadId&&'active')} aria-current={current.threadId===row.threadId}>
          <span className="row">{row.role==='lead'?<SquareTerminal size={14}/>:<Workflow size={14}/>}
            <b className="grow">{row.role==='lead'?'主会话':'执行 · 第 '+row.attempt+' 轮'}</b><small>{ago(row.at)}</small></span>
          <span className="ellipsis">{row.title}</span>
          {row.dispatchId&&<small className="ellipsis">{row.dispatchId}</small>}
        </button>)}
      </div>
      <div className="conversation-pane" key={current.threadId}>
        <header><div className="row"><b className="grow ellipsis" title={current.title}>{current.title}</b><Status value={live?'running':current.state} label={!live&&current.state==='finished'?'会话已结束':undefined}/></div>
        <small className="sub selectable">Codex · {current.threadId}</small></header>
        <div className="conversation-scroll">
          {live&&<div className="prd-notice"><Spinner size={15}/>{running.note||running.step}</div>}
          {chat.error&&<Note kind="amber">{chat.error}</Note>}
          {entry?.messages?.map((m,i)=><section key={i}><small className="sub">{fmtTime(m.at,true)}</small><Reply text={m.text}/></section>)}
          {!live&&!entry?.messages?.length&&!chat.error&&(chat.busy?<Spinner/>:<p className="sub">会话暂未返回文字，任务详情中可查看执行记录。</p>)}
        </div>
      </div>
    </div>:history.busy?<Spinner/>:<Empty icon={MessagesSquare} title="这里还没有提测会话" desc="放入一份 PRD 并点击运行，主会话和每张派单的执行会话会显示在这里。"/>}
  </Modal>;
}
