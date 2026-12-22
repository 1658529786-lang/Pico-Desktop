// Node 24 entry point for Codex stdio and the optional project terminal.
// stdout belongs exclusively to the selected CLI/MCP transport.
import {resolve,join,relative} from 'node:path';
import {iosPort} from '../shared/schema.mjs';
import {realpath} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadConfig,validateProject,executionEnv} from './config.mjs';

import {activeHome} from './storage.mjs';
import {bridgeTicket,claimDisplay,localTicketCommand,ticketConfig,ticketEnv} from './task-bridge.mjs';
const [inputHome,expected,kind,...rawArgs]=process.argv.slice(2);
const rt=fileURLToPath(new URL(process.platform==='darwin'?'../../rt/':'../../../rt/',import.meta.url));
async function main(){
  const home=await activeHome(inputHome);
  if(!home||!expected||!['agent','mcp','gitlab','service','appium','dms','ios','data','android'].includes(kind))throw new Error('请选择已登记的项目入口。');
  const dir=await validateProject(expected);
  const {args,input}=bridgeTicket(kind,rawArgs);
  if(kind==='agent'&&args[0]==='worker-dispatch'&&args[1]==='page'){
    if(args.length!==3||args[2]!=='-'||relative(await realpath(process.cwd()),dir))throw Error('请从原项目读取当前派单页面。');
    process.stdout.write(JSON.stringify({status:'BLOCKED',reason:'desktop',message:'本轮页面由已登记的执行会话通过 Pico 自动接续原授权通道。此入口不操作页面。'})+'\n');
    return;
  }
  if(['mcp','gitlab'].includes(kind)&&relative(await realpath(process.cwd()),dir)!=='')
    throw Error('MCP 工作目录和所选项目不同，请在 Pico 的连接管理中更新路径。');
  const local=localTicketCommand(kind,args);
  const config=local?await ticketConfig(home,dir):await loadConfig(home);
  if(!config || relative(expected,config.workspace)!=='')throw new Error('项目已切换，请在 Pico 中重新连接此目录。');
  if(kind==='gitlab'){
    const {runConnector}=await import('./gitlab-mcp.mjs');
    return runConnector({rt,home,expected:config.workspace});
  }
  if(process.env.PICO_CONNECTION_CHECK!=='1'&&config.syncNotes&&config.enabled.includes('gitlab')&&config.values.GITLAB_PAT&&['agent','mcp'].includes(kind)){
    const [{TeamLibrary},{runtimePaths}]=await Promise.all([import('./team.mjs'),import('./config.mjs')]);
    const team=new TeamLibrary({home,config,git:runtimePaths(rt).git});
    let timer;
    const sync=team.init().then(()=>team.sync()).catch(()=>{});
    await Promise.race([sync,new Promise(ok=>{timer=setTimeout(ok,2400);})]);clearTimeout(timer);
  }
  if(!local&&(process.env.PICO_MINI_PROFILE||config.enabled.includes('mini')&&!config.values.QA_WECHAT_DEVTOOLS_DIR)&&process.env.PICO_CONNECTION_CHECK!=='1'){
    const {discoverWechat}=await import('../shared/local-tools.mjs');
    await discoverWechat();
  }
  const env=executionEnv(rt,config,process.env,kind);
  if(local)ticketEnv(config,env);
  if(['agent','mcp'].includes(kind)&&/^chat-prd-[a-f0-9]{64}$/.test(process.env.PICO_APPROVED_PRODUCTION))
    env.PICO_APPROVED_PRODUCTION=process.env.PICO_APPROVED_PRODUCTION;
  if(!local&&process.env.PICO_MINI_PROFILE&&['agent','mcp'].includes(kind)){
    const {applyMiniSession}=await import('./mini-runtime.mjs');
    if(!await applyMiniSession({home,config,env}))env.PICO_MINI_RECHECK='1';
  }
  const target={agent:'agent.mjs',service:'qa-service.mjs',mcp:'regression-mcp.mjs',dms:'regression-mcp.mjs',
    appium:'work/start-appium-http.mjs',data:'work/test-data-cli.mjs',android:'work/check-android-connection.mjs'};
  const command=kind==='ios'?env.HOSPITAL_IOS_INSPECTOR_PYTHON:process.execPath;
  const argv=kind==='ios'?['-m','pymobiledevice3','webinspector','cdp','--host','127.0.0.1','--port',String(iosPort(config))]:
    [join(dir,target[kind]),...(kind==='dms'?['--dms-only']:args)];
  if(kind==='agent'&&args[0]==='search-knowledge'&&args[1]==='--pico-read-matches'){
    if(relative(await realpath(process.cwd()),dir))throw Error('请从原项目检索业务知识。');
    const {projectLookup}=await import('./knowledge-batch.mjs');
    const value=await projectLookup({dir,env,args:args.slice(2),config});
    process.stdout.write(JSON.stringify(value)+'\n');
    return;
  }
  const child=spawn(command,argv,{cwd:dir,env,windowsHide:true,stdio:input?['pipe','pipe','inherit']:'inherit'});
  if(input){
    let text='',over=false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(over)return;
      if(text.length+chunk.length>2*1024**2){over=true;text='';return;}
      text+=chunk;
    });
    child.once('close',code=>{
      if(code!==0||process.exitCode)return;
      try{
        const view=claimDisplay(JSON.parse(text),JSON.parse(input),process.env.CODEX_THREAD_ID);
        process.stdout.write(JSON.stringify(view)+'\n');
      }catch{
        process.stderr.write('未能核对本轮领取回执，请先检查项目中的派单状态，不要再次领取。\n');
        process.exitCode=1;
      }
    });
    child.stdin.on('error',()=>{process.exitCode=1;});
    child.stdin.end(input+'\n');
  }
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(child.exitCode===null)child.kill(signal);});
  child.once('error',()=>{process.stderr.write('无法启动内置执行器，请检查安装和配置。\n');process.exitCode=1;});
  child.once('exit',code=>{process.exitCode=process.exitCode||(code??1);});
}
try{await main();}catch(e){process.stderr.write(e.message+'\n');process.exitCode=1;}
