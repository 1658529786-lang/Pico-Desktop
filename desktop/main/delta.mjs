// A delta is a set of missing content hashes, never an instruction to run a remote script.
// Only paths from the authenticated target catalogs are looked up in the installation.
import fs from 'node:fs';
import {join,dirname,relative,resolve} from 'node:path';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {checkDelta,blockSize,indexDir,positions,digest,decodeBlock,parseGroup,addLocations} from './file-pack.mjs';
import {isVersion} from './release.mjs';

const MiB=1024**2;
const missing=(path)=>fs.lstatSync(path,{throwIfNoEntry:false});
const badPath=()=>{throw Error('更新目录包含链接或无效文件，请检查安装位置。');};
function folder(dir,create=false){
  if(create&&!missing(dir))fs.mkdirSync(dir,{mode:0o700});
  if(!missing(dir)?.isDirectory()||relative(fs.realpathSync.native(dir),dir)!=='')badPath();
  return dir;
}
function regular(path){
  const st=missing(path);
  if(st&&(!st.isFile()||st.nlink!==1))badPath();
  return st;
}
function blob(file,size,check){
  const st=regular(file);
  if(st?.size!==size)return null;
  const bytes=fs.readFileSync(file);
  try{return check(bytes)?bytes:null;}catch{return null;}
}
function cacheFile(file,data){
  regular(file);
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,data,{mode:0o600,flag:'wx'});
  fs.renameSync(temp,file);
}
export function partsPath(dir,version){
  if(!isVersion(version))badPath();
  return join(dir,'pico-parts-'+version);
}
const chunkName=hash=>'block-'+Buffer.from(hash,'base64url').toString('hex');
const packedPath=(cache,block)=>join(cache,chunkName(block.hash));
export function cleanParts(dir,version){
  const cache=partsPath(folder(dir),version);
  if(!missing(cache))return;
  folder(cache);
  for(const entry of fs.readdirSync(cache)){
    if(!/^(?:block-[0-9a-f]{64}|index-[a-z]+\.br)(?:\.[0-9a-f-]{36}\.tmp)?$/.test(entry))continue;
    const file=join(cache,entry);
    if(regular(file))fs.unlinkSync(file);
  }
  if(!fs.readdirSync(cache).length)fs.rmdirSync(cache);
}
function space(dir,n){
  const disk=fs.statfsSync(dir);
  if(disk.bavail*disk.bsize<n+64*MiB)throw Error('磁盘空间不足，至少需要 '+Math.ceil(n/MiB+64)+' MB 可用空间。');
}
function readAt(fd,at,size,scratch){
  const bytes=scratch?scratch.subarray(0,size):Buffer.allocUnsafe(size);
  let p=0;
  while(p<size){
    const n=fs.readSync(fd,bytes,p,size-p,at+p);
    if(!n)throw Error('安装文件读取中断，请重新检查更新。');
    p+=n;
  }
  return bytes;
}
function ranges(blocks){
  const batches=[];
  for(const block of blocks){
    let last=batches.at(-1);
    if(!last||last.start+last.length!==block.start||last.length+block.length>16*MiB){
      last={start:block.start,length:0,blocks:[]};batches.push(last);
    }
    last.blocks.push(block);last.length+=block.length;
  }
  return batches;
}
async function batchWork(list,fn,signal){
  let i=0,failed;
  const run=async()=>{
    while(!failed&&i<list.length){
      try{signal?.throwIfAborted();await fn(list[i++]);}catch(e){failed=e;}
    }
  };
  await Promise.all(Array.from({length:Math.min(3,list.length)},run));
  if(failed)throw failed;
}
// The same planner runs before handoff and in the standalone helper. Every hit is
// verified again on use. An old installation with no saved indexes is supported.
export async function prepareDelta({app,dir,version,delta,reader,signal,progress=()=>{}}){
  folder(app);folder(dir);
  const cache=folder(partsPath(dir,version),true);
  const groups=positions(checkDelta(delta)),indexes=new Map(),seen=new Set();
  const prior=join(app,indexDir);
  if(missing(prior))folder(prior);
  let transferred=0,received=0,size=0;
  const get=async(start,n)=>{
    signal?.throwIfAborted();
    if(!reader)throw Error('缺少更新分段，请在 Pico 中重新检查更新。');
    const bytes=await reader.range(version,delta.size,start,n,signal);
    if(bytes.length!==n)throw Error('下载中断，请继续下载。');
    transferred+=n;
    return bytes;
  };
  const catalog=[];
  for(const g of groups){
    const name=g.name+'.br',file=join(cache,'index-'+name),check=bytes=>digest(bytes)===g.hash;
    const installed=blob(join(prior,name),g.index,check);
    const bytes=installed||blob(file,g.index,check);
    if(!installed)size+=g.index;
    if(bytes){indexes.set(name,bytes);if(!installed)received+=g.index;}
    else catalog.push({g,file,name});
  }
  progress({state:'sizing',received,size,scanned:0,count:0});
  await batchWork(catalog,async({g,file,name})=>{
    const bytes=await get(g.start,g.index);
    if(digest(bytes)!==g.hash)throw Error('文件索引校验失败，请重新检查更新。');
    cacheFile(file,bytes);indexes.set(name,bytes);
    received+=g.index;progress({state:'sizing',received,size});
  },signal);
  const files=[],required=new Map();
  for(const g of groups){
    signal?.throwIfAborted();
    const parsed=parseGroup(indexes.get(g.name+'.br'),g,seen);
    for(const block of parsed.blocks)if(!required.has(block.hash))required.set(block.hash,block);
    for(const file of parsed.files)files.push(file);
    await yieldTurn();
  }
  const dirs=addLocations(files),locals=new Map();
  let last=Date.now(),mark=0,reused=0,changedBytes=0,scanned=0;
  async function tick(){
    if(Date.now()-last<22)return;
    if(last-mark>=320){progress({state:'sizing',received,size,scanned,count:files.length});mark=last;}
    await yieldTurn();last=Date.now();
  }
  for(const name of dirs.values()){
    signal?.throwIfAborted();
    const st=missing(join(app,name));
    if(st&&!st.isDirectory())badPath();
    if(Date.now()-last>=22)await tick();
  }
  await scanFiles({app,files,required,locals,signal},async(file,same)=>{
    file.same=same;
    if(same)reused++;else changedBytes+=Math.ceil(file.size/4096)*4096;
    scanned++;
    if(Date.now()-last>=22)await tick();
  });
  const need=[];
  for(const block of required.values()){
    if(locals.has(block.hash))continue;
    size+=block.length;
    if(blob(packedPath(cache,block),block.length,data=>decodeBlock(block,data)))received+=block.length;
    else need.push(block);
    if(Date.now()-last>=22)await tick();
    signal?.throwIfAborted();
  }
  const stats={scanned,count:files.length,changed:files.length-reused,reused,fullSize:delta.size,size,changedBytes};
  space(cache,size-received);
  space(dirname(app),changedBytes);
  const batches=ranges(need);
  progress({...stats,state:'downloading',received});
  await batchWork(batches,async batch=>{
    const buffer=await get(batch.start,batch.length);
    for(const b of batch.blocks){
      signal?.throwIfAborted();
      const offset=b.start-batch.start,piece=buffer.subarray(offset,offset+b.length);
      decodeBlock(b,piece);
      cacheFile(packedPath(cache,b),piece);received+=b.length;
      if(Date.now()-last>40){progress({state:'downloading',received});await yieldTurn();last=Date.now();}
    }
    progress({state:'downloading',received});
  },signal);
  signal?.throwIfAborted();
  if(size!==received)throw Error('更新分段不完整。');
  return {stats:{...stats,transferred,requests:catalog.length+batches.length},app,cache,files,dirs,indexes,locals,required};
}
function localData(block,{locals,required,cache}){
  const loc=locals.get(block.hash);
  if(!loc){
    const chosen=required.get(block.hash),path=packedPath(cache,chosen);
    if(regular(path)?.size!==chosen.length)throw Error('缓存文件已改变。');
    return decodeBlock(chosen,fs.readFileSync(path));
  }
  if(!missing(loc.path)?.isFile())badPath();
  const fd=fs.openSync(loc.path,'r');
  try{
    const data=readAt(fd,loc.offset,block.size);
    if(digest(data)!==block.hash)throw Error('本地组件已发生变化，请重新检查。');
    return data;
  }finally{fs.closeSync(fd);}
}
export function materialize(plan,stage,onProgress=()=>{},avoidLink=()=>false){
  const {app,files,dirs,indexes}=plan;
  if(resolve(stage)===resolve(app)||dirname(resolve(stage))!==dirname(resolve(app))||fs.readdirSync(folder(stage)).length)badPath();
  fs.mkdirSync(join(stage,indexDir));
  for(const [name,data] of indexes)fs.writeFileSync(join(stage,indexDir,name),data,{flag:'wx'});
  for(const name of dirs.values())fs.mkdirSync(join(stage,name));
  let linked=0,created=0;
  for(const file of files){
    const dest=join(stage,file.path),src=join(app,file.path);
    if(++created%512===0)onProgress(created,files.length);
    if(file.same&&!avoidLink(file.path)){
      const st=missing(src);
      if(!st?.isFile()||st.size!==file.size)badPath();
      try{fs.linkSync(src,dest);linked++;continue;}
      catch(e){
        if(!['EPERM','EACCES','ENOTSUP','EXDEV','EMLINK','EINVAL','ENOSYS','UNKNOWN'].includes(e.code))throw e;
        // Drives without hard links use the same verified local blocks, never another download.
      }
    }
    const fd=fs.openSync(dest,'wx');
    try{for(const chunk of file.chunks)fs.writeFileSync(fd,localData(chunk,plan));}
    finally{fs.closeSync(fd);}
  }
  onProgress(created,files.length);
  return {linked,created};
}

