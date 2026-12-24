// Offline tests only. No user profiles, login, product tasks or model turns.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,realpath,rm,writeFile,mkdir} from 'node:fs/promises';
const main=resolve(process.argv[2]||join(import.meta.dirname,'../main'));
const load=name=>import(pathToFileURL(join(main,name+'.mjs')));
const {continueLead}=await load('lead-continuation');
const {visibleRequirement}=await load('codex-visible');
const {runProjectChats}=await load('codex-chats');
const {connectCodex}=await load('codex-client');
const fresh=async t=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),'pico-recovery-test-')));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
};
const taskId='chat-prd-'+'a'.repeat(64);
const input=[{type:'text',text:'offline transport check'}];
const makeTurn=(s,changes={})=>({id:randomUUID(),status:'completed',items:[
  {type:'userMessage',clientId:s.clientUserMessageId,content:structuredClone(s.input)},
  {type:'agentMessage',phase:'commentary',text:'partial'},
  {type:'agentMessage',phase:'final_answer',text:'done'}],...changes});
function fixture(){
  const threadId=randomUUID(),control=new AbortController();
  const x={queue:[],turns:[],calls:[],writes:0,events:[],ticks:0,control};
  const call=async(method,args)=>{
    x.calls.push(method);assert.equal(args.threadId,threadId);
    if(method==='thread/queue/list')return {data:structuredClone(x.queue)};
    if(method==='thread/turns/list')return {data:structuredClone(x.turns)};
    if(method==='thread/queue/add'){
      const queuedSubmission={id:randomUUID(),...args,input:args.input.map(i=>({...i,text_elements:[]}))};
      x.queue.push(queuedSubmission);x.added=queuedSubmission;
      if(x.lost)throw Object.assign(Error('lost'),{reason:'retry'});
      return {queuedSubmission};
    }
    if(method==='thread/queue/delete'){
      if(x.onDelete)return x.onDelete();
      const i=x.queue.findIndex(row=>row.id===args.queuedSubmissionId);
      if(i!==-1)x.queue.splice(i,1);
      return {deleted:i!==-1};
    }
    throw Error(method);
  };
  x.args={call,threadId,input,receiptKey:'receipt-a',verify:async()=>{},acquire:async()=>false,
    run:async()=>{x.writes++;return 'private';},signal:control.signal,progress:p=>x.events.push(p),
    sleep:async()=>{assert(++x.ticks<100);await x.tick?.(x.ticks);}};
  x.run=extra=>continueLead({...x.args,...extra});
  x.count=k=>x.calls.filter(c=>c.endsWith(k)).length;
  return x;
}
test('private owner stays on normal path',async()=>{
  const x=fixture();assert.equal(await x.run({acquire:async()=>true}),'private');assert.equal(x.writes,1);assert.equal(x.count('add'),0);
});
test('one desktop delivery, delayed visibility, unfinished reconstructed turn, only final accepted',async()=>{
  const x=fixture();
  x.tick=n=>{
    if(n===2)x.queue=[];
    if(n===4)x.turns=[makeTurn(x.added,{status:'interrupted',completedAt:null})];
    if(n===6)x.turns[0].status='completed';
  };
  assert.equal(await x.run(),'done');assert.equal(x.ticks,6);assert.equal(x.writes,0);
  assert.equal(x.count('add'),1);assert.equal(x.count('delete'),0);
  assert.equal(await x.run({acquire:async()=>true}),'done');assert.equal(x.count('add'),1);assert.equal(x.writes,0);
});
test('same receipt reattaches to exact pending request after reconnect',async()=>{
  const x=fixture();x.tick=()=>{x.turns=[makeTurn(x.queue.shift())];};
  await x.run();x.turns=[];x.queue.push(x.added);
  assert.equal(await x.run(),'done');assert.equal(x.count('add'),1);
});
test('foreign input preserved, neither stolen nor removed',async()=>{
  const x=fixture();x.queue=[{id:randomUUID(),clientUserMessageId:randomUUID(),input}];
  await assert.rejects(x.run(),/用户队列/);assert.equal(x.queue.length,1);
  assert.equal(x.count('add')+x.count('delete')+x.writes,0);
});
test('new user input during wait removes only our pending item',async()=>{
  const x=fixture(),other={id:randomUUID(),clientUserMessageId:randomUUID(),input};
  x.tick=()=>x.queue.push(other);
  await assert.rejects(x.run(),/用户队列/);assert.deepEqual(x.queue,[other]);assert.equal(x.writes,0);
});
test('writer release + confirmed atomic withdrawal transfers exactly once',async()=>{
  const x=fixture();let probes=0;
  assert.equal(await x.run({acquire:async()=>++probes===2}),'private');
  assert.equal(x.count('add'),1);assert.equal(x.count('delete'),1);assert.equal(x.writes,1);
  assert.equal(x.queue.length,0);
});
test('pickup racing withdrawal cannot replay a turn',async()=>{
  const x=fixture();x.onDelete=()=>{x.turns=[makeTurn(x.queue.shift())];return {deleted:false};};
  assert.equal(await x.run({acquire:async()=>Boolean(x.added)}),'done');
  assert.equal(x.count('delete'),1);assert.equal(x.count('add'),1);assert.equal(x.writes,0);
});
test('pause checkpoint and stop cannot start work or leave pending input',async()=>{
  for(const type of ['checkpoint','stop','pause']){
    const x=fixture();let pause=false;
    x.tick=n=>{if(n===1){if(type==='stop')x.control.abort();else pause=true;}};
    await assert.rejects(x.run({pausing:()=>type==='pause'&&pause,checkpoint:()=>{if(type==='checkpoint'&&pause)throw Error('paused');}}));
    assert.equal(x.count('add'),1);assert.equal(x.count('delete'),1);assert.equal(x.queue.length+x.writes,0);
  }
});
test('unknown add outcome is reconciled without a second add',async()=>{
  const x=fixture();x.lost=true;await assert.rejects(x.run(),/未重复发送/);
  assert.equal(x.queue.length+x.writes,0);assert.equal(x.count('add'),1);
});
test('a second invocation on the same thread cannot race the first',async()=>{
  const x=fixture();
  x.tick=async()=>{await assert.rejects(x.run(),/用户队列/);x.turns=[makeTurn(x.queue.shift())];};
  assert.equal(await x.run(),'done');assert.equal(x.count('add'),1);
});
for(const mode of ['another-client','other-input','intervening-user','no-final','failed','another-turn','binding-changed']){
  test('refuse unverified completion / '+mode,async()=>{
    const x=fixture();let changed=false;
    x.tick=n=>{
      if(n!==1)return;
      const turn=makeTurn(x.queue.shift());x.turns=[turn];
      if(mode==='another-client')turn.items[0].clientId=randomUUID();
      if(mode==='other-input')turn.items[0].content[0].text='different';
      if(mode==='intervening-user')turn.items.push({type:'userMessage',clientId:randomUUID(),content:input});
      if(mode==='no-final')turn.items.pop();
      if(mode==='failed')turn.status='failed';
      if(mode==='another-turn')x.turns.unshift({id:randomUUID(),items:[]});
      if(mode==='binding-changed')changed=true;
    };
    await assert.rejects(x.run({verify:async()=>{if(changed)throw Error('binding');}}));
    assert.equal(x.writes,0);assert.equal(x.count('add'),1);assert.equal(x.count('delete'),0);
  });
}
async function group(t){
  const workspace=await fresh(t),lead=randomUUID(),sectionId=randomUUID();
  const root=join(workspace,'outputs','tasks',taskId),name='offline';
  await mkdir(join(root,'pico-chats'),{recursive:true});
  const save=(file,data)=>writeFile(join(root,file),JSON.stringify(data));
  await save('pico-section.json',{version:1,taskId,sectionId,name,lead,anchor:lead});
  await save('pico-chats/'+lead+'.json',{version:1,taskId,threadId:lead,role:'lead',at:1,started:1,state:'finished',messages:[]});
  return {config:{workspace},lead,sectionId,name,workspace};
}
for(const mode of ['busy','wrong-writer','wrong-code','foreign-project','foreign-role','wrong-section','worker-resume','owner']){
  test('visible original thread routing / '+mode,async t=>{
    const {config,lead,sectionId,name,workspace}=await group(t);
    const x=fixture(),rpcSeen=[],bound=[];
    const section={id:sectionId,name};
    const thread={id:lead,section:mode==='wrong-section'?{id:randomUUID()}:section,cwd:mode==='foreign-project'?tmpdir():workspace,
      threadSource:'pico:'+taskId+':'+(mode==='foreign-role'?'worker':'lead'),ephemeral:false,status:{type:'notLoaded'}};
    let closed=0;
    const connect=async opts=>({call:async(method,args)=>{
      rpcSeen.push(method);
      if(method==='threadSection/list')return {data:[section]};
      assert.equal(args.threadId,lead);
      if(method==='thread/read')return {thread};
      if(method==='thread/resume'){
        if(mode==='owner')return {thread:{...thread,status:{type:'idle'}}};
        throw Object.assign(Error('writer'),{rpcCode:mode==='wrong-code'?-32601:-32600,writerThreadId:mode==='wrong-writer'?randomUUID():lead});
      }
      assert(opts.queueAccess);
      if(method==='thread/queue/add'){
        const item={id:randomUUID(),...args};x.turns=[makeTurn(item)];return {queuedSubmission:item};
      }
      if(method==='thread/queue/list')return {data:[]};
      if(method==='thread/turns/list')return {data:x.turns};
      throw Error(method);
    },run:x.args.run,close:async()=>{closed++;}});
    const visible=visibleRequirement({config,connect,checkThread:async id=>assert.equal(id,lead)});
    await visible.bind({taskId});
    const cmd=visible.invoke({cwd:workspace,chatRole:mode==='worker-resume'?'worker':'lead',resume:lead,signal:x.args.signal,
      progress:p=>{if(p.threadId)bound.push(p.threadId);},prompt:input[0].text,leadReceiptKey:'receipt'});
    if(mode==='busy'||mode==='owner'){
      assert.equal(await cmd,mode==='busy'?'done':'private');assert.deepEqual(bound,[lead]);
    }else await assert.rejects(cmd);
    assert.equal(rpcSeen.includes('thread/start'),false);assert.equal(x.writes,mode==='owner'?1:0);
    assert.equal(rpcSeen.filter(s=>s==='thread/queue/add').length,mode==='busy'?1:0);
    assert.equal(closed,mode==='worker-resume'?0:1);
  });
}

