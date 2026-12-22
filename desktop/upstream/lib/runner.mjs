import { access, equal, hash } from './common.mjs';
import { budget, markExecution, recordWait } from './budget.mjs';
import { Hold, hold, prepare } from './preparation.mjs';
import { handoff, localReport, teamReport } from './bridge.mjs';
import { conclude } from './results.mjs';
import { createTransport, deliver } from './transport.mjs';

function observeWaits(t,r,now) {
  if (r?.waits===undefined) return;
  if (!Array.isArray(r.waits) || r.waits.length>128) hold('RESULT');
  for (const w of r.waits) {
    const from=Date.parse(w.from),to=Date.parse(w.to);
    if (!['network','model'].includes(w.kind) || !(from>=Date.parse(t.packetAt) && to<=now && to>from)) hold('RESULT');
    if (!t.waits?.some(i=>i.kind===w.kind && i.from<=from && i.to>=to)) recordWait(t,w.kind,from,to);
  }
}
async function processTask(store,lease,p,io,events) {
  const t=lease.task,clock=store.clock;
  const checkpoint=()=>store.checkpoint(lease);
  if (t.driver!==p.driver) hold('TEAM');
  if (!t.timing.handedOffAt || t.sentRevision!==t.revision) {
    const selected=await prepare(p,t,io,clock,checkpoint);
    await handoff(p,t,selected,clock,checkpoint);
    t.status='QUEUED';
    delete t.issue;
    delete t.blocker;
  }
  const started=at=>{
    if (!Number.isSafeInteger(at) || at>clock() || at<Date.parse(t.packetAt) ||
        t.timing.executionStartedAt && Date.parse(t.timing.executionStartedAt)!==at) hold('RESULT');
    markExecution(t,at,events);
  };
  const read=()=>p.driver==='team4' ? teamReport(p,t,clock,started):localReport(p,t);
  if (io.onHandoff) await io.onHandoff(p,t);
  const r=await read();
  if (!r) {
    if (!t.started && clock()-Date.parse(t.packetAt)>=60000) hold('NOT_CLAIMED');
    return t.started?3000:1000;
  }
  observeWaits(t,r,clock());
  if (p.driver==='directory') {
    if (r.startedAt) started(Date.parse(r.startedAt));
    if (r.state==='BLOCKED') hold(['RESOURCE','DESIGN','REVIEW','EVIDENCE','DEPLOYMENT'].includes(r.issue)?r.issue:'TEAM');
    if (r.state==='PREPARING' && !t.started) {
      t.status='QUEUED';delete t.blocker;delete t.issue;
      return 1000;
    }
    if (r.state==='RUNNING' && t.started) return 3000;
    if (r.state!=='RESULT' || !r.startedAt) hold('RESULT');
  }
  t.stage='result';
  await conclude(p,t,r,io,clock,events,async()=>{
    const current=await read();
    if (!equal(current,r)) hold('RESULT');
  });
  return null;
}
export async function work(store,config,io,lease,logger=console.error) {
  const {task:t}=lease,events=[];
  const before=t.issue;
  const heartbeat=setInterval(()=>{try {store.extend(lease);} catch {}},20000);
  heartbeat.unref();
  let delay;
  try {
    const {project}=access(config,t.client,t);
    delay=await processTask(store,lease,project,io,events);
  } catch (error) {
    if (error.code==='LEASE_LOST') return;
    let problem=error;
    if (!(problem instanceof Hold)) {
      logger({issue:'WORKER_ERROR',testId:t.testId,code:error.code??'INTERNAL'});
      problem=new Hold('TEAM');
    }
    t.issue=problem.code;
    t.status='BLOCKED';
    t.blocker=problem.blocker;
    const key=hash([t.revision,t.issue,t.blocker]);
    if (key!==t.lastBlock) events.push(['test.blocked',t.blocker]);
    t.lastBlock=key;
    t.failures=before===t.issue ? (t.failures??0)+1:1;
    delay=t.issue==='RELAY'?Math.min(60000,5000*2**Math.min(t.failures-1,4)):
      t.issue==='AXURE'?60000:['DOCUMENTS','TEAM'].includes(t.issue) ? Math.min(60000,2000*2**Math.min(t.failures,5)):
      t.issue==='DEPLOYMENT'?5000:3000;
  } finally {clearInterval(heartbeat);}
  if (t.status!=='BLOCKED') {delete t.lastBlock;t.failures=0;}
  const b=budget(t,store.clock());
  if (['AT_RISK','OVERDUE','MISSED'].includes(b.state) && t.warning!==b.state) {
    t.warning=b.state;
    t.delayReason=t.blocker?.reason??b.stage;
    logger({issue:'PREPARATION_'+b.state,testId:t.testId,round:t.round,stage:b.stage,countedMs:b.countedMs,reason:t.delayReason});
  }
  if (delay!==null && !t.timing.executionStartedAt && b.countedMs<=300000)
    delay=Math.min(delay,(b.countedMs<240000?240000:300001)-b.countedMs);
  try {store.settle(lease,events,delay);} catch (error) {if (error.code!=='LEASE_LOST') throw error;}
}

// Preparation and callbacks have independent capacity. No business case executes in this process.
export function createRunner(store,config,{io=createTransport(),logger=console.error,interval=500}={}) {
  const sets=[new Set(),new Set()];
  const controller=new AbortController();
  io={...io,signal:controller.signal};
  let timer,stopped=false;
  function pump() {
    if (stopped) return;
    try {
      for (const [index,pending] of sets.entries()) {
        while (pending.size<4) {
          const item=index===0?store.claim():store.claimMessage();
          if (!item) break;
          const job=index===0 ? work(store,config,io,item,logger) : deliver(store,config,io,item,logger);
          pending.add(job);
          job.catch(e=>logger({issue:'PROCESSING_ERROR',code:e.code??'INTERNAL'}))
            .finally(()=>{pending.delete(job);setImmediate(pump);});
        }
      }
    } catch(e) {logger({issue:'SCHEDULER_ERROR',code:e.code??'INTERNAL'});}
  }
  return {wake:pump,
    start(){if (timer || stopped) return;timer=setInterval(pump,interval);pump();},
    async stop(){stopped=true;controller.abort();clearInterval(timer);await Promise.allSettled(sets.flatMap(s=>[...s]));}
  };
}
