import React,{useMemo,useState} from 'react';
import {parts} from '../shared/acceptance.mjs';
import {ChevronRight} from 'lucide-react';
import {Empty,SearchBox,Select,Status} from './core.jsx';
import {checksFor,dispatchStatus} from './criteria-model.mjs';
import './criteria.css';
export {checkLabel} from './criteria-model.mjs';

function Heading({row}){
  return <span className="check-heading">
    <span className="check-number">{row.code}</span>
    <strong>{row.title}</strong>
    <Status {...row.status}/>
  </span>;
}
function Check({row}){
  const {items,lines,channel,method,sentences,preview}=row;
  const meta=[channel,method,items.length>1?items.length+' 张派单':items.length?'第 '+items[0].attempt+' 轮':''].filter(Boolean);
  return <details className="check-item">
    <summary>
      <Heading row={row}/>
      {!!meta.length&&<span className="sub check-meta">{meta.join(' · ')}</span>}
      {preview&&<span className="check-preview">{preview}</span>}
      <span className="check-toggle"><ChevronRight size={14}/><span>验证要求与进展</span></span>
    </summary>
    <div className="check-detail selectable">
      {row.design?<dl className="check-standards">{row.design.fields.map((s,i)=>
        <div key={parts[i]}><dt>{parts[i]}</dt><dd>{s}</dd></div>)}</dl>:!!sentences.length&&<><b>验证要求</b>
        <ul>{sentences.map((s,i)=><li key={i}>{s}</li>)}</ul></>}
      {!!items.length&&<><b>关联派单</b>
        {items.map(d=><div key={d.id} className="check-linked">
          <div className="row wrap">
            <Status {...dispatchStatus([d])}/>
            <small>第 {d.attempt} 轮 · {d.hasReceipt?'已收到回执':'尚无有效回执'}</small>
          </div>
          {d.cases?.map(c=>c.verified&&<div key={c.caseId+'-'+c.version} className="check-observed">
            <Status {...dispatchStatus([{...d,status:c.status,withEvidence:c.verified}])}/>
            <p>操作 · {c.operation}</p><p>实际 · {c.actual}</p>
          </div>)}
          {!!d.step&&<p>{d.step}</p>}
          {!!d.note&&<p>{d.note}</p>}
        </div>)}</>}
      {lines&&<small>需求原文第 {lines} 行</small>}
      {row.id&&<details className="check-ref"><summary>内部编号</summary><code>{row.id}</code></details>}
    </div>
  </details>;
}
export function Criteria({data,compact=false}){
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const rows=useMemo(()=>checksFor(data),[data.criteria,data.dispatches]);
  if(compact)return <div className="check-compact">{rows.slice(0,3).map((row,i)=><Heading key={row.id||i} row={row}/>)}</div>;
  const gaps=data.gaps?.filter(Boolean)||[];
  const keyword=query.trim().toLowerCase();
  const visible=rows.filter(r=>(!filter||(filter==='active'?r.status.value==='running':
    filter==='linked'?!!r.items.length:filter==='unlinked'?!r.items.length:
    filter==='undecided'?!['passed','failed'].includes(r.status.value):r.status.value===filter))&&
    (!keyword||[r.code,r.channel,r.method,r.status.label,...r.sentences].join(' ').toLowerCase().includes(keyword)));
  const linked=rows.filter(r=>r.items.length).length;
  const active=rows.filter(r=>r.status.value==='running').length;
  const passed=rows.filter(r=>r.status.value==='passed').length;
  const failed=rows.filter(r=>r.status.value==='failed').length;
  const pending=rows.length-passed-failed;
  return <section className="acceptance-checks">
    {!!rows.length&&<div className="check-counts" aria-label="关联用例最新结论">
      <span>通过 <b>{passed}</b></span><span>不通过 <b>{failed}</b></span>
      <span>尚无结论 <b>{pending}</b></span>
    </div>}
    <p>按验收项汇总最新一轮关联用例。证据齐全才计入通过或不通过。未执行、执行中和受阻项另计。需求疑问在报告末尾汇总。</p>
    {!!rows.length&&<div className="row wrap check-tools">
      <SearchBox value={query} onChange={setQuery} placeholder="搜索编号、验证内容或终端"/>
      <Select value={filter} onChange={setFilter} aria-label="按派单进度筛选验收项" options={[
        ['','全部 '+rows.length+' 项'],['passed','通过 '+passed+' 项'],['failed','不通过 '+failed+' 项'],
        ['undecided','尚无结论 '+pending+' 项'],['active','执行中 '+active+' 项'],['linked','已派单 '+linked+' 项'],['unlinked','未派单 '+(rows.length-linked)+' 项']]}/>
    </div>}
    {visible.length?<div>{visible.map((row,i)=><Check key={row.id||i} row={row}/>)}</div>:
      <Empty compact title={rows.length?'没有符合条件的验收项':'暂未登记独立验收项'}/>}
    {!!gaps.length&&<details className="check-gaps">
      <summary>未拆解的原文 · {gaps.length} 处</summary>
      {gaps.map((g,i)=><p key={i} className="selectable">{g}</p>)}
    </details>}
  </section>;
}
