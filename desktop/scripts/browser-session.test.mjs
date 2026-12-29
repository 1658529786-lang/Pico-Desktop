import {modalBlocker} from './prepare-playwright-connector.mjs';
// Filesystem fixtures only. Do not contact an extension or read user's config.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,realpath,rm,writeFile,link,readdir} from 'node:fs/promises';
import {extensionIdentity,registeredExtension,sameBrowserRule,extensionCheck,extensionSteps} from '../main/browser-session.mjs';
import {desktopBrowserRule,desktopDispatch} from '../main/desktop-web.mjs';
import {windowGuidance} from '../main/web-login.mjs';
import {installRules,mergeRules} from './install-browser-rules.mjs';
import {connectorFile,selfConnector,isReviewedConnector} from './self-browser.mjs';
import {checkMacInputs} from './self-mac.mjs';

const session='Pico-0000111122223333';
const entry=fileURLToPath(new URL('../extension/cli.js',import.meta.url));
const options=['--extension','--browser','chrome','--profile-dir-name','Default','--background',
  '--session-name',session,'--resume-session','--timeout-action','10000','--no-webmcp','--cdp-timeout','90000'];
const config={command:process.execPath,args:[entry,...options]};
const expected={browser:'chrome',profile:'Default',session};
const section=(server=config,name='playwright-extension')=>'[mcp_servers.'+name+']\n'+
  Object.entries(server).map(([key,value])=>key+' = '+JSON.stringify(value)).join('\n')+'\n';
