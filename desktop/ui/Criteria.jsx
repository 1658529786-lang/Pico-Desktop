import React,{useMemo,useState} from 'react';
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
      {!!sentences.length&&<><b>验证要求</b>
        <ul>{sentences.map((s,i)=><li key={i}>{s}</li>)}</ul></>}
      {!!items.length&&<><b>关联派单</b>
        {items.map(d=><div key={d.id} className="check-linked">
          <div className="row wrap">
            <Status {...dispatchStatus([d])}/>
            <small>第 {d.attempt} 轮 · {d.hasReceipt?'已收到回执':'尚无有效回执'}</small>
          </div>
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
    filter==='linked'?!!r.items.length:!r.items.length))&&
    (!keyword||[r.code,r.channel,r.method,r.status.label,...r.sentences].join(' ').toLowerCase().includes(keyword)));
  const linked=rows.filter(r=>r.items.length).length;
  const active=rows.filter(r=>r.status.value==='running').length;
  return <section className="acceptance-checks">
    <p>验收项说明这次需求要验证什么。一个验收项可对应多条测试用例，进度取自关联派单的最新一轮。</p>
    {!!rows.length&&<div className="row wrap check-tools">
      <SearchBox value={query} onChange={setQuery} placeholder="搜索编号、验证内容或终端"/>
      <Select value={filter} onChange={setFilter} aria-label="按派单进度筛选验收项" options={[
        ['','全部 '+rows.length+' 项'],['active','执行中 '+active+' 项'],['linked','已派单 '+linked+' 项'],['unlinked','未派单 '+(rows.length-linked)+' 项']]}/>
    </div>}
    {visible.length?<div>{visible.map((row,i)=><Check key={row.id||i} row={row}/>)}</div>:
      <Empty compact title={rows.length?'没有符合条件的验收项':'暂未登记独立验收项'}/>}
    {!!gaps.length&&<details className="check-gaps">
      <summary>待核对原文 · {gaps.length} 处</summary>
      {gaps.map((g,i)=><p key={i} className="selectable">{g}</p>)}
    </details>}
  </section>;
}
