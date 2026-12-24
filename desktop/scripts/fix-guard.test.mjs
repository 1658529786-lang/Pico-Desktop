// Release policy tests have no publisher key, no live browser and no network.
// Signed-pair tests are optional. Supply a directory from a trusted release.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {brotliCompressSync} from 'node:zlib';
import {baseline,checkFixes,checkImage,checkOverlay,compareFixes,names,sha} from './fix-guard.mjs';
import {evaluatePair,loadPair,platforms,readArchive,readCatalog,stageOverlay} from './self-release.mjs';
import {repository} from '../main/release.mjs';

const root=resolve(import.meta.dirname,'..');
function temp(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'pico-release-check-')));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));return dir;
}
function policy(){
  const data={version:'1.1.14',platforms:{},source:{repository,ref:'refs/heads/main',commit:baseline.origin}};
  const archives={};
  for(const id of platforms){
    data.platforms[id]={from:['1.1.13']};
    archives[id]={hashes:{...baseline.self}};
  }
  return {data,archives};
}

test('public source and image match; wrong channel and stale cache cannot be packaged',t=>{
  checkFixes(join(root,'main'),'public');
  const dir=temp(t);
  cpSync(join(root,'main'),join(dir,'main'),{recursive:true});
  cpSync(join(root,'package.json'),join(dir,'package.json'));
  checkImage(dir,'public');assert.throws(()=>checkImage(dir,'self'),/channel/);
  writeFileSync(join(dir,'main','codex-visible.mjs'),'old build');
  assert.throws(()=>checkImage(dir,'public'),/codex-visible/);
  rmSync(join(dir,'main','tab-recovery.mjs'));
  assert.throws(()=>checkImage(dir,'public'),/tab-recovery/);
});
for(const id of ['public','self']){
  test(id+': replacing or removing any guarded module cannot pass',()=>{
    assert.equal(names.length,10);
    for(const name of names){
      const hashes={...baseline[id]};
      delete hashes[name];
      assert.equal(compareFixes(hashes,id).ok,false);
      hashes[name]=sha('unexpected change');
      assert.equal(compareFixes(hashes,id).ok,false);
    }
    assert.equal(compareFixes(baseline[id],id).ok,true);
    assert.equal(compareFixes(baseline.base,id).original,true);
  });
}
test('different channels are not interchangeable',()=>{
  assert.equal(compareFixes(baseline.public,'self').ok,false);
  assert.equal(compareFixes(baseline.self,'public').ok,false);
  assert.throws(()=>compareFixes({},'other'));
});
test('a newer release must support the installed version on both platforms',()=>{
  const {data,archives}=policy();
  const check=()=>evaluatePair(data,archives,'1.1.13',baseline.origin);
  assert.equal(check().ok,true);
  for(const v of ['1.1.13','1.1.12']){data.version=v;assert.equal(check().ok,false);}
  data.version='1.1.14';
  for(const id of platforms){
    data.platforms[id].from=['1.1.12'];assert.equal(check().ok,false);
    data.platforms[id].from=['1.1.13'];
    archives[id].hashes={...baseline.base};assert.equal(check().ok,false);
    archives[id].hashes={...baseline.self};
  }
  assert.equal(check().ok,true);
});
test('a package match alone cannot establish its source branch or commit',()=>{
  const {data,archives}=policy();
  const expected=baseline.origin;
  assert.equal(evaluatePair(data,archives,'1.1.13',expected).sourceChecked,true);
  assert.equal(evaluatePair(data,archives,'1.1.13','a'.repeat(40)).ok,false);
  for(const field of ['repository','ref','commit']){
    const bad={...data,source:{...data.source,[field]:'unknown'}};
    assert.equal(evaluatePair(bad,archives,'1.1.13',expected).ok,false);
  }
  delete data.source;
  assert.equal(evaluatePair(data,archives,'1.1.13',expected).ok,false);
  assert.equal(evaluatePair(data,archives,'1.1.13').sourceChecked,false);
});
test('a bad signature cannot supply release metadata',()=>{
  assert.throws(()=>readCatalog(JSON.stringify({payload:'{}',signature:'A'.repeat(86)+'=='})),/signature/);
  assert.throws(()=>readCatalog('{}'),/signature/);
});
function fixture(rows,payload=Buffer.alloc(0)){
  // A byte-level archive fixture for the parser, never a signed release.
  const data={format:1,version:'1.1.14',platform:'win32-x64',from:['1.1.13'],nodes:[],files:rows,links:[]};
  const header=Buffer.from(JSON.stringify(data)),prefix=Buffer.alloc(8);
  prefix.write('PCD1');prefix.writeUInt32LE(header.length,4);
  const bytes=brotliCompressSync(Buffer.concat([prefix,header,payload]));
  const pin={...data,files:rows.length,links:0,packed:bytes.length,payload:payload.length,
    total:rows.reduce((s,r)=>s+r[2],0),archiveSHA256:sha(bytes)};
  return {bytes,pin};
}
const row=name=>['resources/app/main/'+name,420,12,[Buffer.from(baseline.self[name],'hex').toString('base64url')],null];
test('target hashes cover base-reused blocks; stale content and missing modules fail',()=>{
  const rows=names.map(row),ok=fixture(rows);
  const match=p=>compareFixes(readArchive(p.bytes,p.pin).hashes,'self').ok;
  assert.equal(match(ok),true);
  assert.equal(match(fixture(rows.slice(1))),false);
  rows[0][3][0]=Buffer.alloc(32).toString('base64url');
  assert.equal(match(fixture(rows)),false);
});
test('rejects wrong platform, duplicate names, alias paths, corrupt bytes and truncated chunks',()=>{
  const normal=row(names[0]);
  const check=p=>readArchive(p.bytes,p.pin);
  const good=fixture([normal]);
  assert.throws(()=>check({...good,pin:{...good.pin,platform:'darwin-arm64'}}));
  assert.throws(()=>check(fixture([normal,normal])));
  assert.throws(()=>check(fixture([normal,[normal[0].toUpperCase(),...normal.slice(1)]])));
  assert.throws(()=>check(fixture([['../file',...normal.slice(1)]])));
  assert.throws(()=>check(fixture([[...normal.slice(0,4),[0]]],Buffer.alloc(2))));
  assert.throws(()=>check(fixture([[...normal.slice(0,4),[0]]],Buffer.alloc(12))));
  good.bytes[0]^=1;assert.throws(()=>check(good));
});
const oldPair=process.argv[2];
test('official 1.1.13 pair is rejected, exact isolated source port passes, overwrite refused',
  {skip:!oldPair},async t=>{
    const dir=temp(t),out=join(dir,'verified');
    const {data,archives}=await loadPair(oldPair,true);
    assert.equal(data.version,'1.1.13');
    const report=evaluatePair(data,archives,'1.1.13',baseline.origin);
    assert.equal(report.ok,false);assert.ok(report.platforms.every(r=>r.original&&r.missing.length===2));
    stageOverlay(data,archives,out);checkOverlay(out);
    const extra=join(out,'main','unknown.mjs');
    writeFileSync(extra,'unexpected');
    assert.throws(()=>checkOverlay(out),/contents/);
    rmSync(extra);
    assert.throws(()=>stageOverlay(data,archives,out),/EEXIST/);
    const file=join(out,'main','codex-chats.mjs');
    const saved=readFileSync(file);
    archives['win32-x64'].sources['codex-chats.mjs'][2]^=1;
    assert.throws(()=>stageOverlay(data,archives,join(dir,'second')),/platform source/);
    assert.deepEqual(readFileSync(file),saved);
  });
