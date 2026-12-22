import { allowedSource, distinct, equal, isId, isText, iso } from './common.mjs';
import { verdict } from './intake.mjs';
import { hold, releases } from './preparation.mjs';

const asserted=ok=>{if (!ok) hold('RESULT');};
const list=(v,max)=>Array.isArray(v) && v.length<=max;
const publicText=value=>isText(value,2000) &&
  !/(?:bearer\s+|(?:password|token|cookie|authorization|secret|密码|验证码)\s*[:：=]|[A-Za-z]:[\\/]|(?:^|\D)1[3-9]\d{9}(?!\d)|https?:\/\/)/iu.test(value);

function checkUrls(p,urls) {
  asserted(list(urls,10) && urls.length>0 && distinct(urls) && urls.every(url=>allowedSource(p.artifacts,url)));
  return urls;
}
function finding(p,t,d,rows) {
  const {defectId,severity,title,component,caseId,steps,expected,actual,evidenceUrls}=d;
  asserted(isId(defectId) && isId(caseId) && !t.defects.some(row=>row.defectId===defectId) &&
    ['P0','P1','P2','P3'].includes(severity) && [title,expected,actual].every(publicText) &&
    list(steps,50) && steps.length && steps.every(publicText) && t.builds.some(b=>b.component===component) &&
    rows.get(caseId)?.status==='FAIL');
  return {defectId,status:'OPEN',severity,title,component,caseId,steps,expected,actual,
    evidenceUrls:checkUrls(p,evidenceUrls),firstSeenRound:t.round,updatedRound:t.round};
}
function verify(p,t,d,v,rows) {
  const {status,actual,evidenceUrls}=v;
  const row=rows.get(d?.caseId);
  asserted(d && publicText(actual) && (d.status==='PENDING_RETEST' && status==='VERIFIED' && row?.status==='PASS' ||
    ['PENDING_RETEST','VERIFIED'].includes(d.status) && status==='REOPENED' && row?.status==='FAIL'));
  return {...d,status,updatedRound:t.round,
    verification:{round:t.round,actual,evidenceUrls:checkUrls(p,evidenceUrls)}};
}
async function readable(p,io,urls) {
  const pending=[...new Set(urls)];
  if (pending.length>256) hold('EVIDENCE');
  let invalid=false;
  await Promise.all(Array.from({length:Math.min(6,pending.length)},async()=>{
    while (pending.length && !invalid) {
      try {if (!await io.verify(p,pending.pop())) invalid=true;}
      catch {invalid=true;}
    }
  }));
  if (invalid) hold('EVIDENCE');
}

// Do not mutate the task until all cross-checks and evidence probes succeed.
export async function conclude(p,t,r,io,clock,events,confirm) {
  asserted(t.timing.executionStartedAt && r.state==='RESULT' && r.releaseAuthorized===false &&
    isText(r.reportDigest,64) && /^[a-f0-9]{64}$/u.test(r.reportDigest) && !(t.usedDigests??[]).includes(r.reportDigest) &&
    equal(r.builds,t.builds) && allowedSource(p.artifacts,r.reportUrl) && list(r.findings,100) &&
    list(r.verifications,200) && list(r.cases,2000) && r.cases.length>0);
  if (!['scopeReviewed','deploymentVerified','evidenceComplete','redacted','regressionComplete'].every(k=>r[k]===true))
    hold('REVIEW');
  asserted(distinct(r.cases.map(c=>c.caseId)) && distinct(r.cases.map(c=>c.runId)) &&
    distinct([...r.findings,...r.verifications].map(d=>d.defectId)));
  const rows=new Map();
  for (const c of r.cases) {
    asserted(isId(c.caseId) && isId(c.runId) && ['PASS','FAIL'].includes(c.status) &&
      !t.priorRuns.includes(c.runId));
    rows.set(c.caseId,c);
  }
  // A retest cannot silently drop an earlier assertion. Fail closed if there is no current evidence.
  asserted((t.coveredCases??[]).every(id=>rows.has(id)));
  const updated=[...t.defects];
  const changes=[];
  const urls=[r.reportUrl];
  for (const item of r.findings) {
    const d=finding(p,t,item,rows);
    updated.push(d);
    urls.push(...d.evidenceUrls);
    changes.push(['defect.reported',d]);
  }
  for (const item of r.verifications) {
    const i=t.defects.findIndex(d=>d.defectId===item.defectId);
    const d=verify(p,t,t.defects[i],item,rows);
    updated[i]=d;
    urls.push(...d.verification.evidenceUrls);
    changes.push([d.status==='VERIFIED'?'defect.verified':'defect.reopened',d]);
  }
  const failed=r.cases.filter(c=>c.status==='FAIL');
  asserted(!updated.some(d=>d.status==='PENDING_RETEST') &&
    failed.every(c=>updated.some(d=>d.caseId===c.caseId && ['OPEN','REOPENED'].includes(d.status))) &&
    updated.every(d=>d.status==='VERIFIED' || rows.get(d.caseId)?.status==='FAIL'));
  const passed=failed.length===0 && updated.every(d=>d.status==='VERIFIED');
  if (passed && !(r.canClaimTestComplete===true && r.knowledgeComplete===true && r.reviewAccepted===true)) hold('REVIEW');
  if (!passed && r.canClaimTestComplete!==false) hold('RESULT');
  await readable(p,io,urls);
  await releases(p,t,clock());
  await confirm();
  t.coverage={total:rows.size,passed:rows.size-failed.length,failed:failed.length,blocked:0,pending:0};
  t.defects=updated;
  t.reportUrl=r.reportUrl;
  t.status=passed?'PASSED':'WAITING_FIX';
  t.stage='done';
  t.timing.completedAt=iso(clock());
  t.resultDigest=r.reportDigest;
  (t.usedDigests??=[]).push(r.reportDigest);
  t.coveredCases=[...rows.keys()];
  t.priorRuns.push(...r.cases.map(c=>c.runId));
  delete t.blocker;
  delete t.issue;
  events.push(...changes,['round.completed',verdict(t)]);
  if (passed) events.push(['test.passed',verdict(t)]);
}
