import React,{useMemo,useState} from 'react';
import {ArrowUpRight,ChevronDown,ChevronRight,FileText,Folder,FolderOpen,MessagesSquare,Play,RefreshCw,SquareTerminal,Workflow} from 'lucide-react';
import {api,cn,active,ago,fmtTime,Modal,Btn,Empty,Note,Spinner,Status,useApp,useRequest} from './core.jsx';
import {executing} from './task-progress.mjs';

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
export function Conversations({threadId,taskId}){
  const {state:s,open,dismiss,job,act}=useApp();
  const [expanded,toggle]=useState({});
  const [chosen,select]=useState(threadId);
  const running=s.jobs.find(j=>j.type==='codexTest'&&active(j));
  const history=useRequest(()=>api('prd.chats'),[s.checkedAt,running?.threadId,s.config.workspace],{keep:true});
  const rows=history.data?[...history.data]:[];
  if(running?.chat&&!rows.some(r=>r.threadId===running.threadId)){
    rows.unshift({...running.chat,title:s.tasks.find(t=>t.id===running.taskId)?.title||'新建提测'});
  }
  const groups=Map.groupBy(rows,r=>r.taskId);
  const current=rows.find(r=>r.threadId===chosen)||groups.get(taskId)?.[0]||(!taskId?rows[0]:null);
  const label=row=>row.label||(row.role==='lead'?'主会话':row.role==='prep'?'材料与环境':'执行 · 第 '+row.attempt+' 轮');
  const live=!!running?.threadId&&running.threadId===current?.threadId;
  const chat=useRequest(()=>api('prd.chats',{taskId:current.taskId,threadId:current.threadId}),
    [current?.threadId,current?.at,live,live?running?.note:null],{disabled:!current,keep:true,delay:180});
  const entry=chat.data?.[0]?.threadId===current?.threadId?chat.data?.[0]:null;
  const owner=current&&s.jobs.find(j=>j.type==='codexTest'&&active(j)&&j.taskId===current.taskId);
  const claimed=current&&(executing(s.tasks.find(t=>t.id===current.taskId))||
    rows.some(r=>r.taskId===current.taskId&&r.role==='worker'&&r.state==='running'));
  return <Modal title="Codex 会话" subtitle="按需求分组 · 当前项目" icon={MessagesSquare} width={914}
    footer={<><Btn ghost onClick={dismiss}>关闭</Btn><div className="spacer"/>
      {current?<><Btn icon={ArrowUpRight} onClick={()=>act('prd.openThread',{taskId:current.taskId,threadId:current.threadId})}>在 Codex 中打开</Btn>
      <Btn icon={FileText} onClick={()=>open('task',{id:current.taskId})}>任务详情</Btn>
      {owner?<Btn primary icon={ChevronRight} onClick={()=>open('job',{id:owner.id})}>查看进度</Btn>:
        !claimed&&<Btn primary icon={Play} disabled={!!running} onClick={()=>job({type:'codexTest',taskId:current.taskId})}>继续提测</Btn>}</>:
        <Btn primary icon={Play} onClick={()=>open('intake')}>新建提测</Btn>}</>}>
    {history.error&&<Note kind="amber">{history.error}</Note>}
    {current?<div className="conversation-split">
      <div className="conversation-list">
        <div className="row"><strong className="grow">{groups.size} 个需求 · {rows.length} 个会话</strong><Btn ghost small icon={RefreshCw} title="刷新会话" onClick={()=>{history.reload();chat.reload();}}/></div>
        {[...groups].map(([id,threads])=>{
          const shown=expanded[id]??(current.taskId===id);
          const Caret=shown?ChevronDown:ChevronRight,Icon=shown?FolderOpen:Folder;
          const task=s.tasks.find(r=>r.id===id);
          const name=threads[0].title||'未命名需求';
          const scope=[task?.subject,task?.environment==='qa'?'QA':task?.environment==='stage'?'预发':task?.environment==='product'?'线上':'',fmtTime(task?.created||threads.at(-1).started,true)].filter(Boolean).join(' · ');
          return <section className="chat-folder" key={id}>
            <button className="chat-folder-title" aria-expanded={shown} title={name+' · '+scope}
              onClick={()=>toggle(v=>({...v,[id]:!shown}))}><Caret size={13}/><Icon size={16}/>
              <span className="grow"><strong className="ellipsis">{name}</strong><small className="ellipsis">{scope}</small></span>
              <span className="chat-count">{threads.length}</span></button>
            {shown&&threads.map(row=><button key={row.threadId} onClick={()=>select(row.threadId)}
              title={label(row)} className={cn('conversation-entry',current.threadId===row.threadId&&'active')} aria-current={current.threadId===row.threadId}>
              <span className="row">{row.role==='lead'?<SquareTerminal size={14}/>:row.role==='prep'?<FileText size={14}/>:<Workflow size={14}/>}
                <b className="grow ellipsis">{label(row)}</b></span>
              <small className="row">{row.threadId===running?.threadId||row.state==='running'?'执行中':({finished:'已结束',stale:'需核对',error:'中断',paused:'已暂停',stopped:'已停止'})[row.state]||'等待中'}
                <span className="spacer"/>{ago(row.at)}</small>
            </button>)}
          </section>;
        })}
      </div>
      <div className="conversation-pane" key={current.threadId}>
        <header><div className="row"><b className="grow ellipsis" title={current.title}>{current.title}</b><Status value={live?'running':current.state} label={!live&&current.state==='finished'?'会话已结束':undefined}/></div>
        <small className="sub selectable">{label(current)} · {fmtTime(current.started,true)}</small></header>
        <div className="conversation-scroll">
          {live&&<div className="prd-notice"><Spinner size={15}/>{running.note||running.step}</div>}
          {chat.error&&<Note kind="amber">{chat.error}</Note>}
          {entry?.messages?.map((m,i)=><section key={i}><small className="sub">{fmtTime(m.at,true)}</small><Reply text={m.text}/></section>)}
          {!live&&!entry?.messages?.length&&!chat.error&&(chat.busy?<Spinner/>:<p className="sub">{current.role==='prep'?'材料仅保存在原会话中，点击「在 Codex 中打开」查看。':'本地暂时没有文字记录，可在 Codex 中查看原会话。'}</p>)}
        </div>
      </div>
    </div>:history.busy?<Spinner/>:<Empty icon={MessagesSquare} title="这里还没有提测会话" desc="放入一份 PRD 并点击运行，主会话和每张派单的执行会话会显示在这里。"/>}
  </Modal>;
}
