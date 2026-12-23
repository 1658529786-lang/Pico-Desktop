// Hermetic transport only. Ephemeral home, fixed SSE reply on loopback,
// no user session, business data, credentials, renderer or real model.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,realpath,rm,writeFile,mkdir,readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
const main=resolve(process.argv[2]||join(import.meta.dirname,'../main'));
const {connectCodex}=await import(pathToFileURL(join(main,'codex-client.mjs')));
const {continueLead}=await import(pathToFileURL(join(main,'lead-continuation.mjs')));
// Native integration is opt-in. Use explicit paths to two trusted app-server binaries.
const [picoBin,desktopBin]=process.argv.slice(3);
const answer='LOCAL_TRANSPORT_OK';
async function loopback(t){
  let calls=0;
  const s=createServer((req,res)=>{
    req.resume();
    if(req.method!=='POST'||!req.url.startsWith('/v1/responses')){
      res.writeHead(404);res.end();return;
    }
    calls++;
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'close'});
    const send=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
    const id='resp_'+randomUUID();
    const item={id:'msg_'+randomUUID(),type:'message',role:'assistant',status:'completed',
      phase:'final_answer',content:[{type:'output_text',text:answer,annotations:[]}]};
    send('response.created',{response:{id,status:'in_progress',output:[]}});
    send('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',content:[]}});
    send('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:answer});
    send('response.output_item.done',{output_index:0,item});
    send('response.completed',{response:{id,status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}});
    res.end();
  });
  await new Promise((ok,fail)=>{s.once('error',fail);s.listen(0,'127.0.0.1',ok);});
  t.after(()=>s.close());
  return {base:'http://127.0.0.1:'+s.address().port+'/v1',count:()=>calls};
}
async function fixture(t,bin,source='pico:diagnostic:lead'){
  const service=await loopback(t);
  const root=await realpath(await mkdtemp(join(tmpdir(),'pico-queue-offline-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const home=join(root,'protocol');
  await mkdir(home,{recursive:true});
  const cfg=['model_provider = "localtest"','model = "gpt-5.4"','[model_providers.localtest]',
    'name = "Loopback fixture"','base_url = "'+service.base+'"','wire_api = "responses"',
    'requires_openai_auth = false','supports_websockets = false','request_max_retries = 0','stream_max_retries = 0'].join('\n');
  await writeFile(join(home,'config.toml'),cfg);
  const env={HOME:root,CODEX_HOME:home,TMPDIR:root+'/',PATH:'/usr/bin:/bin:/usr/sbin:/sbin',
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'};
  const signal=AbortSignal.timeout(51000);
  const conn=b=>connectCodex({cwd:root,bin:b,env,queueAccess:true,chatRole:'lead',signal,progress:()=>{}});
  const owner=await conn(bin);
  const loaded=await owner.call('thread/start',{cwd:root,ephemeral:false,threadSource:source});
  t.after(()=>owner.close());
  assert.equal(loaded.modelProvider,'localtest');
  const threadId=loaded.thread.id,scope={threadId,cwd:root,excludeTurns:true};
  assert.equal(loaded.thread.threadSource,source);
  const seed=await owner.run({threadId,input:[{type:'text',text:'Initialize isolated loopback fixture.'}]});
  assert.equal(seed,answer);assert.equal(service.count(),1);
  const other=await conn(picoBin);
  return {service,threadId,scope,owner,other,signal};
}
for(const [name,bin] of [['desktop',desktopBin],['bundled',picoBin]]){
  test('native automatic queue pickup without private turn/start / '+name,{timeout:60000,skip:!bin||!picoBin},async t=>{
    const {service,threadId,scope,owner,other,signal}=await fixture(t,bin);
    let submits=0,removes=0,attempts=0,first;
    const call=async(method,args)=>{
      assert(['thread/queue/list','thread/queue/delete','thread/queue/add','thread/read','thread/resume','thread/turns/list'].includes(method));
      assert.equal(args.threadId,threadId);
      if(method==='thread/queue/add')submits++;
      if(method==='thread/queue/delete')removes++;
      if(method==='thread/resume')attempts++;
      const value=await other.call(method,args);
      if(method==='thread/turns/list'&&value.data?.length===2&&!first){
        first=true;
        t.diagnostic('Native turn '+value.data[0].status+' '+value.data[0].items.map(i=>i.type+' '+Boolean(i.clientId)).join(', '));
      }
      return value;
    };
    const verify=async rpc=>{
      const {thread}=await rpc('thread/read',{threadId,includeTurns:false});
      assert.equal(thread.id,threadId);assert.equal(thread.threadSource,'pico:diagnostic:lead');
      assert.equal(thread.cwd,scope.cwd);
    };
    const acquire=async()=>{
      try{await call('thread/resume',scope);return true;}
      catch(e){assert.equal(e.writerThreadId,threadId);return false;}
    };
    try{
      const result=await continueLead({call,threadId,verify,acquire,receiptKey:'offline',signal,
        input:[{type:'text',text:'Offline queue transport diagnostic.'}],
        progress:()=>{},run:async()=>assert.fail('Private run not expected')});
      assert.equal(result,answer);assert.equal(attempts,1);
      assert.equal(service.count(),2);assert.equal(submits,1);assert.equal(removes,0);
      assert.equal((await call('thread/queue/list',{threadId})).data.length,0);
      assert.equal((await call('thread/turns/list',{threadId,limit:3,itemsView:'summary'})).data.length,2);
    }finally{
      t.diagnostic('local replies incl. initialization '+service.count()+', submitted '+submits+', removed '+removes+', resume calls '+attempts);
      await other.close();await owner.close();
    }
  });
}

// Full Pico binding and source/section checks with the same offline model.
// Only a temporary group in a throwaway CODEX_HOME is ever used.
test('Pico visibleRequirement continues a desktop-owned lead in its verified section',{timeout:60000,skip:!desktopBin||!picoBin},async t=>{
  const {visibleRequirement}=await import(pathToFileURL(join(main,'codex-visible.mjs')));
  const taskId='chat-prd-'+'c'.repeat(64);
  const {service,threadId,scope,owner,other,signal}=await fixture(t,desktopBin,'pico:'+taskId+':lead');
  const workspace=scope.cwd,config={workspace},name='Temporary local transport';
  t.after(()=>other.close());
  const {section}=await owner.call('threadSection/create',{name});
  await owner.call('thread/section/move',{threadId,sectionId:section.id});
  const folder=join(workspace,'outputs','tasks',taskId);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'pico-section.json'),JSON.stringify({version:1,taskId,sectionId:section.id,
    name,anchor:threadId,lead:threadId}));
  const requests=[],bound=[];
  const proxy={call:(m,a)=>{
    assert(['thread/read','thread/queue/list','thread/turns/list','threadSection/list','thread/resume',
      'thread/queue/add','thread/queue/delete'].includes(m));
    if(m!=='threadSection/list')assert.equal(a.threadId,threadId);
    requests.push(m);return other.call(m,a);
  },run:async()=>assert.fail('must leave desktop writer in place'),close:()=>other.close()};
  const visible=visibleRequirement({config,title:name,checkThread:async id=>assert.equal(id,threadId),
    connect:async opts=>{assert.equal(opts.queueAccess,true);return proxy;}});
  await visible.bind({taskId,title:name});
  const result=await visible.invoke({cwd:workspace,resume:threadId,signal,prompt:'Verified section in temporary local fixture',
    progress:p=>{if(p.threadId)bound.push(p.threadId);},chatRole:'lead',leadReceiptKey:'offline-readable-key'});
  assert.equal(result,answer);assert.deepEqual(bound,[threadId]);assert.equal(service.count(),2);
  assert.equal(requests.filter(m=>m==='thread/queue/add').length,1);
  assert.equal(requests.filter(m=>m==='thread/resume').length,1);
  assert.equal(requests.includes('thread/queue/delete'),false);
  const boundRow=(await owner.call('thread/read',{threadId,includeTurns:false})).thread;
  assert.equal(boundRow.section.id,section.id);assert.equal(boundRow.threadSource,'pico:'+taskId+':lead');
  assert.equal((await owner.call('thread/queue/list',{threadId})).data.length,0);
  t.diagnostic('same lead and section, desktop picked up once, zero private starts, queue empty');
});

// Instrument only throwaway stdio providers. The same build must keep normal
// MCPs available and must not start a second browser connector for a relay job.
for(const [name,bin] of [['desktop',desktopBin],['bundled',picoBin]]){
  test('only the linked worker relinquishes the duplicate connector / '+name,{timeout:35000,skip:!bin},async t=>{
    const root=await realpath(await mkdtemp(join(tmpdir(),'pico-browser-owner-')));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const probe=join(root,'stdio.mjs');
    await writeFile(probe,[
      "import {appendFileSync} from 'node:fs';",
      "appendFileSync(process.argv[2],process.argv[3]+'\\n');",
      "import {createInterface} from 'node:readline';",
      "for await(const line of createInterface({input:process.stdin})){",
      "  const {method,id,params}=JSON.parse(line);if(id===undefined)continue;",
      "  const result=method==='initialize'?{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}:{tools:[{name:'inventory',description:'Local mock',inputSchema:{type:'object'}}]};",
      "  console.log(JSON.stringify({jsonrpc:'2.0',id,result}));",
      "}"
    ].join('\n'));
    const env={HOME:root,CODEX_HOME:root,TMPDIR:root+'/',PATH:'/usr/bin:/bin:/usr/sbin:/sbin',
      HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'};
    const file=join(root,'config.toml');
    const names=['playwright-extension','playwright_extension','fixture-control'];
    const content=names.map(id=>'[mcp_servers.'+id+']\ncommand = '+JSON.stringify(process.execPath)+'\nargs = ['+[probe,join(root,'starts'),id].map(t=>JSON.stringify(t)).join(',')+']\n').join('\n');
    await writeFile(file,content);
    const check=async mode=>{
      await writeFile(join(root,'starts'),'');
      const rpc=await connectCodex({cwd:root,bin,env,queueAccess:true,browserAccess:true,chatRole:'worker',
        relayOnly:mode==='bootstrap',desktopPage:mode==='resume'?{spec:{name:'pico_desktop_tab'}}:undefined,signal:AbortSignal.timeout(13000),progress:()=>{}});
      try{
        const {thread}=await rpc.call('thread/start',{cwd:root,ephemeral:true});
        await rpc.call('mcpServerStatus/list',{threadId:thread.id,detail:'toolsAndAuthOnly'});
        // Status can list disabled registrations too. Check actual connector
        // starts, not configuration names or the number of status queries.
        const starts=await readFile(join(root,'starts'),'utf8');
        return [...new Set(starts.trim().split(/\s+/))].sort();
      }finally{await rpc.close();}
    };
    assert.deepEqual(await check('direct'),[...names].sort());
    for(const mode of ['bootstrap','resume'])
      assert.deepEqual(await check(mode),['fixture-control']);
    assert.equal(await readFile(file,'utf8'),content);
  });
}
