// Only registered products select endpoints. A PRD may identify a revision
// to compare, but it can never supply evidence that the revision is live.
import {join,relative} from 'node:path';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {atomic} from './config.mjs';
import {localFolder} from './materials.mjs';
import {deploymentApi} from './gitlab.mjs';
import {miniRepo} from './mini-source.mjs';
import {channelText,terminalNarrative} from './readiness.mjs';
import {sourceRef} from '../shared/source-refs.mjs';
import {webCode,webLabel} from '../shared/web-accounts.mjs';

const names={deployed:'已确认部署',merged:'已合并待部署',unmerged:'确认未合并',unknown:'无法核实'};
const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const ruleBook=[
  // Region, environment, site/service, channel and platform all matter.
  ['运营后台','medical-manage','hospital-web/tongxin-manage','web',/严肃医疗|运营后台|打款单|结算管理|运费分润|拆单/],
  ['药房端','pharmacy','hospital-web/tongxin-drug','web',/药店资质|药房端|药房后台/],
  ['消费医疗后台','consumer-admin','hospital-web/hospital-admin-new','web',/消费医疗|消费运营/],
  ['微信小程序','miniapp',miniRepo,'miniapp',/小程序|微信开发者/],
  ['患者 H5','patient-h5','hospital-web/hospital-uni','h5',/患者\s*H5|\bH5\b|H5\s*页面|移动网页/i],
  ['患者 App','patient-app','hospital-web/hospital-uni','app',/安卓|Android|iOS|iPhone|患者\s*App/i],
  ['业务服务','hospital-tongxing-all','healthhospital/hospital-tongxing-all','',/订单|分润|运费|药店|商品|药房|药品|处方|结算|打款/],
  ['接口服务','hospital-interface-web','healthhospital/hospital-interface-web','',/订单|分润|运费|药店|药房|商品|预约|处方|小程序|患者|H5/],
  ['运营接口','hospital-admin-api-web','healthhospital/hospital-admin-api-web','',/消费医疗|消费运营/],
  ['营销服务','health-marketing','healthhospital/health-marketing','',/优惠券|营销|抵扣券/],
];
const channelOf=s=>({web:'web',mini:'miniapp',miniapp:'miniapp',android:'app',ios:'app',phone:'app',app:'app',h5:'h5',
  'operations-web':'web','wechat-miniapp':'miniapp','patient-h5':'h5','app-android':'app','app-ios':'app'})[s];
