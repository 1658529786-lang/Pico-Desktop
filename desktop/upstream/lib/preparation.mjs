import { readPrototype } from './prototype.mjs';
import { checkedCanvas } from './axure-review.mjs';
import { outline } from './outline.mjs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { equal, hash, iso, isText, readJSON, releasePattern, uid } from './common.mjs';
import { recordWait } from './budget.mjs';

export async function save(file,value) {
  const tmp=file+'.'+uid('tmp-');
  await writeFile(tmp,JSON.stringify(value,null,2),{mode:0o600,flag:'wx'});
  await rename(tmp,file);
}
export const folder=(p,t)=>join(p.exchange,t.testId,'round-'+t.round);
export const scope=t=>({subject:t.subject,environment:t.environment});
export const teamModule=(p,name)=>import(pathToFileURL(join(p.teamRoot,'work',name+'.mjs')).href);
export const sourceFor=(t,text)=>({taskId:t.taskId,title:t.requestId,scope:scope(t),source:{kind:'text',text}});

const hints={
  RELAY:['桌面接单连接未就绪或正在使用','待同项目的已授权桌面连接就绪或释放占用，服务将沿原单自动重试。'],
  AXURE:['原型页面、配图或桌面连接待核对','测试方恢复已授权的桌面连接并复核完整画布，或通过 context 提交同版脱敏正文和图示说明。'],
  DOCUMENTS:['材料暂不可读或格式不受支持','核对文档权限及 UTF-8 正文导出地址，同版本可用 context 补充。'],
  MATERIAL_CHANGED:['同版本文档的正文与已保存内容不一致','恢复已确认的原版内容，实质性变更请另行提测。'],
  DEPLOYMENT:['对应版本的测试环境部署尚未核实','等待可信发布清单同步，必要时通过 context 补充原提交的部署编号。'],
  TEAM:['测试端连接或配置暂不可用','测试方恢复本机服务、工作目录或权限后自动接续。'],
  DESIGN:['存在待澄清的验收条件','测试方核对范围和用例绑定后继续原任务。'],
  RESOURCE:['设备、登录或测试资源未就绪','测试方恢复所需资源后继续原任务。'],
  REVIEW:['测试报告、复测或知识回执待复核','测试方核对本轮结论、版本与证据后继续。'],
  EVIDENCE:['本轮报告或脱敏证据尚未就绪','测试方补全可访问的报告与证据后继续。'],
  RESULT:['本轮回执与任务或验收要求尚未核对一致','测试方核对执行轮次、缺陷、部署和有效回执。'],
  NOT_CLAIMED:['测试执行端尚未领取任务','测试方恢复执行节点后在原单接续。']
};
export class Hold extends Error {
  constructor(code,reason,resumeCondition) {
    super(code);
    this.code=code;
    const hint=hints[code]??hints.TEAM;
    this.blocker={reason:reason??hint[0],resumeCondition:resumeCondition??hint[1]};
  }
}
export const hold=(code,reason,resumeCondition)=>{throw new Hold(code,reason,resumeCondition);};

