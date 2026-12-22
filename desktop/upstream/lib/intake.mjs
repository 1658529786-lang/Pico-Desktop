import { axurePage } from './prototype.mjs';
import { budget } from './budget.mjs';
import { access, allowedSource, conflict, distinct, equal, forbidden, invalid, isId, isObject,
  isText, iso, releasePattern, uid } from './common.mjs';

export function fields(obj, required, optional = [], path = '') {
  if (!isObject(obj)) invalid(path || 'body','须为 JSON 对象。');
  for (const key of required) if (!Object.hasOwn(obj,key)) invalid(path+key,'缺少必填字段。');
  if (Object.keys(obj).some(key=>!required.includes(key) && !optional.includes(key)))
    invalid(path || 'body','包含协议外字段。');
}
function check(value, key, max = 4096) {
  if (!isText(value,max)) invalid(key,'请提供非空文本，长度不超过 '+max+' 个字符。');
}
function list(value, key, max) {
  if (!Array.isArray(value) || !value.length || value.length > max) invalid(key,'清单不能为空，上限 '+max+' 项。');
}
function documents(project, docs) {
  list(docs,'documents',16);
  const keys=[];
  for (const [i,d] of docs.entries()) {
    const key = 'documents['+i+'].';
    fields(d,['type','version'],['url','text','format'],key);
    if (('url' in d)===('text' in d)) invalid(key.slice(0,-1),'请在 url 和 text 中选择一种。');
    if (!['prd','technical'].includes(d.type)) invalid(key+'type','仅支持 prd 和 technical。');
    check(d.version,key+'version',128);
    if ('format' in d) {
      if (d.format!=='axure' || !axurePage(project,d.url)) invalid(key+'url','须为已授权的 Axure 原型链接，包含 id 和 p。');
      keys.push(axurePage(project,d.url));
    } else if ('text' in d) {
      check(d.text,key+'text',131072);
      keys.push('text:'+d.text);
    } else if (!allowedSource(project.documents,d.url)) invalid(key+'url','请使用已登记的 HTTPS 文档地址，去掉查询参数、片段或凭据。');
    else keys.push(new URL(d.url).href);
  }
  if (new Set(docs.map(d=>d.type)).size!==2 || !distinct(keys))
    invalid('documents','请分别提供 PRD 和技术文档，地址或正文不能重复。');
}
function builds(project, items) {
  list(items,'builds',32);
  for (const [i,b] of items.entries()) {
    const key = 'builds['+i+'].';
    fields(b,['component','repository','commit'],['deploymentId','branch'],key);
    if (!isId(b.component) || !project.components.some(c=>c.name===b.component && c.repository===b.repository))
      invalid(key+'component','组件及仓库须与该项目的登记值一致。');
    if (!isText(b.commit,40) || !/^[0-9a-f]{40}$/u.test(b.commit)) invalid(key+'commit','须为 40 位小写十六进制提交号。');
    if ('branch' in b) check(b.branch,key+'branch',256);
    if ('deploymentId' in b && !(isText(b.deploymentId,200) && releasePattern.test(b.deploymentId)))
      invalid(key+'deploymentId','部署编号格式不正确。');
  }
  if (!distinct(items.map(b=>b.component)) || !distinct(items.map(b=>b.deploymentId).filter(Boolean)))
    invalid('builds','组件和部署编号不能重复。');
}
export function initial(config,client,body,time) {
  fields(body,['requestId','projectKey','subject','environment','documents','builds'],['scope','testNotes']);
  for (const k of ['requestId','projectKey']) if (!isId(body[k])) invalid(k,'须为有效标识。');
  check(body.subject,'subject',120);
  if (!['qa','stage'].includes(body.environment)) invalid('environment','仅接受 qa 或 stage。');
  const {project} = access(config,client,body);
  documents(project,body.documents);
  builds(project,body.builds);
  for (const k of ['scope','testNotes']) if (k in body) check(body[k],k);
  const testId = uid('tst_');
  // Restrict the internal identifier to letters, avoiding phone-number redaction in team feedback.
  const taskId = 'pico-' + [...testId.slice(4)].map(c=>String.fromCharCode(97+parseInt(c,16))).join('');
  return {...body,testId,taskId,client,driver:project.driver,round:1,revision:1,fixes:[],lastSequence:0,defects:[],
    status:'QUEUED',updatedAt:iso(time),timing:{receivedAt:iso(time)},sources:[],priorRuns:[]};
}
export function authorize(config,client,t) {
  if (client!==t.client) forbidden();
  return access(config,client,t);
}
const versions = docs => docs.map(d=>JSON.stringify([d.type,d.version])).sort();
export function update(config,client,t,action,body,time) {
  const {project} = authorize(config,client,t);
  const context = action==='context';
  if (context) {
    fields(body,['round'],['builds','documents']);
    if (!('builds' in body || 'documents' in body)) invalid('body','须提供完整的 builds 或 documents。');
  } else {
    fields(body,['previousRound','builds','fixes'],['documents','changeSummary']);
    if ('changeSummary' in body) check(body.changeSummary,'changeSummary');
  }
  const key = context ? 'round' : 'previousRound';
  if (!Number.isSafeInteger(body[key]) || body[key] < 1) invalid(key,'请输入正整数轮次。');
  if (body[key]!==t.round) conflict('STALE_ROUND','轮次已变化，请查询当前进度。');
  if (t.status!==(context?'BLOCKED':'WAITING_FIX')) conflict('INVALID_STATE','当前状态不允许此操作。');
  let next = body.builds ?? t.builds;
  if ('builds' in body) builds(project,body.builds);
  if ('documents' in body) documents(project,body.documents);
  const previous = new Map(t.builds.map(b=>[b.component,b]));
  if (previous.size!==next.length || next.some(b=>previous.get(b.component)?.repository!==b.repository))
    conflict('SCOPE_CHANGED','请保留原任务完整组件和仓库范围。');
  let docs=body.documents;
  if (context) {
    // Preserve the original component and document sequence in the sealed packet.
    const byComponent=new Map(next.map(b=>[b.component,b]));
    next=t.builds.map(b=>byComponent.get(b.component));
    if (next.some(b=>b.commit!==previous.get(b.component).commit ||
        b.branch!==previous.get(b.component).branch || t.packetId && b.deploymentId!==previous.get(b.component).deploymentId))
      conflict('BUILD_CHANGED','同轮只能补齐未交付的部署依据，已交付的构建不得替换。');
    if (body.documents && !equal(versions(body.documents),versions(t.documents)))
      conflict('DOCUMENT_CHANGED','同轮仅可更换同版本的文档入口。');
    if (docs) {
      const remaining=docs.slice();
      const chosen=t.documents.map(d=>{
        const pos=remaining.findIndex(row=>equal(d,row));
        return pos<0?null:remaining.splice(pos,1)[0];
      });
      docs=chosen.map((row,i)=>row??remaining.splice(remaining.findIndex(d=>
        d.type===t.documents[i].type && d.version===t.documents[i].version),1)[0]);
    }
    if (docs && !equal(docs,t.documents)) {
      t.pinned = t.pinned ?? t.sources.map(({type,version,digest})=>({type,version,digest}));
      delete t.timing.documentsReadyAt;
      t.sources = [];
    }
    t.revision++;
    t.timing.resumedAt = iso(time);
  } else {
    list(body.fixes,'fixes',100);
    if (!distinct(body.fixes.map(f=>f?.defectId))) invalid('fixes','缺陷不能重复。');
    const changed = new Set(next.filter(b=>b.commit!==previous.get(b.component).commit).map(b=>b.component));
    for (const [i,fix] of body.fixes.entries()) {
      const k='fixes['+i+'].';
      fields(fix,['defectId','fixNote'],[],k);
      if (!isId(fix.defectId)) invalid(k+'defectId','缺陷编号格式不正确。');
      check(fix.fixNote,k+'fixNote',2000);
      const d=t.defects.find(row=>row.defectId===fix.defectId);
      if (!d || !['OPEN','REOPENED'].includes(d.status)) conflict('DEFECT_NOT_OPEN','缺陷不属于此任务或当前无需复测。');
      if (!changed.has(d.component)) conflict('FIX_BUILD_REQUIRED','关联组件须有新的提交。');
      d.status='PENDING_RETEST';
      d.updatedRound=t.round+1;
    }

    if (next.some(b=>changed.has(b.component) && b.deploymentId && b.deploymentId===previous.get(b.component).deploymentId))
      conflict('FIX_BUILD_REQUIRED','变更组件不得沿用上次部署编号。');
    t.round++;
    t.revision=1;
    t.fixes=body.fixes;
    t.changeSummary=body.changeSummary;
    t.timing={receivedAt:iso(time)};
    t.waits=[];
    delete t.delayReason;
    delete t.warning;
    if (body.documents) t.sources=[];
    for (const k of ['reportUrl','coverage','packetId','packetAt','pinned','plan','jobs','started','lastBlock','resultDigest','sentRevision'])
      delete t[k];
  }
  t.builds=next;
  if (docs) t.documents=docs;
  t.stage='accepted';
  delete t.blocker;
  delete t.issue;
  t.status='QUEUED';
  t.updatedAt=iso(time);
  return t;
}

export const ref = t => ({testId:t.testId,requestId:t.requestId,round:t.round});
export function counts(t) {
  const total=t.defects.length;
  const count=status=>t.defects.filter(d=>d.status===status).length;
  return {total,open:count('OPEN'),pendingRetest:count('PENDING_RETEST'),reopened:count('REOPENED'),verified:count('VERIFIED')};
}
export function verdict(t) {
  const {status,builds,reportUrl,coverage}=t;
  const roundResult=({PASSED:'PASSED',BLOCKED:'BLOCKED',WAITING_FIX:'FAILED'})[status] ?? 'PENDING';
  return {status,roundResult,finalResult:status==='PASSED'?'PASSED':'PENDING',builds,reportUrl,coverage,
    defectCounts:counts(t),releaseAuthorized:false};
}
export function snapshot(t,now=Date.now()) {
  const {projectKey,subject,environment,lastSequence,blocker,updatedAt,timing}=t;
  return {...ref(t),projectKey,subject,environment,...verdict(t),blocker,updatedAt,lastSequence,timing,preparation:budget(t,now)};
}
