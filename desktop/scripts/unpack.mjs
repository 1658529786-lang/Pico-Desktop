// Bundled by esbuild with the catalog hashes. Runs only inside an empty NSIS staging directory.
import fs from 'node:fs';
import {dirname,join,resolve,relative,basename} from 'node:path';
import {positions,parseGroup,indexDir,decodeBlock,addLocations} from '../main/file-pack.mjs';

function extract(src,target){
  const root=resolve(target);
  if(basename(root)!=='.pico-stage'||relative(fs.realpathSync(root),root)!==''||fs.readdirSync(root).length)throw Error('stage');
  const fd=fs.openSync(src,'r');
  try{
    const read=(at,len)=>{
      const data=Buffer.allocUnsafe(len);let done=0;
      while(done<len){
        const n=fs.readSync(fd,data,done,len-done,at+done);
        if(!n)throw Error('truncated');
        done+=n;
      }
      return data;
    };
    const seen=new Set(),files=[];
    fs.mkdirSync(join(root,indexDir));
    for(const g of positions(PICO_OFFLINE)){
      const bytes=read(g.start,g.index);
      const catalog=parseGroup(bytes,g,seen);
      fs.writeFileSync(join(root,indexDir,g.name+'.br'),bytes,{flag:'wx'});
      files.push(...catalog.files);
    }
    for(const dir of addLocations(files).values())fs.mkdirSync(join(root,dir));
    for(const file of files){
      const dest=join(root,file.path);
      const out=fs.openSync(dest,'wx');
      try{
        for(const chunk of file.chunks){
          const data=decodeBlock(chunk,read(chunk.start,chunk.length));
          fs.writeFileSync(out,data);
        }
      }finally{fs.closeSync(out);}
    }
  }finally{fs.closeSync(fd);}
}
try{
  extract(process.argv[2],process.argv[3]);
  console.log('OK');
}catch(e){
  console.error('Pico offline extraction failed',e.code||e.message);
  process.exitCode=1;
}