function current(record,all,now) {
  const time=Date.parse(record.deployedAt);
  return time<=now && (!('supersededAt' in record) || Date.parse(record.supersededAt)>now) &&
    !all.some(r=>r!==record && r.status==='deployed' && r.service===record.service &&
      r.component===record.component && r.channel===record.channel && r.platform===record.platform &&
      equal(r.target,record.target) && Date.parse(r.deployedAt)>=time && Date.parse(r.deployedAt)<=now);
}
export async function releases(p,t,now) {
  const manifest=await readJSON(p.deployments).catch(()=>null);
  const all=manifest?.deployments;
  if (manifest?.version!==1 || !Array.isArray(all) || all.some(r=>!isText(r?.id,200) || !releasePattern.test(r.id)) ||
      new Set(all.map(r=>r.id)).size!==all.length) hold('DEPLOYMENT');
  const selected=t.builds.map(b=>{
    const c=p.components.find(x=>x.name===b.component && x.repository===b.repository);
    if (!c) hold('DEPLOYMENT');
    const rows=all.filter(r=>r.status==='deployed' && (!b.deploymentId || b.deploymentId===r.id) &&
      equal(scope(t),r.target) && r.revision===b.commit && r.service===c.service && r.component===c.component &&
      r.channel===c.channel && r.platform===c.platform &&
      (c.deploymentRepository ? c.deploymentRepository===r.repository :
        !r.repository || r.repository===b.repository || r.repository===b.repository.replace(/^https:\/\/[^/]+\//u,'').replace(/\.git$/u,'')) &&
      isText(r.fixRef,200) && releasePattern.test(r.fixRef) && typeof r.deployedAt==='string' &&
      /(?:Z|[+-]\d\d:\d\d)$/u.test(r.deployedAt) && current(r,all,now));
    if (rows.length!==1) hold('DEPLOYMENT');
    return rows[0];
  });
  if (p.driver==='team4') {
    const module=await teamModule(p,'requirement-deployment-proof').catch(()=>hold('TEAM'));
    const confirmed=await module.resolveDeliveryReleases({scope:scope(t),deployedReleases:selected.map(r=>r.id),
      file:p.deployments,now}).catch(()=>hold('DEPLOYMENT'));
    if (!equal(confirmed,selected)) hold('DEPLOYMENT');
  }
  return selected;
}

// An early draft is local, scoped to the PRD alone, and cannot authorize a dispatch.
export async function earlyDraft(p,t,text) {
  if (p.driver==='team4') {
    const {draftRequirement}=await teamModule(p,'requirement-draft');
    const draft=await draftRequirement(sourceFor(t,text));
    return {engine:'team4',criteria:draft.input?.criteria??[],unresolved:draft.unresolved};
  }
  return {engine:'outline',...outline(text),unresolved:[]};
}
async function sources(p,t,io,clock,kind) {
  const group=t.documents.filter(d=>d.type===kind);
  const rows=await Promise.allSettled(group.map(async d=>{
    const pinned=t.sources.find(s=>s.url===d.url && (d.url || d.text===s.text) && s.type===d.type && s.version===d.version);
    if (pinned) return pinned;
    if (d.format==='axure') {
      const signal=io.signal ? AbortSignal.any([io.signal,AbortSignal.timeout(240000)]):AbortSignal.timeout(240000);
      const {text,canvas,reading}=await (io.prototype??readPrototype)(p,d.url,signal);
      if (!isText(text,250000)) hold('AXURE');
      return {...d,text,digest:hash(text),canvas:checkedCanvas(canvas),
        ...(reading&&{reading:{...reading,readRound:t.round}})};
    }
    const text=d.text??await io.document(p,d.url);
    return {...d,text,digest:hash(text)};
  }));
  const successful=rows.filter(r=>r.status==='fulfilled').map(r=>r.value);
  // The two groups settle independently. A technical file arriving first or
  // last must never change the immutable handoff hash on a same-round retry.
  const other=t.sources.filter(s=>s.type!==kind);
  t.sources=kind==='prd'?[...successful,...other]:[...other,...successful];
  if (successful.length!==group.length) {
    const failed=rows.filter((r,i)=>r.status==='rejected' && group[i].format==='axure');
    if (failed.some(r=>/^DESKTOP_(PENDING|HOST|BUSY|UNAVAILABLE)$/u.test(r.reason?.message))) hold('RELAY');
    hold(failed.length?'AXURE':'DOCUMENTS');
  }
  const text=successful.map(d=>d.text).join('\n\n');
  if (!isText(text,262144) || Buffer.byteLength(text)>524288) hold('DOCUMENTS');
  return text;
}
function verifyPinned(t) {
  const seen=new Set();
  for (const d of t.pinned??[]) {
    const i=t.sources.findIndex((s,i)=>!seen.has(i) && s.type===d.type && s.version===d.version && s.digest===d.digest);
    if (i<0) hold('MATERIAL_CHANGED');
    seen.add(i);
  }
}
export async function prepare(p,t,io,clock,checkpoint) {
  const dir=folder(p,t);
  const ready=mkdir(dir,{recursive:true,mode:0o700});
  const start=clock();
  const retried=!t.documents.some(d=>d.format==='axure') && t.documents.some(d=>d.url && !t.sources.some(s=>s.url===d.url));
  t.stage='documents';
  const statuses={};
  const track=(key,fn)=>fn.then(value=>{statuses[key]=clock();return value;},err=>{statuses[key]=clock();throw err;});
  const prd=track('prd',sources(p,t,io,clock,'prd'));
  const technical=track('technical',sources(p,t,io,clock,'technical'));
  const deployment=track('deployment',releases(p,t,start));
  const draft=prd.then(async text=>{
    const prdDigest=hash(text);
    if (t.plan?.prdDigest===prdDigest) return;
    const [plan]=await Promise.all([earlyDraft(p,t,text),ready]);
    const review=outline(text);
    const summary={prdDigest,engine:plan.engine,criteria:plan.criteria.length,unresolved:plan.unresolved.length,
      candidates:review.criteria.length,questions:review.questions.length};
    t.timing.draftReadyAt=iso(clock());
    checkpoint();
    await save(join(dir,'draft-'+prdDigest+'.json'),{
      designOnly:true,testId:t.testId,round:t.round,taskId:t.taskId,scope:scope(t),prdDigest,plan,candidates:review.criteria,questions:review.questions,reviewHints:review.reviewHints});
    t.plan=summary;
  });
  const results=await Promise.allSettled([prd,technical,deployment,draft,ready]);
  const stop=Math.max(statuses.prd,statuses.technical);
  const readyOther=Math.max(statuses.deployment,statuses.prd===stop ? start:Date.parse(t.timing.draftReadyAt??iso(start)),start);
  if (retried && results[2].status==='fulfilled' && stop>readyOther) recordWait(t,'network',readyOther,stop);
  for (const r of results.slice(0,2)) if (r.status==='rejected') throw r.reason;
  verifyPinned(t);
  t.timing.documentsReadyAt??=iso(stop);
  if (results[3].status==='rejected' || results[4].status==='rejected') {
    t.stage='design'; delete t.plan; hold('TEAM');
  }
  t.stage='deployment';
  if (results[2].status==='rejected') throw results[2].reason;
  const selected=results[2].value;
  t.builds=t.builds.map((b,i)=>({...b,deploymentId:selected[i].id}));
  t.timing.deploymentVerifiedAt??=iso(statuses.deployment);
  t.stage='binding';
  return selected;
}
