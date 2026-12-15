// Create an indexed payload used verbatim by both the full NSIS installer and GitHub ranges.
// Compression is independent per content hash. Rebuilding a component never invalidates other blocks.
import fs from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {randomUUID,createHash} from 'node:crypto';
import {brotliCompress,constants as z} from 'node:zlib';
import {promisify} from 'node:util';
import {build} from 'esbuild';
import {cache,desktop,run,extract,z7,image} from './paths.mjs';
import {shaFile} from '../main/release.mjs';
import {blockSize,safeEntry,groupNames,groupOf,digest,parseGroup,addLocations,decodeBlock} from '../main/file-pack.mjs';

const compress=promisify(brotliCompress);
const params=quality=>({params:{[z.BROTLI_PARAM_QUALITY]:quality}});
const store=join(cache,'pack-v1');
const writeAll=(fd,b)=>{let pos=0;while(pos<b.length){const n=fs.writeSync(fd,b,pos,b.length-pos);if(!n)throw Error('写入中断');pos+=n;}};
const marker=Buffer.from('PICO-FILE-PACK-v1\0c4be9204b96d489697f6e15d\0');
const exists=fs.existsSync;
const info=(root,path)=>{
  if(!safeEntry(path))throw Error('无效的发布路径 '+path);
  const file=join(root,path),st=fs.lstatSync(file);
  if(!st.isFile()||relative(fs.realpathSync.native(file),file)!=='')throw Error('发布内容不是独立文件 '+path);
  return {path,file,size:st.size};
};
export function sources(runtime,archiveHash,sizes,files) {
  fs.mkdirSync(store,{recursive:true});
  const dir=join(store,'source-'+archiveHash.slice(0,16)),ready=join(dir,'ready');
  if(!exists(ready)){
    if(exists(dir))throw Error('上次运行组件解压未完成，请检查发布缓存。');
    fs.mkdirSync(dir);extract(runtime,dir);fs.writeFileSync(ready,archiveHash,{flag:'wx'});
  }
  if(fs.readFileSync(ready,'utf8')!==archiveHash||fs.realpathSync(dir)!==dir)throw Error('组件缓存与发布包不一致');
  const entries=sizes.map(([path,size])=>{
    const item=info(dir,path);
    if(item.size!==size)throw Error('组件文件大小变化 '+path);
    return item;
  });
  for(const f of files){
    const path=join(image,f),st=fs.lstatSync(path);
    if(st.isDirectory()){
      for(const e of fs.readdirSync(path,{recursive:true,withFileTypes:true})){
        if(e.isDirectory())continue;
        entries.push(info(image,relative(image,join(e.parentPath,e.name)).replaceAll('\\','/')));
      }
    }else entries.push(info(image,f));
  }
  entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  addLocations(entries);
  return entries;
}
async function writeGroup(name,rows,prefix) {
  const body=prefix+'.data',idx=prefix+'.br';
  const out=fs.openSync(body,'wx');
  const blocks=[],files=[],known=new Map(),pending=[];
  let bodyBytes=0,raw=0;
  // Bound the uncompressed and compressed working sets, including for the 370 MB Codex binary.
  async function drain(){
    const jobs=pending.splice(0);
    const encoded=await Promise.all(jobs.map(({data})=>data.length<64?null:compress(data,params(5))));
    for(let i=0;i<jobs.length;i++){
      const {data,hash}=jobs[i],zipped=encoded[i]?.length<data.length;
      const part=zipped?encoded[i]:data;
      blocks.push([hash,data.length,zipped?part.length:-data.length]);
      bodyBytes+=part.length;
      writeAll(out,part);
    }
  }
  try{
    for(const {path,file,size} of rows){
      const fd=fs.openSync(file,'r'),refs=[];
      try{
        for(let pos=0;pos<size;pos+=blockSize){
          const part=Buffer.allocUnsafe(Math.min(blockSize,size-pos));
          if(fs.readSync(fd,part,0,part.length,pos)!==part.length)throw Error('读取中断 '+path);
          const h=digest(part);
          if(!known.has(h)){
            known.set(h,known.size);pending.push({data:part,hash:h});
            if(pending.length>=24)await drain();
          }
          refs.push(known.get(h));
        }
        files.push([path,size,refs]);raw+=size;
      }finally{fs.closeSync(fd);}
    }
    await drain();
  }finally{fs.closeSync(out);}
  const bytes=await compress(Buffer.from(JSON.stringify({format:1,name,files,blocks})),params(6));
  fs.writeFileSync(idx,bytes,{flag:'wx'});
  const g={name,index:bytes.length,hash:digest(bytes),length:bodyBytes+bytes.length};
  parseGroup(bytes,{...g,start:0});
  console.log(name,rows.length,'files',raw,'bytes →',g.length,'bytes',bytes.length,'index');
  return {g,body,idx,checksum:await shaFile(body)};
}
export async function makeGroup(name,items,dir=store){
  const rows=items.filter(e=>groupOf(e.path)===name);
  const hashKey=createHash('sha256').update('v1-br5:'+blockSize);
  // Hash independent files concurrently but fold them in deterministic path
  // order. Keep memory bounded even when several large vendor images coincide.
  const hashes=new Array(rows.length);let next=0,complete=0;
  async function worker(){
    while(next<rows.length){
      const i=next++,row=rows[i];
      hashes[i]=row.size>blockSize?await shaFile(row.file):
        createHash('sha256').update(await fs.promises.readFile(row.file)).digest('hex');
      if(++complete%10000===0)console.log(name,'已校验',complete,'/',rows.length);
    }
  }
  await Promise.all(Array.from({length:Math.min(8,rows.length)},worker));
  for(const [i,row] of rows.entries())hashKey.update(row.path+'\0'+row.size+'\0'+hashes[i]+'\n');
  const key=hashKey.digest('hex');
  const pointer=join(dir,name+'-'+key+'.json');
  if(exists(pointer)){
    const {id,g,checksum}=JSON.parse(fs.readFileSync(pointer,'utf8'));
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无效发布缓存');
    const prefix=join(dir,name+'-'+id),idx=prefix+'.br',body=prefix+'.data';
    if(g.name!==name||digest(fs.readFileSync(idx))!==g.hash||await shaFile(body)!==checksum)throw Error('发布缓存校验失败 '+name);
    console.log('复用压缩缓存',name,g.length);
    return {idx,body,g,checksum};
  }
  const id=randomUUID(),result=await writeGroup(name,rows,join(dir,name+'-'+id));
  fs.writeFileSync(pointer,JSON.stringify({id,g:result.g,checksum:result.checksum}),{flag:'wx'});
  return result;
}
export async function packInstaller(entries){
  const dir=fs.mkdtempSync(join(store,'assembly-')),pack=join(dir,'payload.bin');
  fs.writeFileSync(pack,marker,{flag:'wx'});
  const groups=[];
  for(const name of groupNames){
    const {idx,body,g}=await makeGroup(name,entries);
    for(const file of [idx,body])await pipeline(fs.createReadStream(file),fs.createWriteStream(pack,{flags:'a'}));
    groups.push(g);
  }
  const data={groups,offset:marker.length};
  if(fs.statSync(pack).size!==marker.length+groups.reduce((n,g)=>n+g.length,0))throw Error('安装包写入失败');
  const boot=join(dir,'bootstrap.7z'),script=join(dir,'unpack.cjs');
  // The extractor runs before any version of Pico has been installed. No system Node.js required.
  const node=entries.find(e=>e.path==='rt/node/node.exe');
  if(!node)throw Error('缺少 Node.js');
  fs.copyFileSync(node.file,join(dir,'node.exe'));
  await build({entryPoints:[join(desktop,'scripts/unpack.mjs')],outfile:script,platform:'node',format:'cjs',target:'node22',bundle:true,
    define:{PICO_OFFLINE:JSON.stringify(data)}});
  run(z7,['a','-t7z','-mx=4','-mf=off','-ms=off','-y',boot,'node.exe','unpack.cjs'],{cwd:dir});
  return {pack,boot,groups};
}
// NSIS stores payload.bin without a compression envelope. Locate and hash the complete
// contiguous byte sequence instead of relying on header sizes of any particular NSIS build.
export async function installerDelta(setup,{pack,groups}){
  const size=fs.statSync(setup).size,bytes=fs.statSync(pack).size;
  let start=-1,read=0,tail=Buffer.alloc(0);
  for await(const part of fs.createReadStream(setup,{highWaterMark:1024*1024})){
    const hay=Buffer.concat([tail,part]),where=hay.indexOf(marker);
    if(where>=0){start=read-tail.length+where;break;}
    tail=hay.subarray(-marker.length+1);read+=part.length;
  }
  if(start<=0||start+bytes>size)throw Error('安装包中未找到可定位的数据块。');
  const h=createHash('sha256');
  for await(const part of fs.createReadStream(setup,{start,end:start+bytes-1}))h.update(part);
  if(h.digest('hex')!==await shaFile(pack))throw Error('安装包改变了增量下载所需的数据范围。');
  return {format:1,size,sha256:await shaFile(setup),offset:start+marker.length,groups};
}
