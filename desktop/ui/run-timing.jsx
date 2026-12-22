import React from 'react';
import {ChevronRight} from 'lucide-react';
import {Bar,fmtTime} from './core.jsx';

const stageNames={
  pauseDrain:'暂停后保存与释放资源',workflow:'核对团队流程',materials:'读取需求材料',analyze:'分析需求',register:'登记与读取计划',
  devices:'检查设备',desktop:'连接桌面会话',confirmation:'等待确认',mini:'准备小程序',
  login:'核对登录',knowledge:'同步项目与知识',deployment:'核对部署',lead:'主会话',
  queue:'派单队列',worker:'执行会话',report:'核对报告',
  documentList:'文档扩展列举',documentTabs:'文档标签筛选',documentIdentity:'文档页面核对',documentReused:'文档标签复用',
  documentTools:'读文档工具调用',elementRecord:'页面元素清单保存',browserTools:'页面工具调用',documentRead:'桌面文档读取',documentPickup:'文档提交到桌面接收',documentModel:'补充材料分析',browserPickup:'桌面接单等待',browserChannel:'扩展连接往返',contextRead:'本轮材料与规则交接',caseKnowledge:'首例项目与团队知识检索',caseDesign:'登记验收标准与候选用例',pageEvidence:'保存页面观察证据',browserCached:'复用本轮连接回执',browserRepair:'自动恢复原连接',browserPage:'首次页面往返',
  browserNext:'后续页面往返',browserList:'扩展列举',browserTabs:'业务标签筛选',browserIdentity:'页面与身份核对',browserReused:'原标签复用',
};
const markNames={pauseRequested:'已停止新派单',registered:'取得计划',review:'显示确认页',confirmedAtSubmit:'提交时授权已核实',confirmed:'确认开测',lead:'启动主会话',leadFiles:'主会话已备妥原文',workerFiles:'执行会话已核对派单包',firstWorker:'首个执行会话',firstWebClaim:'首次确认 Web 已领单',firstClaim:'首张派单领取',firstPageRequest:'首次委托页面操作',firstWebRequest:'首次请求核对业务页面',firstField:'首次实读目标字段',firstWebAction:'首次业务页操作（实测）',firstWebResult:'首次收到页面观察'};

function duration(ms){
  if(ms<1000)return ms+' 毫秒';
  if(ms<60_000)return (ms/1000).toFixed(1)+' 秒';
  const sec=Math.floor(ms/1000);
  return (sec>=3600?Math.floor(sec/3600)+' 时 ':'')+Math.floor(sec%3600/60)+' 分 '+sec%60+' 秒';
}
function TimeValue({ms}){
  return <b title={ms.toLocaleString('zh-CN')+' 毫秒'}>{duration(ms)}</b>;
}

// Render only the job's own snapshot. A suspended or historical job never
// borrows time from the wall clock or a later invocation of the same task.
export function RunTiming({timing,live=false,history=false}){
  if(!timing||!Array.isArray(timing.stages))return null;
  const {elapsedMs,startedAt,finishedAt,marks={}}=timing;
  const stages=timing.stages.filter(row=>Object.hasOwn(stageNames,row.key));
  const milestones=Object.entries(marks).filter(([key,ms])=>Object.hasOwn(markNames,key)&&(key!=='firstPageRequest'||ms!==marks.firstWebRequest)).sort((a,b)=>a[1]-b[1]);
  const wait=stages.find(row=>row.key==='confirmation');
  const running=live&&finishedAt==null;
  const claimed=marks.firstClaim;
  const web=marks.firstWebAction!=null||marks.firstWebRequest!=null||marks.firstWebClaim!=null||stages.some(s=>['browserPickup','browserChannel','browserCached','browserPage'].includes(s.key));
  const target=web?marks.firstWebAction:claimed;
  const waiting=running&&target==null&&marks.pauseRequested==null;
  const preparation=target??marks.pauseRequested??elapsedMs;
  const warning=preparation>=240000;
  const status=target!=null?(web?(preparation<=300000?'5 分钟内已操作业务页':'首次业务页操作超过 5 分钟'):(preparation<=300000?'5 分钟内已领单':'领单用时超过 5 分钟')):
    preparation>300000?'已等候超过 5 分钟':warning?'准备已满 4 分钟':'正在准备';
  return <details className="disclosure run-timing">
    <summary>
      <ChevronRight size={14}/><strong>{history?'上次运行耗时':'阶段耗时'}</strong>
      <span className="timing-summary">
        {marks.review!=null&&<span className="sub">到确认页 <TimeValue ms={marks.review}/></span>}
        {wait&&<span className="sub timing-wait">含确认等待 <TimeValue ms={wait.ms}/></span>}
        <span>{running?'已用':'共'} <TimeValue ms={elapsedMs}/></span>
      </span>
    </summary>
    <div className="details-body selectable">
      <div className="timing-meta sub">
        <span>{fmtTime(startedAt,true)} 开始{!running&&finishedAt==null?' · 截至上次记录':''}</span>
        {wait&&<span>扣除确认等待 <TimeValue ms={elapsedMs-wait.ms}/></span>}
      </div>
      {(target!=null||waiting)&&<div className="timing-budget">
        <div className="timing-meta"><strong>{status}</strong><span><TimeValue ms={preparation}/> / 5 分钟</span></div>
        <Bar value={Math.min(100,preparation/3000)} color={preparation>300000||waiting&&warning?'amber':'mint'}/>
        <small>含网络、模型与人工确认。Web 以实际进入业务页面、筛选或核对用例字段计时。仅领取、连接和核对身份不计入业务操作。</small>
      </div>}
      {web&&!waiting&&target==null&&<small>尚无首次业务页操作的有效实测时间。</small>}
      {!!milestones.length&&<div className="timing-marks" aria-label="从本次运行开始到各节点的用时">
        {milestones.map(([key,ms])=><div key={key}><small>{markNames[key]}</small><TimeValue ms={ms}/></div>)}
      </div>}
      {stages.map(({key,ms,active,count})=>{
        if(key==='browserReused')return <div key={key} className="timing-stage"><span>原标签复用</span><span/><span>{count} 次</span></div>;
        const current=running&&active;
        return <div key={key} className="timing-stage">
          <span>{stageNames[key]}{count>1&&<small> × {count}</small>}</span>
          <Bar value={elapsedMs?ms/elapsedMs*100:0} color={key==='confirmation'?'amber':current?'mint':'blue'}/>
          <span>{current&&<small className={key==='confirmation'?'amber':'mint'}>进行中 </small>}<TimeValue ms={ms}/></span>
        </div>;
      })}
      {stages.some(s=>s.key.startsWith('browser'))&&<small>连接和页面往返含桌面调度与模型等待。扩展列举、标签筛选、身份核对及复用次数仅在收到实测值时显示。首次确认 Web 已领单按本轮观察时间计。</small>}
      {marks.firstWebRequest!=null&&<small>页面请求和观察的时间仅用于定位等待。实际用例开始及结果以业务页操作和回执为准。</small>}
      <small>节点时间从本次启动算起，继续运行会重新计时。各阶段可能同时进行，耗时不能直接相加。</small>
    </div>
  </details>;
}