async function homeFor(t){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'pico-session-')));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const home=join(folder,'home'),project=join(folder,'Project Files');
  await mkdir(home);await mkdir(join(project,'.codex'),{recursive:true});
  return {home,project,local:join(project,'.codex','config.toml'),global:join(home,'config.toml')};
}
test('the same original-window rule covers desktop pickup and login recovery',()=>{
  for(const channel of [desktopBrowserRule,windowGuidance])assert.ok(channel.includes(sameBrowserRule));
  for(const term of ['原用户配置','原窗口','普通后台标签','不重放','另开独立','不切换账号'])assert.ok(sameBrowserRule.includes(term));
  assert.match(extensionCheck,/playwright-extension/);assert.match(extensionSteps,/核对实际结果/);
  const rules=mergeRules('');
  for(const phrase of ['当前快照的控件引用','按目标行或弹窗区分','页面变化后重新定位','异步加载只等目标状态','两次快照相同就查目标区域']){
    assert.ok(extensionSteps.includes(phrase));
    assert.ok(rules.includes(phrase));
  }
});
test('an occupied editor is preserved and only a navigation-safe case can use another tab',()=>{
  for(const phrase of ['沿用刚列出的标签','保留现场','本单允许导航且无未决操作','同一应用空闲标签','切换后核实身份、权限和目标'])
    assert.ok(extensionSteps.includes(phrase));
  assert.ok(extensionSteps.indexOf('同一应用空闲标签')<extensionSteps.indexOf('均不可用才在原窗口新开'));
  assert.ok(mergeRules('').includes(extensionSteps));
});
test('Windows, macOS and the packaged extension select only the existing route',()=>{
  for(const server of [config,
    {command:'C:\\Program Files\\nodejs\\node.exe',args:['C:\\Pico\\node_modules\\@playwright\\mcp\\cli.js',...options]},
    {command:'/opt/bin/node',args:['/opt/pico/node_modules/@playwright/mcp/cli.js',...options]},
    {command:'npx.cmd',args:['--yes','@playwright/mcp@1.2.3',...options]}]){
    assert.deepEqual(extensionIdentity({...server,env:{UNUSED:'ignore'}}),expected);
    assert.deepEqual(extensionIdentity({...server,args:server.args.map(a=>a==='chrome'?'msedge':a==='Default'?'Profile 9':a)}),
      {...expected,browser:'msedge',profile:'Profile 9'});
  }
});
test('no overrides for disabled tools, arbitrary commands or different contexts',()=>{
  for(const change of [{enabled:false},{command:'other'},{url:'https://example.invalid'},
      {enabled_tools:['browser_snapshot']},{disabled_tools:['browser_tabs']},{enabled_tools:'browser_tabs'},
      {args:['cli.js',...options]},{args:['/other/extension/cli.js',...options]},
      {command:'npx',args:['@other/mcp',...options]},{args:null}]){
    assert.equal(extensionIdentity({...config,...change}),undefined);
  }
  for(const arg of ['--extension','--background','--resume-session','--browser','--profile-dir-name','--session-name']){
    assert.equal(extensionIdentity({...config,args:config.args.filter(a=>a!==arg)}),undefined);
  }
  for(const extra of [['--isolated'],['--headless'],['--user-data-dir','ignored'],['--config','file'],
      ['--cdp-endpoint','ignored'],['--extension'],['--browser','msedge'],['--timeout-settle','NaN']]){
    assert.equal(extensionIdentity({...config,args:[...config.args,...extra]}),undefined);
  }
});
test('registration is project specific, conflicts and malformed files leave the relay intact',async t=>{
  const {project,home,local,global}=await homeFor(t);
  const active=()=>registeredExtension(project,home);
  assert.equal(await active(),false);
  await writeFile(local,section({...config,cwd:project}));assert.equal(await active(),true);
  await writeFile(global,section());assert.equal(await active(),true);
  for(const text of [section({...config,enabled:false}),section({...config,cwd:home}),
    section({...config,args:config.args.map(a=>a===session?'other':a)}),section(config,'playwright_extension'),
    section({...config,args:config.args.map(a=>a==='chrome'?'msedge':a)}),
    section({...config,args:config.args.map(a=>a==='Default'?'Profile 2':a)}),'invalid toml [',' '.repeat(1024*1024+1)]){
    await writeFile(global,text);assert.equal(await active(),false);assert.equal(await readFile(global,'utf8'),text);
  }
  await rm(local);await writeFile(global,section());assert.equal(await active(),true);
});
test('standalone rule installation is opt-in and preserves a UTF-8 BOM and CRLF',async t=>{
  const {home}=await homeFor(t);
  const file=join(home,'AGENTS.md');
  assert.equal(await installRules(home,false),'pending');assert.deepEqual(await readdir(home),[]);
  const prefix='\uFEFF# Project instructions\r\nlocal text\r\n';
  await writeFile(file,prefix);
  assert.equal(await installRules(home,true),'installed');
  const installed=await readFile(file,'utf8');
  assert.ok(installed.startsWith(prefix));assert.ok(installed.includes(sameBrowserRule));
  assert.doesNotMatch(installed,/(?<!\r)\n/);
  assert.equal(await installRules(home,true),'current');assert.equal(await readFile(file,'utf8'),installed);
  assert.equal(mergeRules(installed+'suffix'),installed+'suffix');
  assert.equal(mergeRules(installed.replace(sameBrowserRule,'old')),installed);
  assert.throws(()=>mergeRules(installed+installed));assert.throws(()=>mergeRules('<!-- Pico browser session -->'));
  await link(file,join(home,'linked.txt'));await assert.rejects(installRules(home,true));
});
test('standalone check and installation honor CODEX_HOME without a Pico checkout',async t=>{
  const {home,project}=await homeFor(t);
  const path=join(project,'scripts','install-browser-rules.mjs');
  for(const name of ['scripts/install-browser-rules.mjs','main/browser-policy.mjs']){
    await mkdir(join(project,name.split('/')[0]),{recursive:true});
    await writeFile(join(project,name),await readFile(new URL('../'+name,import.meta.url)));
  }
  const run=arg=>execFileSync(process.execPath,[path,arg],{encoding:'utf8',env:{...process.env,CODEX_HOME:home}}).trim();
  assert.equal(run('--check'),'pending');assert.equal(run('--install'),'installed');assert.equal(run('--check'),'current');
  assert.deepEqual(await readdir(home),['AGENTS.md']);
});
test('unknown Playwright files cannot be substituted in either image',()=>{
  const fake=Buffer.from('not a connector');
  assert.throws(()=>selfConnector(fake),/Review changed/);
  assert.equal(isReviewedConnector(fake),false);
  for(const name of [connectorFile,connectorFile+'.other','extension/cli.js'])
    assert.throws(()=>checkMacInputs(new Map([[name,fake]])),/Unreviewed Mac resource/);
});

