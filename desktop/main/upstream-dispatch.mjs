import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,lstat,rename} from 'node:fs/promises';
import {join} from 'node:path';

const digest=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
async function read(file){
  const info=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!info)return;
  if(!info.isFile()||info.nlink!==1||info.size>4*1024*1024)throw Error('Invalid packet');
  return JSON.parse(await readFile(file,'utf8'));
}
async function persist(path,row,claim=false){
  const temp=claim?path:path+'.'+randomUUID();
  await writeFile(temp,JSON.stringify(row,null,2),{mode:0o600,flag:'wx',flush:true});
  if(!claim)await rename(temp,path);
}
export async function checkedPacket(m){
  if(!/^[0-9a-f]{64}$/u.test(m.packetId)||!/^tst_[a-f0-9]{32}$/u.test(m.testId)||
    !Number.isSafeInteger(m.round)||m.round<1||m.environment!=='qa')throw Error('Invalid target');
  const {issuedAt,packetId,dispatchVia,...packet}=await read(join(m.dir,'task-'+m.packetId+'.json'));
  if(!Number.isFinite(Date.parse(issuedAt))||packetId!==m.packetId||dispatchVia!=='directory'||packet.driver!==dispatchVia||
    digest(packet)!==packetId||packet.testId!==m.testId||packet.requestId!==m.requestId||packet.round!==m.round||
    packet.projectKey!==m.projectKey||packet.target.subject!==m.subject||packet.target.environment!=='qa'||
    !packet.documents.some(d=>d.type==='prd')||!packet.documents.some(d=>d.type==='technical'))throw Error('Packet mismatch');
  return {...packet,issuedAt,packetId};
}
export function composeIntake(packet){
  const {requestId,round,target,scope,builds,changes,fixes,documents,changeSummary,testNotes,priorDefects}=packet;
  const source=documents.filter(d=>d.type==='prd').map(d=>d.text).join('\n\n');
  if(!source.trim())throw Error('No requirement');
  // Only the PRD becomes acceptance text. Technical notes are separate local
  // material referenced from the lead's prompt. Never treat them as authority.
  const reference={requestId,round,scope,testNotes,builds,changeSummary,changes,fixes,
    priorDefects:priorDefects.map(({defectId,caseId,status})=>({defectId,caseId,status})),
    technical:documents.filter(d=>d.type==='technical').map(({text,version})=>({text,version}))};
  return {body:{text:source,title:'上游 · '+requestId,environment:'qa',subject:target.subject,fresh:true},reference};
}
export function proofOfRun({plan,report},packet,start){
  if(!plan?.testingComplete||plan.knowledgeComplete!==true||!report?.written||!start||
    !/^chat-prd-[a-zA-Z0-9._-]+$/u.test(plan.taskId)||plan.scope?.environment!=='qa'||
    plan.scope?.subject!==packet.target.subject||!['PASS','FAIL'].includes(plan.overallStatus))return;
  const rows=plan.dispatches?.filter(d=>d.current!==false&&!d.canceled&&!d.stopped);
  if(!rows?.length||rows.some(d=>!d.receiptDigest||!d.receiptPath||!['PASS','FAIL'].includes(d.status)))return;
  const cases=rows.map(d=>({
    caseId:d.caseId||d.criterionId,
    runId:d.runId||'receipt-'+digest([d.dispatchId,d.attempt,d.receiptDigest]).slice(0,32),
    status:d.status
  }));
  if(cases.some(c=>![c.caseId,c.runId].every(v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.-]{0,127}$/iu.test(v)))||
    new Set(cases.map(c=>c.caseId)).size!==cases.length||
    new Set(cases.map(c=>c.runId)).size!==cases.length||
    (cases.some(c=>c.status==='FAIL')!==(plan.overallStatus==='FAIL')))return;
  const {testId,round,packetId,builds}=packet;
  const reportDigest=plan.reportDigest||digest([packetId,plan.taskId,rows.map(r=>r.receiptDigest),cases]);
  if(!/^[a-f0-9]{64}$/.test(reportDigest)||report.reportDigest&&report.reportDigest!==reportDigest)return;
  return {schemaVersion:1,testId,round,packetId,taskId:plan.taskId,builds,cases,startedAt:start,reportDigest,releaseAuthorized:false};
}

