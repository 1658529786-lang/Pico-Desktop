import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

// Only these two fixed locations are used: packaged service or sibling source.
const service=new URL('../upstream/lib/desktop-runtime.mjs',import.meta.url);
const source=new URL('../../../04-上游接入服务/lib/desktop-runtime.mjs',import.meta.url);
const abort=new AbortController();
let app,stopping=false,boot;
const send=data=>{if(process.connected)process.send(data,()=>{});};
async function quit(code=0){
  if(stopping)return;
  stopping=true;
  const force=setTimeout(()=>process.exit(code),5500);force.unref();
  abort.abort();
  await app?.stop().catch(()=>{});
  if(process.connected)process.disconnect();
  process.exitCode=code;
}
function fail(error){
  if(stopping)return;
  const code=error?.code;
  const known=['EADDRINUSE','EACCES','CONFIG','WORKSPACE','LISTEN','BASE','PUBLISH','DRIVER','QUEUE','WORKER','SCOPE','ERR_SQLITE_ERROR','EADDRNOTAVAIL'];
  send({type:'fault',code:known.includes(code)?code:'CONFIG'});
  void quit(1);
}
async function run({directory,workspace,credentials,executionReady,configuredPort,queueEnv}){
  const root=existsSync(fileURLToPath(service))?service:source;
  const {settings,startRuntime}=await import(root);
  const config=await settings(join(directory,'pico.config.json'),workspace,credentials);
  if(!config.pending&&[configuredPort,18766].includes(config.listen.port))
    throw Object.assign(Error('Port collision'),{code:'LISTEN'});
  const teams=config.projects.filter(p=>p.driver==='team4');
  if(teams.length){
    process.env.PMS_DEPLOYMENTS_FILE=teams[0].deployments;
    process.env.QA_SERVICE_DB=teams[0].queue;
    if(queueEnv?.routes)process.env.QA_DELIVERY_ROUTES_FILE=queueEnv.routes;
  }
  app=await startRuntime({config,send,executionReady,signal:abort.signal,onFatal:fail});
  if(stopping)await app.stop();
}
process.on('message',msg=>{
  if(msg?.type==='stop')return void quit();
  if(stopping)return;
  if(msg?.type==='init'&&!boot)boot=run(msg).catch(fail);
  if(msg?.type==='wake'&&/^tst_[0-9a-f]{32}$/u.test(msg.id))app?.notify(msg.id);
});
process.on('disconnect',()=>void quit());
for(const s of ['SIGINT','SIGTERM'])process.once(s,()=>void quit());
process.once('uncaughtException',fail);
process.once('unhandledRejection',fail);
