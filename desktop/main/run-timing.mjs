// Each clock belongs to one local invocation, including a resumed invocation.
// Only numeric measurements and known identifiers may cross the history boundary.
const stageKeys=new Set(['workflow','materials','analyze','register','devices','desktop',
  'pauseDrain','confirmation','mini','login','knowledge','deployment','lead','queue','worker','report','browserPickup','browserChannel',
  'documentTools','elementRecord','browserTools','contextRead','caseKnowledge','caseDesign','pageEvidence','browserCached','browserRepair','browserPage','browserNext','browserList','browserTabs','browserIdentity','browserReused','documentList','documentTabs','documentIdentity','documentReused','documentRead','documentPickup','documentModel']);
const milestoneKeys=['registered','review','confirmedAtSubmit','confirmed','lead','leadFiles','workerFiles','firstWorker','firstWebClaim','firstClaim','firstPageRequest','firstWebRequest','firstWebAction','firstField','firstWebResult','pauseRequested'];
const maxTime=8_640_000_000_000_000;
const validMs=(n,limit=maxTime)=>Number.isSafeInteger(n)&&n>=0&&n<=limit;
const noop=()=>{};

export function createRunTiming({now=Date.now}={}){
  const stages=new Map(),marks={};
  let latest=0,finishedAt;
  function time(){
    if(finishedAt!==undefined)return finishedAt;
    const next=now();
    if(validMs(next)&&next>latest)latest=next;
    return latest;
  }
  const startedAt=time();

  function start(key){
    if(finishedAt!==undefined||!stageKeys.has(key))return noop;
    let row=stages.get(key);
    if(!row){
      row={key,ms:0,count:0,depth:0};
      stages.set(key,row);
    }
    // A batch of concurrent workers contributes its union of intervals.
    // Distinct stages may still overlap and must not be summed.
    if(row.depth++===0)row.since=time();
    row.count++;
    let open=true;
    return ()=>{
      if(!open||finishedAt!==undefined)return;
      open=false;
      if(--row.depth===0)row.ms+=time()-row.since;
    };
  }
  async function measure(key,fn){
    const end=start(key);
    try{return await fn();}finally{end();}
  }
  function record(key,ms){
    if(finishedAt!==undefined||!['browserList','browserTabs','browserIdentity','browserReused','documentList','documentTabs','documentIdentity','documentReused','documentPickup','documentTools','browserTools'].includes(key)||!validMs(ms))return;
    const row=stages.get(key)||{key,ms:0,count:0,depth:0};
    if(row.ms+ms>time()-startedAt)return;
    row.ms+=ms;row.count++;stages.set(key,row);
  }
  function claim(timestamp){
    if(finishedAt!==undefined||typeof timestamp!=='string'||!/(?:Z|[+-]\d\d:\d\d)$/u.test(timestamp))return;
    const at=Date.parse(timestamp);
    if(!validMs(at)||at<startedAt||at>time())return;
    const ms=at-startedAt;
    marks.firstClaim=Math.min(ms,marks.firstClaim??ms);
  }
  function pageAction(at,readRequestAt){
    if(finishedAt!==undefined||!validMs(at)||at>time())return;
    // A passive observe is only a case request after a verified field read.
    if(validMs(readRequestAt)&&readRequestAt>=startedAt&&readRequestAt<=at)
      marks.firstWebRequest=Math.min(marks.firstWebRequest??Infinity,readRequestAt-startedAt);
    if(!Object.hasOwn(marks,'firstWebRequest')||at<startedAt+marks.firstWebRequest)return;
    marks.firstWebAction=Math.min(marks.firstWebAction??Infinity,at-startedAt);
  }
  function field(at){
    if(finishedAt!==undefined||!validMs(at)||at>time()||!Object.hasOwn(marks,'firstPageRequest')||
      at<startedAt+marks.firstPageRequest)return;
    marks.firstField=Math.min(marks.firstField??Infinity,at-startedAt);
    // A verified target read can be the first action on an already-open page.
    pageAction(at);
  }
  function mark(key){
    if(key==='firstField'||key==='firstWebAction'||key==='firstClaim'||finishedAt!==undefined||!milestoneKeys.includes(key)||Object.hasOwn(marks,key))return;
    marks[key]=time()-startedAt;
  }
  function snapshot(){
    const at=time(),done=finishedAt!==undefined;
    return {startedAt,...done?{finishedAt}:{},elapsedMs:at-startedAt,
      stages:Array.from(stages.values(),row=>({
        key:row.key,ms:row.ms+(row.depth?at-row.since:0),count:row.count,active:!done&&row.depth>0,
      })),marks:{...marks}};
  }
  function finish(){
    finishedAt??=time();
    return snapshot();
  }
  return {start,measure,mark,claim,record,pageAction,field,snapshot,finish};
}

export function safeTiming(value){
  if(!value||typeof value!=='object'||!Array.isArray(value.stages))return;
  const {startedAt,finishedAt,elapsedMs}=value;
  if(!validMs(startedAt)||!validMs(elapsedMs,maxTime-startedAt))return;
  const done=finishedAt!==undefined;
  if(done&&finishedAt!==startedAt+elapsedMs)return;
  const stages=[],seen=new Set(),marks={};
  for(const row of value.stages.slice(0,stageKeys.size*2)){
    if(!stageKeys.has(row?.key)||seen.has(row.key)||!validMs(row.ms,elapsedMs))continue;
    seen.add(row.key);
    stages.push({key:row.key,ms:row.ms,count:Number.isSafeInteger(row.count)&&row.count>0?row.count:1,
      active:!done&&row.active===true});
  }
  for(const key of milestoneKeys){
    const ms=value.marks?.[key];
    if(validMs(ms,elapsedMs))marks[key]=ms;
  }
  return {startedAt,...done?{finishedAt}:{},elapsedMs,stages,marks};
}