// Drive the installed coordinator against a memory-only queue. No bridge CLI,
// job creation, worker claim, dispatch state, business receipt or browser.
async function cycle(t,{size=3,other={},completed,read,change,proceed,wait,started=false}={}){
  const {config,lead,workspace}=await group(t);
  const orders=Array.from({length:size},(_,n)=>({dispatchId:'prd-'+String(n+1).padStart(24,'b'),attempt:n+1,
    taskId,criterionId:'local-'+n,verification:'blackbox',scenario:'operations-web',status:'queued',current:true}));
  const criteria=orders.map(({criterionId})=>({criterionId,verification:'blackbox',channel:'web'}));
  const key=({dispatchId,attempt})=>({taskId,dispatchId,attempt});
  const history=[],leadInputs=[],events=[],gates=[];
  const ctrl=new AbortController();
  let calls=0,received=0,cleared=0;
  const state=()=>{const next=orders.find(d=>d.status==='queued'&&!d.stopped);
    return structuredClone({taskId,registered:true,scope:{environment:'qa',subject:'offline'},criteria,dispatches:orders,
      dispatchQueue:{taskId,action:next?'claim':'review',next:next?key(next):null,running:[],waiting:[],unresolved:[]}});
  };
  const call=async args=>{
    if(args[0]==='worker-dispatch'){
      assert.deepEqual(args,['worker-dispatch','wait',taskId,'60000']);
      return wait({orders,history,ctrl});
    }
    assert.deepEqual(args,['chat-prd','--resume',taskId]);
    const current=state();read?.({current,orders,calls:++calls,received,history});
    return current;
  };
  const options={config,cwd:workspace,visible:{lead},resuming:true,signal:ctrl.signal,approvedQaOrders:false,
    deviceSelection:['web'],progress:p=>{if(p.step)events.push(p.step);},
    onCollected:()=>cleared++,afterDispatch:async current=>{received++;completed?.({received,current,orders,ctrl});},
    beforeDispatch:async(current,row)=>{gates.push(row.attempt);return change?.({row,current,received});},...other};
  function done(d,id){Object.assign(d,{status:'PASS',chatId:id,receiptDigest:String(d.attempt).padStart(64,'f'),receiptPath:'offline'});}
  const codex=async o=>{
    assert.equal(o.cwd,workspace);
    if(o.chatRole==='worker'){
      const row=orders.find(d=>d.dispatchId===o.workerKey.dispatchId);
      assert.equal(row.attempt,o.workerKey.attempt);assert.equal(row.status,'queued');
      assert.equal(o.desktopKey.dispatchId,row.dispatchId);assert.equal(o.approvedQaOrders,false);
      history.push('W'+row.attempt);
      const worker=randomUUID();o.progress({threadId:worker});done(row,worker);
      return 'offline transport';
    }
    assert.equal(o.chatRole,'lead');assert.equal(o.resume,lead);
    history.push('L');leadInputs.push(o);
    o.progress({threadId:lead});return 'summary';
  };
  const plan=state();
  if(started){
    const worker=randomUUID();const row=orders[0];
    Object.assign(plan.dispatches[0],{chatId:worker,status:'running'});
    Object.assign(plan.dispatchQueue,{action:'wait_running',running:[key(row)],next:null});
    options.waitForDispatch=async(k,c)=>{assert.equal(c,worker);assert.deepEqual(k,key(row));done(row,worker);history.push('F');};
  }
  const result={history,leadInputs,gates,events,orders};
  const job=runProjectChats({id:taskId,plan,options,call,codex,prompt:'local job',terminal:'offline'});
  if(proceed)return proceed(job,result);
  const reply=await job;
  return {...result,reply,cleared,received};
}
test('three enrolled web rows pass all gates and chain before a single lead summary',async t=>{
  const r=await cycle(t);
  assert.deepEqual(r.history,['W1','W2','W3','L']);assert.deepEqual(r.gates,[1,2,3]);
  assert.equal(r.cleared,3);assert.equal(r.received,3);assert.equal(r.reply,'summary');
  assert.equal(r.events.filter(s=>s==='自动接续已登记派单').length,2);
  assert(r.leadInputs[0].leadReceiptKey);
  for(const row of r.orders){
    assert.equal(r.leadInputs[0].prompt.split(row.dispatchId).length,2);
    assert(r.leadInputs[0].prompt.includes(row.chatId));
    assert(r.leadInputs[0].leadReceiptKey.includes(row.receiptDigest));
  }
});
test('automatic watcher resumes existing running worker and only launches its successor',async t=>{
  const r=await cycle(t,{size:2,started:true});
  assert.deepEqual(r.history,['F','W2','L']);assert.deepEqual(r.gates,[2]);
});
test('no ready next row always returns real receipt to original lead',async t=>{
  const r=await cycle(t,{size:1});assert.deepEqual(r.history,['W1','L']);assert.equal(r.cleared,1);
});
test('blocked, failed and stopped cases never fast-chain a ready successor',async t=>{
  for(const status of ['BLOCKED','FAIL','ERROR','NOT_RUN']){
    const r=await cycle(t,{size:2,read:({current})=>{if(current.dispatches[0].status==='PASS')current.dispatches[0].status=status;}});
    assert.deepEqual(r.history,['W1','L','W2','L']);assert(r.leadInputs[0].prompt.includes(status));
  }
});
test('write authorization prevents skipping lead review',async t=>{
  const r=await cycle(t,{size:2,other:{approvedQaOrders:true}});
  assert.deepEqual(r.history,['W1','L','W2','L']);
});
test('a disappearing successor flushes the deferred receipt, never starts that row',async t=>{
  const r=await cycle(t,{size:2,completed:({orders})=>{orders.pop();}});
  assert.deepEqual(r.history,['W1','L']);assert.match(r.leadInputs[0].prompt,/队列已变化/);
  assert(r.leadInputs[0].prompt.includes(r.orders[0].dispatchId));
});
for(const mode of ['no-digest','wrong-chat','wrong-task','not-current','stopped','duplicate','paused','wrong-attempt','whitebox','excluded','gate-change']){
  test('queue guard / '+mode,async t=>{
    await cycle(t,{size:2,completed:({ctrl})=>{if(mode==='paused')ctrl.abort();},
      change:({row})=>mode==='gate-change'&&row.attempt===2,
      read:({current,history})=>{
        if(!history.length)return;
        const [a,b]=current.dispatches;
        if(mode==='no-digest')a.receiptDigest=null;
        if(mode==='wrong-chat')a.chatId=randomUUID();
        if(mode==='wrong-task')current.dispatchQueue.taskId='chat-prd-'+'b'.repeat(64);
        if(mode==='not-current')a.current=false;
        if(mode==='stopped')a.stopped=true;
        if(mode==='duplicate')current.dispatches.push({...a});
        if(mode==='wrong-attempt')current.dispatchQueue.next.attempt++;
        if(mode==='whitebox')b.verification='whitebox';
        if(mode==='excluded')b.scenario='wechat-miniapp';
      },proceed:async(job,{history})=>{
        await assert.rejects(job);assert.equal(history.includes('W2'),false);assert.equal(history[0],'W1');
      }});
  });
}

