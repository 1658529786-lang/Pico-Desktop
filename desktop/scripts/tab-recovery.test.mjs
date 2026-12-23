// Isolated desktop relay protocol tests. No browser, profiles or live dispatches.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,realpath,readFile,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const main=resolve(process.argv[2]||join(import.meta.dirname,'../main'));
const load=name=>import(pathToFileURL(join(main,name+'.mjs')));
const {desktopPage}=await load('desktop-link');
const {classifyFailure}=await load('compatibility');
const {webSubjects}=await load('../shared/web-accounts');
const {tabScopeMarker,tabDecision,tabProof,tabGuide,tabDiagnostic}=await load('tab-recovery');
const {connectedLookupGuide}=await load('browser-lookup');
const pw=connectedLookupGuide.includes('Playwright Extension');
const target={environment:'qa',action:'observe',lookupKey:'ephemeral'};
const missing=(tabState='missing')=>({status:'blocked',observation:'未在本次范围定位原页',pageChanged:false,
  lookup:{inventoryOnly:true,tabState}});
const fact='同一详情，标记列位于名称右侧。';
const viewed=()=>({status:'observed',observation:fact,actionKind:'read',pageChanged:false,
  lookup:{tabState:'matched'},actionAt:Date.now(),targetChecked:true});
const event=(tool,args)=>({type:'mcpToolCall',status:'completed',server:'playwright-extension',tool,arguments:args,durationMs:0});
const list=()=>event('browser_tabs',{action:'list'});
const read=()=>event('browser_snapshot',{});
const desktop=()=>({...event('js',{}),server:'cua_repl'});
const digest=value=>createHash('sha256').update(value).digest('hex');
const store=(p,v)=>writeFile(p,JSON.stringify(v));