function dispatchFixture({direct=false,linked=false,race=false}={}){
  const threadId='test-owner',waits=[],calls=[];
  let queue=[],row={state:'queued'},starts=0;
  const call=async(method,args)=>{
    calls.push(method);
    assert.equal(args.threadId,threadId);
    if(method==='thread/queue/list')return {data:queue.slice()};
    if(method==='thread/turns/list')return {data:[]};
    if(method==='thread/queue/add'){
      const queuedSubmission={id:'one',...args};queue.push(queuedSubmission);return {queuedSubmission};
    }
    if(method==='thread/queue/delete'){
      assert.equal(args.queuedSubmissionId,'one');assert.equal(queue.length,1);
      queue=[];
      if(race){row={state:'completed',chatId:threadId};return {deleted:false};}
      return {deleted:true};
    }
    throw Error(method);
  };
  const startWorker=async()=>{
    assert.equal(queue.length,0);assert.equal(row.state,'queued');starts++;
    row={state:'completed',chatId:threadId};return 'verified';
  };
  const run=extra=>desktopDispatch({threadId,direct,linked,call,inspect:async()=>row,startWorker,
    input:[{type:'text',text:'test'}],signal:new AbortController().signal,progress:()=>{},
    sleep:async ms=>{waits.push(ms);assert.ok(waits.length<10);},...extra});
  return {run,calls,waits,starts:()=>starts};
}
for(const [mode,ms] of [['direct',40],['linked',400],['desktop',1600]]){
  test(mode+' scheduling keeps the withdrawal and ownership checks',async()=>{
    const job=dispatchFixture({[mode]:true});
    assert.equal(await job.run(),'verified');assert.equal(job.starts(),1);
    assert.deepEqual(job.waits,[ms,ms,ms,ms]);
    assert.equal(job.calls.filter(x=>x==='thread/queue/delete').length,1);
    assert.equal(job.calls.at(-1),'thread/turns/list');
  });
}
test('a racing pickup never starts a second worker',async()=>{
  const job=dispatchFixture({direct:true,race:true});await job.run();assert.equal(job.starts(),0);
});
test('a different active owner prevents extension pickup',async()=>{
  const job=dispatchFixture({direct:true});
  await assert.rejects(job.run({inspect:async()=>({state:'running',chatId:'other'})}));
  assert.equal(job.starts(),0);assert.equal(job.calls.length,0);
});
test('existing manual browser policy is never overwritten or duplicated',()=>{
  const first='## 浏览器用例执行规则\n同一个浏览器和原用户配置，原窗口中新开普通标签页。不得另开独立窗口。按原用户配置重新打开。'+
    '不重复执行结果不明的操作。不自动切换账号，不复制登录凭据，不修改令牌或扩大已有授权范围。\n';
  const second='## 浏览器用例编写与执行\n使用 playwright-extension。分开操作和验收，注明控件可见名称。同一页面只由一个执行方操作。\n';
  const content=first+second+'## Project\nOther notes';
  assert.equal(mergeRules(content),content);
  assert.ok(mergeRules(first).startsWith(first));
  assert.ok(mergeRules(first).includes(sameBrowserRule));
});

import {namedPico,originalBrowser,sharedContext,existingTab} from './browser-context.mjs';
const proper={sessionName:session,extension:true,background:true,resumeSession:true,browser:{launchOptions:{}}};
test('only the intended original browser and profile are eligible',()=>{
  assert.equal(namedPico(proper),true);assert.equal(namedPico({sessionName:'unrelated'}),false);
  for(const browser of ['chrome','msedge'])for(const profileDirName of ['Default','Profile 12']){
    const cli={browser,profileDirName};
    const url='extension://'+browser+'/'+encodeURIComponent(profileDirName);
    originalBrowser(proper,cli,url);
    for(const bad of [url+'?userDataDir=temp',url+'#other','extension://other/Default']){
      assert.throws(()=>originalBrowser(proper,cli,bad),/PICO_BROWSER_ROUTE/);
    }
    for(const change of [{extension:false},{background:false},{resumeSession:false},{tabGroup:false},
        {closeTabsOnDisconnect:true},{browser:{isolated:true}},{browser:{remoteEndpoint:'x'}},
        {browser:{userDataDir:'x'}},{browser:{cdpEndpoint:'http://example.invalid'}},{browser:{cdpHeaders:{x:1}}}]){
      assert.throws(()=>originalBrowser({...proper,...change},cli,url),/PICO_BROWSER_ROUTE/);
    }
  }
  sharedContext('default');sharedContext(undefined);assert.throws(()=>sharedContext('other'),/PICO_BROWSER_CONTEXT/);
});
function originalTabs(){
  const state={selected:0,messages:0,checked:0},url='https://example.invalid/app/view?case=2#one';
  const make=(href=url)=>({page:{isClosed:()=>false,url:()=>href}});
  const list=[make(),make(url+'-two')];
  const ctx={config:proper,tabs:()=>list,checkUrlAllowed:value=>{state.checked++;assert.ok(value.startsWith('https://example.invalid/'));},
    selectTab:async i=>{state.selected++;const item=list[i];state.onSelect?.(item);return item;}};
  const reuse=(value=url)=>existingTab(ctx,{url:value},{addTextResult:()=>{state.messages++;}});
  return {state,list,make,reuse,url,ctx};
}
test('a unique authorized full URL reuses the page without navigation',async()=>{
  const {state,reuse,url}=originalTabs();assert.equal(await reuse(url.replace('invalid','invalid:443')),true);
  assert.deepEqual(state,{selected:1,messages:1,checked:1});
});
test('do not guess between similar links or bypass the existing URL check',async()=>{
  const {state,reuse,url,ctx}=originalTabs();
  for(const value of ['about:blank',url.replace('app','app2'),url.replace('case=2','case=3'),url+'x','']){
    assert.equal(await reuse(value),false);
  }
  assert.equal(state.selected,0);assert.equal(state.messages,0);
  ctx.checkUrlAllowed=()=>{throw Error('disallowed');};await assert.rejects(reuse(),/disallowed/);
});
for(const variant of ['duplicate','crash','isolated','closed','changed','replaced']){
  test('recover original tab safely on '+variant,async()=>{
    const {list,make,state,reuse}=originalTabs();
    if(variant==='duplicate')list.push(make());
    if(variant==='crash')list[0].crashed=true;
    if(variant==='isolated')list[0].isolatedContext='different';
    if(variant==='closed')state.onSelect=t=>{t.page.isClosed=()=>true;};
    if(variant==='changed')state.onSelect=t=>{t.page.url=()=>'https://example.invalid/app/something-else';};
    if(variant==='replaced')state.onSelect=()=>{list[0]=make();};
    await assert.rejects(reuse(),/PICO_TAB_/);assert.equal(state.messages,0);
    assert.equal(state.selected,state.onSelect?1:0);
  });
}