// Real independent app-server processes, both restricted to one throwaway
// home with no credentials. No thread/start, model requests or live inputs.
// Native integration is opt-in. Use explicit paths to two trusted app-server binaries.
const [picoBin,desktopBin]=process.argv.slice(3);
for(const [label,bin] of [['bundled',picoBin],['desktop',desktopBin]]){
  test('real stdio writer collision and atomic release / '+label,{timeout:30000,skip:!bin},async t=>{
    const root=await fresh(t),home=join(root,'protocol'),threadId=randomUUID();
    const ts=new Date().toISOString(),dir=join(home,'sessions',ts.slice(0,10).replaceAll('-','/'));
    await mkdir(dir,{recursive:true});
    const row={type:'session_meta',timestamp:ts,payload:{id:threadId,timestamp:ts,cwd:root,originator:'pico',
      cli_version:'0.177.4',source:'vscode',model_provider:'openai',thread_source:'pico:diagnostic:lead'}};
    await writeFile(join(dir,'rollout-'+ts.slice(0,19).replaceAll(':','-')+'-'+threadId+'.jsonl'),JSON.stringify(row)+'\n');
    const env={HOME:root,CODEX_HOME:home,TMPDIR:root+'/',PATH:'/usr/bin:/bin:/usr/sbin:/sbin'};
    const conn=bin=>connectCodex({cwd:root,bin,env,queueAccess:true,chatRole:'lead',signal:AbortSignal.timeout(20000),progress:()=>{}});
    const scope={threadId,cwd:root,excludeTurns:true};
    let owner,guest,deliveries=0,seen=false,release=0;
    try{
      owner=await conn(bin);
      assert.equal((await owner.call('thread/resume',scope)).thread.id,threadId);
      guest=await conn(picoBin);
      const call=async(method,args)=>{
        assert(['thread/read','thread/turns/list','thread/resume','thread/queue/list','thread/queue/add','thread/queue/delete'].includes(method));
        assert.equal(args.threadId,threadId);
        return guest.call(method,args);
      };
      const acquire=async()=>{
        assert.equal((await call('thread/queue/list',{threadId})).data.length,0);
        try{assert.equal((await call('thread/resume',scope)).thread.id,threadId);return true;}
        catch(e){assert.equal(e.rpcCode,-32600);assert.equal(e.writerThreadId,threadId);assert.equal(e.reason,'dispatch');
          assert(!e.message.includes(threadId));return false;}
      };
      assert.equal(await acquire(),false);
      const verify=async rpc=>{const row=(await rpc('thread/read',{threadId,includeTurns:false})).thread;
        assert.equal(row.id,threadId);assert.equal(row.cwd,root);assert.equal(row.threadSource,'pico:diagnostic:lead');};
      const result=await continueLead({call,threadId,input,receiptKey:'temporary',verify,acquire,
        signal:AbortSignal.timeout(14000),progress:()=>{},sleep:async()=>{
          assert(++release<24);
          if(release===2){
            const queued=await owner.call('thread/queue/list',{threadId});
            assert.equal(queued.data.length,1);
            assert.equal(queued.data[0].input[0].text,input[0].text);seen=true;
            await owner.close();owner=null;
          }
        },run:async()=>{
          const queue=await call('thread/queue/list',{threadId});
          assert.equal(queue.data.length,0);deliveries++;return 'transport-only';
        }});
      assert.equal(result,'transport-only');assert.equal(deliveries,1);assert.equal(seen,true);
      assert.equal((await guest.call('thread/turns/list',{threadId,limit:1,itemsView:'summary'})).data.length,0);
    }finally{await guest?.close();await owner?.close();}
  });
}

