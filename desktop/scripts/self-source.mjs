import {selfBrowserModule,selfConnector,connectorFile} from './self-browser.mjs';
// Build only from the signed, pinned program tree. No installed profiles or
// developer application folders are used as a source of new release files.
import {join} from 'node:path';
import {checkedSources} from './check-public.mjs';
import {baseline,readRegular,must,sha,names} from './fix-guard.mjs';
import {platforms,readCatalog,readArchive,download,renderOverlay} from './self-release.mjs';
import {version} from './paths.mjs';
import {newer} from '../main/release.mjs';
import {archivedVersions,notesFor,readNotes} from '../main/release-notes.mjs';
import {digest,blockSize} from '../main/file-pack.mjs';

export const WIN='win32-x64', MAC='darwin-arm64';
export const root=id=>id===WIN?'resources/app/':'Contents/Resources/app/';
export const baseVersion='1.1.13';
export const fileName=(v,id)=>'Pico-'+v+'-'+id+'.pico';
export const manifest='Pico-internal.json';
export const scripts=import.meta.dirname;
export const settings=JSON.parse(readRegular(join(scripts,'self-inputs.json')));
export const notes=notesFor(version);
export {version};
export const pinDocument=readRegular(join(scripts,'self-base-1.1.13.json'),8192);
export const base=readCatalog(pinDocument);
must(base.version===baseVersion&&baseVersion===baseline.selfBase&&newer(version,baseVersion),
  'Expected the signed self-v1 1.1.13 base and a newer target');
must(archivedVersions[0]===version&&readNotes(notes),'Add release notes for the target version');
must(newer(version,settings.previous)&&!newer(baseVersion,settings.previous),'Unexpected previous version');

export async function readPair(data,dir,source=false){
  const archives={};
  for(const id of platforms){
    const pin=data.platforms[id],name=fileName(data.version,id);
    const bytes=dir==='--github'?await download(name,pin.packed):readRegular(join(dir,name),pin.packed);
    archives[id]=readArchive(bytes,pin,source,true);
  }
  return archives;
}
export function block(archive,key,i){
  const row=archive.files.get(key),offset=row?.[4]?.[i];
  must(Number.isInteger(offset)&&offset>=0,'Required program block absent: '+key);
  const bytes=archive.payload.subarray(offset,offset+Math.min(blockSize,row[2]-i*blockSize));
  must(digest(bytes)===row[3][i],'Base block changed: '+key);
  return bytes;
}
export function whole(archive,key){
  const row=archive.files.get(key);
  must(row&&row[2]<=32*blockSize,'Missing or oversized release input: '+key);
  return Buffer.concat(row[3].map((_,i)=>block(archive,key,i)),row[2]);
}

// A change in public source must not silently disappear in an internal
// package. Identical shared modules can move together. Divergent modules
// require an explicit channel port. Never mirror arbitrary local folders.
function commonChanges(archives,project,identical){
  const changes=new Map();
  const known=settings.files,additional=new Set(settings.additional);
  const safe=n=>/^(main|shared|upstream(?:\/lib)?)\/[a-z][a-z0-9-]*\.(mjs|cjs)$/.test(n);
  for(const name of Object.keys(known))must(project.has('desktop/'+name),'Missing tracked program input: '+name);
  for(const path of additional)must(!known[path]&&safe(path)&&project.has('desktop/'+path),'Invalid additional source');
  for(const [path,body] of project){
    const name=path.slice('desktop/'.length);
    if(!/^(main|shared|upstream|ui|starter|assets)\//.test(name))continue;
    const old=known[name];
    if(sha(body)===old)continue;
    if(name==='main/release-notes.mjs')continue;
    const module=name.startsWith('main/')?name.slice(5):'';
    if(names.includes(module)){
      must(sha(body)===baseline.public[module],'Unreviewed fix: '+module);
      continue;
    }
    if(name==='main/desktop-web.mjs'||name==='main/web-login.mjs'){
      changes.set(name,selfBrowserModule(name,body,identical(name)));
      continue;
    }
    must(safe(name)&&platforms.every(id=>{
      const row=archives[id].files.get(root(id)+name);
      if(additional.has(name))return !row;
      return row&&row[3].length===1&&Buffer.from(row[3][0],'base64url').toString('hex')===old;
    }),'Port the channel-specific change before packing: '+name);
    changes.set(name,body);
  }
  return changes;
}

export function application(archives){
  const project=checkedSources(),pkg=JSON.parse(project.get('desktop/package.json'));
  const lock=JSON.parse(project.get('desktop/package-lock.json'));
  must(pkg.version===version&&version===lock.version&&lock.packages[''].version===version,
    'package.json and package-lock.json must agree');
  const changes=commonChanges(archives,project,identical);
  changes.set(connectorFile,selfConnector(identical(connectorFile)));
  for(const [name,body] of renderOverlay(archives))changes.set('main/'+name,body);
  function identical(name){
    const a=whole(archives[WIN],root(WIN)+name);
    must(a.equals(whole(archives[MAC],root(MAC)+name)),'Base channel mismatch: '+name);
    return a;
  }
  const meta=JSON.parse(identical('package.json'));
  must(meta.name==='pico-qa-desktop'&&meta.productName==='Pico'&&meta.main==='main/index.mjs'&&
    meta.picoUpdateChannel==='self-v1'&&meta.version===baseVersion,'Unexpected base application');
  changes.set('package.json',Buffer.from(JSON.stringify({...meta,version})));
  const history='main/release-notes.mjs',marker='const history=new Map([\n';
  const original=identical(history).toString();
  must(original.split(marker).length===2&&!original.includes("['"+version+"',"),'Unexpected release history');
  const entries=archivedVersions.filter(v=>newer(v,baseVersion)).map(v=>
    '  '+JSON.stringify([v,notesFor(v)])+',\n').join('');
  changes.set(history,Buffer.from(original.replace(marker,()=>marker+entries)));
  return changes;
}
export function appEdits(changes,id){
  const edits=new Map();
  for(const [name,bytes] of changes)edits.set(root(id)+name,bytes);
  return edits;
}
export function contentID(changes){
  return sha(JSON.stringify([...changes].map(([name,b])=>[name,sha(b)]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)));
}
