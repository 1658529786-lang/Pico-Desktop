// Read-only compatibility with the v0.6.6 per-user local tools protocol.
// A pre-existing host must itself permit local tools. No launch, enumeration,
// credentials, caller impersonation, mutation or message delivery here.
import {createConnection} from 'node:net';
import {createHash,randomUUID} from 'node:crypto';
import {realpath,lstat} from 'node:fs/promises';
import {join,relative,toNamespacedPath} from 'node:path';
const methods={hud_snapshot:'snapshot',hud_sessions:'sessions',hud_statistics:'statistics',list_sessions:'host_tool'};
export async function localToolsEndpoint(sid,local=process.env.LOCALAPPDATA){
  if(process.platform!=='win32'||!local||!/^S-1-5-(?:\d+-){1,12}\d+$/.test(sid||''))return;
  const dir=join(local,'app.agenthud.windows');
  try{
    if(!(await lstat(dir)).isDirectory()||relative(await realpath(dir),dir))return;
    const data=toNamespacedPath(await realpath(dir));
    return '\\\\.\\pipe\\agenthud-tools-'+createHash('sha256').update(sid+'\0'+data).digest('hex');
  }catch{return;}
}
export function readLocalTools(endpoint,action,args={},signal,connect=createConnection){
  if(!endpoint||!Object.hasOwn(methods,action))throw Error('offline');
  const id=randomUUID();
  const params=action==='list_sessions'?{name:'list_sessions',arguments:{},caller:null,parent:process.pid}:args;
  const message=JSON.stringify({id,method:methods[action],params})+'\n';
  return new Promise((resolve,reject)=>{
    const socket=connect(endpoint),buffers=[];
    let size=0,done=false;
    const failure=()=>finish();
    const finish=value=>{
      if(done)return;
      done=true;clearTimeout(timer);socket.destroy();
      signal?.removeEventListener('abort',failure);
      if(value&&typeof value==='object')resolve(value);else reject(Error('offline'));
    };
    const timer=setTimeout(failure,action==='hud_statistics'?5000:1800);
    socket.on('error',failure).once('close',failure);
    if(signal?.aborted)return failure();
    signal?.addEventListener('abort',failure,{once:true});
    socket.once('connect',()=>socket.write(message));
    socket.on('data',chunk=>{
      size+=chunk.length;
      if(size>16*1024**2)return failure();
      buffers.push(chunk);
      if(!chunk.includes(10))return;
      try{
        const reply=JSON.parse(Buffer.concat(buffers).toString('utf8'));
        if(reply.id!==id||reply.error)return failure();
        finish(reply.result);
      }catch{failure();}
    });
  });
}