function resourceView(current,unknown=false){
  const row=current.dispatches[0];
  const entry={taskId,dispatchId:row.dispatchId,attempt:row.attempt,resourceId:'browser:offline',
    owner:{taskId,dispatchId:'prd-'+'d'.repeat(24),attempt:1}};
  if(unknown){entry.owner=null;entry.issue='RESOURCE_OWNER_UNKNOWN';}
  current.mode='chat';
  Object.assign(current.dispatchQueue,{action:'wait_resource',next:null,waiting:[entry]});
}
test('verified resource becomes available and is re-read before launch',async t=>{
  let waits=0;
  const r=await cycle(t,{size:1,other:{resuming:false},read:({current})=>{if(!waits)resourceView(current);},
    wait:({history})=>{waits++;history.push('wait');return {taskId,action:'claim'};}});
  assert.deepEqual(r.history,['L','wait','W1','L']);assert.equal(waits,1);
});
test('unknown owner is reported once without waiting, releasing or claiming',async t=>{
  const r=await cycle(t,{size:1,other:{resuming:false},read:({current})=>resourceView(current,true)});
  assert.deepEqual(r.history,['L','L']);assert.equal(r.gates.length,0);
});
test('pause after a resource wait stops before dispatch',async t=>{
  await cycle(t,{size:1,other:{resuming:false},read:({current})=>resourceView(current),
    wait:({ctrl})=>{ctrl.abort();return {taskId,action:'claim'};},proceed:async(job,{history})=>{
      await assert.rejects(job);assert.deepEqual(history,['L']);
    }});
});
test('review queue revisits incomplete design once and re-reads newly prepared work',async t=>{
  const r=await cycle(t,{size:1,other:{resuming:false},read:({current,history})=>{
    current.mode='chat';
    if(history.length===1){current.dispatches=[];current.workItems=[{code:'DESIGN_CASE',criterionId:'local-0'}];
      Object.assign(current.dispatchQueue,{action:'review',next:null});}
  }});
  assert.deepEqual(r.history,['L','L','W1','L']);assert(r.leadInputs[1].prompt.includes('不确定'));
});
test('unchanged outstanding samples reach a report without a prompt loop',async t=>{
  const r=await cycle(t,{size:1,other:{resuming:false},read:({current})=>{
    current.mode='chat';current.dispatches=[];current.workItems=[{code:'DESIGN_CASE',criterionId:'local-0'}];
    current.knowledge={status:'incomplete',code:'PENDING'};
    Object.assign(current.dispatchQueue,{action:'review',next:null});
  }});
  assert.deepEqual(r.history,['L','L']);assert.equal(r.gates.length,0);
  assert(r.leadInputs.at(-1).prompt.includes('未覆盖'));assert(r.leadInputs.at(-1).prompt.includes('需求未明确项'));
});
test('review also reconciles stale knowledge and rechecks the authoritative result',async t=>{
  let reads=0;
  const r=await cycle(t,{size:1,read:({current,received})=>{
    if(!received)return;
    current.mode='chat';current.knowledgeComplete=false;current.reportDigest='b'.repeat(64);
    current.knowledge={status:'incomplete',code:'STALE'};reads++;
  }});
  assert.deepEqual(r.history,['W1','L','L']);assert.equal(reads,2);assert(r.leadInputs.at(-1).prompt.includes('知识回执'));
});

