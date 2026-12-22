import { join } from 'node:path';
import { lstat } from 'node:fs/promises';
import { equal, hash, iso, readJSON } from './common.mjs';
import { ref } from './intake.mjs';
import { folder, hold, save, scope, teamModule } from './preparation.mjs';

export function messages(t,selected) {
  const {taskId}=t;
  const first={taskId,eventId:taskId+'-initial',type:'development.delivered'};
  if (t.round===1) return [{...first,payload:{title:t.requestId,scope:scope(t),
    source:{kind:'text',text:t.sources.filter(s=>s.type==='prd').map(s=>s.text).join('\n\n')},
    deployedReleases:t.builds.map(b=>b.deploymentId)}}];
  return t.fixes.map((fix,i)=>{
    const defect=t.defects.find(d=>d.defectId===fix.defectId);
    const release=selected[t.builds.findIndex(b=>b.component===defect.component)];
    return {taskId,eventId:taskId+'-r'+t.round+'-fix-'+(i+1),type:'fix.deployed',
      payload:{provider:'release',target:scope(t),defectId:fix.defectId,fixRef:release.fixRef,deployedRelease:release.id}};
  });
}
export async function handoff(p,t,selected,clock,checkpoint) {
  if (p.driver!==t.driver) hold('TEAM');
  const events=messages(t,selected);
  const packet={schemaVersion:1,...ref(t),taskId:t.taskId,projectKey:t.projectKey,target:scope(t),driver:t.driver,
    scope:t.scope,testNotes:t.testNotes,builds:t.builds,fixes:t.fixes,changeSummary:t.changeSummary,
    documents:t.sources.map(({type,version,text,digest,canvas})=>({type,version,text,digest,canvas})),
    priorDefects:t.defects,plan:t.plan,events};
  const packetId=hash(packet);
  if (t.packetId && t.packetId!==packetId) hold('MATERIAL_CHANGED');
  t.packetId=packetId;
  t.packetAt??=iso(clock());
  checkpoint(); // Persist immutable input and event identities before crossing databases.
  const dir=folder(p,t);
  const file=join(dir,'task-'+packetId+'.json');
  const existing=await readJSON(file).catch(err=>{if (err.code!=='ENOENT') hold('TEAM');});
  const expected={...packet,packetId,issuedAt:t.packetAt,dispatchVia:t.driver};
  if (existing!==undefined && !equal(existing,JSON.parse(JSON.stringify(expected)))) hold('TEAM');
  if (existing===undefined) await save(file,expected);
  if (p.driver==='team4') {
    const api=await teamModule(p,'qa-service');
    const opts={filename:p.queue,clock};
    const jobs=t.jobs??=[];
    if (jobs.length && !api.getQaServiceTask({taskId:t.taskId},opts)) hold('TEAM');
    const commands=events.filter(e=>!jobs.some(j=>j.eventId===e.eventId));
    if (t.sentRevision && t.revision>t.sentRevision) {
      commands.push({taskId:t.taskId,eventId:t.taskId+'-r'+t.round+'-context-'+t.revision,type:'context.ready',payload:{}});
    }
    for (const event of commands) {
      checkpoint();
      const {jobId}=api.enqueueQaEvent(event,opts);
      jobs.push({jobId,eventId:event.eventId,type:event.type});
      checkpoint();
    }
  }
  t.sentRevision=t.revision;
  t.timing.handedOffAt??=iso(clock());
  t.stage='queue';
  checkpoint();
}

async function readLocal(file) {
  try {
    const info=await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size>2097152) hold('RESULT');
    return await readJSON(file);
  } catch(e) {
    if (e.code==='ENOENT') return;
    hold('RESULT');
  }
}
export const replyPath=(p,t)=>join(folder(p,t),'result-'+t.packetId+'.json');
export async function localReport(p,t) {
  const r=await readLocal(replyPath(p,t));
  if (r===undefined) return;
  if (r?.schemaVersion!==1 || r.testId!==t.testId || r.round!==t.round || r.packetId!==t.packetId) hold('RESULT');
  return r;
}

function feedbackCases(f) {
  const rows=[...f.criteria.flatMap(c=>[...c.cases,...c.partialCases??[]]),...f.regression,...f.changes];
  const map=new Map();
  for (const row of rows) {
    const {caseId,status,runId}=row;
    if (map.has(caseId) && !equal(map.get(caseId),{caseId,status,runId})) hold('RESULT');
    map.set(caseId,{caseId,status,runId});
  }
  return [...map.values()];
}
function checkFeedback(t,f,r) {
  if (r.state!=='RESULT' || f.reportDigest!==r.reportDigest || f.releaseAuthorized!==false ||
      !Array.isArray(f.defects) || !Array.isArray(r.findings) || !Array.isArray(r.verifications) ||
      !Array.isArray(f.criteria) || !Array.isArray(f.regression) || !Array.isArray(f.changes)) hold('RESULT');
  const rows=feedbackCases(f);
  const known=new Set(t.defects.map(d=>d.defectId));
  const ids=new Set(f.defects.map(d=>d.defectId));
  if (ids.size!==f.defects.length || [...known,...r.findings.map(d=>d.defectId)].some(id=>!ids.has(id)) ||
      ids.size!==known.size+r.findings.length) hold('RESULT');
  for (const item of r.findings) {
    const defect=f.defects.find(d=>d.defectId===item.defectId);
    if (!defect?.anchors?.some(a=>a.caseId===item.caseId && rows.some(c=>c.caseId===a.caseId &&
        c.status==='FAIL' && c.runId===a.runId))) hold('RESULT');
  }
  for (const v of r.verifications) {
    const prior=t.defects.find(d=>d.defectId===v.defectId);
    const def=f.defects.find(d=>d.defectId===v.defectId);
    const row=rows.find(c=>c.caseId===prior?.caseId);
    const proof=def?.retest;
    if (!row || !(proof?.status===row.status && proof.runIds?.includes(row.runId) ||
        v.status==='REOPENED' && row.status==='FAIL' && def?.anchors?.some(a=>a.runId===row.runId))) hold('RESULT');
  }
  return {...r,cases:rows,canClaimTestComplete:f.canClaimTestComplete===true && f.overallStatus==='PASS' &&
    f.acceptance==='accepted' && f.reviewState==='accepted' && f.knowledgeStatus==='complete' &&
    f.defects.every(d=>d.retest?.status==='PASS') && f.criteria.length>0 && f.criteria.every(c=>c.status==='PASS')};
}

