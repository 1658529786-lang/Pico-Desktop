// Offline unit tests. The optional integration argument is a directory
// containing both official 1.1.13 packages, or --github for public reads.
// No test signs a production message, contacts a publisher or installs Pico.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {checkedSources} from './check-public.mjs';
import {brotliDecompressSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {sha,readRegular} from './fix-guard.mjs';
import {platforms,readArchive,readCatalog} from './self-release.mjs';
import {base,baseVersion,settings,pinDocument,notes,manifest,version,WIN,MAC,block,whole,readPair,application,root,scripts} from './self-source.mjs';
import {sealDelta,restoreSeal,macEdits,checkMacInputs} from './self-mac.mjs';
import {bundles,templateVersion} from './self-mac-adhoc.mjs';
import {versionResource} from './self-windows.mjs';
import {buildPair,payloadFor,messageFor,checkReuse,verifySigned} from './self-pair.mjs';
import {snapshot,switchCatalog,previousName,stagedName} from './self-publish.mjs';
import {writePair} from './self-build.mjs';

const commit=settings.origin;
test('signed base and reviewed Mac record are separate from the public installer',()=>{
  const descriptor=JSON.parse(readRegular(join(scripts,'self-mac-seal.json')));
  assert.equal(descriptor.version,templateVersion);
  assert.equal(descriptor.platform,MAC);
  assert.equal(bundles.length,5);
  assert.equal(Object.keys(descriptor.signed).length,10);
  for(const [prefix,name] of bundles){
    assert.ok(descriptor.signed[prefix+'Contents/MacOS/'+name]);
    assert.ok(descriptor.signed[prefix+'Contents/_CodeSignature/CodeResources']);
  }
  assert.equal(descriptor.base,base.platforms[MAC].archiveSHA256);
  assert.equal(sha(readRegular(join(scripts,'self-mac-seal.json'))),settings.macSealSHA256);
  assert.equal(readCatalog(pinDocument).version,baseVersion);
  assert.notEqual(version,baseVersion);
  const b=JSON.parse(pinDocument);
  b.payload=b.payload.replaceAll(baseVersion,version);
  assert.throws(()=>readCatalog(JSON.stringify(b)),/signature/);
  assert.equal(notes.length>0,true);
});
test('the new catalog uses the client domain and binds an exact main commit',()=>{
  const body=payloadFor(base.platforms,commit);
  assert.equal(messageFor(body).toString(),'PICO-INTERNAL-PAIR-V1\n'+body);
  assert.equal(JSON.parse(body).source.ref,'refs/heads/main');
  assert.equal(JSON.parse(body).source.commit,commit);
  assert.throws(()=>payloadFor(base.platforms,'main'));
  assert.throws(()=>verifySigned(pinDocument,{pins:base.platforms},commit),/signed release/);
});
test('portable Mac records bind both original and signed output bytes',()=>{
  const old=Buffer.alloc(96000,40),updated=Buffer.concat([old,Buffer.of(47)]);
  updated[51111]=8;
  const diff=sealDelta(old,updated);
  assert.deepEqual(restoreSeal(old,diff),updated);
  assert.throws(()=>restoreSeal(updated,diff));
  assert.throws(()=>restoreSeal(old,{...diff,after:sha(old)}));
  assert.throws(()=>restoreSeal(old,{...diff,length:34*1024**2}));
});
test('portable signing accepts only the reviewed app inputs and the self-v1 version',()=>{
  for(const file of ['../Info.plist','main/unknown.mjs','main/name&x.mjs','shared/update-key.json',
    'Contents/MacOS/Pico','main/a/../agents.mjs','ui/index.html','assets/mark.svg']){
    assert.throws(()=>checkMacInputs(new Map([[file,Buffer.from('test')]])),/Unreviewed Mac resource/);
  }
  for(const meta of [{version:baseVersion,picoUpdateChannel:'self-v1'},{version,picoUpdateChannel:'public'}]){
    const inputs=new Map([['package.json',Buffer.from(JSON.stringify({productName:'Pico',...meta}))],
      ['main/release-notes.mjs',Buffer.from('test')]]);
    assert.throws(()=>checkMacInputs(inputs),/metadata/);
  }
});
test('missing reviewed fixes and an incorrect base stop before generating Mac seals',()=>{
  const inputs=new Map([['package.json',Buffer.from(JSON.stringify({productName:'Pico',version,picoUpdateChannel:'self-v1'}))],
    ['main/release-notes.mjs',Buffer.from('test')]]);
  assert.throws(()=>checkMacInputs(inputs),/Unreviewed Mac fix/);
  assert.throws(()=>macEdits({meta:{platform:WIN,version:baseVersion}},inputs),/Wrong Mac release base/);
});
test('unknown Windows version resources are never stamped',()=>{
  assert.throws(()=>versionResource(Buffer.alloc(512),baseVersion,version));
  assert.throws(()=>versionResource(Buffer.alloc(512),'1.2.3','1.2.33'));
});
test('base reuse checks both block hash and length, including the final short block',()=>{
  const next={meta:{files:[['example',420,2,['hash'],null]]}};
  const before={files:new Map([['example',['example',420,2,['hash']]]])};
  checkReuse(next,before);
  before.files.get('example')[2]=1;assert.throws(()=>checkReuse(next,before));
  before.files.get('example')[2]=2;before.files.get('example')[3][0]='changed';assert.throws(()=>checkReuse(next,before));
  before.files.clear();assert.throws(()=>checkReuse(next,before));
});
const asset=(id,name)=>({name,id,size:128,digest:'sha256:'+String(id).repeat(64),state:'uploaded'});
function release(){
  return {id:494144873,tag_name:'pico-internal',draft:false,immutable:false,
    assets:[asset(1,manifest),asset(2,stagedName)]};
}
test('wrong, draft, ambiguous or immutable GitHub releases cannot be used',()=>{
  assert.equal(snapshot(release()).size,2);
  for(const change of [{tag_name:'latest'},{id:12},{draft:true},{immutable:true},
    {assets:[asset(1,manifest),asset(2,manifest.toUpperCase())]}]){
    assert.throws(()=>snapshot({...release(),...change}));
  }
});
function transport(failure){
  const model=release(),calls=[];
  const client={
    list(){return snapshot(model);},
    rename(a,name){
      calls.push(name);
      if(failure==='rejected'&&name===manifest&&a.id===2)throw Error('rejected');
      const old=model.assets.find(v=>v.id===a.id);assert.ok(old);
      assert.equal(model.assets.some(v=>v.name===name),false);
      old.name=name;
      if(failure==='accepted-timeout'&&name===manifest)throw Error('timeout');
    }
  };
  return {model,client,calls,run:(check=()=>{})=>switchCatalog(client,model.assets[0],model.assets[1],check)};
}
test('publisher preserves the previous signed catalog and activates the new one last',()=>{
  const t=transport();t.run();assert.deepEqual(t.calls,[previousName,manifest]);
  assert.equal(t.client.list().get(manifest).id,2);
  assert.equal(t.client.list().get(previousName).id,1);
});
test('an upload failure between catalog renames restores the original',()=>{
  const t=transport('rejected');assert.throws(()=>t.run(),/rejected/);
  assert.equal(t.client.list().get(manifest).id,1);
  assert.equal(t.client.list().get(stagedName).id,2);
});
test('timeout after a successful rename never replays the write',()=>{
  const t=transport('accepted-timeout');t.run();
  assert.equal(t.client.list().get(manifest).id,2);
  assert.deepEqual(t.calls,[previousName,manifest]);
});
test('a concurrent release, conflicting history or main change blocks the switch',()=>{
  const t=transport();t.model.assets.push(asset(3,previousName));
  assert.throws(()=>t.run());assert.deepEqual(t.calls,[]);
  const u=transport();assert.throws(()=>u.run(()=>{throw Error('main changed');}));
  assert.deepEqual(u.calls,[]);
  assert.throws(()=>switchCatalog(u.client,asset(4,manifest),u.model.assets[1],()=>{}));
  assert.deepEqual(u.calls,[]);
});
test('unrecognized commands cannot enter signing or publication',()=>{
  for(const command of [['upload'],['build','--signed','orphan'],['publish'],['release','--invalid']]){
    const r=spawnSync(process.execPath,[join(scripts,'self-build.mjs'),...command],{encoding:'utf8',timeout:15000});
    assert.equal(r.status,1);
  }
});

const input=process.argv[2];
test('official base to target, both platforms, no signer or installation',{skip:!input},async t=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'Pico-build-test-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const pair=await buildPair(input),old=await readPair(base,input,true);
  const out=writePair(pair,join(dir,'build'));
  assert.equal(existsSync(join(out,manifest)),false);
  assert.throws(()=>writePair(pair,out));
  for(const id of platforms){
    const pin=pair.pins[id],target=pair.targets[id];
    assert.equal(pin.version,version);assert.equal(pin.from.includes(baseVersion),true);
    assert.ok(base.platforms[id].from.every(v=>pin.from.includes(v)));
    checkReuse(target,old[id]);
    const meta=JSON.parse(whole(target,root(id)+'package.json'));
    assert.equal(meta.version,version);assert.equal(meta.picoUpdateChannel,'self-v1');
    assert.ok(whole(target,root(id)+'main/release-notes.mjs').toString().includes(notes[0]));
    const file=readFileSync(join(out,'Pico-'+version+'-'+id+'.pico'));
    assert.equal(sha(file),pin.archiveSHA256);
    file[0]^=1;assert.throws(()=>readArchive(file,pin));
  }
  const changes=application(old);changes.set('main/unknown.mjs',Buffer.from('new source'));
  assert.throws(()=>macEdits(old[MAC],changes),/Unreviewed Mac resource/);
  const win=pair.targets[WIN],mac=pair.targets[MAC];
  assert.match(whole(win,'.pico.ini').toString(),new RegExp('version='+version.replaceAll('.','\\.')));
  const row=win.files.get('Pico.exe'),before=old[WIN].files.get('Pico.exe');
  const changed=row[3].flatMap((d,i)=>d!==before[3][i]?[i]:[]);
  assert.equal(changed.length,1);
  assert.ok(block(win,'Pico.exe',changed[0]).includes(Buffer.from(version+'\0','utf16le')));
  for(const name of ['engine','desktop']){
    const data=JSON.parse(brotliDecompressSync(whole(win,'.pico-index/'+name+'.br')));
    for(const [k,size,refs] of data.files){
      const target=win.files.get(k);
      assert.equal(size,target[2]);assert.deepEqual(refs.map(i=>data.blocks[i][0]),target[3]);
    }
  }
  assert.equal(whole(mac,'Contents/Info.plist').toString().split('<string>'+version+'</string>').length,3);
  assert.equal(mac.meta.links.length,old[MAC].meta.links.length);
  assert.throws(()=>verifySigned(pinDocument,pair,commit));
});