async function fixture(t,{reply,observeOnly=false,abbreviated=false}={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'pico-tab-test-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cwd=join(root,'project'),home=join(root,'home'),config={workspace:cwd,values:{}};
  const key={taskId:'chat-prd-'+'a'.repeat(64),dispatchId:'prd-'+'b'.repeat(24),attempt:1};
  const workerId=randomUUID(),sectionId=randomUUID(),link={version:1,nonce:randomUUID(),threadId:randomUUID(),sectionId:randomUUID()};
  const dir=join(cwd,'outputs','tasks',key.taskId,'dispatches',key.dispatchId,'attempt-1');
  const bound=join(home,'本地数据','codex-desktop');
  await Promise.all([dir,bound,join(cwd,'config')].map(f=>mkdir(f,{recursive:true})));
  const binding=join(bound,digest(process.platform==='win32'?cwd.toLowerCase():cwd)+'.json');
  await store(binding,link);
  const [id,subject]=webSubjects[0],requiredResources=['browser:'+id+'.sample.qa'];
  await store(join(cwd,'config','web-targets.json'),{schemaVersion:1,subjects:[{id,name:subject,systems:[
    {id:'sample',name:'测试系统',urls:{qa:'https://qa.example.invalid/manage/home'}}]}]});
  const packet={schemaVersion:1,...key,scope:{subject,environment:'qa',scenario:'operations-web',channel:'web'},
    requiredResources,execution:{allowedOperations:[observeOnly?'仅看当前页':'查看授权入口及指定详情']},
    checks:[{manual:true,caseId:'observe-'+'c'.repeat(24),caseVersion:1,criterionId:'field'}]};
  const state={...key,requiredResources,packetDigest:digest(JSON.stringify(packet)),
    startedAt:new Date().toISOString(),state:'running',chatId:workerId};
  await store(join(dir,'context-packet.json'),packet);
  const saveState=()=>store(join(dir,'state.json'),state);
  await saveState();
  const prompts=[],fields=[],progress=[];
  const ctrl=new AbortController();
  const flags={paused:false};
  let turn;
  const call=async(method,args)=>{
    if(method==='thread/read'){
      if(args.threadId===workerId)return {thread:{id:workerId,cwd,threadSource:'pico:'+key.taskId+':worker',section:{id:sectionId}}};
      assert.equal(args.threadId,link.threadId);
      return {thread:{id:link.threadId,name:'Pico · 桌面接单',cwd,threadSource:'pico:desktop:'+link.nonce,section:{id:link.sectionId}}};
    }
    assert.equal(args.threadId,link.threadId);
    if(method==='thread/queue/list')return {data:[]};
    if(method==='thread/queue/add'){
      const {input,clientUserMessageId:nonce}=args;
      const prompt=input[0].text;
      prompts.push(prompt);
      const step=prompts.length-1;
      const answer=step===0?{data:{status:'connected',observation:''}}:
        await reply({step,prompt,flags,ctrl,state,saveState,binding,link});
      const data=answer.data,events=answer.events||(pw?
        (['observed','login'].includes(data.status)?[list(),read()]:[list()]):[desktop()]);
      turn={id:randomUUID(),status:'completed',items:[{type:'userMessage',clientId:nonce,content:input},
        ...events,{type:'agentMessage',text:JSON.stringify({id:nonce,...data})}]};
      return {queuedSubmission:{id:randomUUID(),clientUserMessageId:nonce,input}};
    }
    assert.equal(method,'thread/turns/list');
    assert.equal(args.deferImages,true);
    if(abbreviated&&args.itemsView==='summary')
      return {data:[{...turn,items:turn.items.filter(i=>i.type!=='mcpToolCall')}]};
    return {data:[turn]};
  };
  const page=desktopPage({cwd,home,config,key,workerId,sectionId,call,observeOnly,webReadOnly:true,
    progress:p=>progress.push(p.step),recordField:at=>fields.push(at),pausing:()=>flags.paused,sleep:async()=>{}});
  const send=action=>page.run({action,goal:action==='connect'?'':'只读标记列及相邻位置'},ctrl.signal);
  assert.equal((await send('connect')).status,'connected');
  return {cwd,send,prompts,fields,progress,ctrl};
}

for(const action of ['observe','navigate']){
  test('missing inventory recovers on the same relay, only a read, never a replay / '+action,async t=>{
    const f=await fixture(t,{observeOnly:action==='observe',abbreviated:true,
      reply:({step})=>({data:step===1?missing():viewed()})});
    const result=await f.send(action);
    assert.equal(result.status,'observed');
    assert.equal(f.prompts.length,3);
    assert.equal(f.fields.length,1);
    const [,first,fresh]=f.prompts;
    assert.match(first,/"action":"(navigate|observe)"/);
    assert.match(fresh,/"action":"observe"/);
    assert.match(fresh,/"freshTabs":true/);
    assert.match(fresh,/"reuseHint":false/);
    assert.doesNotMatch(fresh,/"routeKey":/);
    assert.notEqual(first.match(/"lookupKey":"([^"]+)"/)?.[1],fresh.match(/"lookupKey":"([^"]+)"/)?.[1]);
    assert.match(fresh,/https:\/\/qa\.example\.invalid\/manage\/home/);
    assert.match(fresh,/唯一一次只读复核/);
    assert.match(fresh,pw?/browser_tabs\(action=list\)/:/user\.openTabs\(\)/);
    assert.equal(result.observation,fact);
    assert.ok(result.evidenceRef?.uri);
    const saved=await readFile(join(f.cwd,result.evidenceRef.uri),'utf8');
    assert.ok(saved.includes(fact));
    assert.doesNotMatch(saved,/example\.invalid|lookupKey|freshTabs|未在本次范围/);
  });
}
test('stale original is discarded, subsequent calls use the newly observed binding',async t=>{
  const f=await fixture(t,{reply:({step})=>({data:step===2?missing('stale'):viewed()})});
  for(let i=0;i<3;i++)assert.equal((await f.send('observe')).status,'observed');
  assert.deepEqual(f.prompts.slice(1).map(s=>s.includes('"reuseHint":true')),[false,true,false,true]);
  assert.equal(f.prompts.filter(s=>s.includes('"freshTabs":true')).length,1);
});
test('a persistently missing tab keeps the receipt without more connections, logins or evidence',async t=>{
  const f=await fixture(t,{reply:()=>({data:missing()})});
  const result=await f.send('navigate');
  assert.equal(result.status,'blocked');assert.equal(result.tabScope,'unavailable');
  assert.match(result.observation,/未判定登录失效/);
  assert.equal(result.evidenceRef,undefined);assert.equal(f.fields.length,0);
  assert.equal(f.prompts.length,3);
  assert.equal((await f.send('observe')).tabScope,'unavailable');
  assert.equal(f.prompts.length,4);
});
for(const [name,data] of [
  ['outside',missing('outside')],['ambiguous',missing('ambiguous')],['occupied',missing('busy')],
  ['permission',missing('denied')],['login',{status:'login',observation:'已核实原页确实显示登录入口。',pageChanged:false}],
  ['unknown change',{...missing(),pageChanged:null}],['post-action',{...missing(),actionAt:1}],
  ['untyped',{...missing(),lookup:undefined}],['page changed',{...missing(),pageChanged:true}]
])test('does not retry / '+name,async t=>{
  const f=await fixture(t,{reply:()=>({data})});
  const result=await f.send('observe');
  assert.equal(result.status,data.status);assert.equal(f.prompts.length,2);assert.equal(f.fields.length,0);
});
test('mixed tools or an unverified lookup cannot request another observation',async t=>{
  const f=await fixture(t,{reply:()=>({data:missing(),events:[pw?list():desktop(),{type:'commandExecution'}]})});
  assert.equal((await f.send('observe')).status,'blocked');
  assert.equal(f.prompts.length,2);
});
test('pause between lookup and observation keeps the original dispatch',async t=>{
  const f=await fixture(t,{reply:({flags})=>{flags.paused=true;return {data:missing()};}});
  assert.equal((await f.send('navigate')).status,'blocked');assert.equal(f.prompts.length,2);
});
test('changed worker ownership rejects the old receipt before another lookup',async t=>{
  const f=await fixture(t,{reply:async({state,saveState})=>{
    state.chatId=randomUUID();await saveState();return {data:missing()};
  }});
  await assert.rejects(f.send('observe'));assert.equal(f.prompts.length,2);
});
test('a page read with no field proof cannot become evidence after recovery',async t=>{
  const f=await fixture(t,{reply:({step})=>({data:step===1?missing():{...viewed(),targetChecked:false}})});
  const result=await f.send('observe');
  assert.equal(result.status,'blocked');assert.equal(result.evidenceRef,undefined);assert.equal(f.fields.length,0);
});
test('the original observe-only restriction cannot be widened',async t=>{
  const f=await fixture(t,{observeOnly:true});
  await assert.rejects(f.send('navigate'));assert.equal(f.prompts.length,1);
});
test('a successful original observation has no extra lookups',async t=>{
  const f=await fixture(t,{reply:()=>({data:viewed()})});
  assert.equal((await f.send('observe')).status,'observed');assert.equal(f.prompts.length,2);
});
test('no login, query, connection check, non-QA or unbound recovery',()=>{
  for(const r of [{action:'connect'},{action:'login'},{action:'query'},{action:'document'},
    {environment:'product'},{environment:'stage'},{lookupKey:undefined}]){
    assert.equal(tabDecision({...target,...r},missing(),{inventory:true}),undefined);
    assert.equal(tabGuide({...target,...r},'playwright'),'');
  }
});
test('only a successful, scoped inventory proves a Playwright miss',()=>{
  assert.equal(tabProof([list()],'playwright').inventory,true);
  for(const events of [[],[list(),list()],[list(),read()],[list(),event('browser_click',{})],
    [{...list(),status:'failed'}],[{...list(),server:'foreign'}],[{...list(),result:{isError:true}}],
    [event('browser_tabs',{action:'new'})],[event('browser_tabs',{action:'list',isolatedContext:'other'})]]){
    assert.ok(!tabProof(events,'playwright')?.inventory);
  }
  assert.ok(!tabProof([list()],'playwright').view);
  assert.ok(tabProof([list(),read()],'playwright').view);
});
test('scope exhaustion does not start an unrelated extension repair or hide real failures',()=>{
  const row={current:true,receiptDigest:'proof',receiptPath:'receipt',status:'BLOCKED',scenario:'operations-web',summary:tabScopeMarker+' 原页不在本次授权范围'};
  assert.equal(classifyFailure(row),undefined);
  assert.equal(classifyFailure({...row,summary:'PICO_ENV WEB_PAGE PRE_ACTION 原标签读取超时'}).kind,'WEB_PAGE');
  assert.equal(classifyFailure({...row,summary:'PICO_ENV WEB_SESSION PRE_ACTION 会话过期'}).kind,'WEB_SESSION');
});
test('diagnostic cleanup preserves literal field values and historical content',()=>{
  assert.equal(tabDiagnostic('blocked','undefined请本人确认'),'请本人确认');
  assert.equal(tabDiagnostic('blocked','WEB_PAGE undefined未取得原页'),'WEB_PAGE 未取得原页');
  assert.equal(tabDiagnostic('blocked','核对入口。undefined请本人确认'),'核对入口。请本人确认');
  assert.equal(tabDiagnostic('observed','undefined请本人确认'),'undefined请本人确认');
  assert.equal(tabDiagnostic('blocked','字段实际为 undefined'),'字段实际为 undefined');
});

const pinned={...target,origin:'http://qa.example.invalid',applicationPath:'/manage/'};
const inventory=(url,second)=>({...list(),result:{content:[{type:'text',text:
  '### Result\n- 0: (current) [Page]('+url+')'+(second?'\n- 1: [Another]('+second+')':'')}]}});

test('Playwright inventory vetoes wrong protocol, host, port or application even with the right title',()=>{
  const valid=['/manage','/manage/','/manage/order?detail=1','/manage/#/order'];
  for(const suffix of valid)
    assert.ok(tabProof([inventory(pinned.origin+suffix),read()],'playwright',pinned)?.view);
  for(const url of ['about:blank','https://qa.example.invalid/manage/home','http://qa.example.invalid:81/manage',
    'http://qa.example.invalid.other.invalid/manage','http://qa.example.invalid/admin/home',
    'http://qa.example.invalid/manage-other','http://qa.example.invalid/manage%2Fhome',
    'http://qa.example.invalid/manage/../other','http://name@qa.example.invalid/manage/home']){
    assert.ok(!tabProof([inventory(url),read()],'playwright',pinned)?.view);
  }
});
test('an unselected matching tab or a recycled index cannot authorize a read',()=>{
  const tabs=inventory('about:blank',pinned.origin+'/manage/home');
  const select=index=>event('browser_tabs',{action:'select',index});
  assert.ok(!tabProof([tabs,read()],'playwright',pinned)?.view);
  assert.ok(!tabProof([tabs,select(2),read()],'playwright',pinned)?.view);
  const proof=tabProof([tabs,select(1),read()],'playwright',pinned);
  assert.ok(proof.view);
  assert.doesNotMatch(JSON.stringify(proof),/invalid|manage|Page|blank/);
});
test('precise stale index can recover, ambiguous failure or timeout cannot',()=>{
  const stale={...event('browser_tabs',{action:'select',index:3}),result:{isError:true,
    content:[{type:'text',text:'### Error\nError: Tab 3 not found'}]}};
  assert.equal(tabDecision(target,missing('stale'),tabProof([stale],'playwright')),'recheck');
  assert.equal(tabDecision(target,missing(),tabProof([stale],'playwright')),undefined);
  for(const message of ['timeout','permission denied','Tab 2 not found','Tab 3 not found; unknown operation']){
    assert.equal(tabProof([{...stale,result:{isError:true},error:{message}}],'playwright'),undefined);
  }
});
test('inventory-only results never assert login or a field observation',()=>{
  for(const status of ['login','observed']){
    assert.equal(tabDecision(target,{...missing(),status},{inventory:true}),'unverified');
  }
});
test('a non-matching or untimed recovery read cannot be archived',async t=>{
  for(const overrides of [{lookup:{tabState:'missing'}},{actionAt:0},{actionKind:'open'},{pageChanged:true}]){
    const f=await fixture(t,{reply:({step})=>({data:step===1?missing():{...viewed(),...overrides}})});
    const r=await f.send('observe');
    assert.equal(r.status,'blocked');assert.equal(r.evidenceRef,undefined);assert.equal(f.fields.length,0);
  }
});
test('a new project binding cannot receive recovery work intended for the previous one',async t=>{
  const f=await fixture(t,{reply:async({binding,link})=>{
    await store(binding,{...link,nonce:randomUUID()});return {data:missing()};
  }});
  await assert.rejects(f.send('observe'));assert.equal(f.prompts.length,2);
});
test('no action is retried on a lost or foreign tool receipt',async t=>{
  const f=await fixture(t,{reply:()=>({data:missing(),events:[{...desktop(),server:'unknown'}]})});
  assert.equal((await f.send('observe')).status,'blocked');
  assert.equal(f.prompts.length,2);
});
test('abort during discovery stops before the next request',async t=>{
  const f=await fixture(t,{reply:({ctrl})=>{ctrl.abort();return {data:missing()};}});
  await assert.rejects(f.send('observe'));assert.equal(f.prompts.length,2);
});
