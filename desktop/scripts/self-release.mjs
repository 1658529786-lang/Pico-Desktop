// Audit signed internal updates as data. Never load code from a release,
// use a publisher credential, modify an existing installation or publish.
import {createPublicKey,verify} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {brotliDecompressSync} from 'node:zlib';
import {isVersion,newer,repository} from '../main/release.mjs';
import {baseline,checkOverlay,compareFixes,isMain,must,names,readRegular,sha} from './fix-guard.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const unit=1024*1024;
export const platforms=['win32-x64','darwin-arm64'];
const roots={'win32-x64':'resources/app/','darwin-arm64':'Contents/Resources/app/'};
const validHash=s=>typeof s==='string'&&/^[\da-f]{64}$/.test(s);
const positive=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const catalog='Pico-internal.json';
const key=createPublicKey({key:Buffer.from(baseline.verificationKeySpki,'base64'),format:'der',type:'spki'});
must(key.asymmetricKeyType==='ed25519','Invalid release verifier');
export function readCatalog(bytes){
  const {payload,signature}=JSON.parse(bytes);
  must(typeof payload==='string'&&Buffer.byteLength(payload)<6300&&typeof signature==='string'&&
    /^[a-zA-Z0-9+/]{86}==$/.test(signature)&&verify(null,Buffer.from('PICO-INTERNAL-PAIR-V1\n'+payload),
      key,Buffer.from(signature,'base64')),'Invalid internal release signature');
  const data=JSON.parse(payload);
  must(data.format===1&&data.channel==='pico-internal-v1'&&isVersion(data.version)&&
    Array.isArray(data.notes)&&data.notes.length<=12&&data.notes.every(s=>typeof s==='string'&&
    s.length<=300&&!/[\x00-\x1f]/.test(s)),'Invalid release identity or notes');
  for(const id of platforms){
    const pin=data.platforms?.[id];
    must(pin?.version===data.version&&pin.platform===id&&validHash(pin.archiveSHA256)&&
      Array.isArray(pin.from)&&positive(pin.from.length,100)&&pin.from.every(isVersion)&&
      Array.isArray(pin.nodes)&&positive(pin.nodes.length,9)&&pin.nodes.every(validHash)&&
      positive(pin.files,200000)&&Number.isInteger(pin.links)&&pin.links>=0&&pin.links<=4000&&positive(pin.total,8*1024*unit)&&
      positive(pin.packed,256*unit)&&positive(pin.payload,512*unit),'Invalid release pin for '+id);
  }
  return data;
}