const mask='<div class="ant-drawer-mask">';
test('only active, resumed Pico extension pointer actions track obstructions',()=>{
  for(const flag of ['--extension','--background','--resume-session','--session-name'])
    assert.equal(modalBlocker(options.filter(a=>a!==flag),'click',{}),undefined);
  for(const opts of [{force:true},{trial:true}])assert.equal(modalBlocker(options,'click',opts),undefined);
  assert.equal(modalBlocker(options,'move',{}),undefined);
  assert.equal(modalBlocker(options.map(a=>a===session?'unrelated':a),'click',{}),undefined);
  assert.equal(modalBlocker(null,'hover',{}),undefined);
});
test('same pre-input modal must persist for three retries and the full time floor',()=>{
  for(const description of [mask,'<div class="ant-modal-wrap">','<div class="el-dialog__wrapper">','<div class="v-modal">']){
    for(const action of ['click','hover']){
      const check=modalBlocker(options,action,{});
      assert.equal(check(description,0,0),false);
      assert.equal(check(description,1,800),false);
      assert.equal(check(description,2,1799),false);
      assert.equal(check(description,3,1800),true);
    }
  }
});
test('open dialog portals stop only after stable pre-input interference',()=>{
  const portal='<div role="dialog" data-state="open" data-dismissable-layer="" class="panel…';
  const hit='<div class="content"> from '+portal+' subtree';
  for(const action of ['click','hover']){
    const track=modalBlocker(options,action,{});
    assert.equal(track(hit,0,0),false);
    assert.equal(track(hit,1,900),false);
    assert.equal(track(hit,2,1800),true);
  }
  for(const other of [portal.replace('open','closed'),portal.replace('dialog','listbox'),
    portal.replace('layer=""','layer="false"'),portal.replace('data-state','data-other'),
    portal.replace('class','aria-hidden="true" class'),portal.replace('class','aria-modal="false" class'),
    portal.replace('class','aria-busy="true" class'),portal.replace('class','class="loading" title'),
    '<div role="dialog"> from <div data-state="open" data-dismissable-layer=""> subtree']){
    const check=modalBlocker(options,'click',{});
    for(let n=0;n<4;n++)assert.equal(check(other,n,n*1100),false);
  }
});
test('loading, nonconsecutive hits, time regressions and changed masks preserve waiting',()=>{
  for(const other of ['<div>','<div class="ant-modal-wrap">','loading '+mask,mask+' aria-busy','progressbar '+mask,undefined]){
    const check=modalBlocker(options,'click',{});
    assert.equal(check(mask,0,0),false);
    assert.equal(check(mask,1,2100),false);
    assert.equal(check(other,2,2250),false);
    assert.equal(check(mask,3,2400),false);
    assert.equal(check(mask,5,4500),false);
    assert.equal(check(mask,6,7100),false);
    assert.equal(check(mask,7,3000),false);
    assert.equal(check(mask,8,5200),false);
    assert.equal(check(mask,9,5300),true);
  }
});
test('after any input the early exit is closed for the rest of that action',()=>{
  const check=modalBlocker(options,'click',{});
  assert.equal(check(mask,0,100),false);
  assert.equal(check(mask,1,200),false);
  assert.equal(check('',-1,0),false);
  for(let i=2;i<12;i++)assert.equal(check(mask,i,i*1500),false);
});