// Exercise runPrd all the way to its report writer without calling an agent,
// a project bridge, any account, or a real test target.
const {runPrd}=await load('qa-run');
for(const unresolved of [false,true]){
  test('runPrd reaches report and keeps outstanding evidence honest / '+(unresolved?'partial':'complete'),async t=>{
    const workspace=await fresh(t),controller=new AbortController();
    const home=join(workspace,'local'),rt=join(workspace,'runtime');
    for(const d of [home,rt,join(workspace,'cases'),join(workspace,'work')])await mkdir(d);
    for(const f of ['agent.mjs','regression-mcp.mjs','qa-service.mjs','AGENTS.md','work/chat-prd.mjs'])
      await writeFile(join(workspace,f),'');
    const config={workspace,values:{}},scope={environment:'qa',subject:'offline'};
    const choice={needs:['web'],detected:['web'],adjusted:false,note:'',analysis:'',approvedQaOrders:false};
    const rows=[],trace=[],steps=[];
    const base={taskId,mode:'chat',title:'offline',registered:true,scope,gaps:[],runCount:0,regression:[],
      criteria:[1,2,3].map(i=>({criterionId:'item'+i,verification:'blackbox',channel:'web',status:'UNCOVERED'}))};
    const project=async(o,args)=>{
      assert.equal(o.cwd,workspace);
      if(args[0]==='report'){
        assert.deepEqual(args,['report',taskId,'--write']);trace.push('report');return {written:true};
      }
      assert.deepEqual(args,['chat-prd','--resume',taskId]);
      const next=rows.find(row=>row.status==='queued'),end=rows.length===3&&!next;
      const action=next?'claim':!end?'empty':unresolved?'review':'done';
      const complete=end&&!unresolved;
      return structuredClone({...base,dispatches:rows,workItems:[],
        testingComplete:complete,knowledgeComplete:complete,overallStatus:complete?'PASS':'BLOCKED',
        knowledge:complete?{status:'complete'}:{status:'incomplete',code:'PENDING'},
        dispatchQueue:{taskId,action,next:next?{taskId,dispatchId:next.dispatchId,attempt:1}:null,running:[],waiting:[],unresolved:[]}});
    };
    const lead=randomUUID();
    const codex=async o=>{
      if(o.chatRole==='lead'){
        trace.push('lead');o.progress({threadId:lead});
        if(!rows.length){
          for(const i of [1,2,3])rows.push({taskId,dispatchId:'prd-'+String(i).padStart(24,'d'),current:true,attempt:1,
            title:'offline',scenario:'operations-web',criterionId:'item'+i,verification:'blackbox',status:'queued'});
        }else assert(rows.every(r=>o.prompt.includes(r.dispatchId)));
        return 'offline';
      }
      const row=rows.find(r=>r.dispatchId===o.workerKey.dispatchId);
      assert.equal(row.status,'queued');const id=randomUUID();o.progress({threadId:id});trace.push(row.criterionId);
      Object.assign(row,{chatId:id,status:unresolved&&row.criterionId==='item3'?'BLOCKED':'PASS',
        summary:'offline only',receiptPath:'isolated',receiptDigest:row.dispatchId.slice(4).padStart(64,'a')});
      return 'offline';
    };
    const out=await runPrd({config,rt,home,id:taskId,signal:controller.signal,codex,project,login:async()=>{},
      sync:async()=>{},inspect:async()=>'offline only',confirmDevices:async()=>choice,progress:p=>{if(p.step)steps.push(p.step);},
      deployApi:()=>{throw Error('no external deployments');}});
    assert.deepEqual(trace,['lead','item1','item2','item3','lead','report'],JSON.stringify([out.state,out.step,out.output?.slice(0,120),trace]));
    assert.equal(out.state,unresolved?'waiting':'finished');
    if(unresolved)assert.match(out.step,/本轮报告已生成，未覆盖项待补证/);
    assert(steps.includes('核对回执与报告'));
  });
}