const textOf=c=>typeof c==='string'?c:[c?.expected,c?.text,c?.title].filter(Boolean).join(' ');
export function deploymentTargets(plan,{needs=[],source=''}={}){
  const {scope={}}=plan,region=webCode(scope.subject);
  const criteria=plan.criteria||[];
  const text=[plan.title,source,...criteria.map(textOf),...(plan.gaps||[]).map(textOf)].filter(Boolean).join('\n').slice(0,420000);
  const inferred=c=>terminalNarrative(c,textOf(c));
  const terminalText=channelText([plan.title,source,...criteria.map(inferred),...(plan.gaps||[]).map(inferred)].filter(Boolean).join('\n').slice(0,420000));
  const devices=new Set([...needs,...(plan.suggestedDevices||[]),...criteria.map(c=>c.platform||c.channel)]);
  const observed=new Set([...devices].map(channelOf));
  const out=[];
  for(const [name,service,repository,channel,pattern] of ruleBook){
    const relevant=criteria.filter(c=>pattern.test(channel==='miniapp'||channel==='h5'?inferred(c):textOf(c))||textOf(c).includes(repository));
    const explicitlyNamed=text.includes(repository);
    const evidence=channel==='miniapp'||channel==='h5'?terminalText:text;
    if(!pattern.test(evidence)&&!relevant.length&&!explicitlyNamed&&!(channel&&channel!=='web'&&observed.has(channel))&&
      !(service==='medical-manage'&&observed.has('web')&&!/消费医疗|消费运营|药房端/.test(text)))continue;
    if(channel==='web'&&observed.size&&![...observed].every(v=>!v)&&!observed.has('web')&&!explicitlyNamed&&
      !/后台|运营|结算管理|药房端/.test(text))continue;
    const commits=new Set();
    for(const m of text.matchAll(/(?:^|[^\w./-]|https:\/\/git\.tgnsz\.com\/)((?:hospital-web|healthhospital)\/[a-z0-9-]+)(?:@|\/-\/commit\/)([a-f0-9]{40})(?![0-9a-f])/g))
      if(m[1]===repository)commits.add(m[2]);
    const platforms=channel!=='app'?['']:['android','ios'].filter(p=>devices.has(p)||devices.has('phone')||
      (p==='android'?/安卓|Android/i:/iOS|iPhone/i).test(text));
    for(const platform of platforms.length?platforms:['']){
      const component=channel?'frontend':'backend';
      const row={side:channel?'前端':'后端',name:name+(platform?' · '+(platform==='ios'?'iOS':'Android'):''),
        subject:webLabel(scope.subject),environment:scope.environment,region,service,repository,component,channel,platform,
        branch:scope.environment==='product'?'':sourceRef(repository,scope,channel),
        criterionIds:[...new Set(relevant.map(c=>c.criterionId).filter(Boolean))],
        revision:commits.size===1?[...commits][0]:undefined,ambiguous:commits.size>1};
      out.push(row);
    }
  }
  return out;
}
function proofFor(row,proof,now){
  if(!proof)return;
  if(proof.status!=='verified'||webCode(proof.subject)!==row.region||proof.environment!==row.environment||
     !Array.isArray(proof.items)||proof.items.some(x=>!x||typeof x!=='object'))
    return {invalid:true};
  const hits=proof.items.filter(x=>x.component===row.component&&x.service===row.service&&
      (x.channel||'')===row.channel&&(x.platform||'')===row.platform);
  if(!hits.length)return;
  if(hits.length!==1||hits[0].conflict)return {conflict:true};
  const r=hits[0];
  if(r.repository!==row.repository||!sha(r.revision)||!(Date.parse(r.deployedAt)<=now))return {invalid:true};
  return {revision:r.revision,deployedAt:r.deployedAt};
}
function decision(row,status,reason){
  const parts=[row.branch?row.branch+(row.head?' @ '+row.head.slice(0,8):''):'',
    row.revision?'目标 '+row.revision.slice(0,8):'',row.live?'发布 '+row.live.slice(0,8):'',
    row.build?'IDE 构建 '+row.build.slice(0,8):'',reason];
  return {...row,status,label:names[status],detail:parts.filter(Boolean).join(' · ')};
}
export async function checkDeployment(target,{api,proof,mini,now=Date.now()}){
  const row={...target,checkedAt:now},unknown=reason=>decision(row,'unknown',reason);
  if(row.environment==='product')row.branch=sourceRef(row.repository,row,row.channel);
  if(!row.region||!row.branch)return unknown('缺少已核实的环境分支');
  const {region,environment,service,channel,platform,repository,revision}=row;
  const suffix=[service,channel,platform].filter(Boolean).join('/');
  // A bare environment name such as "qa" does not identify a region or site.
  const aliases=[region+'/'+environment+'/'+suffix,environment+'/'+region+'/'+suffix];
  const trusted=proofFor(row,proof,now);
  const [head,git]=await Promise.allSettled([api.head(repository,row.branch),api.release(repository,aliases,now)]);
  const release=git.status==='fulfilled'?git.value:null;
  if(head.status==='fulfilled'&&sha(head.value))row.head=head.value;
  if(trusted?.conflict||release?.conflict||trusted?.revision&&release?.revision&&trusted.revision!==release.revision)
    return unknown('发布证据冲突，先只读核对构建');
  const actual=trusted?.revision?trusted:release;
  if(sha(actual?.revision)){row.live=actual.revision;row.deployedAt=actual.deployedAt;}
  if(environment==='product'){
    if(!row.live||trusted?.invalid)return unknown('线上只读核对，缺少匹配主体与服务的发布版本');
  }
  if(channel==='miniapp'&&mini?.profile===region+'.'+environment&&sha(mini.commit)){
    row.build=mini.commit;
    if(row.live&&row.live!==row.build)return unknown('实际 IDE 构建与发布记录不一致');
  }
  if(!row.head)return unknown(head.reason?.message==='GITLAB_PERMISSION'?'无仓库读取权限或未连接 GitLab':'远端分支暂时不可核实');
  if(row.ambiguous)return unknown('存在多个目标提交，需先核对适用版本');
  if(!sha(revision))return unknown('缺少本次目标提交，先只读核对');
  if(trusted?.invalid)return unknown('发布记录的来源、时间或仓库未核实');
  if(!row.live&&git.status==='rejected')return unknown(git.reason?.message==='GITLAB_PERMISSION'?'没有发布记录读取权限':'无法读取可信发布记录');
  try{
    const integration=api.includes(repository,row.head,revision);
    const [merged,deployed]=await Promise.all([integration,
      row.live===row.head?integration:row.live?api.includes(repository,row.live,revision):undefined]);
    if(merged===false&&deployed===true)return unknown('分支与部署证据不一致');
    if(merged===false&&deployed!==false)return unknown('集成分支未包含本次提交，缺少对应发布记录');
    if(merged===false)return decision(row,'unmerged','本次目标提交未进入集成分支');
    if(merged!==true)return unknown('提交关系尚未核实');
    if(deployed===true)return decision(row,'deployed','发布版本包含本次提交');
    if(deployed===false)return decision(row,'merged','当前发布版本不包含本次提交');
    return unknown('已合并，缺少可对应的发布记录');
  }catch{return unknown('无法核实提交包含关系');}
}
async function sourceText(cwd,id){
  if(!cwd||!/^chat-prd-[0-9a-f]{64}$/.test(id))return '';
  const file=join(cwd,'outputs','tasks',id,'requirement.json');
  try{
    const s=await lstat(file);
    if(!s.isFile()||s.nlink!==1||s.size>4*1024*1024||relative(file,await realpath(file)))return '';
    const r=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
    return r.taskId===id&&typeof r.source?.text==='string'?r.source.text:'';
  }catch{return '';}
}
const isHeld=r=>r.status==='merged'||r.status==='unmerged'||r.priorHold===true;
export function deploymentForItem(rows,order,criterion){
  const channel=channelOf(order.scenario)||channelOf(criterion?.channel);
  const platform=order.scenario==='app-ios'?'ios':order.scenario==='app-android'?'android':'';
  // A service named only in the original PRD has no criterion IDs. Do not
  // discard that dependency just because a UI target matched this case.
  const hits=rows.filter(r=>(!r.channel||r.channel===channel)&&(!r.platform||r.platform===platform)&&
    (!r.criterionIds?.length||r.criterionIds.includes(order.criterionId)));
  const front=hits.filter(r=>r.channel);
  const ambiguous=!channel||!front.length||!hits.some(r=>r.criterionIds?.includes(order.criterionId))||
    front.length>1&&front.some(r=>!r.criterionIds?.length);
  const pending=hits.some(r=>r.pending);
  return {hold:hits.find(isHeld),readOnly:ambiguous||pending||hits.some(r=>r.status!=='deployed'),hits,pending};
}
export function deploymentSummary(rows){
  if(!rows?.length)return '尚无可以核对的部署目标，先确认涉及端和实际版本。';
  const verified=rows.filter(r=>!r.pending&&sha(r.head)&&/^[a-z0-9-]+\/[a-z0-9-]+$/.test(r.repository)&&
    /^[a-zA-Z0-9._/-]{1,100}$/.test(r.branch)&&Number.isSafeInteger(r.checkedAt)&&r.checkedAt>=0&&r.checkedAt<=Date.now());
  const inputs=verified.map(r=>r.repository+' '+r.branch+'@'+r.head+' '+new Date(r.checkedAt).toISOString()).join('，');
  return (inputs?'Pico 已在本轮按项目目录拉取远端分支头，派单前按时效复核。'+inputs+
    '。对照本轮 outputs/tasks 下的 pico-deployments.json 记录比对提交，检查主体、环境和仓库。缺失、过期或冲突的引用才需再拉。分支头不代表部署结果。':'')+
    '部署核对记录。'+rows.map(r=>r.name+' '+r.label+'（'+r.detail+'）').join('。')+
    '。已合并不证明已部署。仅暂挂确实依赖未合并或待部署改动的用例。无法核实的改动先做最小只读核对，核实前不批量造数或写入，也不能判新需求失败。继续独立项。';
}
// Branches and releases move. Only a comparison between two immutable
// commits survives the short freshness window, within the same authorization.
function withComparisons(api,comparisons){
  return {
    head:(...args)=>api.head(...args),release:(...args)=>api.release(...args),
    includes(repository,head,revision){
      const key=JSON.stringify([repository,head,revision]);
      if(!comparisons.has(key)){
        const query=Promise.resolve().then(()=>api.includes(repository,head,revision));
        comparisons.set(key,query);
        const discard=()=>comparisons.delete(key);
        query.then(value=>{if(typeof value!=='boolean')discard();},discard);
      }
      return comparisons.get(key);
    }
  };
}
export function deploymentReview(options,{apiFactory=deploymentApi,now=Date.now,ttl=30000}={}){
  const {cwd,signal,progress}=options;
  const sources=new Map(),holds=new Set();
  let active=true,current,latest=[],access,checks=new Map(),writing=Promise.resolve();
  const intake=id=>{
    if(!sources.has(id))sources.set(id,sourceText(cwd,id));
    return sources.get(id);
  };
  const valid=batch=>active&&!signal?.aborted&&current===batch;
  const publish=batch=>{
    if(!valid(batch))return;
    latest=batch.rows.slice();
    progress?.({deployments:latest});
  };
  // A dispatch may finish while another service is still being looked up.
  // Persist the usable partial snapshot, then supersede it with the final one.
  function save(batch){
    if(!valid(batch)||!cwd||!/^chat-prd-[0-9a-f]{64}$/.test(batch.taskId))return;
    const rows=latest;
    if(batch.saved===rows)return writing;
    batch.saved=rows;
    writing=writing.then(async()=>{
      if(!valid(batch))return;
      const folder=await localFolder(cwd,'outputs','tasks',batch.taskId);
      if(valid(batch)&&batch.saved===rows)await atomic(join(folder,'pico-deployments.json'),
        JSON.stringify({version:1,taskId:batch.taskId,checkedAt:now(),rows},null,2));
    }).catch(()=>{if(valid(batch))progress?.({note:'部署核对已完成，记录暂未保存。'});});
    return writing;
  }
  async function prepare(batch,plan,needs){
    const source=await intake(plan.taskId);
    if(!valid(batch))return;
    const targets=deploymentTargets(plan,{needs,source});
    const proof=plan.deploymentProof;
    const mini={profile:options.env?.PICO_MINI_PROFILE,commit:options.env?.PICO_MINI_COMMIT};
    const {token,controller,comparisons}=access;
    const requestSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
    let api;
    const at=now(),next=new Map();
    for(const [i,target] of targets.entries()){
      // Rebind criterion IDs on every plan even if the actual target is unchanged.
      const {criterionIds,...identity}=target;
      const id=JSON.stringify([batch.taskId,identity]);
      const key=JSON.stringify([id,proofFor(target,proof,at),target.channel==='miniapp'?mini:null]);
      let entry=checks.get(key);
      if(!entry||entry.value&&(at<entry.at||at-entry.at>=ttl)){
        const query=()=>{
          api??=withComparisons(apiFactory({token,signal:requestSignal}),comparisons);
          return checkDeployment(target,{api,proof,mini,now:at});
        };
        entry={at};
        entry.promise=Promise.resolve().then(()=>options.measure?options.measure('deployment',query):query())
          .catch(()=>decision({...target,checkedAt:at},'unknown','暂时无法核实'))
          .then(value=>entry.value=value);
      }
      next.set(key,entry);
      const set=value=>{
        if(!valid(batch))return;
        if(value.status==='deployed')holds.delete(id);
        if(isHeld(value))holds.add(id);
        // A network failure cannot clear a previously verified hold.
        batch.rows[i]={...value,criterionIds,
          ...(holds.has(id)&&value.status==='unknown'?{priorHold:true,label:'仍待部署核实'}:{})};
      };
      if(entry.value)set(entry.value);
      else{
        set(decision({...target,pending:true},'unknown','正在读取集成分支和发布记录'));
        batch.jobs[i]=entry.promise.then(value=>{set(value);publish(batch);});
      }
    }
    checks=next;
    publish(batch);
  }
  function begin(plan,needs,{force=false}={}){
    const {config}=options,enabled=config.enabled?.includes('gitlab');
    const token=enabled?config.values?.GITLAB_PAT:undefined;
    if(force||!access||access.taskId!==plan.taskId||access.token!==token||access.enabled!==enabled){
      access?.controller.abort();
      access={taskId:plan.taskId,enabled,token,controller:new AbortController(),comparisons:new Map()};
      checks.clear();
    }
    const batch=current={taskId:plan.taskId,scope:plan.scope,rows:[],jobs:[]};
    batch.ready=prepare(batch,plan,needs).catch(()=>{
      batch.rows=[];publish(batch);
    });
    batch.done=batch.ready.then(async()=>{
      await Promise.all(batch.jobs);
      await save(batch);
      return latest;
    });
    return batch;
  }
  async function forDispatch(plan,needs,order){
    let batch=begin(plan,needs);
    for(;;){
      await batch.ready;
      if(valid(batch)){
        const criterion=plan.criteria?.find(c=>c.criterionId===order.criterionId);
        const {hits}=deploymentForItem(batch.rows,order,criterion);
        // Unmapped cases remain read-only. Unrelated lookups still finish in
        // the background, but cannot establish permission for this order.
        await Promise.all(batch.jobs.filter((_,i)=>hits.includes(batch.rows[i])));
        await save(batch);
        if(valid(batch))return latest;
      }
      // A forced refresh may have superseded an in-flight check.
      signal?.throwIfAborted();
      if(!active||current.taskId!==plan.taskId||current.scope?.subject!==plan.scope?.subject||
         current.scope?.environment!==plan.scope?.environment)throw Error('部署核对范围已变化，请重新核对。');
      batch=current;
    }
  }
  return {intake,start:(plan,needs=[],settings)=>begin(plan,needs,settings).done,forDispatch,
    async finish(){return current?.done||latest;},get rows(){return latest;},
    close(){active=false;access?.controller.abort();}};
}
