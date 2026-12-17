// Only registered products select endpoints. A PRD may identify a revision
// to compare, but it can never supply evidence that the revision is live.
import {join,relative} from 'node:path';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {atomic} from './config.mjs';
import {localFolder} from './materials.mjs';
import {deploymentApi} from './gitlab.mjs';
import {miniBranch,miniRepo} from './mini-source.mjs';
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
function branchFor(scope,channel,service){
  const region=webCode(scope.subject),env=scope.environment;
  if(!region||!['qa','stage'].includes(env))return '';
  if(channel==='miniapp')return miniBranch(scope);
  // These products do not use the medical management site's branch names.
  if(channel==='h5')return env==='qa'?'reg/qa':'';
  if(service==='consumer-admin')return region==='hn'&&env==='qa'?'hn/qa':'';
  const stem=env==='qa'?'develop':'release';
  if(region==='yc')return stem;
  if(!channel)return region+'_'+stem;
  if(!['web','h5','app'].includes(channel))return '';
  return region+(region==='nj'&&channel==='web'?'-':'/')+stem;
}
const textOf=c=>typeof c==='string'?c:[c?.expected,c?.text,c?.title].filter(Boolean).join(' ');
export function deploymentTargets(plan,{needs=[],source=''}={}){
  const {scope={}}=plan,region=webCode(scope.subject);
  const criteria=plan.criteria||[];
  const text=[plan.title,source,...criteria.map(textOf),...(plan.gaps||[]).map(textOf)].filter(Boolean).join('\n').slice(0,420000);
  const devices=new Set([...needs,...(plan.suggestedDevices||[]),...criteria.map(c=>c.platform||c.channel)]);
  const observed=new Set([...devices].map(channelOf));
  const out=[];
  for(const [name,service,repository,channel,pattern] of ruleBook){
    const relevant=criteria.filter(c=>pattern.test(textOf(c))||textOf(c).includes(repository));
    const explicitlyNamed=text.includes(repository);
    if(!pattern.test(text)&&!explicitlyNamed&&!(channel&&channel!=='web'&&observed.has(channel))&&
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
        branch:branchFor(scope,channel,service),criterionIds:[...new Set(relevant.map(c=>c.criterionId).filter(Boolean))],
        revision:commits.size===1?[...commits][0]:undefined,ambiguous:commits.size>1};
      out.push(row);
    }
  }
  return out;
}
function proofFor(row,proof,now){
  if(!proof)return;
  if(proof.status!=='verified'||webCode(proof.subject)!==row.region||proof.environment!==row.environment||!Array.isArray(proof.items))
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
    const merged=await api.includes(repository,row.head,revision);
    const deployed=row.live?await api.includes(repository,row.live,revision):undefined;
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
export function deploymentForItem(rows,order,criterion){
  const channel=channelOf(order.scenario)||channelOf(criterion?.channel);
  const platform=order.scenario==='app-ios'?'ios':order.scenario==='app-android'?'android':'';
  const hits=rows.filter(r=>{
    if(r.channel&&r.channel!==channel||r.platform&&r.platform!==platform)return false;
    if(r.criterionIds.includes(order.criterionId))return true;
    return !!r.channel&&!r.criterionIds.length&&r.channel===channel&&
      rows.filter(other=>other.channel===r.channel&&other.platform===r.platform).length===1;
  });
  const hold=hits.find(r=>r.status==='merged'||r.status==='unmerged');
  return {hold,readOnly:hits.some(r=>r.status==='unknown'),hits};
}
export function deploymentSummary(rows){
  if(!rows?.length)return '尚无可以核对的部署目标，先确认涉及端和实际版本。';
  return '部署核对记录。'+rows.map(r=>r.name+' '+r.label+'（'+r.detail+'）').join('。')+
    '。已合并不证明已部署。仅暂挂确实依赖未合并或待部署改动的用例。无法核实的改动先做最小只读核对，核实前不批量造数或写入，也不能判新需求失败。继续独立项。';
}
export function deploymentReview(options,{apiFactory=deploymentApi,now=Date.now}={}){
  const {config,cwd,signal,progress}=options;
  let source,seq=0,active=true,latest=[],pending;
  const intake=id=>source??=sourceText(cwd,id);
  const update=(rows,n)=>{
    if(active&&!signal.aborted&&seq===n){
      latest=rows;
      progress({deployments:rows});
    }
  };
  async function run(plan,needs,n){
    const text=await intake(plan.taskId);
    const rows=deploymentTargets(plan,{needs,source:text});
    const token=config.enabled?.includes('gitlab')?config.values?.GITLAB_PAT:undefined;
    const api=apiFactory({token,signal});
    if(!latest.length)update(rows.map(r=>decision(r,'unknown','正在读取集成分支和发布记录')),n);
    const mini={profile:options.env?.PICO_MINI_PROFILE,commit:options.env?.PICO_MINI_COMMIT};
    const current=await Promise.all(rows.map(async r=>{
      try{return await checkDeployment(r,{api,proof:plan.deploymentProof,mini,now:now()});}
      catch{return decision(r,'unknown','暂时无法核实');}
    }));
    if(signal.aborted||!active||n!==seq)return latest;
    update(current,n);
    if(current.length&&/^chat-prd-[0-9a-f]{64}$/.test(plan.taskId)){
      try{
        const folder=await localFolder(cwd,'outputs','tasks',plan.taskId);
        if(active&&seq===n&&!signal.aborted)await atomic(join(folder,'pico-deployments.json'),
          JSON.stringify({version:1,taskId:plan.taskId,checkedAt:now(),rows:current},null,2));
      }catch{if(active)progress({note:'部署核对已完成，记录暂未保存。'});}
    }
    return current;
  }
  return {intake,start(plan,needs=[]){
    const n=++seq;
    pending=run(plan,needs,n).catch(()=>{update([],n);return [];});
    return pending;
  },async finish(){return await pending||latest;},get rows(){return latest;},close(){active=false;}};
}
