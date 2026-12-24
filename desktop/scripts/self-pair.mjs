// Write the PCD1 envelope consumed by an unmodified 1.1.13 self worker.
// Unchanged blocks stay at the same file and block index. Carry forward
// all payload blocks required by the older versions in the signed base.
import {brotliCompressSync,constants as z} from 'node:zlib';
import {blockSize,digest} from '../main/file-pack.mjs';
import {repository} from '../main/release.mjs';
import {must,sha,compareFixes} from './fix-guard.mjs';
import {evaluatePair,platforms,readArchive,readCatalog} from './self-release.mjs';
import {MAC,WIN,base,baseVersion,block,whole,version,settings,application,notes,root,readPair} from './self-source.mjs';
import {macEdits} from './self-mac.mjs';
import {windowsEdits} from './self-windows.mjs';

export function checkReuse(next,previous){
  for(const [key,,length,hashes,offsets] of next.meta.files){
    for(const [i,h] of hashes.entries()){
      if((offsets?.[i]??-1)!==-1)continue;
      const before=previous.files.get(key);
      must(before&&before[3][i]===h&&Math.min(blockSize,before[2]-i*blockSize)===Math.min(blockSize,length-i*blockSize),
        'A reused block is not available in the selected base: '+key);
    }
  }
}
export function pack(archive,edits){
  const id=archive.meta.platform,parent=base.platforms[id];
  must(parent&&archive.meta.version===baseVersion,'Unexpected base version');
  const from=[...new Set([...parent.from,baseVersion,settings.previous])];
  const files=[],blocks=[],pending=new Map(edits);
  let size=0,total=0;
  function append(buf){
    const pos=size;
    must(buf.length>0&&buf.length<=blockSize,'Invalid update chunk');
    size+=buf.length;blocks.push(buf);
    return pos;
  }
  function put(key,mode,b){
    const offsets=[],hashes=[];
    for(let pos=0;pos<b.length;pos+=blockSize){
      const bytes=b.subarray(pos,pos+blockSize);
      hashes.push(digest(bytes));offsets.push(append(bytes));
    }
    files.push([key,mode,b.length,hashes,offsets]);total+=b.length;
  }
  for(const [key,mode,length,hashes,offsets] of archive.meta.files){
    const edit=pending.get(key);pending.delete(key);
    if(Buffer.isBuffer(edit)){put(key,mode,edit);continue;}
    const ids=[...hashes],positions=ids.map((h,i)=>{
      if(edit?.has(i)){
        const b=edit.get(i);
        must(b.length===Math.min(blockSize,length-i*blockSize),'A partial edit changed the file size');
        ids[i]=digest(b);return append(b);
      }
      return (offsets?.[i]??-1)===-1?-1:append(block(archive,key,i));
    });
    if(edit)for(const index of edit.keys())must(Number.isInteger(index)&&index>=0&&index<ids.length,'Unknown partial edit');
    files.push([key,mode,length,ids,positions.some(i=>i>=0)?positions:null]);total+=length;
  }
  for(const [key,b] of pending){
    must(key.startsWith(root(id))&&Buffer.isBuffer(b),'Only application source can be added');
    put(key,0o644,b);
  }
  const links=archive.meta.links,nodes=parent.nodes;
  const header=Buffer.from(JSON.stringify({format:1,version,platform:id,from,files,links,nodes}));
  must(header.length<32*blockSize&&size>=blockSize&&size<=512*blockSize&&total<=8*1024*blockSize&&
    files.length<=200000&&links.length<=4000,'Update outside client limits');
  const prefix=Buffer.alloc(8);prefix.write('PCD1');prefix.writeUInt32LE(header.length,4);
  const raw=Buffer.concat([prefix,header,...blocks],8+header.length+size);
  const bytes=brotliCompressSync(raw,{params:{[z.BROTLI_PARAM_QUALITY]:5}});
  must(bytes.length<=256*blockSize,'Compressed update is too large');
  const pin={platform:id,version,from,nodes,files:files.length,links:links.length,total,
    payload:size,packed:bytes.length,archiveSHA256:sha(bytes)};
  const next=readArchive(bytes,pin,false,true);
  checkReuse(next,archive);
  must(compareFixes(next.hashes,'self').ok,'The target lost a repair');
  const pkg=JSON.parse(whole(next,root(id)+'package.json'));
  must(pkg.picoUpdateChannel==='self-v1'&&pkg.productName==='Pico'&&pkg.version===version,'Wrong target channel');
  for(const [name,b] of edits){
    if(Buffer.isBuffer(b))must(whole(next,name).equals(b),'Incorrect update: '+name);
    else for(const [i,part] of b)must(block(next,name,i).equals(part),'Incorrect Windows resource');
  }
  return {pin,bytes,next};
}

export async function buildPair(dir){
  const archives=await readPair(base,dir,true),changes=application(archives);
  const packages={},pins={},targets={};
  for(const id of platforms){
    const archive=archives[id];
    const edits=id===MAC?macEdits(archive,changes):windowsEdits(archive,changes);
    const {pin,bytes,next}=pack(archive,edits);
    packages[id]=bytes;pins[id]=pin;targets[id]=next;
  }
  for(const name of changes.keys()){
    must(whole(targets[WIN],root(WIN)+name).equals(whole(targets[MAC],root(MAC)+name)),
      'Application files differ across platforms: '+name);
  }
  return {packages,pins,targets};
}
export function payloadFor(pins,commit){
  must(/^[a-f0-9]{40}$/.test(commit),'Expected a reviewed main commit');
  const payload=JSON.stringify({format:1,channel:'pico-internal-v1',version,notes,platforms:pins,
    source:{repository,ref:'refs/heads/main',commit}});
  must(Buffer.byteLength(payload)<6300,'The signed catalog exceeds client limits');
  return payload;
}
export const messageFor=payload=>Buffer.from('PICO-INTERNAL-PAIR-V1\n'+payload);
export function verifySigned(bytes,pair,commit,from=settings.previous){
  must(bytes.length<=8192,'Release catalog too large');
  const data=readCatalog(bytes);
  must(data.version===version&&JSON.parse(bytes).payload===payloadFor(pair.pins,commit),
    'The signed release does not describe this build');
  const result=evaluatePair(data,pair.targets,from,commit);
  must(result.ok&&result.sourceChecked,'Incorrect release version, modules, upgrade path or main commit');
  return result;
}
