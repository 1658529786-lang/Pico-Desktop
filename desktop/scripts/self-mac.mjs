import {connectorFile,isReviewedConnector} from './self-browser.mjs';
// Portable builds take only the reviewed Pico self-v1 template and source.
// The optional Mac comparison uses Apple's codesign on disposable copies.
import {execFileSync,spawnSync} from 'node:child_process';
import {lstatSync,mkdirSync,mkdtempSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,relative,sep} from 'node:path';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {blockSize,digest} from '../main/file-pack.mjs';
import {baseline,isMain,must,names,readRegular,sha} from './fix-guard.mjs';
import {MAC,appEdits,application,base,baseVersion,block,contentID,readPair,
  root as appRoot,scripts,settings,version,whole} from './self-source.mjs';
import {bundles,sealMac,templateVersion} from './self-mac-adhoc.mjs';

const sealedFiles=bundles.flatMap(([root,name])=>[root+'Contents/MacOS/'+name,root+'Contents/_CodeSignature/CodeResources']);
const slice=24576;
const dict=(old,i)=>old.subarray(Math.max(0,i-4096),i+slice+4096);
export function sealDelta(old,target){
  const chunks=[];
  for(let i=0;i<target.length;i+=slice){
    const part=target.subarray(i,i+slice);
    chunks.push(old.subarray(i,i+part.length).equals(part)?null:
      deflateRawSync(part,{dictionary:dict(old,i),level:9}).toString('base64'));
  }
  return {before:sha(old),after:sha(target),length:target.length,chunks};
}
export function restoreSeal(old,delta){
  must(delta?.before===sha(old)&&Number.isSafeInteger(delta.length)&&delta.length>0&&
    delta.length<=32*blockSize&&delta.chunks?.length===Math.ceil(delta.length/slice),'Invalid macOS signing input');
  const parts=delta.chunks.map((s,n)=>{
    const i=n*slice,len=Math.min(delta.length-i,slice);
    const part=s===null?old.subarray(i,i+len):
      inflateRawSync(Buffer.from(s,'base64'),{dictionary:dict(old,i),maxOutputLength:len});
    must(part.length===len,'Truncated macOS signing record');return part;
  });
  const bytes=Buffer.concat(parts);
  must(sha(bytes)===delta.after,'Incorrect macOS signing record');
  return bytes;
}
function macInputs(archive,changes,target=version){
  const result=appEdits(changes,MAC);
  for(const [root] of bundles){
    const key=root+'Contents/Info.plist',xml=whole(archive,key).toString();
    const old='<string>'+baseVersion+'</string>';
    must(xml.split(old).length===3&&['CFBundleVersion','CFBundleShortVersionString'].every(name=>
      xml.replace(/\s/g,'').includes('<key>'+name+'</key>'+old)),'Unexpected app version in Info.plist');
    result.set(key,Buffer.from(xml.replaceAll(old,'<string>'+target+'</string>')));
  }
  return result;
}
function reviewedRecord(){
  const bytes=readRegular(join(scripts,'self-mac-seal.json'));
  must(sha(bytes)===settings.macSealSHA256,'Mac signing record has not been reviewed');
  return JSON.parse(bytes);
}
function restoreTemplate(archive,record){
  must(record.format===1&&record.version===templateVersion&&record.platform===MAC&&
    record.base===base.platforms[MAC].archiveSHA256&&Object.keys(record.signed).length===sealedFiles.length,
    'Unexpected Mac signing template');
  return new Map(sealedFiles.map(k=>[k,restoreSeal(whole(archive,k),record.signed[k])]));
}

export function checkMacInputs(changes){
  const allowed=new Set([...Object.keys(settings.files),...settings.additional,'package.json']);
  for(const [file,data] of changes){
    if(file===connectorFile&&isReviewedConnector(data))continue;
    must(allowed.has(file)&&Buffer.isBuffer(data)&&(file==='package.json'||
      /^(?:main|shared|upstream(?:\/lib)?)\/[a-z][a-z0-9-]*\.(?:mjs|cjs)$/.test(file)),
      'Unreviewed Mac resource: '+file);
  }
  const pkg=JSON.parse(changes.get('package.json')||'{}');
  must(pkg.version===version&&pkg.productName==='Pico'&&pkg.picoUpdateChannel==='self-v1'&&
    changes.has('main/release-notes.mjs'),'Missing or mismatched Mac release metadata');
  for(const name of names){
    const bytes=changes.get('main/'+name);
    must(bytes&&sha(bytes)===baseline.self[name],'Unreviewed Mac fix: '+name);
  }
}

export function macEdits(archive,changes){
  must(archive.meta.platform===MAC&&archive.meta.version===baseVersion,'Wrong Mac release base');
  checkMacInputs(changes);
  const prefix=appRoot(MAC),expected=new Set(changes.keys());
  for(const key of archive.files.keys())if(key.startsWith(prefix))expected.add(key.slice(prefix.length));
  const record=reviewedRecord(),template=restoreTemplate(archive,record);
  const referenceInfo=macInputs(archive,new Map(),templateVersion),edits=macInputs(archive,changes);
  const referenceBuild=contentID(edits)===record.inputs;
  sealMac(template,referenceInfo,edits,changes,expected);
  if(referenceBuild)for(const [k,b] of template)
    must(edits.get(k).equals(b),'Portable signature differs from the native reference: '+k);
  return edits;
}

