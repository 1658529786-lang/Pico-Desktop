import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {copyFile,mkdir,readFile,writeFile,lstat,constants} from 'node:fs/promises';

const childPath=fileURLToPath(new URL('./upstream-child.mjs',import.meta.url));
const reasons={
  EADDRINUSE:'端口已被占用，正在重试。其他进程保持运行。',
  EADDRNOTAVAIL:'监听地址当前不属于本机，请核对网络连接。',
  EACCES:'接入目录、证书或端口不可用。',LISTEN:'请选用独立端口，避开本地提测和回归工具。',
  BASE:'请核对上游使用的 HTTPS 地址和 /api/v1 路径。',CONFIG:'请核对配置、TLS 证书和接入凭据。',
  WORKSPACE:'当前项目与接入配置不一致，或团队模块尚未就绪。',DRIVER:'请为接单项目选择唯一的执行方式。',
  SCOPE:'桌面自动只读仅支持已登记的 QA 项目。',QUEUE:'每个团队项目需使用独立队列，且部署清单须一致。',
  WORKER:'执行端异常退出，正在恢复。',PUBLISH:'报告发布目录或访问地址未登记。',
  ERR_SQLITE_ERROR:'队列数据库未就绪，正在重试。',EXIT:'接入进程已退出，正在恢复。',TIMEOUT:'接入进程未响应，正在恢复。'
};
export function interfaceAddresses(network=networkInterfaces()){
  const rank=s=>/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(s)?0:/^(?:198\.1[89]\.|169\.254\.)/.test(s)?2:1;
  return [...new Set(Object.values(network).flat().filter(i=>i&&!i.internal&&i.family==='IPv4')
    .map(i=>i.address))].sort((a,b)=>rank(a)-rank(b)).slice(0,5);
}
export async function createSetupFolder(home,workspace){
  const directory=join(home,'upstream');
  await mkdir(directory,{recursive:true,mode:0o700});
  if(!(await lstat(directory)).isDirectory())throw Error('无效接入目录');
  const path=fileURLToPath(new URL('../upstream/pico.config.example.json',import.meta.url));
  const fallback=fileURLToPath(new URL('../../../04-上游接入服务/pico.config.example.json',import.meta.url));
  await copyFile(existsSync(path)?path:fallback,join(directory,'pico.config.example.json'),constants.COPYFILE_EXCL)
    .catch(e=>{if(e.code!=='EEXIST')throw e;});
  // The desktop example is inert until explicitly saved as pico.config.json.
  const example=JSON.parse(await readFile(existsSync(path)?path:fallback,'utf8'));
  example.clients[0].grants[0].environments=['qa'];
  const p=example.projects[0];
  delete p.teamRoot;delete p.queue;
  Object.assign(p,{driver:'directory',autoDispatch:true,workspace:workspace||'../项目/app自动化',
    publication:{directory:'./data/reports',prefix:p.artifacts[0].prefix}});
  await writeFile(join(directory,'pico.desktop.example.json'),JSON.stringify(example,null,2),{flag:'wx',mode:0o600})
    .catch(e=>{if(e.code!=='EEXIST')throw e;});
  return directory;
}
export function tokenNames(raw){
  const keys=new Set();
  for(const c of raw.clients??[]){
    keys.add(c.tokenEnv);
    for(const g of c.grants??[])keys.add(g.callbackTokenEnv);
  }
  for(const p of raw.projects??[])
    for(const src of [...p.documents??[],...p.artifacts??[]])if(src.tokenEnv)keys.add(src.tokenEnv);
  if(keys.size>64||[...keys].some(k=>typeof k!=='string'||!/^PICO_[A-Z0-9_]{1,90}$/.test(k)))
    throw Error('接入凭据变量只能使用 PICO_ 前缀。');
  return [...keys];
}
export class UpstreamSupervisor {
  constructor({notify=()=>{},handoff=()=>{},restartMs=1200,hangMs=26000,create=fork}={}){
    Object.assign(this,{notify,handoff,restartMs,hangMs,create});
    this.value={state:'off',ready:false};this.version=0;this.failures=0;this.restarts=0;
    this.serial=Promise.resolve();
  }
  snapshot(){return this.value;}
  set(value){
    const next={...value,restarts:this.restarts};
    if(JSON.stringify(this.value)===JSON.stringify(next))return;
    this.value=next;this.notify();
  }
  configure(options){
    const version=++this.version;
    this.options=options;this.failures=0;
    this.serial=this.serial.catch(()=>{}).then(async()=>{
      await this.terminate();
      if(version!==this.version)return;
      if(!options){this.set({state:'off',ready:false});return;}
      await this.launch(version);
    });
    return this.serial;
  }
  async launch(version){
    if(this.version!==version||this.child)return;
    const o=this.options;
    this.set({state:'starting',ready:false});
    try{
      const directory=await createSetupFolder(o.home,o.workspace);
      const file=await lstat(join(directory,'pico.config.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(file&&(!file.isFile()||file.nlink!==1||file.size>256*1024))throw Error('无效接入配置');
      const raw=await readFile(join(directory,'pico.config.json'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
      const cfg=raw&&JSON.parse(raw.replace(/^\uFEFF/,''));
      const keys=cfg&&cfg.enabled!==false?tokenNames(cfg):[];
      const saved=keys.length&&o.secrets?await o.secrets():{};
      const credentials=Object.fromEntries(keys.map(k=>[k,process.env[k]??saved?.[k]]));
      if(version!==this.version)return;
      // No gateway token in argv, inherited process environment or logs.
      const env=Object.fromEntries(Object.entries(o.env??process.env).filter(([k])=>
        /^(?:PATH|HOME|USERPROFILE|LOCALAPPDATA|TMPDIR|TMP|TEMP|SystemRoot|SystemDrive|ComSpec|APPDATA|LANG|windir|CODEX_HOME|NODE_EXTRA_CA_CERTS|NODE_PATH|QA_DELIVERY_ROUTES_FILE|QA_SERVICE_RECONCILIATION_DIR)$/i.test(k)));
      const child=this.create(childPath,[],{execPath:o.node,execArgv:[],cwd:o.workspace||directory,env,windowsHide:true,
        stdio:['ignore','ignore','ignore','ipc']});
      this.child=child;
      const current=()=>this.child===child&&this.version===version;
      let code='EXIT',reported=false,stable=0;
      const pulse=()=>{
        clearTimeout(this.watch);
        this.watch=setTimeout(()=>{if(current()){code='TIMEOUT';child.kill();}},this.hangMs);
        this.watch.unref();
      };
      const gone=()=>{
        if(reported||!current())return;
        reported=true;this.child=null;clearTimeout(this.watch);this.fail(version,code);
      };
      child.once('exit',gone);
      child.on('error',()=>{if(!child.pid)gone();else if(current())child.kill();});
      child.on('message',msg=>{
        if(!current())return;
        if(msg?.type==='status'){
          pulse();if(++stable>=4)this.failures=0;
          this.set({...msg.value,addresses:interfaceAddresses()});
        }else if(msg?.type==='fault')code=msg.code;
        else if(msg?.type==='handoff'){
          Promise.resolve().then(()=>current()&&this.handoff(msg,current)).then(changed=>{
            if(changed&&current()&&child.connected)child.send({type:'wake',id:msg.testId},()=>{});
          }).catch(()=>{if(current())this.set({...this.value,issue:'请核对提测工作区与交接记录。'});});
        }
      });
      pulse();
      child.send({type:'init',directory,workspace:o.workspace,credentials,executionReady:o.executionReady,
        configuredPort:o.configuredPort,queueEnv:{routes:o.env?.QA_DELIVERY_ROUTES_FILE}},err=>{if(err&&current())child.kill();});
    }catch{
      if(version===this.version){if(this.child)this.child.kill();else this.fail(version,'CONFIG');}
    }
  }
  fail(version,code){
    const delay=Math.min(60000,this.restartMs*2**Math.min(6,this.failures++));
    this.set({state:'retry',code,message:reasons[code]??reasons.CONFIG,ready:false,retryMs:delay});
    clearTimeout(this.retry);
    this.retry=setTimeout(()=>{if(this.version===version){this.restarts++;void this.launch(version);}},delay);
    this.retry.unref();
  }
  async terminate(){
    clearTimeout(this.retry);clearTimeout(this.watch);
    const child=this.child;this.child=null;
    if(!child||child.exitCode!=null||child.signalCode!=null)return;
    await new Promise(ok=>{
      const kill=setTimeout(()=>child.kill(),3900);
      const limit=setTimeout(()=>{child.kill('SIGKILL');ok();},5200);
      child.once('exit',()=>{clearTimeout(kill);clearTimeout(limit);ok();});
      if(child.connected)child.send({type:'stop'},err=>{if(err)child.kill();});
      else child.kill();
    });
  }
  stop(){return this.configure(null);}
}