test('already active desktop is queued without resume, interrupt or private ownership',async()=>{
  const x=fixture();
  x.tick=n=>{if(n===19)x.turns=[makeTurn(x.queue.shift())];};
  const answer=await x.run({verify:async()=>({status:{type:'active'}}),acquire:async()=>assert.fail('must not acquire')});
  assert.equal(answer,'done');assert.equal(x.count('add'),1);assert.equal(x.count('delete'),0);
});
test('private delivery gets a stable client ID for exact receipt replay detection',async()=>{
  const x=fixture();let nonce;
  assert.equal(await x.run({acquire:async()=>true,run:async id=>{nonce=id;return 'ok';}}),'ok');
  assert.match(nonce,/^[0-9a-f-]{36}$/);
  x.turns=[makeTurn({clientUserMessageId:nonce,input})];
  assert.equal(await x.run({acquire:async()=>assert.fail('no replay')}),'done');
  assert.equal(x.writes,0);assert.equal(x.count('add'),0);
});
test('original receipt changing between collection and the fresh plan cannot authorize its successor',async t=>{
  await cycle(t,{size:2,read:({current,received})=>{if(received===1)current.dispatches[0].receiptDigest='different';},
    proceed:async(job,{history})=>{await assert.rejects(job);assert.deepEqual(history,['W1']);}});
});
test('a resource timeout triggers one review, then resumes when the resource is released',async t=>{
  let waits=0;
  const r=await cycle(t,{size:1,other:{resuming:false},read:({current})=>{if(waits<2)resourceView(current);},
    wait:({history})=>{waits++;history.push('wait');return waits===1?{taskId,action:'wait_resource',timedOut:true}:{taskId,action:'claim'};}});
  assert.deepEqual(r.history,['L','wait','L','wait','W1','L']);assert.equal(waits,2);
});
test('resource wait result from another task is rejected',async t=>{
  await cycle(t,{size:1,other:{resuming:false},read:({current})=>resourceView(current),
    wait:()=>({taskId:'other',action:'claim'}),proceed:async(job,{history})=>{
      await assert.rejects(job);assert.deepEqual(history,['L']);
    }});
});