function codesign(app,...args){
  return execFileSync('/usr/bin/codesign',[...args,app],{
    timeout:300000,stdio:['ignore','pipe','pipe'],env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}});
}
export function verifyApp(app){
  const {status,stderr}=spawnSync('/usr/bin/codesign',['--display','--verbose=4',app],
    {encoding:'utf8',timeout:30000,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}});
  must(status===0&&/^Identifier=io\.pico\.qa\.desktop\s*$/m.test(stderr)&&
    (/^Signature=adhoc\s*$/m.test(stderr)||/flags=[^\n]*\badhoc\b/.test(stderr)),
    'Only the ad-hoc Mac self-v1 channel is supported');
  codesign(app,'--verify','--strict','--deep','-R','=identifier "io.pico.qa.desktop"');
  const info=JSON.parse(readRegular(join(app,'Contents/Resources/app/package.json'),65536));
  must(info.productName==='Pico'&&info.picoUpdateChannel==='self-v1','Unexpected Mac application');
  return info.version;
}

// Reuse only authenticated blocks, never follow symlinks or copy extra
// material from the Mac installation. All writes are in the private temp tree.
function stage(archive,source,target,edits){
  must([baseVersion,settings.previous,version].includes(verifyApp(source)),'Use a matching self-v1 Mac base');
  const pending=new Map(edits);
  const put=(name,bytes,mode)=>{
    const dst=join(target,name);
    mkdirSync(dirname(dst),{recursive:true,mode:0o755});
    writeFileSync(dst,bytes,{flag:'wx',mode});
  };
  for(const [key,mode,len,ids,offsets] of archive.meta.files){
    if(pending.has(key)){
      put(key,pending.get(key),mode);pending.delete(key);continue;
    }
    let old;
    const parts=ids.map((d,i)=>{
      if((offsets?.[i]??-1)>=0)return block(archive,key,i);
      old??=readRegular(join(source,key),1024*blockSize);
      const b=old.subarray(i*blockSize,i*blockSize+Math.min(blockSize,len-i*blockSize));
      must(digest(b)===d,'Mac base block differs: '+key);
      return b;
    });
    put(key,Buffer.concat(parts,len),mode);
  }
  for(const [key,b] of pending)put(key,b,0o644);
  for(const [key,dest] of archive.meta.links){
    const file=join(target,key);mkdirSync(dirname(file),{recursive:true});symlinkSync(dest,file);
  }
  for(const [key] of archive.meta.links){
    const rel=relative(target,realpathSync(join(target,key)));
    must(rel&&!rel.startsWith('..'+sep)&&rel!=='..','Invalid app link');
  }
}
export function createRecord(archive,changes,source){
  must(process.platform==='darwin'&&process.arch==='arm64','Optional native comparison needs an Apple silicon Mac');
  const portable=macEdits(archive,changes);
  const temp=mkdtempSync(join(realpathSync(tmpdir()),'Pico-self-seal-'));
  const app=join(temp,'Pico.app'),edits=macInputs(archive,changes);
  try{
    stage(archive,realpathSync(source),app,edits);
    for(const [root] of bundles)codesign(join(app,root),'--force','--sign','-','--timestamp=none',
      '--preserve-metadata=identifier,entitlements,requirements,flags,runtime');
    must(verifyApp(app)===version,'Signed Mac version mismatch');
    const signed={};
    for(const k of sealedFiles)signed[k]=sealDelta(whole(archive,k),readRegular(join(app,k),32*blockSize));
    const record={format:1,platform:MAC,version,base:base.platforms[MAC].archiveSHA256,inputs:contentID(edits),signed};
    for(const [name,b] of portable)must(readRegular(join(app,name),32*blockSize).equals(b),
      'Portable and native Mac signatures differ: '+name);
    // Rebuild independently using just what the Windows build would ship.
    const rebuilt=join(temp,'Rebuilt','Pico.app');
    stage(archive,realpathSync(source),rebuilt,portable);
    must(verifyApp(rebuilt)===version,'Portable Mac signature mismatch');
    return record;
  }finally{rmSync(temp,{recursive:true,force:true});}
}
if(isMain(import.meta)){
  const [app,out,dir='--github']=process.argv.slice(2);
  must(app&&out&&process.argv.length<=5&&!lstatSync(resolve(out),{throwIfNoEntry:false}),
    'Use self-mac.mjs <Pico.app> <comparison.json> [base-package-directory]');
  const archives=await readPair(base,dir,true);
  const record=createRecord(archives[MAC],application(archives),app);
  writeFileSync(resolve(out),JSON.stringify(record)+'\n',{flag:'wx'});
  console.log('Verified '+version+' against Apple codesign and the rebuilt app. Keep the fixed template unchanged.');
}
