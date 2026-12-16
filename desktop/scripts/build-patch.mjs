import {join} from 'node:path';
import fs from 'node:fs';
import {compileUpdate} from './compile-update.mjs';
import {dist,cache,version,hash} from './paths.mjs';
import {checkDelta,parseGroup,positions} from '../main/file-pack.mjs';
import {installerName,shaFile,fullInstallerName} from '../main/release.mjs';

const delta=checkDelta(JSON.parse(fs.readFileSync(join(cache,'Pico-'+version+'-delta.json'),'utf8')));
const setup=join(dist,fullInstallerName(version));
if(delta.sha256!==await shaFile(setup)||fs.statSync(setup).size!==delta.size)throw Error('完整包与增量记录不匹配。');
const fd=fs.openSync(setup,'r');
let kib=0;
try{
  for(const g of positions(delta)){
    const bytes=Buffer.alloc(g.index);
    if(fs.readSync(fd,bytes,0,bytes.length,g.start)!==bytes.length)throw Error('索引缺失。');
    for(const f of parseGroup(bytes,g).files)kib+=4*Math.ceil(f.size/4096);
  }
}finally{fs.closeSync(fd);}
const file=installerName(version),out=join(dist,file);
await compileUpdate({out,delta,kib});
fs.writeFileSync(out+'.sha256',hash(out)+'  '+file+'\r\n');
console.log('增量更新程序',file,fs.statSync(out).size,hash(out));
