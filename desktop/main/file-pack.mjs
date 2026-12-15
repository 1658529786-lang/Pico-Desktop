// Both the offline installer and the incremental updater read this exact payload.
// Offsets are relative to the start of each group. No URL or command comes from a catalog.
import {createHash} from 'node:crypto';
import {brotliDecompressSync} from 'node:zlib';

export const blockSize=1024*1024;
export const indexDir='.pico-index';
export const groupNames=['core','frontend','codex','pwsh','office','engine','project','desktop'];
export const digest=data=>createHash('sha256').update(data).digest('base64url');
const positive=(n,cap=2147483647)=>Number.isSafeInteger(n)&&n>0&&n<=cap;
const validHash=s=>typeof s==='string'&&/^[\w-]{43}$/.test(s)&&Buffer.from(s,'base64url').toString('base64url')===s;
const invalid=()=>{throw Error('增量更新清单格式或范围无效，已保留当前版本。');};

export function checkDelta(d){
  if(!d||d.format!==1||!positive(d.size)||typeof d.sha256!=='string'||!/^[a-f0-9]{64}$/.test(d.sha256)||
     !positive(d.offset)||!Array.isArray(d.groups)||d.groups.length!==groupNames.length)invalid();
  let at=d.offset;
  for(const [i,g] of d.groups.entries()){
    if(!g||g.name!==groupNames[i]||!validHash(g.hash)||!positive(g.index,16*1024**2)||!positive(g.length)||g.index>g.length)invalid();
    at+=g.length;
  }
  if(at>d.size)invalid();
  return d;
}
export function positions(delta) {
  let start=delta.offset;
  return delta.groups.map(g=>{
    const row={...g,start};
    start+=g.length;
    return row;
  });
}
export function safeEntry(path) {
  if(typeof path!=='string'||!path||path.length>1024||/[\\:*?"<>|\u0000-\u001F\u007f]/.test(path))return false;
  const parts=path.split('/');
  return !/^(?:\.pico.*|\.git)$/i.test(parts[0])&&parts.every(p=>p.length>0&&p.length<=255&&!/[. ]$/.test(p)&&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[. ]|$)/i.test(p));
}
export function groupOf(path){
  if(path.startsWith('rt/frontend/'))return 'frontend';
  if(path.startsWith('rt/'))return 'core';
  for(const prefix of ['codex','pwsh','office'])if(path.startsWith(prefix+'/'))return prefix;
  if(path.startsWith('resources/app/template/'))return 'project';
  if(path.startsWith('resources/app/')||path==='verify.cjs'||path==='components.gz')return 'desktop';
  return 'engine';
}
export function parseGroup(bytes,g,seen=new Set()){
  if(bytes.length!==g.index||digest(bytes)!==g.hash)throw Error('文件索引校验失败，请重新检查更新。');
  let data;
  try{data=JSON.parse(brotliDecompressSync(bytes,{maxOutputLength:64*1024**2}).toString('utf8'));}catch{invalid();}
  if(!data||data.format!==1||data.name!==g.name||!Array.isArray(data.blocks)||!Array.isArray(data.files)||
     data.files.length>140000||data.blocks.length>160000)invalid();
  let cursor=g.start+g.index;
  const blocks=data.blocks.map(tuple=>{
    if(!Array.isArray(tuple)||tuple.length!==3)invalid();
    const [hash,size,encoded]=tuple;
    const length=Math.abs(encoded);
    if(!validHash(hash)||!positive(size,blockSize)||!Number.isSafeInteger(encoded)||!positive(length,size)||
      (encoded<0&&length!==size))invalid();
    const block={hash,size,length,raw:encoded<0,start:cursor};
    cursor+=length;
    return block;
  });
  if(cursor!==g.start+g.length)invalid();
  const used=new Set();
  let total=0;
  const files=data.files.map(tuple=>{
    if(!Array.isArray(tuple)||tuple.length!==3)invalid();
    const [path,size,refs]=tuple;
    if(!safeEntry(path)||groupOf(path)!==g.name||!Array.isArray(refs)||!Number.isSafeInteger(size)||size<0||
       size>2147483647||refs.length!==Math.ceil(size/blockSize))invalid();
    const key=path.toLowerCase();
    if(seen.has(key))invalid();
    seen.add(key);
    const chunks=refs.map((index,i)=>{
      const block=blocks[index];
      if(!Number.isSafeInteger(index)||!block||block.size!==Math.min(blockSize,size-i*blockSize))invalid();
      used.add(index);
      return block;
    });
    total+=size;
    return {path,size,chunks};
  });
  if(used.size!==blocks.length||total>16*1024**3)invalid();
  return {files,blocks,total};
}
export function decodeBlock(block,packed){
  if(packed.length!==block.length)throw Error('更新数据不完整，请继续下载。');
  let data;
  try{data=block.raw?packed:brotliDecompressSync(packed,{maxOutputLength:block.size});}catch{}
  if(!data||data.length!==block.size||digest(data)!==block.hash)throw Error('增量文件校验失败，已停止更新。');
  return data;
}
export function addLocations(files){
  const paths=new Set(files.map(f=>f.path.toLowerCase()));
  const dirs=new Map();
  for(const {path} of files){
    let j=path.indexOf('/');
    while(j!==-1){
      const dir=path.slice(0,j),key=dir.toLowerCase();
      if(paths.has(key)||(dirs.has(key)&&dirs.get(key)!==dir))invalid();
      dirs.set(key,dir);
      j=path.indexOf('/',j+1);
    }
  }
  return dirs;
}
