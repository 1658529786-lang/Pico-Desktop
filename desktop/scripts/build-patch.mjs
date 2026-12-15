import {join} from 'node:path';
import fs from 'node:fs';
import {build} from 'esbuild';
import {app,desktop,dist,cache,version,hash,run,rt} from './paths.mjs';
import {checkDelta,parseGroup,positions} from '../main/file-pack.mjs';
import {installerName,shaFile,fullInstallerName} from '../main/release.mjs';

const dir=fs.mkdtempSync(join(cache,'win-patch-'));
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
const script=join(dir,'apply.cjs');
await build({entryPoints:[join(desktop,'scripts/apply-delta.mjs')],outfile:script,platform:'node',format:'cjs',target:'node22',bundle:true,
  minify:true,define:{PICO_TARGET:JSON.stringify({version,delta})}});
const source=fs.readFileSync(join(desktop,'scripts/PicoPatch.cs'),'utf8')
  .replaceAll('__VERSION__',version).replace('__SCRIPT_HASH__',hash(script))
  .replace('__NODEHASH__',hash(join(rt,'node/node.exe'))).replace('__KIB__',String(kib));
fs.writeFileSync(join(dir,'PicoPatch.cs'),'\ufeff'+source);
const compiler=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const file=installerName(version),out=join(dist,file);
run(compiler,['/nologo','/target:winexe','/platform:x64','/optimize+','/reference:System.Management.dll','/reference:System.Windows.Forms.dll',
  '/reference:System.Drawing.dll','/win32icon:'+join(app,'assets/icon.ico'),'/resource:'+script+',Pico.Apply','/out:'+out,join(dir,'PicoPatch.cs'),join(desktop,'scripts','PicoLocks.cs')],{stdio:'inherit'});
fs.writeFileSync(out+'.sha256',hash(out)+'  '+file+'\r\n');
console.log('增量更新程序',file,fs.statSync(out).size,hash(out));