// Team 4 may return the prior result while processing a newer event. Reject it even if it says PASS.
export async function teamReport(p,t,clock,started,review) {
  const [service,dispatch]=await Promise.all([teamModule(p,'qa-service'),teamModule(p,'qa-dispatch-store')]);
  const key={taskId:t.taskId};
  const options={filename:p.queue,clock};
  const task=service.getQaServiceTask(key,options);
  if (!task || task.reconciliation || task.status==='needs_reconciliation') hold('TEAM');
  const attempts=(await dispatch.createQaDispatchStore().status(key).catch(()=>null))?.attempts??[];
  const starts=attempts.filter(a=>a.taskId===t.taskId && ['running','completed'].includes(a.state)
    && typeof a.chatId==='string' && a.chatId.trim()).map(a=>Date.parse(a.startedAt))
    .filter(at=>at>=Date.parse(t.packetAt) && at<=clock());
  if (starts.length) started(Math.min(...starts));
  const last=task.lastSettled;
  if (!last || task.activeJob && !task.activeJob.eventId.startsWith('qa-wake:')) return;
  if (last.jobId<t.jobs.at(-1).jobId && !last.eventId.startsWith('qa-wake:')) return;
  if (last.status==='failed' || last.status==='needs_reconciliation') hold('TEAM');
  const result=task.result;
  const d=result?.delivery;
  if (d?.eventId!==t.taskId+'-initial') hold('RESULT');
  if (result.state==='WAITING_DEPLOYMENT') hold('DEPLOYMENT');
  const expectedFix=t.jobs.filter(j=>j.type==='fix.deployed').at(-1)?.eventId;
  if (d.fixEventId!==expectedFix || !Array.isArray(d.deployedReleases) ||
      !equal([...d.deployedReleases].sort(),t.builds.map(b=>b.deploymentId).sort())) hold('RESULT');
  const f=result.feedback;
  if (!f || f.schemaVersion!==1 || f.taskId!==t.taskId) hold('RESULT');
  if (result.state==='NEEDS_DESIGN') hold('DESIGN');
  if (result.state==='NEEDS_REVIEW') hold('REVIEW');
  if (result.state==='WAITING_HUMAN') hold('RESOURCE');
  if (result.state==='BLOCKED_TECHNICAL') hold('RESULT');
  if (f.dispatchState==='wait_resource') hold('RESOURCE');
  if (['wait_running','claim'].includes(f.dispatchState) || d.retest) return;
  if (!['done','empty'].includes(f.dispatchState)) hold('REVIEW');
  if (result.state==='WAITING_RESOURCE') hold('RESOURCE');
  if (!['COMPLETED','WAITING_FIX'].includes(result.state)) hold('REVIEW');
  if (result.state==='COMPLETED' && (last.status!=='completed' || !f.canClaimTestComplete)) hold('REVIEW');
  if (result.state==='WAITING_FIX' && f.overallStatus!=='FAIL') hold('RESULT');
  if (!t.timing.executionStartedAt || !starts.length) hold('RESULT');
  if (attempts.some(a=>['queued','running','waiting_resource'].includes(a.state))) return;
  if (task.activeJob || task.pendingCount>0) return;
  if (t.jobs.length>1) {
    // Do not mistake the most recent successful fix for several complete
    // handoffs. An unsettled or failed event must be reconciled first.
    const required=new Map(t.jobs.map(j=>[j.jobId,j]));
    let after=0;
    do {
      const page=service.readQaServiceEvents({...key,after,limit:200},options);
      for (const row of page.items) {
        const j=required.get(row.jobId);
        if (!j || !['waiting','completed'].includes(row.status)) continue;
        if (j.eventId!==row.eventId || row.result?.delivery?.eventId!==t.taskId+'-initial' ||
          j.type==='fix.deployed' && row.result?.delivery?.fixEventId!==j.eventId) hold('RESULT');
        required.delete(row.jobId);
      }
      if (!required.size || page.items.length<200 || after>=page.nextCursor) break;
      after=page.nextCursor;
    } while (after<task.cursor);
    if (required.size) hold('RESULT');
  }
  const r=review??await localReport(p,t);
  if (!r) hold('EVIDENCE');
  const report=checkFeedback(t,f,r);
  if (result.state!=='COMPLETED') report.canClaimTestComplete=false;
  return report;
}
