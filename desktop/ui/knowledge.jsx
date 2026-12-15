import React from 'react';
import {BookOpen,CheckCircle2,Clock,FolderOpen,ListChecks,Play,RefreshCw,Search} from 'lucide-react';
import {api,useApp,useRequest,active,cn,fmtTime,envNames,Modal,Btn,Note,Spinner,Status,CardTitle} from './core.jsx';

const messages={
  writing:['正在整理知识回执','Codex 还在处理原任务。回执写入后，Pico 会在这里自动核对。'],
  start:['等待开始测试','本次提测已登记。运行后，Codex 会依据执行记录整理知识回执。'],
  MISSING:['尚未生成知识回执','从原任务继续，Codex 会核对原始报告与证据，补齐回执或列出还缺的内容。'],
  STALE:['报告已有更新','本轮报告和上次回执的证据版本不同。继续原任务后，Codex 会按新报告重新核对。'],
  PENDING:['回执已生成，等待补证','已记录尚未核验的内容。继续原任务时，Codex 会从未完成的步骤接着检查。'],
  COMPLETE:['知识回执已核验','报告版本、原任务证据和正式笔记的检索结果一致。'],
  NO_EVIDENCE:['尚未找到对应的执行证据','需要原任务的运行记录、派单回执或核验记录。请从原任务继续。'],
  SEARCH_UNAVAILABLE:['暂时无法检索知识库','请核对知识库是否可用。恢复后可在这里重新核对，无需重跑用例。'],
  NOT_FOUND:['正式笔记缺少任务关联','检索结果里还没有与本次任务对应的正式笔记。同步团队知识后可重新核对。'],
  UNREADABLE:['暂时无法读取回执','请检查任务目录的读取权限，等待文件写入完成后再核对。'],
  INVALID:['回执与当前任务不匹配','文件格式或任务标识不符。已保留原记录，等待按原任务核对。'],
  INVALID_TOPIC:['回执中的主题信息不完整','还需要核对主题、平台、检索词和笔记位置。'],
  UNKNOWN:['回执仍需核对','本机项目暂未提供完整的回执状态。可在任务详情查看执行报告。']
};
const verdicts={PASS:'通过',FAIL:'未通过',BLOCKED:'待继续',NOT_RUN:'尚未执行',ERROR:'执行异常',PARTIAL:'部分完成',INCOMPLETE:'未完成'};

export function KnowledgeReview({id}){
  const {state:s,open,job}=useApp();
  const t=s.tasks.find(r=>r.id===id);
  const lead=s.jobs.find(j=>j.type==='codexTest'&&j.taskId===id&&active(j));
  // An unclaimed or resource-waiting dispatch can survive a stopped client.
  const other=['running','starting'].includes(t?.status)||s.jobs.some(j=>j.taskId===id&&active(j));
  const pending=!!lead||other;
  const revision=t?.knowledgeRevision;
  // Recheck only on changes to the evidence, a completed run, or manual retry.
  const request=useRequest(()=>api('knowledge.check',{id}),
    [id,revision,!!lead,other,t?.receipts,t?.runCount,s.team?.head],{disabled:!revision,delay:160});
  const {data,busy,error,reload}=request;
  const code=data?.code==='MISSING'?(pending?'writing':!t?.hasReport&&!t?.runCount&&!t?.dispatchCount?'start':'MISSING'):data?.code;
  const [heading,body]=messages[code]||messages.UNKNOWN;
  const complete=code==='COMPLETE',waiting=code==='writing'||code==='start';
  const Icon=complete?CheckCircle2:waiting?Clock:BookOpen;
  const resume=!!t&&id.startsWith('chat-prd-')&&!busy&&!error&&!pending&&!complete&&!!data&&
    ['start','MISSING','PENDING','STALE','NO_EVIDENCE'].includes(code);
  const scope=[t?.subject,envNames[t?.environment],t?.title].filter(Boolean).join(' · ');
  return <Modal icon={BookOpen} title="知识回执" subtitle={scope} width={636} footer={<>
    {t&&<Btn ghost icon={ListChecks} onClick={()=>open('task',{id})}>任务详情</Btn>}
    <div className="spacer"/>
    {revision&&<Btn icon={RefreshCw} busy={busy} onClick={reload}>重新核对</Btn>}
    {lead?<Btn primary icon={Play} onClick={()=>open('job',{id:lead.id})}>查看运行</Btn>:
      resume?<Btn primary icon={Play} onClick={()=>job({type:'codexTest',taskId:id})}>{code==='start'?'开始运行':'继续原任务'}</Btn>:
      t&&['UNREADABLE','INVALID','INVALID_TOPIC'].includes(code)?<FolderLink id={id}/>:null}
  </>}>
    {!revision?<Note>当前记录没有独立的团队知识回执。请查看原任务的执行记录。</Note>:
    error?<Note kind="amber">{error}</Note>:busy||!data?<div className="row sub"><Spinner/>正在核对本轮报告、证据和知识记录…</div>:
    <>
      <div className="receipt-state" role="status">
        <Icon size={24} className={cn(complete?'mint':waiting?'blue':'amber')}/>
        <div className="grow"><h3>{heading}</h3><p>{body}</p></div>
      </div>
      <div className="row wrap sub">
        {pending?<Status value="running" label="原任务进行中"/>:<span>业务验收 · {verdicts[data.verdict]||'待确定'}</span>}
        <span>已核验主题 {data.topics.length}</span>
        <div className="spacer"/><span>核对于 {fmtTime(data.at,true)}</span>
      </div>
      {pending&&!waiting&&<Note>当前展示最近一次回执。本轮仍在进行，回执更新后会自动核对。</Note>}
      {!!data.gaps.length&&<section><CardTitle icon={Search} count={data.gaps.length}>待补证</CardTitle>
        <ol className="receipt-gaps selectable">{data.gaps.map((value,index)=><li key={index}><b>{index+1}</b><span>{value}</span></li>)}</ol>
      </section>}
      {!!data.topics.length&&<details className="disclosure"><summary><CheckCircle2 size={15}/><strong className="grow">已核验主题</strong>{data.topics.length}</summary>
        <div className="details-body line-items selectable">{data.topics.map((topic,i)=><div key={i}>
          <b>{topic.query} · {topic.outcome}</b><span className="sub">{topic.note} · {topic.count} 条证据</span>
        </div>)}</div>
      </details>}
      <div className="sub">知识核验与业务验收分别记录。业务结果以原任务的执行证据为准。</div>
    </>}
  </Modal>;
}
function FolderLink({id}){
  const {act}=useApp();
  return <Btn icon={FolderOpen} onClick={()=>act('open',{kind:'task',id})}>任务目录</Btn>;
}