// Compare the target hashes, not just the blocks downloaded in this delta.
// Reused blocks must have the same digest when the updater rebuilds the tree.
export function readArchive(bytes,pin,extract=false,includeTree=false){
  must(bytes.length===pin.packed&&sha(bytes)===pin.archiveSHA256,'Wrong package size or digest');
  const raw=brotliDecompressSync(bytes,{maxOutputLength:pin.payload+32*unit});
  const size=raw.readUInt32LE(4);
  must(raw.subarray(0,4).equals(Buffer.from('PCD1'))&&size<32*unit&&
    raw.length===8+size+pin.payload,'Invalid update envelope');
  const meta=JSON.parse(raw.subarray(8,8+size));
  must(meta.format===1&&meta.version===pin.version&&meta.platform===pin.platform&&
    JSON.stringify(meta.from)===JSON.stringify(pin.from)&&JSON.stringify(meta.nodes)===JSON.stringify(pin.nodes)&&
    Array.isArray(meta.files)&&meta.files.length===pin.files&&Array.isArray(meta.links)&&
    meta.links.length===pin.links,'Update contents do not match the signed catalog');
  const paths=new Set(),folders=new Set(),files=new Map(),hashes={},sources={};
  const payload=raw.subarray(8+size);
  function unique(path){
    must(typeof path==='string'&&path.length>0&&path.length<=1024&&!/[\x00-\x1f\\:*?"<>|]/.test(path)&&
      path.split('/').every(s=>s&&s.length<=255&&!/[. ]$/.test(s)&&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)),'Invalid update path');
    const lower=path.normalize('NFC').toLowerCase();
    must(!paths.has(lower),'Duplicate file in update');paths.add(lower);
    for(let i=lower.indexOf('/');i!==-1;i=lower.indexOf('/',i+1))folders.add(lower.slice(0,i));
  }
  let total=0;
  for(const row of meta.files){
    const [path,mode,length,digests,offsets]=row;
    unique(path);
    must([420,493].includes(mode)&&Number.isSafeInteger(length)&&length>=0&&length<1024*unit&&Array.isArray(digests)&&
      digests.length===Math.ceil(length/unit)&&(offsets===null||Array.isArray(offsets)&&offsets.length===digests.length),
      'Invalid update file metadata');
    for(const [i,d] of digests.entries()){
      const offset=offsets===null?-1:offsets[i],len=Math.min(unit,length-i*unit);
      must(typeof d==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(d)&&
        Number.isSafeInteger(offset)&&(offset===-1||(offset>=0&&offset+len<=pin.payload)),'Invalid update block');
      must(Buffer.from(d,'base64url').toString('base64url')===d,'Invalid update digest');
      if(offset>=0)must(sha(payload.subarray(offset,offset+len))===Buffer.from(d,'base64url').toString('hex'),
        'Invalid update payload digest');
    }
    total+=length;files.set(path,row);
  }
  for(const [path,dest] of meta.links){
    unique(path);
    must(meta.platform==='darwin-arm64'&&typeof dest==='string'&&dest.length<=1024&&
      !/[\x00-\x1f\\:*?"<>|]/.test(dest)&&dest.split('/').every(s=>s&&s.length<=255&&!/[. ]$/.test(s)),
      'Invalid update link');
  }
  for(const dir of folders)must(!paths.has(dir),'Invalid update directory');
  must(total===pin.total,'Wrong update file total');
  const root=roots[pin.platform];
  for(const name of names){
    const row=files.get(root+'main/'+name);
    if(!row)continue;
    const [,,length,digests,offsets]=row;
    must(length>0&&length<unit&&digests.length===1,'Unexpected protected module size');
    hashes[name]=Buffer.from(digests[0],'base64url').toString('hex');
    const offset=offsets?.[0]??-1;
    if(offset>=0){
      const start=8+size+offset,content=raw.subarray(start,start+length);
      must(sha(content)===hashes[name],'Protected module payload mismatch');
      if(extract)sources[name]=Buffer.from(content);
    }
  }
  return {hashes,sources,...(includeTree?{meta,payload,files}:{})};
}

export function evaluatePair(data,archives,from,commit){
  must(isVersion(from),'Invalid starting version');
  const reasons=[],reports=[];
  if(!newer(data.version,from))reasons.push('version is not newer than '+from);
  const source=data.source;
  const stamped=source?.repository===repository&&source.ref==='refs/heads/main'&&
    typeof source.commit==='string'&&/^[a-f0-9]{40}$/.test(source.commit);
  if(commit!==undefined&&(!stamped||source.commit!==commit))reasons.push('missing or mismatched signed main commit');
  for(const id of platforms){
    if(!data.platforms[id].from.includes(from))reasons.push(id+' cannot update from '+from);
    const result=compareFixes(archives[id].hashes,'self');
    if(!result.ok)reasons.push(id+' does not match the reviewed self-v1 fixes');
    reports.push({id,...result});
  }
  return {version:data.version,from,source:stamped?source.commit:null,sourceChecked:!!commit&&stamped&&source.commit===commit,
    ok:reasons.length===0,reasons,platforms:reports};
}

// Only the eight original modules already carried in full by the official
// two-platform 1.1.13 distribution are eligible for this one-time port.
// Patches are plain source lines. No release code is imported or evaluated.
export function renderOverlay(archives){
  const edits=JSON.parse(readRegular(join(here,'self-1.1.13.json')));
  const result=new Map();
  for(const id of platforms)
    must(compareFixes(archives[id].hashes,'self').original,'Expected the original 1.1.13 module set for '+id);
  for(const n of names){
    let data;
    if(baseline.base[n]===null){
      data=readRegular(join(here,'../main',n));
    }else{
      const original=archives[platforms[0]].sources[n];
      must(original&&sha(original)===baseline.base[n]&&platforms.every(p=>archives[p].sources[n]?.equals(original)),
        'Missing or differing platform source: '+n);
      const lines=original.toString('utf8').match(/[^\n]*\n|[^\n]+$/g);
      let end=lines.length;
      for(const op of edits[n].toReversed()){
        const at=op.at-1;
        must(Number.isInteger(at)&&at>=0&&Number.isInteger(op.delete)&&op.delete>=0&&
          at+op.delete<=end&&Array.isArray(op.insert)&&op.insert.every(s=>typeof s==='string'),
          'Invalid repair specification for '+n);
        lines.splice(at,op.delete,...op.insert);
        end=at;
      }
      data=Buffer.from(lines.join(''));
    }
    must(sha(data)===baseline.self[n],'Unreviewed port for '+n);
    result.set(n,data);
  }
  return result;
}

export function stageOverlay(data,archives,destination){
  must(data.version===baseline.selfBase&&data.version==='1.1.13','The port is only for 1.1.13');
  const files=renderOverlay(archives);
  const out=resolve(destination);
  must(!/\.app(?:[\\/]|$)/i.test(out)&&!['app','main','resources'].includes(basename(out).toLowerCase()),
    'Create a separate output directory outside an application');
  mkdirSync(out); // Do not merge with an existing tree.
  mkdirSync(join(out,'main'));
  for(const [name,content] of files)writeFileSync(join(out,'main',name),content,{flag:'wx'});
  checkOverlay(out);
}

const host='https://github.com/'+repository+'/releases/download/pico-internal/';
export async function download(name,limit){
  must(/^Pico-(?:internal\.json|\d+\.\d+\.\d+-(?:win32-x64|darwin-arm64)\.pico)$/.test(name),'Invalid release filename');
  let url=new URL(host+name);
  for(let i=0;i<=4;i++){
    must(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
      ['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname),
      'Unexpected release origin');
    const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(120000),
      headers:{'Cache-Control':'no-cache','Accept-Encoding':'identity'}});
    if([301,302,303,307,308].includes(r.status)){
      await r.body?.cancel();
      const next=r.headers.get('location');
      must(next,'Invalid release redirect');url=new URL(next,url);continue;
    }
    must(r.status===200&&r.body&&Number(r.headers.get('content-length')??0)<=limit,'Release unavailable or oversized');
    const chunks=[];
    let n=0;
    for await(const chunk of r.body){
      n+=chunk.length;must(n<=limit,'Release exceeds its size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks,n);
  }
  throw Error('Too many release redirects');
}
export async function loadPair(input,extract=false){
  const get=(file,limit)=>input==='--github'?download(file,limit):readRegular(join(resolve(input),file),limit);
  const data=readCatalog(await get(catalog,8192));
  const archives={};
  for(const id of platforms){
    const pin=data.platforms[id],name='Pico-'+data.version+'-'+id+'.pico';
    archives[id]=readArchive(await get(name,pin.packed),pin,extract);
  }
  return {data,archives};
}

async function cli(args){
  const [op,input,arg,commit]=args;
  must(input&&(op==='check'&&args.length<=4||op==='port'&&args.length===3&&arg),
    'Use check <folder|--github> [from-version] [expected-main-sha] or port <folder|--github> <new-directory>');
  if(commit!==undefined)must(/^[a-f0-9]{40}$/.test(commit),'Specify the complete approved main commit');
  const {data,archives}=await loadPair(input,op==='port');
  if(op==='port'){
    stageOverlay(data,archives,arg);
    console.log('Verified ten modules for the self-v1 build workspace. No package was installed or published.');
    return;
  }
  const result=evaluatePair(data,archives,arg??baseline.selfBase,commit);
  console.log(JSON.stringify(result,null,2));
  if(!result.ok)process.exitCode=1;
  else if(!result.sourceChecked)console.error('Module match only. No source commit was verified.');
}
if(isMain(import.meta)){
  cli(process.argv.slice(2)).catch(error=>{
    // Avoid printing a download redirect URL or any contents of malformed inputs.
    const safe=/^(?:Use |Specify |The port |Expected the original |Missing or differing |Unreviewed port |Invalid (?:internal |update |release |starting |repair )|Wrong (?:update|package) |Protected module |Create a separate )/.test(error.message);
    console.error(safe?error.message:'Update proof unavailable. Check the signed catalog, both packages and the output directory.');
    process.exitCode=2;
  });
}
