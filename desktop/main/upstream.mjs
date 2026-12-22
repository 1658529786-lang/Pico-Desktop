import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {atomic,dpapi,executionEnv,runtimePaths} from './config.mjs';
import {UpstreamSupervisor,createSetupFolder,tokenNames} from './upstream-supervisor.mjs';
import {DesktopDispatch} from './upstream-dispatch.mjs';
import {enrollProject,createEnrollment} from './upstream-setup.mjs';

export function desktopService(studio){
  const paths=()=>runtimePaths(studio.rt);
  const ready=()=>!!studio.config&&!studio.projectStatus?.starter&&!!(studio.config.codex||paths().codex||studio.env?.codex);
  const busy=()=>studio.installing||studio.saving||studio.moving||studio.editingTask||studio.applyingProject||
    studio.jobs?.active.some(j=>j.critical)||studio.data.tasks.some(t=>['running','starting'].includes(t.status));
  const dispatcher=new DesktopDispatch({
    canStart:ready,busy,job:id=>studio.jobs?.list().find(row=>row.id===id),
    launch:meta=>studio.job({type:'codexTest',body:meta.body,webReadOnly:true},undefined,meta)
  });
  const service=new UpstreamSupervisor({notify:()=>studio.notify(),handoff:(m,current)=>dispatcher.dispatch(m,current)});
  const vault=()=>join(studio.home,'upstream','credentials.bin');
  const secrets=async()=>{
    const data=await readFile(vault()).catch(e=>{if(e.code!=='ENOENT')throw e;});
    return data?JSON.parse((await dpapi('Unprotect',data)).toString('utf8')):{};
  };
  const start=async()=>{
    if(studio.storage?.error||studio.installing)return;
    const c=studio.config;
    const env=c?executionEnv(studio.rt,c):{...process.env};
    // Honor the administrator's additional trusted CAs for the gateway alone.
    if(process.env.NODE_EXTRA_CA_CERTS)env.NODE_EXTRA_CA_CERTS=process.env.NODE_EXTRA_CA_CERTS;
    return service.configure({node:paths().node,home:studio.home,workspace:c?.workspace,configuredPort:c?.port,
      executionReady:ready(),env,secrets});
  };
  function initial(form){
    const raw=enrollProject(form,studio.config?.workspace,studio.config?.port);
    return {raw,keys:tokenNames(raw)};
  }
  async function config(){
    const dir=await createSetupFolder(studio.home,studio.config?.workspace);
    const file=join(dir,'pico.config.json');
    if((await stat(file)).size>256*1024)throw Error('接入配置过大。');
    const raw=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
    const keys=tokenNames(raw);
    return {raw,keys};
  }
  async function action(name,data){
    if(studio.saving||studio.storage?.error)throw Error('请等待数据位置就绪。');
    if(name==='upstream.folder')return createSetupFolder(studio.home,studio.config?.workspace);
    if(name==='upstream.fields'){
      const {raw,keys}=data?.initial?initial(data.initial):await config().catch(()=>{throw Error('请先在接入目录中填写 pico.config.json。');});
      const saved=data?.initial?{}:await secrets();
      return keys.map(key=>({key,saved:!!saved[key]||!!process.env[key],external:!!process.env[key],
        inbound:raw.clients.some(c=>c.tokenEnv===key)}));
    }
    if(name==='upstream.generate')return randomBytes(36).toString('base64url');
    if(!['upstream.save','upstream.restart'].includes(name))throw Error('未知接入操作。');
    if(studio.jobs?.active.some(j=>j.critical||j.type==='service'))throw Error('请在当前任务或本地提测服务停止后再重载。');
    if(name==='upstream.save'){
      const {raw,keys}=data?.initial?initial(data.initial):await config();
      const saved=data?.initial?{}:await secrets();
      for(const [key,value] of Object.entries(data?.values??{})){
        if(!keys.includes(key)||process.env[key]||typeof value!=='string'||value.length>1024||
          !/^[A-Za-z0-9._~+/-]{32,}={0,2}$/.test(value))throw Error('请核对接入令牌。仅接受本次配置登记的变量，至少 32 位。');
        saved[key]=value;
      }
      if(keys.some(k=>!process.env[k]&&!saved[k]))throw Error('请补全当前项目所需的令牌。');
      const values=Object.fromEntries(keys.filter(k=>saved[k]).map(k=>[k,saved[k]]));
      if(data?.initial){
        const dir=await createSetupFolder(studio.home,studio.config?.workspace);
        const environment=Object.fromEntries(keys.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
        await createEnrollment(dir,raw,values,b=>dpapi('Protect',b),environment);
      }else await atomic(vault(),await dpapi('Protect',Buffer.from(JSON.stringify(values))));
    }
    await start();
    return true;
  }
  return {start,action,follow:info=>dispatcher.follow(info),stop:()=>service.stop(),snapshot:()=>service.snapshot()};
}
