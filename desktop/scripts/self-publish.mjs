// Explicit Windows publishing only. Never create a release, move a tag,
// overwrite a versioned package or delete the previous catalog.
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {repository,repositoryId} from '../main/release.mjs';
import {must,readRegular,sha} from './fix-guard.mjs';
import {download,platforms,readArchive,readCatalog} from './self-release.mjs';
import {fileName,manifest,settings,version} from './self-source.mjs';
import {checkReuse,verifySigned} from './self-pair.mjs';

const tag='pico-internal',releaseID=494144873;
const api='repos/'+repository;
export const stagedName='Pico-internal-'+version+'-ready.json';
export const previousName='Pico-internal-'+settings.previous+'.json';
const pin=(b)=>({size:b.length,digest:'sha256:'+sha(b)});
function checked(asset,expected){
  must(asset?.state==='uploaded'&&asset.size===expected.size&&asset.digest===expected.digest,
    'Conflicting or incomplete GitHub asset. Nothing will be overwritten.');
  return asset;
}
export function snapshot(release){
  must(release?.tag_name===tag&&release.id===releaseID&&release.draft===false&&release.immutable===false&&
    Array.isArray(release.assets),'Unexpected or immutable self release');
  const items=new Map(),names=new Set();
  for(const asset of release.assets){
    const name=asset.name.toLowerCase();
    must(!names.has(name)&&Number.isSafeInteger(asset.id)&&asset.id>0,'Ambiguous release asset');
    items.set(asset.name,asset);names.add(name);
  }
  return items;
}
export function github(){
  // gh owns its sign-in. Do not export, log or read its token.
  function run(args,maxBuffer=4*1024**2){
    try{
      return execFileSync('gh',args,{windowsHide:true,maxBuffer,timeout:180000,
        stdio:['ignore','pipe','pipe'],env:{...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com',NO_COLOR:'1'}});
    }catch{throw Error('GitHub CLI request failed. Check gh access to Pico-Desktop and retry the same release.');}
  }
  const request=(route,...args)=>run(['api','--hostname','github.com',api+route,...args]);
  const json=(route,...args)=>JSON.parse(request(route,...args));
  return {
    checkMain(commit){
      const repo=json(''),head=json('/git/ref/heads/main');
      must(repo.id===repositoryId&&repo.full_name===repository&&repo.default_branch==='main'&&
        head.ref==='refs/heads/main'&&head.object?.type==='commit'&&head.object.sha===commit,
        'The build is not the current Pico-Desktop main commit');
    },
    list(){return snapshot(json('/releases/tags/'+tag));},
    read(asset,limit){
      must(asset&&asset.size<=limit,'Missing or oversized GitHub asset');
      const data=run(['api','--hostname','github.com',api+'/releases/assets/'+asset.id,
        '--header','Accept: application/octet-stream'],limit+8192);
      checked(asset,pin(data));return data;
    },
    upload(file){run(['release','upload',tag,file,'--repo','github.com/'+repository]);},
    rename(asset,name){
      must([manifest,previousName].includes(name),'Invalid catalog destination');
      request('/releases/assets/'+asset.id,'--method','PATCH','--raw-field','name='+name);
    }
  };
}
function ensureUploaded(client,dir,name,bytes){
  const match=pin(bytes),before=client.list().get(name);
  if(before)return checked(before,match);
  must(sha(readRegular(join(dir,name),bytes.length))===sha(bytes),'Release file changed on disk');
  try{client.upload(join(dir,name));}catch(error){
    // A timeout can occur after GitHub accepted the upload. Never replay it blindly.
    const current=client.list().get(name);
    if(!current)throw error;
  }
  return checked(client.list().get(name),match);
}
function renameChecked(client,asset,name){
  let error;
  try{client.rename(asset,name);}catch(e){error=e;}
  const current=client.list().get(name);
  if(current?.id!==asset.id)throw error||Error('GitHub did not confirm the catalog change');
  return checked(current,asset);
}

// Pointer switch only after both candidate assets are already retrievable.
// If interrupted between the two renames, the archived catalog remains valid.
export function switchCatalog(client,old,ready,check){
  const state=client.list();
  must(state.get(manifest)?.id===old.id&&state.get(stagedName)?.id===ready.id&&!state.has(previousName),
    'Concurrent release or conflicting catalog history');
  check();
  try{
    renameChecked(client,old,previousName);
    renameChecked(client,ready,manifest);
  }catch(error){
    const current=client.list();
    if(current.get(manifest)?.id===ready.id)return;
    if(!current.has(manifest)&&current.get(previousName)?.id===old.id)renameChecked(client,old,manifest);
    throw error;
  }
}
function validatePrevious(client,asset,pair){
  const previous=readCatalog(client.read(asset,8192));
  must(previous.version===settings.previous,'The active channel changed. Review the upgrade base first.');
  for(const id of platforms){
    const p=previous.platforms[id],file=fileName(previous.version,id);
    const bytes=client.read(client.list().get(file),p.packed);
    const old=readArchive(bytes,p,false,true);
    checkReuse(pair.targets[id],old);
    must(pair.pins[id].from.includes(previous.version)&&
      p.nodes.every(h=>pair.pins[id].nodes.includes(h)),'The previous runtime is no longer supported');
  }
}
export function publish(client,dir,pair,signed,commit,checkLocal){
  const check=()=>{checkLocal();client.checkMain(commit);};
  check();
  verifySigned(signed,pair,commit);
  const verifyPackages=()=>{
    const state=client.list();
    for(const id of platforms){
      const name=fileName(version,id),bytes=pair.packages[id];
      const asset=checked(state.get(name),pin(bytes));
      const saved=client.read(asset,bytes.length);
      must(saved.equals(bytes),'GitHub package readback failed');
      readArchive(saved,pair.pins[id]);
    }
  };
  const state=client.list();
  let old=state.get(manifest);
  if(!old){
    // Recover only this exact interrupted handover, never take another release's pointer.
    const archived=state.get(previousName);
    const ready=checked(state.get(stagedName),pin(signed));
    must(archived&&ready&&client.read(ready,8192).equals(signed),'Unrecognized missing release catalog');
    validatePrevious(client,archived,pair);
    check();old=renameChecked(client,archived,manifest);
  }
  if(client.read(old,8192).equals(signed)){
    verifyPackages();
    return 'already-published';
  }
  validatePrevious(client,old,pair);
  must(!client.list().has(previousName),'Previous catalog archive already exists');
  for(const id of platforms)ensureUploaded(client,dir,fileName(version,id),pair.packages[id]);
  verifyPackages();
  const ready=ensureUploaded(client,dir,stagedName,signed);
  must(client.read(ready,8192).equals(signed),'Staged catalog does not match');
  switchCatalog(client,old,ready,check);
  const current=client.list();
  must(current.get(previousName)?.id===old.id&&current.get(manifest)?.id===ready.id,
    'Cannot confirm the active catalog. Inspect the existing assets before retrying.');
  verifySigned(client.read(current.get(manifest),8192),pair,commit);
  return 'published';
}
export async function verifyPublic(pair,signed,commit){
  // The release API may be current before the anonymous client endpoint.
  for(const ms of [0,3000,10000,20000]){
    await wait(ms);
    try{
      const current=await download(manifest,8192);
      if(!current.equals(signed))continue;
      verifySigned(current,pair,commit);
      for(const id of platforms){
        const bytes=await download(fileName(version,id),pair.pins[id].packed);
        must(bytes.equals(pair.packages[id]),'Client package differs from the signed version');
        readArchive(bytes,pair.pins[id]);
      }
      return;
    }catch{/* retry only public reads */}
  }
  throw Error('GitHub accepted the release, but client readback is pending. Do not replace the assets.');
}
