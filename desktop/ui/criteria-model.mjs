import {standard,limitation} from '../shared/acceptance.mjs';
import {channels} from '../shared/schema.mjs';

// Only consume a complete reference prefix, never an order number or a
// number within the criterion. Preserve the actual instruction for expansion.
const prefix=/^(?:([A-Za-z]{1,6}[-_]?\d{1,5}(?:[.-]\d+)?)\s*)?(?:L\s*(\d+(?:\s*[-~–—至]\s*\d+)?(?:\s*[,、，]\s*L?\d+(?:\s*[-~–—至]\s*\d+)?)*))?\s*[|｜]\s*/i;
const methods={blackbox:'黑盒测试',whitebox:'白盒测试',manual:'手工测试',automated:'自动化测试'};
const terminals={...channels,mini:'小程序',android:'安卓端',ios:'iPhone 端','operations-web':'运营 Web','patient-h5':'患者 H5','wechat-miniapp':'小程序'};
const split=text=>text.split(/(?<=[。！？；])\s*|\n+/u).map(s=>s.trim()).filter(Boolean);
const brief=(s,max)=>Array.from(s).length>max?Array.from(s).slice(0,max).join('')+'…':s;

export function criterion(row,index){
  const text=(row.text||'').trim();
  const match=prefix.exec(text);
  const ref=match&&(match[1]||match[2])?match:null;
  const code=ref?.[1]||(/^[a-z]{1,6}[-_]?\d{1,5}$/i.test(row.id||'')?row.id:'第 '+(index+1)+' 项');
  const content=ref?text.slice(ref[0].length).trim():text;
  const design=standard(content);
  const sentences=split(content);
  const first=sentences[0]||'';
  let title=first.replace(/[。；]$/u,'');
  let preview=sentences[1]||'';
  if(title.length>24){
    // Context-heavy criteria often begin with the setup, then an action.
    const clauses=title.split(/[，；]/u);
    const heading=clauses.find(s=>/^(?:验证|核对|检查|选择?|使用|确认|查看|查询|对比)/.test(s)&&s.length>=5&&s.length<=24);
    if(heading){title=heading;preview=sentences[1]||first;}
    else if(clauses.length>1&&clauses[0].length>=4){
      const count=clauses[0].length<7&&clauses[0].length+clauses[1].length<=22?2:1;
      title=clauses.slice(0,count).join('，');
      preview=clauses.slice(count).join('，')||preview;
    }else if(title.length>32)preview=first;
  }
  return {id:row.id,code,title:brief(design?.title||title||'待补充验证内容',32),
    preview:brief(design?'通过条件 · '+design.fields[2]:preview,90),sentences,design,
    lines:ref?.[2]||'',channel:terminals[row.channel]||row.channel||'',
    method:methods[row.verification]||row.verification||''};
}

export function checkLabel(id,criteria=[]){
  const i=criteria.findIndex(row=>row.id===id);
  if(i<0)return '未匹配到当前验收项';
  const {code,title}=criterion(criteria[i],i);
  return code+' '+title;
}

// The detail projection has already selected the latest attempt per dispatch.
// Report work progress only. A linked receipt cannot certify the full criterion.
const labels={failed:'不通过',running:'执行中',starting:'启动中',waiting:'等待资源',queued:'待领取',paused:'已暂停',
  stale:'待核对进度',error:'执行异常',blocked:'执行受阻',stopped:'已停止',review:'待核对回执',idle:'未执行',passed:'通过'};
export function dispatchStatus(items){
  if(!items.length)return {value:'idle',label:'未派单'};
  const states=items.map(d=>d.stopped?'stopped':
    (d.state==='completed'||d.status==='passed'||d.status==='failed')&&!d.hasReceipt?'review':
    ['passed','failed'].includes(d.status)&&!d.withEvidence?'review':d.status);
  const value=Object.keys(labels).find(s=>s!=='passed'&&states.includes(s))||
    (states.every(s=>s==='passed')?'passed':'review');
  const reason=value==='blocked'&&limitation(items.filter((_,i)=>states[i]===value)
    .map(d=>{
      // Use the verified case for this row before the shared dispatch summary.
      const facts=Array.isArray(d.cases)?d.cases.filter(c=>c?.status==='blocked'&&c.verified&&c.actual).map(c=>c.actual):[];
      return facts.length?facts.join(' '):[d.step,d.note,d.actual].filter(Boolean).join(' ');
    }).join(' '));
  return {value,label:reason||labels[value]};
}

function forCriterion(d,id){
  if(!Array.isArray(d.outcomes))return d;
  const cases=d.outcomes.filter(c=>c.id===id);
  if(!cases.length)return {...d,status:'review',withEvidence:false};
  const rows=cases.map(c=>({...d,status:c.status,withEvidence:c.verified}));
  const {value}=dispatchStatus(rows);
  return {...d,status:value,withEvidence:cases.some(c=>c.status===value&&c.verified),cases};
}
export function checksFor({criteria=[],dispatches=[]}){
  const links=new Map();
  for(const d of dispatches)for(const id of new Set(d.checks||[])){
    if(!id)continue;
    if(!links.has(id))links.set(id,[]);
    links.get(id).push(forCriterion(d,id));
  }
  return criteria.map((r,i)=>{
    const items=links.get(r.id)||[];
    return {...criterion(r,i),items,status:dispatchStatus(items)};
  });
}
