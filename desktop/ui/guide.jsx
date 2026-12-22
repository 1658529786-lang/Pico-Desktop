import React,{useState} from 'react';
import {BookOpen,CheckCircle2,ChevronRight,FileCheck2,GitMerge,Laptop,MonitorSmartphone,Package,SquareTerminal} from 'lucide-react';
import {Modal,Btn,cn,useApp} from './core.jsx';
import guide from '../Pico-使用指南.md';
import macGuide from '../Pico-Mac-使用指南.md';
import './guide.css';

const chapters=source=>source.replaceAll('\r','').split('\n## ').slice(1).map(part=>{
  const [title,...text]=part.trim().split('\n').filter(Boolean);
  return {title,text};
});
const macTopics=chapters(macGuide),winTopics=chapters(guide);
const icons=[Package,FileCheck2,MonitorSmartphone,Laptop,SquareTerminal,GitMerge,CheckCircle2];
export function Guide(){
  const {dismiss,state}=useApp(),mac=state.platform==='darwin';
  const topics=mac?macTopics:winTopics;
  const [index,set]=useState(0);
  const {title,text}=topics[index],next=topics[index+1];
  return <Modal title="Pico 使用指南" icon={BookOpen} width={798}
    footer={<><span className="sub">{mac?'按 ⌘ ⇧ / 打开本指南':'随时按 F1 打开本指南'}</span><span className="spacer"/>
      {index>0&&<Btn ghost onClick={()=>set(index-1)}>上一节</Btn>}
      {next?<Btn onClick={()=>set(index+1)}>{next.title}<ChevronRight size={15}/></Btn>:<Btn primary onClick={dismiss}>完成</Btn>}</>}>
    <div className="pico-guide">
      <div className="guide-menu" aria-label="目录">{topics.map((topic,i)=>{
        const Icon=icons[i]||BookOpen;
        return <button className={cn('navitem',i===index&&'active')} aria-current={i===index?'step':undefined} key={topic.title} onClick={()=>set(i)}>
          <Icon size={16}/>{topic.title}</button>;
      })}</div>
      <article tabIndex={0} key={title} className="selectable">
        <div className="row"><h2>{title}</h2><span className="spacer"/><small>{index+1} / {topics.length}</small></div>
        {text.map((line,n)=><p key={n}>{line.split(String.fromCharCode(96)).map((v,i)=>i%2?<code key={i}>{v}</code>:v)}</p>)}
      </article>
    </div>
  </Modal>;
}