// Exercise the next release with an untouched native template, a changed
// shared module and a new one. Import only the reviewed temporary export.
test('Windows build path reseals a new version without Mac tools or a new record',{skip:!input},async t=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'Pico-next-test-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const [major,minor,patch]=version.split('.').map(Number);
  const next=patch<99?[major,minor,patch+1].join('.'):[major,minor+1,10].join('.');
  const source=checkedSources(),extra='main/pico-next-fixture.mjs',body=Buffer.from("export const example=42;\n");
  const change=(name,edit)=>{
    const key='desktop/'+name,value=JSON.parse(source.get(key));
    edit(value);source.set(key,Buffer.from(JSON.stringify(value)));
  };
  change('package.json',p=>{p.version=next;});
  change('package-lock.json',p=>{p.version=p.packages[''].version=next;});
  change('scripts/self-inputs.json',s=>{s.previous=version;s.additional.push(extra);});
  const history='desktop/main/release-notes.mjs';
  source.set(history,Buffer.from(source.get(history).toString().replace('const history=new Map([',
    'const history=new Map([\n  ['+JSON.stringify(next)+',["Portable build test"]],')));
  source.set('desktop/'+extra,body);
  const shared='desktop/main/agents.mjs';
  source.set(shared,Buffer.concat([source.get(shared),Buffer.from('\n// portable test\n')]));
  for(const [name,data] of source){
    const file=join(dir,name);mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,data,{flag:'wx'});
  }
  const template=join(dir,'desktop/scripts/self-mac-seal.json');
  const module=await import(pathToFileURL(join(dir,'desktop/scripts/self-pair.mjs')));
  const target=await module.buildPair(input==='--github'?input:resolve(input));
  assert.equal(sha(readRegular(template)),settings.macSealSHA256);
  for(const id of platforms){
    assert.equal(target.pins[id].version,next);
    assert.ok(target.pins[id].from.includes(version));
    assert.deepEqual(whole(target.targets[id],root(id)+extra),body);
    assert.deepEqual(whole(target.targets[id],root(id)+'main/agents.mjs'),source.get(shared));
  }
  const mac=target.targets[MAC],xml=whole(mac,'Contents/_CodeSignature/CodeResources').toString();
  for(const [file,bytes] of [[extra,body],['main/agents.mjs',source.get(shared)]]){
    assert.equal(xml.split('<key>Resources/app/'+file+'</key>').length,3);
    for(const algo of ['sha1','sha256'])assert.ok(xml.includes(createHash(algo).update(bytes).digest('base64')));
  }
  // Read the two slots independently, including the child cdhash bindings.
  for(const [prefix,name] of bundles){
    const binary=whole(mac,prefix+'Contents/MacOS/'+name);
    const offset=binary.readUInt32LE(24+binary.readUInt32LE(20));
    const at=offset+binary.readUInt32BE(offset+16);
    const cd=binary.subarray(at,at+binary.readUInt32BE(at+4)),start=cd.readUInt32BE(16);
    if(prefix)assert.ok(xml.includes('cdhash H"'+sha(cd).slice(0,40)+'"'));
    for(const [n,file] of [[1,'Info.plist'],[3,'_CodeSignature/CodeResources']]){
      const data=whole(mac,prefix+'Contents/'+file);
      if(n===1)assert.equal(data.toString().split('<string>'+next+'</string>').length,3);
      assert.equal(cd.subarray(start-32*n,start-32*(n-1)).toString('hex'),sha(data));
    }
  }
});
