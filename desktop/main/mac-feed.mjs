// Stable macOS updates live in the same public releases as the Windows packages.
// A separate signature domain prevents a Windows or Intel asset being accepted by
// the Apple silicon client. No host, command, path, or callback is read from JSON.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {Readable} from 'node:stream';
import {isVersion,repository,repositoryId} from './release.mjs';
import {readNotes} from './release-notes.mjs';
const invalid=()=>{throw Error('Mac 更新清单不适用于本机，请核对版本和芯片。');};
export function macManifest(arch){
  if(!['x64','arm64'].includes(arch))invalid();
  return 'Pico-update-macOS-'+arch+'.json';
}
export function macFile(version,arch){
  macManifest(arch);
  if(!isVersion(version))invalid();
  return 'Pico-'+version+'-macOS-'+arch+'.zip';
}
export const macMessage=payload=>Buffer.from('PICO-MACOS-UPDATE-V1\n'+payload,'utf8');
export function verifyMac(doc,publicKey,arch){
  const {payload,signature}=doc||{};
  if(typeof payload!=='string'||!/^[\w-]{1,6000}$/.test(payload)||typeof signature!=='string'||!/^[\w-]{86}$/.test(signature))invalid();
  const key=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
  const sig=Buffer.from(signature,'base64url');
  if(key.asymmetricKeyType!=='ed25519'||sig.toString('base64url')!==signature||!verify(null,macMessage(payload),key,sig))
    throw Error('Mac 更新签名校验失败，已保留当前版本。');
  let r;
  try{r=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));}catch{invalid();}
  if(!r||r.repository!==repository||r.repositoryId!==repositoryId||r.platform!=='darwin-'+arch||r.format!==1||
    r.file!==macFile(r.version,arch)||!Number.isSafeInteger(r.size)||r.size<=0||r.size>2147483647||
    ![r.sha256,r.index].every(v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)))invalid();
  const {version,file,size,sha256,index}=r,notes=readNotes(r.notes);
  return {version,file,size,sha256,index,...(notes?{notes}:{})};
}

const cap=4*1024*1024;
const anchor=Buffer.from([0x50,0x4b,0x03,0x04]);
const floor=256*1024;
export const shaHex=b=>createHash('sha256').update(b).digest('hex');
async function readBlock(file,at,size){
  const out=Buffer.allocUnsafe(size);
  let offset=0;
  while(offset<size){
    const {bytesRead}=await file.read(out,offset,size-offset,at+offset);
    if(!bytesRead)throw Error('更新缓存已发生变化。');
    offset+=bytesRead;
  }
  return out;
}
// Align to ZIP record boundaries where possible. Matching signed block hashes
// permit reuse of unchanged resources even when earlier entries changed length.
export async function blockIndex(file,signal){
  const st=await file.stat();
  if(!st.isFile()||st.nlink!==1||st.size>2147483647||!st.size)invalid();
  const rows=[];
  let pos=0;
  while(pos<st.size){
    signal?.throwIfAborted();
    const buf=await readBlock(file,pos,Math.min(cap,st.size-pos));
    const at=buf.indexOf(anchor,floor);
    const len=at<0?buf.length:at;
    rows.push([len,shaHex(buf.subarray(0,len))]);
    pos+=len;
  }
  return rows;
}
export async function fileIndex(path,signal){
  const f=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{return await blockIndex(f,signal);}finally{await f.close();}
}
export function checkIndex(raw,meta){
  if(!Buffer.isBuffer(raw)||raw.length>1024*1024||shaHex(raw)!==meta.index)invalid();
  const rows=JSON.parse(raw.toString('utf8'));
  let size=0;
  if(!Array.isArray(rows)||!rows.length||rows.length>8193)invalid();
  for(const pair of rows){
    if(!Array.isArray(pair)||pair.length!==2||!Number.isSafeInteger(pair[0])||pair[0]<1||pair[0]>cap||
      typeof pair[1]!=='string'||!/^[0-9a-f]{64}$/.test(pair[1]))invalid();
    size+=pair[0];
  }
  if(size!==meta.size)invalid();
  return rows;
}
export async function differential({reader,meta,source,signal,progress}){
  const file=await open(source,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  let owned=false;
  try{
    const local=await blockIndex(file,signal);
    const catalog=checkIndex(await reader.macIndex(meta,signal),meta);
    const byHash=new Map();let at=0;
    for(const [length,digest] of local){byHash.set(digest,{at,length});at+=length;}
    if(!catalog.some(([len,key])=>byHash.get(key)?.length===len))return null;
    async function* blocks(){
      let offset=0,used=0,changed=0;
      try{
        for(const [size,hash] of catalog){
          signal.throwIfAborted();
          const old=byHash.get(hash);
          let buf;
          if(old?.length===size){buf=await readBlock(file,old.at,size);used+=size;}
          else{buf=await reader.macRange(meta,offset,size,signal);changed++;}
          if(buf.length!==size||shaHex(buf)!==hash)throw Error('更新分段校验失败，请重新检查。');
          progress({reusedBytes:used,changedBlocks:changed});
          offset+=size;yield buf;
        }
      }finally{await file.close();}
    }
    const stream=Readable.from(blocks(),{objectMode:false,highWaterMark:cap});
    stream.once('close',()=>void file.close().catch(()=>{}));
    owned=true;
    return {start:0,stream};
  }finally{
    // An incomplete plan or unsupported patch falls back to the regular ZIP.
    if(!owned)await file.close();
  }
}