export async function scanFiles({app,files,required,locals,signal},processed){
  // Windows can serialize synchronous opens behind slow removable drives and
  // antivirus checks. Keep a small, bounded number in flight, off the UI thread.
  let work=0,failed;
  async function scan(){
    const scratch=Buffer.allocUnsafe(blockSize);
    while(!failed&&work<files.length){
      signal?.throwIfAborted();
      const file=files[work++],path=join(app,file.path);
      const st=await fs.promises.lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(st&&!st.isFile())badPath();
      let same=st?.size===file.size;
      if(st?.size){
        if(st.size>2147483647)throw Error('本机文件大小超出范围。');
        const fd=await fs.promises.open(path,'r');
        try{
          for(let offset=0;offset<st.size;offset+=blockSize){
            signal?.throwIfAborted();
            const n=Math.min(st.size-offset,blockSize);
            let pos=0;
            while(pos<n){
              const {bytesRead}=await fd.read(scratch,pos,n-pos,offset+pos);
              if(!bytesRead)throw Error('安装文件读取中断，请重新检查更新。');
              pos+=bytesRead;
            }
            const key=digest(scratch.subarray(0,n));
            if(required&&required.has(key)&&!locals.has(key))locals.set(key,{path,offset});
            if(key!==file.chunks[offset/blockSize]?.hash)same=false;
          }
        }finally{await fd.close();}
      }
      await processed(file,same);
    }
  }
  await Promise.all(Array.from({length:8},()=>scan().catch(e=>{failed=e;})));
  if(failed)throw failed;
}
