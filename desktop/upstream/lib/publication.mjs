import {join,relative,isAbsolute,resolve} from 'node:path';
import {lstat,mkdir,readFile,realpath,rename,writeFile} from 'node:fs/promises';
import {folder,hold,save} from './preparation.mjs';
import {localReport,replyPath,teamReport} from './bridge.mjs';
import {conclude} from './results.mjs';
import {equal,hash,isId,uid} from './common.mjs';

// Only a reviewed, round-bound receipt from the private exchange may be published.
// The original report, login details, screenshots, filesystem paths and review file
// are never copied to the public report directory.
function forbid(ok){if(!ok)hold('REVIEW');}
function nested(base,child){
  const part=relative(resolve(base),resolve(child));
  return !part||!isAbsolute(part)&&part!=='..'&&!part.startsWith('../')&&!part.startsWith('..\\');
}
const unsafe=/(?:[\x00-\x1f]|[a-z]:[\\/]|https?:|(?:\/Users|\/home|\/private|\/var|\/tmp)\/|@|[<>]|(?:\d[ -]?){11,}|authorization|bearer\s|token\s*[:=]|cookie|secret|password|密码|验证码|身份证)/iu;
const safe=s=>typeof s==='string'&&s.trim()&&s.length<=2000&&!unsafe.test(s);
export async function publishReview(p,t,clock=Date.now,verify){
  if(!p.publication||!t.packetId)return;
  const existing=await localReport(p,t);
  if(existing?.state==='RESULT')return;
  const file=join(folder(p,t),'review-'+t.packetId+'.json');
  const info=await lstat(file).catch(err=>{if(err.code!=='ENOENT')hold('REVIEW');});
  if(!info)return;
  forbid(info.isFile()&&info.nlink===1&&info.size<=2097152);
  const json=await readFile(file,'utf8');
  let review;
  try{review=JSON.parse(json);}catch{hold('REVIEW');}
  const {schemaVersion,testId,packetId,round,builds,cases,findings,verifications}=review;
  forbid(schemaVersion===1&&review.state==='RESULT'&&review.approvedForSharing===true&&review.releaseAuthorized===false&&
    testId===t.testId&&round===t.round&&packetId===t.packetId&&equal(builds,t.builds)&&
    Array.isArray(cases)&&Array.isArray(findings)&&Array.isArray(verifications));
  for(const d of findings)forbid([d.title,d.expected,d.actual,...(Array.isArray(d.steps)?d.steps:[])].every(safe));
  for(const v of verifications)forbid(safe(v.actual));
  const questions=review.openQuestions??[];
  forbid(Array.isArray(questions)&&questions.length<=100&&questions.every(safe));
  const r={...review};
  const local=structuredClone(t);
  if(p.driver==='team4'){
    const checked=await teamReport(p,local,clock,at=>{local.timing.executionStartedAt=new Date(at).toISOString();},r);
    forbid(checked&&equal(checked.cases,r.cases)&&checked.canClaimTestComplete===r.canClaimTestComplete);
  }else{
    const start=Date.parse(existing?.startedAt??r.startedAt);
    forbid(Number.isFinite(start)&&start>=Date.parse(t.packetAt)&&start<=clock()&&
      (!p.autoDispatch||existing?.startedAt&&existing.startedAt===r.startedAt&&(existing.state==='RUNNING'||existing.state==='BLOCKED'&&existing.issue==='REVIEW')));
    local.timing.executionStartedAt=new Date(start).toISOString();
    r.startedAt=local.timing.executionStartedAt;
    if(p.autoDispatch){
      const proof=JSON.parse(await readFile(join(folder(p,t),'execution-'+packetId+'.json'),'utf8').catch(()=>'null'));
      forbid(proof?.taskId&&proof.taskId===r.taskId&&proof.packetId===packetId&&proof.round===round&&proof.testId===testId&&
        proof.startedAt===r.startedAt&&proof.reportDigest===r.reportDigest&&equal(proof.cases,cases));
    }
  }
  const {prefix,directory}=p.publication;
  // Public content is a projection. Do not forward arbitrary extra JSON fields.
  const publicCases=cases.map(({caseId,runId,status})=>({caseId,runId,status}));
  const model={schemaVersion:1,testId,round,releaseAuthorized:false,
    components:builds.map(({component,commit})=>({component,commit})),cases:publicCases,
    findings:findings.map(({defectId,caseId,severity,title,expected,actual,steps,evidenceUrls})=>
      ({defectId,caseId,severity,title,expected,actual,steps,evidenceUrls})),
    verifications:verifications.map(({defectId,status,actual,evidenceUrls})=>({defectId,status,actual,evidenceUrls})),
    openQuestions:questions};
  forbid(publicCases.every(row=>isId(row.caseId)&&isId(row.runId)));
  const name=testId+'-r'+round+'-'+hash(model).slice(0,24)+'.json';
  r.reportUrl=prefix+name;
  // Recheck all preconditions on a copy before publishing, including build scope.
  // Gateway's normal conclusion independently rechecks the actual published URL.
  await conclude(p,local,r,{verify:async(proj,url)=>url===r.reportUrl||!!verify&&await verify(proj,url)},clock,[],async()=>{});
  forbid(await readFile(file,'utf8')===json);
  await mkdir(directory,{recursive:true,mode:0o700});
  const dest=await realpath(directory),privateDir=await realpath(p.exchange);
  forbid(!nested(dest,privateDir)&&!nested(privateDir,dest));
  const target=join(dest,name);
  const temp=join(dest,'.'+uid('publishing-'));
  const data=JSON.stringify(model,null,2);
  const prior=await lstat(target).catch(e=>{if(e.code!=='ENOENT')hold('EVIDENCE');});
  if(prior)forbid(prior.isFile()&&prior.nlink===1&&await readFile(target,'utf8')===data);
  else{
    await writeFile(temp,data,{flag:'wx',mode:0o640});
    await rename(temp,target);
  }
  await save(replyPath(p,t),r);
  return name;
}
