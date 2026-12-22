// Export the portable runtime exclusively from Pico's versioned release index.
// Never enumerate an installed directory or include user-supplied extensions.
import {readFileSync,lstatSync,writeSync,openSync,closeSync,realpathSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {brotliDecompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {parseGroup,digest} from '../main/file-pack.mjs';
import assert from 'node:assert/strict';

const [image,destination]=process.argv.slice(2);
if(!image||!destination)throw Error('Usage: node scripts/portable-mac.mjs IMAGE OUTPUT');
const root=realpathSync(image);
const file=openSync(resolve(destination),'wx',0o600),h=createHash('sha256');
let count=0;
function write(b){
  h.update(b);
  let off=0;
  while(off<b.length)off+=writeSync(file,b,off,b.length-off);
}
try{
  for(const name of ['core','frontend']){
    const packed=readFileSync(join(root,'.pico-index',name+'.br'));
    const doc=JSON.parse(brotliDecompressSync(packed));
    const group=parseGroup(packed,{name,index:packed.length,hash:digest(packed),start:0,
      length:packed.length+doc.blocks.reduce((n,b)=>n+Math.abs(b[2]),0)});
    for(const {path,size,chunks} of group.files){
      if(!/^rt\/(?:(?:frontend|maven|jars|node_modules)\/|pnpm\.tgz$)/.test(path))continue;
      if(/(?:\.(?:pdb|exe|dll|bat|ps1|cmd|so|key|sqlite|dylib|pfx)|\/\.package-lock\.json)$|\/(?:sharp-win32-[^/]+|wintun|\.bin|win32-x64|linux-x64|linux-arm64)\//i.test(path))continue;
      if(path.endsWith('.node')&&!path.includes('/prebuilds/darwin-arm64/'))continue;
      const local=join(root,path);
      assert(lstatSync(local).isFile()&&relative(local,realpathSync(local))==='',path);
      const raw=readFileSync(local);
      assert.equal(size,raw.length,path);
      let at=0;
      for(const c of chunks){assert.equal(digest(raw.subarray(at,at+c.size)),c.hash,path);at+=c.size;}
      assert.equal(at,size,path);
      const header=raw.subarray(0,4).toString('hex');
      if(header==='7f454c46'||(raw[0]===77&&raw[1]===90&&raw[2]===144))continue;
      const mode=raw.subarray(0,2).toString()==='#!'||path.endsWith('.node')?0o755:0o644;
      write(Buffer.from(JSON.stringify([path,mode,size])+'\n'));write(raw);count++;
    }
  }
}finally{closeSync(file);}
console.log(JSON.stringify({count,sha256:h.digest('hex')}));
