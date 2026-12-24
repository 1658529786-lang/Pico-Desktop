// Keep the channel-specific implementations separate. A silent fallback
// from the Playwright build to the public browser adapter is not safe.
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
export const baseline=JSON.parse(readFileSync(join(here,'fix-baselines.json'),'utf8'));
export const names=[
  'browser-lookup.mjs','codex-chats.mjs','codex-client.mjs','codex-visible.mjs',
  'compatibility.mjs','desktop-link.mjs','knowledge-status.mjs','lead-continuation.mjs',
  'qa-run.mjs','tab-recovery.mjs'
];
export const sha=data=>createHash('sha256').update(data).digest('hex');
export function must(ok,message){
  if(!ok)throw Error(message);
}
for(const id of ['public','self','base']){
  const keys=Object.keys(baseline[id]);
  must(keys.length===names.length&&names.every(n=>keys.includes(n)&&
    (/^[0-9a-f]{64}$/.test(baseline[id][n])||
     (id==='base'&&['lead-continuation.mjs','tab-recovery.mjs'].includes(n)&&baseline[id][n]===null))),
    'Invalid repair profile: '+id);
}

export function readRegular(path,max=2_000_000){
  const stat=lstatSync(path);
  must(stat.isFile()&&stat.size<=max&&relative(resolve(path),realpathSync.native(path))==='',
    'Expected a regular, local release input');
  const bytes=readFileSync(path);
  must(bytes.length===stat.size,'Release input changed during verification');
  return bytes;
}
export function compareFixes(hashes,profile){
  must(['public','self'].includes(profile),'Unknown repair profile');
  const missing=names.filter(n=>!hashes[n]);
  const changed=names.filter(n=>hashes[n]&&hashes[n]!==baseline[profile][n]);
  const original=names.every(n=>(hashes[n]??null)===baseline.base[n]);
  return {ok:!missing.length&&!changed.length,original,missing,changed};
}
export function checkFixes(directory,profile){
  const hashes={};
  for(const name of names){
    const file=join(directory,name);
    if(lstatSync(file,{throwIfNoEntry:false}))hashes[name]=sha(readRegular(file));
  }
  const {ok,missing,changed}=compareFixes(hashes,profile);
  must(ok,'Pico #1–5: '+profile+' modules require review and regression tests. Missing: '+
    (missing.join(', ')||'-')+'. Changed: '+(changed.join(', ')||'-'));
}
export function checkImage(directory,profile){
  const pkg=JSON.parse(readRegular(join(directory,'package.json'),65536));
  must(pkg.name==='pico-qa-desktop'&&pkg.main==='main/index.mjs'&&pkg.productName==='Pico'&&
    (profile==='self'?pkg.picoUpdateChannel==='self-v1':!pkg.picoUpdateChannel),
    'Unexpected Pico application or channel');
  checkFixes(join(directory,'main'),profile);
}
export function checkOverlay(directory){
  const folder=join(directory,'main');
  const entries=readdirSync(folder);
  must(entries.length===names.length&&names.every(n=>entries.includes(n)),'Unexpected source overlay contents');
  checkFixes(folder,'self');
}
// Node 24.0 and 24.1 lack import.meta.main. Resolve aliases and Windows drive
// letter casing before comparing the script path on those runtimes.
export function isMain(meta){
  return meta.main??!!(process.argv[1]&&lstatSync(process.argv[1],{throwIfNoEntry:false})&&
    relative(realpathSync.native(process.argv[1]),fileURLToPath(meta.url))==='');
}
if(isMain(import.meta)){
  const [profile,app]=process.argv.slice(2);
  must(process.argv.length===4&&app&&['public','self','self-overlay'].includes(profile),
    'Use public|self <resources/app> or self-overlay <port-output-directory>');
  if(profile==='self-overlay')checkOverlay(resolve(app));
  else checkImage(resolve(app),profile);
  console.log('Pico #1–5: verified all ten '+profile+' modules');
}
