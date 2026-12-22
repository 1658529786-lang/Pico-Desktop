// A desktop-owned runtime. No desktop dependencies in this process.
import {once} from 'node:events';
import {isIP} from 'node:net';
import {join,resolve,dirname} from 'node:path';
import {realpath} from 'node:fs/promises';
import {loadConfig} from './config.mjs';
import {openStore} from './store.mjs';
import {createRunner} from './runner.mjs';
import {createHttp} from './http.mjs';
import {createTransport} from './transport.mjs';
import {checkedUrl,readJSON,distinct} from './common.mjs';
import {folder,teamModule,hold} from './preparation.mjs';
import {localReport} from './bridge.mjs';
import {publishReview} from './publication.mjs';

export const localPort=18767;
const loopback=h=>['127.0.0.1','::1'].includes(h);
const hostPart=h=>isIP(h)===6?'['+h+']':h;
const invalid=tag=>{throw Object.assign(Error('配置无效'),{code:tag});};
export async function settings(file,workspace,env) {
  const raw=await readJSON(file).catch(e=>{if(e.code!=='ENOENT')invalid('CONFIG');});
  // Never create a default password, expose a wildcard interface or silently
  // accept a request for a target that was not explicitly enrolled.
  if(raw===undefined||raw.enabled===false)return {
    pending:true,listen:{host:'127.0.0.1',port:localPort},clients:[],projects:[],database:':memory:'
  };
  if(!workspace)invalid('WORKSPACE');
  const c=await loadConfig(file,env);
  const local=loopback(c.listen.host);
  if(!isIP(c.listen.host)||c.listen.port<1024||c.listen.port===18766)invalid('LISTEN');
  const base=raw.publicBaseUrl;
  if(base!==undefined&&(!checkedUrl(base)||new URL(base).pathname!=='/api/v1'))invalid('BASE');
  if(!local&&!base)invalid('BASE');
  c.publicBaseUrl=base||'';
  const cwd=await realpath(workspace);
  for(const [i,p] of c.projects.entries()){
    const orig=raw.projects[i];
    if(orig.autoDispatch!==undefined&&typeof orig.autoDispatch!=='boolean')invalid('CONFIG');
    p.autoDispatch=orig.autoDispatch===true;
    if(p.autoDispatch&&p.driver!=='directory')invalid('DRIVER');
    if(p.autoDispatch||p.driver==='team4'){
      const project=orig.workspace?resolve(dirname(file),orig.workspace):p.teamRoot;
      if(!project||await realpath(project)!==cwd||p.teamRoot&&await realpath(p.teamRoot)!==cwd)
        invalid('WORKSPACE');
      if(p.autoDispatch&&c.clients.some(c=>c.grants.some(g=>g.projectKey===p.key&&g.environments.some(e=>e!=='qa'))))invalid('SCOPE');
    }
    if(p.driver==='team4'){
      if(!p.queue||!p.teamRoot)invalid('WORKSPACE');
      for(const name of ['requirement-draft','requirement-deployment-proof','qa-service','qa-dispatch-store']){
        const f=await teamModule(p,name);
        if(name==='qa-service'&&typeof f.runQaServiceWorker!=='function')invalid('WORKSPACE');
      }
    }
    if(orig.publication){
      const {directory,prefix}=orig.publication;
      if(typeof directory!=='string'||!directory.trim()||!checkedUrl(prefix)||!prefix.endsWith('/')||
          !p.artifacts.some(a=>a.prefix===prefix))invalid('PUBLISH');
      p.publication={directory:resolve(dirname(file),directory),prefix};
    }
  }
  const teams=c.projects.filter(p=>p.driver==='team4');
  if(!distinct(teams.map(p=>p.queue))||new Set(teams.map(p=>p.deployments)).size>1)invalid('QUEUE');
  if(teams.length&&c.projects.some(p=>p.autoDispatch))invalid('DRIVER');
  return c;
}
export async function startRuntime({config,signal,send=()=>{},io=createTransport(),log=()=>{},onFatal=()=>{},executionReady=true}){
  const {host,port,tls}=config.listen;
  let lastAccepted,closing=false,started=false,stopPromise,runner,timer,server,workerReady=false;
  const control=new AbortController(),workers=[];
  const store=openStore(config);
  const projects=config.projects,teams=projects.filter(p=>p.driver==='team4');
  const managed=projects.some(p=>p.autoDispatch);
  const asked=new Map();
  const health=()=>started&&!closing&&!config.pending&&workerReady;
  const report=()=>({
    state:config.pending?'setup':health()?'listening':'starting',
    ready:health(),lastAccepted,host,port,tls:!!tls,local:loopback(host),
    url:(tls?'https':'http')+'://'+hostPart(host)+':'+port+'/api/v1',
    publicBaseUrl:config.publicBaseUrl||'',
    executor:config.pending?'none':teams.length?'team4':managed?(executionReady?'desktop':'needsDesktop'):'external',
    ...store.stats()
  });
  const status=()=>{if(!closing)send({type:'status',value:report()});};
  async function onHandoff(p,t){
    if(closing)return;
    if(p.publication)await publishReview(p,t,Date.now,io.verify);
    if(!p.autoDispatch||!t.packetId)return;
    const key=t.packetId;
    if((asked.get(key)||0)>Date.now()-2500)return;
    const current=await localReport(p,t);
    if(current?.state==='RESULT')return;
    if(!executionReady)hold('RESOURCE');
    // The receiving end persists ownership before launching a desktop run.
    // Repeating this message is also how we recover a lost IPC notification.
    if(asked.size>256)asked.delete(asked.keys().next().value);
    asked.set(key,Date.now());
    const dir=folder(p,t);
    send({type:'handoff',dir,packetId:key,testId:t.testId,round:t.round,projectKey:t.projectKey,requestId:t.requestId,
      subject:t.subject,environment:t.environment});
  }
  async function shutdown(){
    closing=true;started=false;
    clearInterval(timer);
    control.abort();
    const closed=server?.listening?new Promise(ok=>server.close(ok)):Promise.resolve();
    server?.closeIdleConnections();
    const kill=setTimeout(()=>server?.closeAllConnections(),1600);kill.unref();
    await Promise.allSettled([closed,...workers,runner?.stop()]);
    clearTimeout(kill);
    store.close();
  }
  const stop=()=>stopPromise??=shutdown();
  try {
    server=createHttp(config,store,()=>runner?.wake(),log,{health,accepting:health,accepted:()=>{lastAccepted=Date.now();}});
    const listening=once(server,'listening');
    server.listen({port,host,exclusive:true});
    await listening;
    server.on('error',e=>{if(!closing)onFatal(e);});
    signal?.throwIfAborted();
    if(!config.pending){
      // The desktop child owns only the explicitly configured queue. Refuse
      // to run another worker when the same project already has a local host.
      for(const p of teams){
        const team=await teamModule(p,'qa-service');
        team.readQaServiceEvents({after:0,limit:1},{filename:p.queue});
        const run=team.runQaServiceWorker({filename:p.queue,signal:control.signal,pollMs:500});
        workers.push(run);
        run.then(()=>{if(!closing)onFatal({code:'WORKER'});},()=>{if(!closing)onFatal({code:'WORKER'});});
      }
      runner=createRunner(store,config,{io:{...io,onHandoff},logger:log,interval:500});
      workerReady=true;runner.start();
    }
    started=true;signal?.throwIfAborted();
    signal?.addEventListener('abort',()=>void stop(),{once:true});
    timer=setInterval(status,2000);timer.unref();
    status();
    return {report,stop,notify(id){if(closing)return;store.wake(id);runner?.wake();status();}};
  }catch(error){await stop();throw error;}
}
