import {join} from 'node:path';
import fs from 'node:fs';
import {build} from 'esbuild';
import {app,desktop,cache,version,hash,run,rt} from './paths.mjs';

// Full and delta updates use exactly the same process gate and rollback code.
export async function compileUpdate({out,delta,groups,kib=0}){
  const full=!!groups,dir=fs.mkdtempSync(join(cache,full?'full-gate-':'win-patch-'));
  const script=join(dir,'apply.cjs');
  await build({entryPoints:[join(desktop,full?'scripts/repair-full.mjs':'scripts/apply-delta.mjs')],outfile:script,platform:'node',format:'cjs',target:'node22',bundle:true,
    minify:true,define:{PICO_TARGET:JSON.stringify({version,delta,groups})}});
  const source=fs.readFileSync(join(desktop,'scripts/PicoPatch.cs'),'utf8')
    .replaceAll('__VERSION__',version).replace('__SCRIPT_HASH__',hash(script))
    .replace('__NODEHASH__',hash(join(rt,'node/node.exe'))).replace('__KIB__',String(kib));
  fs.writeFileSync(join(dir,'PicoPatch.cs'),'\ufeff'+source);
  const compiler=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const output=out||join(dir,'PicoRepair.exe');
  run(compiler,['/nologo',...(full?['/define:FULL','/target:exe']:['/target:winexe']),'/platform:x64','/optimize+','/reference:System.Management.dll','/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll','/win32icon:'+join(app,'assets/icon.ico'),'/resource:'+script+',Pico.Apply','/out:'+output,join(dir,'PicoPatch.cs'),join(desktop,'scripts','PicoLocks.cs')],{stdio:'inherit'});
  return output;
}