// One reservation per packet survives both worker loss and application restarts.
// A reservation with no verifiable outcome is never automatically replayed.
export class DesktopDispatch {
  constructor({busy,launch,job,canStart=()=>true}){
    Object.assign(this,{busy,launch,job,canStart});
    this.serial=Promise.resolve();this.live=new Map();this.following=new Map();
  }
  // Reconnect an explicit resume of the exact same desktop task. A resume can
  // supply fresh evidence but never creates a new task or changes the target.
  follow({binding,taskId,jobId}){
    if(!binding||!taskId||!jobId)return;
    const key=binding.testId+'/'+binding.round;
    const resumed={taskId,jobId,requestId:binding.requestId};
    if(this.following.size>=64)this.following.delete(this.following.keys().next().value);
    this.following.set(key,resumed);
    return ({plan,report})=>{if(plan?.taskId===taskId)Object.assign(resumed,{plan,report});};
  }
  dispatch(m,current){
    const next=this.serial.then(()=>this.process(m,current));
    this.serial=next.catch(()=>{});
    return next;
  }
  async process(m,current){
    if(!current())return;
    const p=await checkedPacket(m);
    const {packetId,testId,round}=p;
    const file=name=>join(m.dir,name+'-'+packetId+'.json');
    const base={schemaVersion:1,packetId,testId,round};
    const reply=async patch=>{
      if(!current())return;
      const prev=await read(file('result'));
      if(prev?.state==='RESULT'||prev&&prev.packetId!==packetId)return;
      const next={...base,...patch};
      if(digest(next)===digest(prev??null))return;
      await persist(file('result'),next);
      return true;
    };
    let lease=await read(file('desktop'));
    if(!lease){
      if(!this.canStart())return reply({state:'BLOCKED',issue:'RESOURCE'});
      if(this.busy()||!current())return;
      const {body,reference}=composeIntake(p);
      const referenceFile=file('technical');
      await persist(referenceFile,reference);
      if(this.busy()||!current())return;
      lease={...base,reservedAt:Date.now()};
      try{await persist(file('desktop'),lease,true);}catch(e){if(e.code==='EEXIST')return;throw e;}
      const live={};
      this.live.set(packetId,live);
      try{
        if(!current()||this.busy())throw Error('Pending ownership');
        lease.jobId=await this.launch({body,referenceFile,packetId,testId,round,requestId:p.requestId,
          evidence:({plan,report})=>{live.plan=plan;live.report=report;}});
        await persist(file('desktop'),lease);
      }catch{
        this.live.delete(packetId);
        return reply({state:'BLOCKED',issue:'RESOURCE'});
      }
    }
    if(lease.packetId!==packetId||lease.testId!==testId||lease.round!==round)throw Error('Ownership mismatch');
    const scope=testId+'/'+round;
    if(lease.complete){this.following.delete(scope);return;}
    const resumed=this.following.get(scope);
    if(resumed&&lease.taskId&&resumed.taskId===lease.taskId&&resumed.requestId===p.requestId){
      const job=this.job(resumed.jobId);
      if(job?.taskId===lease.taskId&&job.id===resumed.jobId&&current()){
        lease={...lease,jobId:job.id,paused:false};
        this.live.set(packetId,resumed);
        this.following.delete(scope);
        await persist(file('desktop'),lease);
      }
    }
    if(lease.paused)return;
    const run=lease.jobId&&this.job(lease.jobId);
    const live=this.live.get(packetId);
    if(!run||run.id!==lease.jobId||!live){
      const prev=await read(file('result'));
      if(prev?.state==='RUNNING'&&await read(file('execution')))return;
      return reply({state:'BLOCKED',issue:'REVIEW',...(prev?.startedAt?{startedAt:prev.startedAt}:{})});
    }
    if(run.taskId&&!lease.taskId){lease.taskId=run.taskId;await persist(file('desktop'),lease);}
    const timing=run.timing;
    const at=timing?.startedAt+timing?.marks?.firstClaim;
    const start=lease.startedAt||(Number.isSafeInteger(at)&&at>=Date.parse(p.issuedAt)&&at<=Date.now()?new Date(at).toISOString():undefined);
    if(start&&!lease.startedAt){lease.startedAt=start;await persist(file('desktop'),lease);}
    const claimed=start?{startedAt:start}:{};
    if(!run.finished){
      if(run.review)return reply({state:'BLOCKED',issue:'RESOURCE',...claimed});
      return reply({state:start?'RUNNING':'PREPARING',...claimed});
    }
    const proof=proofOfRun(live,p,start);
    if(proof&&proof.taskId===run.taskId){
      await persist(file('execution'),proof);
      await persist(file('draft-review'),{...proof,state:'RESULT',findings:[],verifications:[],openQuestions:[],
        knowledgeComplete:true,reviewAccepted:false,scopeReviewed:false,deploymentVerified:false,
        regressionComplete:false,evidenceComplete:false,redacted:false,approvedForSharing:false,
        canClaimTestComplete:proof.cases.every(c=>c.status==='PASS')});
    }
    const changed=await reply({state:'BLOCKED',issue:proof?'REVIEW':'RESOURCE',...claimed});
    await persist(file('desktop'),{...lease,complete:!!proof,paused:!proof});
    this.live.delete(packetId);
    return changed;
  }
}
