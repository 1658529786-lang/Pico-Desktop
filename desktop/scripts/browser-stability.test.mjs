import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {prepareStability,prepareConnector} from './prepare-playwright-connector.mjs';

// Test the installed dependency in memory. No browser, app profile or network.
async function signedSource(folder){
  const {readPair,root,whole,WIN,base}=await import('./self-source.mjs');
  const {connectorFile,selfConnector}=await import('./self-browser.mjs');
  const archive=await readPair(base,folder,true);
  const input=whole(archive[WIN],root(WIN)+connectorFile);
  selfConnector(input);
  return input.toString('utf8');
}
const source=process.argv[2]?await signedSource(process.argv[2]):readFileSync(new URL('../node_modules/playwright-core/lib/coreBundle.js',import.meta.url),'utf8');
const stable=prepareStability(source);
const hasInert=source.includes('state === "non-inert"');
const hasFrames=source.includes('  elementState(node, state, frameVisible) {');
function load(input){
  const start=input.indexOf('  retarget(node, behavior) {');
  const end=input.indexOf('  _createAriaRefEngine() {',start);
  const state=input.indexOf('  elementState(node, state',end);
  const close='\n  }\n'.replaceAll('\n','\\n');
  const finish=input.indexOf(close,state);
  assert.ok(start>0&&end>start&&state>end&&finish>state);
  const methods=(input.slice(start,end)+input.slice(state,finish+close.length)).replaceAll('\\n','\n');
  const code='(class Injection {\n'+methods+'\n})';
  return vm.runInNewContext(code,{Node:{ELEMENT_NODE:1},isElementVisible:e=>e.visible,getAriaDisabled:e=>e.disabled,isElementInert:e=>e.inert},{timeout:200});
};
const original=load(source),patched=load(stable);
test('a second patch, ambiguous input or an unexpected parser cannot be applied',()=>{
  assert.throws(()=>prepareStability(stable),/Unsupported/);
  assert.throws(()=>prepareStability(source+source),/Unexpected/);
  assert.throws(()=>prepareConnector(source.replace('async function resolveCLIConfigForMCP','async function unknownParser')),/Unexpected/);
});
function fixture({version=patched,hidden=true,count=1,fail,frameVisible=true}={}){
 const frames=new Map(),timers=new Map(),listeners=new Map(),rects=[];
 let serial=0,now=0,visible=!hidden,reads=0;
 const emit=name=>[...(listeners.get(name)||[])].forEach(fn=>fn());
 const bindings={addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn)},removeEventListener(name,fn){listeners.get(name)?.delete(fn)}};
 const doc={...bindings,get visibilityState(){if(fail==='visibility')throw Error(fail);return visible?'visible':'hidden'}};
 const b={
   requestAnimationFrame(fn){ if(fail==='raf')throw Error(fail); const id=serial++;frames.set(id,fn);return id; },
   cancelAnimationFrame(id){frames.delete(id)},
   setTimeout(fn,ms){if(fail==='timer')throw Error(fail);const id=serial++;timers.set(id,{at:now+ms,fn});return id},
   clearTimeout(id){timers.delete(id)},
   performance:{now:()=>now}
 };
 const worker=Object.assign(new version(),{document:doc,window:bindings,utils:{builtins:b},_stableRafCount:count});
 const rect={top:17,left:21,width:142,height:33};
 const node={nodeType:1,matches:()=>false,closest:()=>null,isConnected:true,visible:true,disabled:false,inert:false,
  getBoundingClientRect(){if(fail==='rect')throw Error(fail);reads++;rects.push(now);return {...rect}}};
 const advance=ms=>{
   const target=now+ms;
   let loops=0;
   while(true){
    if(++loops>1000)throw Error('timer storm');
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>target)break;
    now=next[1].at;timers.delete(next[0]);next[1].fn();
   }
   now=target;
 };
 const frame=(ms=16)=>{advance(ms);for(const [id,fn] of [...frames])if(frames.delete(id))fn(now)};
 const hide=(v,event=true)=>{visible=!v;if(event)emit('visibilitychange')};
 const clean=()=>{assert.equal(frames.size,0,'scheduled rAF callbacks');assert.equal(timers.size,0,'armed timers');for(const [key,values] of listeners)assert.equal(values.size,0,key+' listeners')};
 const observe=(states=hasInert?['visible','enabled','stable','non-inert']:['visible','enabled','stable'])=>worker.checkElementStates(node,states,frameVisible);
 return {node,rect,rects,frames,timers,advance,frame,hide,emit,clean,observe,start:()=>worker._checkElementIsStable(node),reads:()=>reads};
}
for(const [name,version] of Object.entries({original,patched})){
 test(name+' visible uses rAF only',async()=>{
  const f=fixture({version,hidden:false});const p=f.start();
  f.advance(9000);assert.deepEqual(f.rects,[]);assert.equal(f.timers.size,0);
  f.frame();f.frame();assert.equal(await p,true);assert.deepEqual(f.rects,[9016,9032]);f.clean();
 });
 test(name+' ignores native frames closer than 15 ms for multi-frame stability',async()=>{
  const f=fixture({version,hidden:false,count:2});const p=f.start();
  for(const ms of [3,12,5,10,1,14])f.frame(ms);
  assert.equal(await p,true);assert.deepEqual(f.rects,[15,30,45]);f.clean();
 });
}
test('hidden with working rAF always uses native callbacks',async()=>{
 const f=fixture({count:3});const p=f.start();
 for(const n of [16,16,80,249])f.frame(n);
 assert.equal(await p,true);assert.deepEqual(f.rects,[16,32,112,361]);f.clean();
});
test('hidden multi-frame requires exactly the configured number of adjacent equal readings',async()=>{
 const f=fixture({count:3});const p=f.start();f.advance(999);assert.equal(f.reads(),3);
 f.advance(1);assert.equal(await p,true);assert.deepEqual(f.rects,[250,500,750,1000]);f.clean();
});
for(const field of ['top','left','width','height'])test('hidden refuses movement of '+field, async()=>{
 const f=fixture({count:2});const p=f.start();
 f.advance(500);f.rect[field]+=0.01;f.advance(250);
 assert.equal(await p,false);assert.equal(f.reads(),3);f.clean();
});
test('visible to hidden arms from visibility transition, not stale elapsed time',async()=>{
 const f=fixture({hidden:false});const p=f.start();f.advance(4000);f.hide(true);f.advance(249);
 assert.equal(f.reads(),0);f.advance(251);assert.equal(await p,true);assert.deepEqual(f.rects,[4250,4500]);f.clean();
});
for(const fail of ['raf','timer','visibility','rect'])test('exception '+fail+' rejects and disposes callbacks',async()=>{
 const f=fixture({fail});const p=f.start();f.advance(1000);await assert.rejects(p,new RegExp(fail));f.clean();
});
test('retarget null still means disconnected',async()=>{
 const f=fixture();f.node.nodeType=3;f.node.parentElement=null;
 const p=f.start();f.advance(250);assert.equal(await p,'error:notconnected');assert.equal(f.reads(),0);f.clean();
});
const required={visible:'visible',disabled:'enabled'};
if(hasInert)required.inert='non-inert';
if(hasFrames)required.frameVisible='visible';
for(const [field,expected] of Object.entries(required)){
 test('stable alone cannot waive '+field,async()=>{
  const f=fixture({frameVisible:field!=='frameVisible'});if(field!=='frameVisible')f.node[field]=field!=='visible';
  const p=f.observe();f.advance(500);assert.equal((await p).missingState,expected);f.clean();
 });
}
test('stable and all other required states succeed',async()=>{
 const f=fixture();const p=f.observe();f.advance(500);assert.equal(await p,undefined);f.clean();
});
test('clock clamps hidden timers to one second without weakening sample count',async()=>{
 const f=fixture({count:2});const p=f.start();
 for(let n=1;n<=3;n++){
   const pending=[...f.timers.values()][0];pending.at=n*1000;
   f.advance(999);assert.equal(f.reads(),n-1);f.advance(1);
 }
 assert.equal(await p,true);assert.deepEqual(f.rects,[1000,2000,3000]);f.clean();
});
test('timer fault after visible to hidden switch rejects and cancels the outstanding rAF',async()=>{
 const f=fixture({hidden:false,fail:'timer'});const p=f.start();const stale=[...f.frames.values()][0];
 f.hide(true);await assert.rejects(p,/timer/);stale();assert.equal(f.reads(),0);f.clean();
});
test('hidden, no native frame still requires two distinct samples',async()=>{
 const f=fixture();const p=f.start();f.advance(249);assert.deepEqual(f.rects,[0]);assert.equal(f.frames.size,1);f.advance(1);
 assert.equal(await p,true);assert.deepEqual(f.rects,[0,250]);f.clean();
});
test('a clamped timer needs one full tick and two equal rects',async()=>{
 const f=fixture();const p=f.start();for(const entry of f.timers.values())entry.at=1000;
 f.advance(999);assert.deepEqual(f.rects,[0]);f.advance(1);assert.equal(await p,true);assert.deepEqual(f.rects,[0,1000]);f.clean();
});
for(const prop of ['top','left','width','height'])test('hidden baseline detects '+prop+' movement before first timer',async()=>{
 const f=fixture();const p=f.observe();f.advance(100);f.rect[prop]+=0.01;f.advance(150);assert.equal((await p).missingState,'stable');f.clean();
});
test('the first real frame discards the speculative baseline',async()=>{
 const f=fixture();const p=f.start();const timer=[...f.timers.values()][0].fn;
 f.frame();timer();assert.deepEqual(f.rects,[0,16]);f.rect.left++;f.frame();assert.equal(await p,false);f.clean();
});
test('having changed visibility requires fresh samples even after the first sample',async()=>{
 const f=fixture();const p=f.start();const old=[...f.timers.values()][0].fn;
 f.advance(100);f.hide(false);old();f.advance(500);assert.deepEqual(f.rects,[0]);f.frame();f.frame();
 assert.equal(await p,true);assert.deepEqual(f.rects,[0,616,632]);f.clean();
});
test('timer also directly checks visibility before the event arrives',async()=>{
 const f=fixture();const p=f.start();f.hide(false,false);f.advance(3000);assert.equal(f.reads(),1);
 f.frame();f.frame();assert.equal(await p,true);assert.equal(f.reads(),3);f.clean();
});
test('stale timer cannot win a second hide',async()=>{
 const f=fixture();const p=f.start();const stale=[...f.timers.values()][0].fn;
 f.advance(100);f.hide(false);f.advance(100);f.hide(true);stale();f.advance(500);
 assert.equal(await p,true);assert.deepEqual(f.rects,[0,450,700]);f.clean();
});
test('late rAF cannot sample again',async()=>{
 const f=fixture();const p=f.start();const stale=[...f.frames.values()][0];f.advance(250);stale();assert.equal(await p,true);
 assert.deepEqual(f.rects,[0,250]);f.clean();
});
test('cannot turn a detached node into an actionable one',async()=>{
 const f=fixture();const p=f.start();f.advance(20);f.node.isConnected=false;f.advance(250);
 assert.equal(await p,'error:notconnected');assert.equal(f.reads(),1);f.clean();
});
for(const hidden of [true,false])test('pagehide cancels without any scheduled callback '+hidden,async()=>{
 const f=fixture({hidden});let done=false;const p=f.start().then(x=>{done=true;return x});
 const frame=[...f.frames.values()][0];for(const x of f.timers.values())x.at=Infinity;
 f.advance(80000);await Promise.resolve();assert.equal(done,false);
 f.emit('pagehide');frame();assert.equal(await p,'error:notconnected');assert.equal(f.reads(),hidden?1:0);f.clean();
});
