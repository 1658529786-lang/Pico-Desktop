import {pendingRequirement} from './requirement-key.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {executionEnv,runtimePaths,scrub,validateProject} from './config.mjs';
import {listening} from './system.mjs';
import {isId,iosPort} from '../shared/schema.mjs';
import {webAtSubmit,mergeSelection,normalizeDevices,unionDevices,reviewOrderScope,reviewScope,expandedReview} from './device-review.mjs';
import {runPrd} from './qa-run.mjs';
import {confirmedNeeds} from './readiness.mjs';
import {createRunTiming} from './run-timing.mjs';
import {toolArguments,projectAction,isProjectQuery} from './project-assistant.mjs';
import {codexEnvironment,ensureLogin,invokeCodex} from './codex-run.mjs';
import {personalTask} from './case-resume.mjs';
const guard=fileURLToPath(new URL('./stop-service.cjs',import.meta.url));
const caseRunner=fileURLToPath(new URL('./case-resume.mjs',import.meta.url));
const finalStates=new Set(['finished','failed','blocked','waiting','stopped','error','paused']);
const json=s=>{try{return JSON.parse(s);}catch{return null;}};
export const services={
  service:{label:'提测服务',entry:'qa-service.mjs',port:18765},
  mcp:{label:'回归 MCP',entry:'regression-mcp.mjs',port:18766},
  appium:{label:'Appium MCP',entry:'work/start-appium-http.mjs',port:4331},
  ios:{label:'iOS Web Inspector',port:9231}
};
export function commandFor(input,config) {
  const id=input.taskId;
  const requireId=()=>{if(!isId(id))throw new Error('请选择有效任务。');};
  const command=(label,args,extra={})=>({label,entry:'agent.mjs',args,...extra});
  switch(input.type) {
    case 'intake': {
      const body=input.body;
      if(!body||(typeof body.text!=='string'&&!body.path)||JSON.stringify(body).length>2000000) throw new Error('请填写 PRD 或选择一个文件。');
      return command('登记提测',['chat-prd','--json','-'],{stdin:JSON.stringify(body),critical:true});
    }
    case 'resume':requireId();return command('核对提测计划',['chat-prd','--resume',id]);
    case 'knowledge':requireId();return command('核对知识回执',['check-knowledge',id]);
    case 'report':requireId();return command('生成累计报告',['report',id,'--write'],{critical:true});
    case 'candidates':requireId();return command('查找候选用例',['get-requirement-candidates',id]);
    case 'queue':requireId();return command('查看当前派单',['worker-dispatch','status',id]);
    case 'search': {
      if(!input.query?.trim()||input.query.length>500)throw new Error('请填写简短的检索词。');
      return command('检索业务知识',['search-knowledge',input.query.trim()]);
    }
    case 'resumeCase':{
      if(!personalTask(id)||input.target?.taskId!==id||!isId(input.target.runId)||['run','plan'].includes(input.target.mode))
        throw Error('请从用例库的原任务继续。');
      return {label:'继续执行用例',entry:caseRunner,args:[],stdin:JSON.stringify(input.target),critical:true};
    }
    case 'plan':
    case 'run': {
      if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.caseId)|| !['ios','android',''].includes(input.platform||''))throw new Error('请选择有效的用例与终端。');
      const run=input.type==='run';
      if(input.target?.caseId!==input.caseId||input.target.platform!==(input.platform||''))throw Error('请重新选择业务场景。');
      if(run&&!personalTask(id))throw Error('个人运行请使用系统生成的独立编号。');
      return {label:run?'运行单条用例':'预览计划',entry:caseRunner,args:[],critical:run,
        stdin:JSON.stringify({...input.target,mode:input.type,...(run&&{taskId:id})})};
    }
    case 'service':case 'appium':case 'mcp':case 'ios': {
      const def=services[input.type],port=input.type==='service'?config.port:input.type==='ios'?iosPort(config):def.port;
      const args=input.type==='service'?['serve',String(port)]:input.type==='ios'?['-m','pymobiledevice3','webinspector','cdp','--host','127.0.0.1','--port',String(port)]:[];
      return {label:def.label,entry:def.entry,args,port,daemon:true};
    }
    case 'checkAndroid': {
      if(!input.serial || !/^[A-Za-z0-9._:\[\]-]{1,128}$/.test(input.serial))throw new Error('请先连接并授权 Android 手机。');
      return {label:'验证 Android 原生连接',entry:'work/check-android-connection.mjs',args:[input.serial],critical:true};
    }
    case 'checkIos': {
      if(!/^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(input.serial??'')||!/^\d+(?:\.\d+){0,3}$/.test(input.version??''))throw new Error('请先连接并信任 iPhone。');
      return {label:'验证 iPhone 原生连接',entry:'work/check-ios-connection.mjs',args:[input.serial,input.version],critical:true};
    }
    default:throw new Error('没有此运行入口。');
  }
}
function stringify(value) {
  return typeof value==='string'?value:JSON.stringify(value,null,2);
}
function formatResult(job,value,out,err,exit,preview) {
  if(job.type==='ios'&&exit!==0&&/Device is not connected|NoDeviceConnected|No device found/i.test(out+'\n'+err)){
    job.state='blocked';
    return '没有可连接的 iPhone。请用数据线连接、解锁并信任此电脑，开启 Web 检查器后重试。若指定了默认设备，请核对 UDID。';
  }
  if(job.type==='intake' && value) {
    if(!value.registered) {
      const names=ks=>(ks||[]).map(k=>({subject:'主体',environment:'环境'})[k]||k).join('、');
      job.state='blocked';
      return [value.missing?.length?'请补充'+names(value.missing):'',value.conflicts?.length?names(value.conflicts)+'与正文冲突，请拆分后重新登记。':'',value.next].filter(Boolean).join('\n');
    }
    job.taskId=value.taskId;
    return (value.created?'已登记新任务':'已接续相同内容的原任务')+' · '+value.criteria?.length+' 条验收项\n'+value.title+'\n'+value.taskId;
  }
  if(job.type==='resume'&&value)return stringify({title:value.title,scope:value.scope,overallStatus:value.overallStatus,
    testingComplete:value.testingComplete,knowledgeComplete:value.knowledgeComplete,workItems:value.workItems,criteria:value.criteria});
  if(job.type==='plan'&&value?.plan?.cases?.length===1)
    return '仅运行 1 条业务用例\n'+value.plan.cases[0].name+'\n\n'+preview;
  if(job.type==='search'&&value)return stringify(value);
  if(job.type==='report'&&exit===0)return '累计报告已更新。请从任务详情打开最新报告。';
  return value?stringify(value):[out.trim(),err.trim()].filter(Boolean).join('\n') || (exit===0?'执行已结束。':'执行器未返回详情。');
}
export class Jobs {
  constructor({rt,config,change}) {
    this.rt=rt;this.config=config;this.change=change;
    this.items=new Map();this.children=new Map();this.outputs=new Map();this.busy=new Set();this.tools=[];
    this.runs=new Map();this.draining=false;
  }
  get active(){return [...this.items.values()].filter(x=>!finalStates.has(x.state));}
  list(){return [...this.items.values()].reverse().slice(0,100).map(job=>{
    const timing=this.runs.get(job.id)?.timing;
    return timing?{...job,timing:timing.snapshot()}:job;
  });}
  async begin(opts) {
    if(this.draining)throw Error('正在准备更新，暂停启动新操作。');
    const job={id:randomUUID(),started:Date.now(),state:'starting',...opts};
    this.items.set(job.id,job);
    if(this.items.size>150)for(const [id,j] of this.items) {
      if(finalStates.has(j.state)){this.items.delete(id);this.outputs.delete(id);break;}
    }
    this.change();
    return job;
  }
  complete(job,state,output) {
    job.state=state;
    job.finished=Date.now();
    const clean=scrub(output||'',this.config);
    this.outputs.set(job.id,clean.slice(0,600000)+(clean.length>600000?'\n长输出已截断，请查看项目中的完整文件。':''));
    this.children.delete(job.id);
    this.change(job);
  }
  async prd(input) {
    const prior=input.id&&this.active.find(j=>j.type==='codexTest'&&j.taskId===input.id);
    if(prior)return prior.id;
    if(this.active.some(j=>j.critical))throw Error('已有提测或本地操作正在运行，可从任务中心查看进度。');
    const controller=new AbortController(),preparation=new AbortController(),timing=createRunTiming();
    const job=await this.begin({type:input.registerOnly?'intake':'codexTest',label:input.registerOnly?'登记提测':'Codex 自动提测',
      ...pendingRequirement(this.config,input),state:'running',critical:true,workflow:input.workflow,taskId:input.id||input.draftId,phase:input.id?'register':'prepare',step:'准备提测',started:Date.now()});
    let resolve;
    const control={controller,preparation,timing,finished:new Promise(ok=>{resolve=ok;}),requested:false};
    const checkpoint=()=>{
      if(control.requested&&!controller.signal.aborted)controller.abort(new DOMException('任务已暂停','PicoPause'));
      controller.signal.throwIfAborted();
    };
    this.runs.set(job.id,control);
    const progress=patch=>{
      if(controller.signal.aborted||job.finished)return;
      if(patch.note)patch.note=scrub(patch.note,this.config).slice(0,210);
      if(patch.phase)job.lastStage=({prepare:0,analyze:0,register:1,devices:1,sync:2,test:2,review:3})[patch.phase]??job.lastStage;
      Object.assign(job,patch);
      if(job.pausing)job.step=job.role==='worker'?'已暂停派单，等待当前会话交回结果':'已暂停派单，正在保存进度';
      this.change();
    };
    const complete=({state,output,...result})=>{
      this.runs.delete(job.id);Object.assign(job,result,{pid:null,stopping:false,pausing:false,note:'',phase:'done',timing:timing.finish()});
      this.complete(job,state,output);resolve(job);
    };
    const confirmDevices=input.deviceNeeds?async (plan,context)=>{
      checkpoint();
      const needs=await input.deviceNeeds(plan);
      checkpoint();
      if(input.webReadOnly===true||context.saved?.webReadOnly===true)control.webReadOnly=true;
      if(!control.confirmedDevices){
        const quick=webAtSubmit(input,plan,needs,context);
        if(quick){
          control.confirmedDevices=quick;
          control.confirmedScope=reviewScope(plan,quick.note);
          control.timing.mark('confirmedAtSubmit');
          progress({step:'已核对本次 Web 只读范围',note:'已在提交时确认本轮范围，沿用授权登录及存量样本。'});
          return quick;
        }
      }
      if(context.following&&context.saved&&!control.confirmedDevices&&
        needs.every(n=>context.saved.detected.includes(n)||context.saved.needs.includes(n))){
        // Continue the confirmed terminal selection, never infer approval for new orders.
        control.confirmedDevices={...context.saved,approvedQaOrders:false};
        control.confirmedScope=reviewScope(plan,context.saved.note);
      }
      const answer=await this.askDevices(job,control,plan,needs,progress,context);
      checkpoint();
      return answer;
    }:undefined;
    const authorizeIde=async (details,signal=controller.signal)=>{
      checkpoint();signal.throwIfAborted();
      const token=randomUUID();
      let resolve;
      const wait=new Promise(ok=>{resolve=ok;});
      const abort=()=>resolve(false);
      control.install={token,resolve};
      signal.addEventListener('abort',abort,{once:true});
      try{
        progress({phase:'devices',role:'review',step:'等待授权安装微信开发者工具',note:'此操作仅用于本机小程序测试',
          review:{kind:'wechat',token,...details}});
        const answer=await wait;
        checkpoint();
        return answer;
      }finally{
        signal.removeEventListener('abort',abort);
        if(control.install?.token===token)delete control.install;
        if(job.review?.token===token)delete job.review;
        this.change();
      }
    };
    void runPrd({...input,timing,jobId:job.id,preparationSignal:preparation.signal,config:this.config,rt:this.rt,signal:controller.signal,progress,checkpoint,
      pausing:()=>control.requested,confirmDevices,authorizeIde}).then(async result=>{
      if(result.state==='paused'&&!result.taskId){
        if(!input.shelf)throw Error('暂时无法保存未登记的提测。');
        result.taskId=await input.shelf.saveDraft(input);
      }
      if(input.draftId&&result.taskId&&result.taskId!==input.draftId)await input.shelf.consumeDraft(input.draftId);
      complete(result);
    }).catch(e=>complete({state:'error',step:control.requested?'未能保存暂停进度':'提测中断',output:e.message,reason:'retry'}));
    return job.id;
  }
  async askDevices(job,control,plan,detected,progress,{saved,reconsider,deployments,refreshDeployments,checkedNeeds,desktopAvailable,linkRequired}){
    const previous=control.confirmedDevices,signal=control.controller.signal;
    const current=reviewScope(plan,previous?.note);
    const change=expandedReview(control.confirmedScope,current);
    const combined=unionDevices(previous?.detected||[],previous?confirmedNeeds(plan,detected):detected);
    if(previous&&!change&&combined.every(n=>previous.detected.includes(n)||previous.needs.includes(n))){
      if(previous.approvedQaOrders&&!current.qaOrders){
        control.confirmedDevices={...previous,approvedQaOrders:false};
      }
      control.confirmedScope={...current,targets:[...new Set([...(control.confirmedScope?.targets||[]),...current.targets])]};
      return control.confirmedDevices;
    }
    const prior=previous||saved;
    let choice={detected:combined,needs:mergeSelection(prior,combined),adjusted:!!prior?.adjusted,
      analysis:prior?.analysis||'',note:prior?.note||''};
    if(checkedNeeds&&choice.needs.some(n=>!checkedNeeds.includes(n)))void refreshDeployments?.(choice.needs);
    try{
      for(;;){
        signal.throwIfAborted();
        const token=randomUUID(),scope=reviewScope(plan,choice.note);
        if(control.webReadOnly){scope.qaOrders=false;choice.webReadOnly=true;}
        let resolve;
        const wait=new Promise(ok=>{resolve=ok;});
        const web=desktopAvailable===true&&choice.needs.includes('web');
        control.review={token,resolve,qaOrders:scope.qaOrders,web,refresh:()=>refreshDeployments?.(choice.needs,{force:true})};
        const abort=()=>resolve(false);
        signal.addEventListener('abort',abort,{once:true});
        let answer;
        control.timing?.mark('review');
        const finishWait=control.timing?.start('confirmation');
        try{
          const rows=job.deployments??deployments??[];
          progress({phase:'devices',role:'review',step:'等待开测确认',note:'请核对测试范围、设备和部署状态。',
            review:{...choice,token,qaOrders:scope.qaOrders,extra:!!previous,change,
              deployments:rows,subject:scope.subject,environment:scope.environment,web,linkRequired:web&&linkRequired}});
          answer=await wait;
        }finally{finishWait?.();signal.removeEventListener('abort',abort);delete control.review;}
        if(!answer&&!signal.aborted)this.pause(job.id);
        signal.throwIfAborted();
        if(answer===true||answer.approved===true){
          // An ordinary start, legacy renderer, or previous selection grants no order rights.
          choice.approvedQaOrders=answer.approved===true&&answer.approvedQaOrders===true&&scope.qaOrders&&reviewOrderScope(plan,choice.note);
          if(web&&answer.connectDesktop===true)choice.connectDesktop=true;
          control.confirmedScope=scope;
          control.confirmedDevices=choice;
          return choice;
        }
        progress({step:'Codex 重新分析需求',note:'正在复核设备选择与任务拆解',
          review:{...job.review,analyzing:true,needs:answer.needs}});
        choice=control.timing?await control.timing.measure('analyze',()=>reconsider(choice,answer)):await reconsider(choice,answer);
        if(refreshDeployments)void refreshDeployments(choice.needs);
      }
    }finally{delete control.review;delete job.review;this.change();}
  }
  confirmInstall({id,token,approved}){
    const job=this.items.get(id),control=this.runs.get(id);
    if(this.draining||!job||job.finished||job.stopping||job.pausing||!control?.install||
      control.install.token!==token||typeof approved!=='boolean')throw Error('本次安装请求已结束，请重新检测。');
    const {resolve}=control.install;delete control.install;resolve(approved);
    return true;
  }
  refreshDeployments({id,token}){
    const review=this.runs.get(id)?.review;
    if(review&&review.token===token)return review.refresh?.();
  }
  confirmDevices({id,token,approved,approvedQaOrders=false,connectDesktop=false,needs,note},edit=false){
    const control=this.runs.get(id),job=this.items.get(id);
    if(this.draining||!job||job.finished||job.stopping||job.pausing||!control?.review||
       control.review.token!==token||!edit&&typeof approved!=='boolean')throw Error('设备确认已失效，请查看当前任务。');
    if(edit&&(typeof note!=='string'||note.length>1000||note.includes('\0')))throw Error('请输入不超过 1000 字的补充说明。');
    if(!edit&&typeof approvedQaOrders!=='boolean')throw Error('请选择本轮测试订单的使用范围。');
    const answer=edit?{needs:normalizeDevices(needs),note}:approved&&{
      approved:true,approvedQaOrders:control.review.qaOrders===true&&approvedQaOrders,
      connectDesktop:control.review.web===true&&connectDesktop===true};
    const review=control.review;delete control.review;
    review.resolve(answer);
    return true;
  }
  async start(input) {
    const c=this.config;
    if(input.type==='run')input={...input,taskId:'hud-'+randomUUID()};
    const spec=commandFor(input,c);
    const retry=input.type==='resumeCase'?input.target:null;
    if(retry)input={type:'run',taskId:retry.taskId,platform:retry.platform};
    if(spec.critical&&this.active.some(j=>j.critical))throw new Error('已有本地执行操作，结束后再试。');
    if(spec.daemon&&this.active.some(j=>j.type===input.type||j.port===spec.port))throw new Error('该服务或端口已由工作台占用。');
    const current = this.active.find(j=>j.type===input.type&&j.taskId===input.taskId&&input.taskId);
    if(current)return current.id;
    const job=await this.begin({type:input.type,label:spec.label,taskId:input.taskId,workflow:input.workflow,critical:!!spec.critical,port:spec.port,daemon:!!spec.daemon,device:input.device,platform:input.type==='run'?input.platform:undefined,
      ...(retry&&{resumedFrom:retry.runId,step:'正在重新核验用例',note:retry.mode==='retry'?'':retry.mode==='sms'?'请在独立 H5 窗口完成短信登录，核验后自动继续。':'如出现登录窗口，请在测试端完成授权，核验后自动继续。'})});
    const execute=async()=>{
      const cwd=await validateProject(c.workspace);
      if(spec.port && await listening(spec.port))throw new Error('端口 '+spec.port+' 已被其他进程占用，未启动重复实例。');
      if(job.stopping)throw new Error('已取消本次启动。');
      const env=executionEnv(this.rt,c,process.env,input.type);
      if(input.type==='mcp')env.REGRESSION_MCP_HTTP_PORT=String(spec.port);
      const node=runtimePaths(this.rt).node;
      const args=spec.entry?[...(input.type==='service'?['--require',guard]:[]),spec.entry===caseRunner?caseRunner:join(cwd,spec.entry),...spec.args]:spec.args;
      const probe=input.type==='checkAndroid'||input.type==='checkIos',personal=input.type==='run';
      const child=spawn(spec.entry?node:env.HOSPITAL_IOS_INSPECTOR_PYTHON,args,
        {cwd,env,windowsHide:true,stdio:input.type==='service'||probe||personal?['pipe','pipe','pipe','ipc']:['pipe','pipe','pipe']});
      if(personal)child.on('message',message=>{
        if(!['manage','consumer'].includes(message?.system)||job.finished)return;
        const target=message.system==='manage'?'海南 QA 运营后台':'海南 QA 消费医疗后台';
        if(message.phase==='web-login'){
          job.phase='web-login';job.step='等待本人授权';
          job.note='请在刚打开的「'+target+'」窗口完成登录。授权后将自动核对账号和菜单。';
        }else if(message.phase==='web-login-end'&&job.phase==='web-login'){
          job.phase='web-check';job.step='核对后台会话';job.note='';
        }else return;
        this.change();
      });
      if(probe)child.on('message',message=>{
        if(['helpers','settings','server','runner','session','window','release'].includes(message?.phase)){
          job.phase=message.phase;this.change();
        }
      });
      this.children.set(job.id,child);
      let out='',err='',failure,watch,stopped=false;
      const clean=()=>{clearInterval(watch);stopped=true;};
      child.once('spawn',()=>{
        job.pid=child.pid;
        if(!spec.daemon)job.state='running';
        else {
          const check=async()=>{
            if(stopped)return;
            if(await listening(spec.port)&&!stopped&&!job.stopping){
              job.state='running';clearInterval(watch);this.change();
            } else if(Date.now()-job.started>40000&&!stopped) {
              job.note='尚未监听端口，请检查服务日志';this.change();
            }
          };
          watch=setInterval(check,1000);
        }
        this.change();
      });
      child.stdout.setEncoding('utf8').on('data',d=>{if(out.length<12e6)out+=d;});
      child.stderr.setEncoding('utf8').on('data',d=>{
        err=(err+d).slice(-16000);
        if(spec.daemon)this.outputs.set(job.id,scrub(err,c));
      });
      child.stdin.on('error',()=>{});
      child.stdin.end(spec.stdin);
      child.on('error',e=>{failure=e;});
      child.once('close',code=>{
        clean();
        if(personal){job.step='';job.phase='done';job.note='';}
        if(job.stopping)return this.complete(job,'stopped','已停止由 Pico 启动的服务。');
        if(failure)return this.complete(job,'error','启动失败，请检查执行器和路径。');
        const value=json(out);
        job.exit=code;
        if(personal&&value?.taskId===job.taskId&&Array.isArray(value.results))
          job.resultRuns=value.results.map(r=>r?.runId).filter(isId);
        job.state=code===0?'finished':code===3||value?.status==='BLOCKED'?'blocked':code===1?'failed':'error';
        const output=formatResult(job,value,out,err,code,input.preview);
        this.complete(job,job.state,output);
      });
    };
    execute().catch(e=>this.complete(job,job.stopping?'stopped':'error',e.message));
    return job.id;
  }
  async assist({bin,prompt,tool,approve,workflow}){
    const config=this.config,cwd=await validateProject(config.workspace);
    if(config!==this.config||this.active.some(j=>j.type==='codexProject'||j.type==='codexTool'))
      throw Error('项目已切换或有其他 Codex 项目操作正在执行。');
    return this.external(tool?'codexTool':'codexProject',tool?'Codex · '+tool.name:'Codex 项目检查',async progress=>{
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),300000);
      const signal=controller.signal;
      const options={bin,cwd,env:bin?codexEnvironment(this.rt,config,bin):{},config,signal,progress};
      progress({workflow,step:'检查 Codex 登录'});
      try{
        await ensureLogin(options);
        const step=tool?'整理工具参数':'核对本机项目';
        progress({step,note:'正在调用 Codex CLI。'});
        let observed=false,unexpected=false;
        const output=await invokeCodex({...options,readOnly:true,prompt,
          observe:item=>{
            if(projectAction(item))observed=true;
            if(tool&&['command_execution','mcp_tool_call','file_change','web_search'].includes(item.type))unexpected=true;
          },progress:info=>progress({...info,step})});
        signal.throwIfAborted();
        if(!tool)return observed?{state:'finished',pid:null,output,step:'已完成本地核对',note:''}:
          {state:'blocked',pid:null,step:'未取得可验证的操作结果',note:'',output:'Codex 未完成项目查询，请检查项目接入与读取权限。'};
        if(unexpected)throw Error('参数准备阶段出现额外操作，已停止调用。');
        const args=toolArguments(output,tool,config);
        if(!tool.query&&JSON.stringify(args).length>1500)throw Error('操作参数超出完整确认范围，请缩小本次目标。未执行。');
        clearTimeout(timer);
        this.checkTool(tool.name,args);
        progress({pid:null,step:tool.query?'核对查询范围':'等待确认本次操作',note:''});
        await approve(tool,args);
        if(this.config!==config||!this.tools.includes(tool)||this.draining)throw Error('工具或项目已切换，未执行。');
        progress({step:'调用项目工具',note:tool.name});
        const result=await this.executeTool(tool.name,args,progress);
        return {...result,pid:null,step:result.state==='finished'?'工具已执行':'核对工具结果',note:''};
      }catch(e){
        return {state:e.message==='已取消'?'stopped':'blocked',pid:null,step:'本次操作已停止',note:'',
          output:signal.aborted?'Codex 等待超时。':e.message};
      }finally{clearTimeout(timer);}
    });
  }
  async consult({bin,prompt,target,message}){
    const config=this.config,cwd=await validateProject(config.workspace);
    const relay=!!target,kind=relay?'codexRelay':'codexReview';
    if(relay&&this.active.some(j=>j.type===kind))throw Error('已有交接消息正在处理，请等待结果。');
    return this.external(kind,relay?'Codex 会话交接':'Codex 只读核对',async progress=>{
      const signal=AbortSignal.timeout(300000);
      const options={bin,env:bin?codexEnvironment(this.rt,config,bin):{},cwd,config,signal,progress};
      try{
        await ensureLogin(options);
        const calls=[];
        const output=await invokeCodex({...options,prompt,readOnly:true,
          observe:item=>{if(item.type==='mcp_tool_call'&&item.tool==='send_message')calls.push(item);},
          progress:patch=>progress({...patch,step:relay?'核对接收方与投递结果':'只读核对本地项目'})});
        if(relay){
          const [call]=calls;
          if(calls.length!==1||call?.arguments?.to!==target.id||call.arguments.text!==message||
            (call.arguments.delivery||'queue')!=='queue'||call.status!=='completed'||!call.result||call.error||
            call.result.isError||call.result.is_error)
            return {state:'blocked',pid:null,output:'未能核实入队结果。请核对目标会话后再操作，Pico 不会重复发送。'};
        }
        return {output,pid:null,step:relay?'已调用消息工具，请核对接收结果':'已核对'};
      }catch(e){
        return {state:'blocked',pid:null,output:(signal.aborted?'Codex 等待超时。':e.message)+(relay?' 请先核对目标会话，避免重复发送。':'')};
      }
    });
  }
  async external(type,label,work) {
    const job=await this.begin({type,label,state:'running'});
    Promise.resolve().then(()=>work(info=>{Object.assign(job,info);this.change();})).then(res=>{
      const {output,state='finished',...more}=res;
      Object.assign(job,more);
      this.complete(job,state,output);
    },e=>this.complete(job,'error',e.message));
    return job.id;
  }
  requestPause(id){
    this.pause(id);
    const job=this.items.get(id);
    return {id:job.taskId,accepted:true,draining:!!job.pausing};
  }
  pause(id) {
    const job=this.items.get(id),control=this.runs.get(id);
    if(!job||job.type!=='codexTest'||!control||job.finished||job.stopping)
      throw Error('只能暂停由当前 Pico 启动、仍在运行的 Codex 提测。');
    if(!control.requested){
      control.requested=job.pausing=true;
      control.timing?.mark('pauseRequested');
      control.timing?.start('pauseDrain');
      control.preparation?.abort(new DOMException('任务已暂停','PicoPause'));
      // A claimed worker must commit its own result and release the resources.
      // Never terminate a registration, a sync or a report halfway through a write.
      const defer=job.role==='worker'||['register','sync','review'].includes(job.phase);
      job.step=job.role==='worker'?'已暂停派单，等待当前会话交回结果':'已暂停派单，正在保存进度';
      this.change();
      if(!defer)control.controller.abort(new DOMException('任务已暂停','PicoPause'));
    }
    return control.finished;
  }
  stop(id) {
    const job=this.items.get(id),child=this.children.get(id);
    const control=this.runs.get(id);
    if(control&&job?.type==='codexTest'&&!finalStates.has(job.state)){
      if(job.pausing)throw Error('正在安全暂停，请等待当前步骤结束。');
      job.stopping=true;job.note='正在停止本次 Codex 调用';this.change();control.controller.abort();return;
    }
    if(!job?.daemon||finalStates.has(job.state))throw new Error('只能停止由本应用启动的常驻服务。');
    job.stopping=true;job.note='正在停止，等待当前工作结束';this.change();
    if(child?.connected&&job.type==='service')child.send('stop',()=>{});
    else if(child&&child.exitCode===null)child.kill();
  }
  async mcp(fn) {
    const p=runtimePaths(this.rt);
    const sdk=n=>import(pathToFileURL(join(p.modules,'@modelcontextprotocol/sdk/dist/esm/client',n+'.js')).href);
    const [{Client},{StdioClientTransport}]=await Promise.all([sdk('index'),sdk('stdio')]);
    const client=new Client({name:'pico-qa-desktop',version:'1.0.0'});
    const cwd=await validateProject(this.config.workspace);
    const transport=new StdioClientTransport({command:p.node,args:[join(cwd,'regression-mcp.mjs')],stderr:'ignore',
      cwd,env:executionEnv(this.rt,this.config)});
    try{await client.connect(transport,{timeout:30000});return await fn(client,transport);}finally{await client.close().catch(()=>{});}
  }
  async catalog() {
    this.tools=await this.mcp(async client=>(await client.listTools()).tools.map(t=>({name:t.name,description:t.description,schema:t.inputSchema,
      query:isProjectQuery(t.name)})));
    return this.tools;
  }
  checkTool(name,args) {
    if(!this.tools.some(t=>t.name===name)||!args||Object.getPrototypeOf(args)!==Object.prototype||JSON.stringify(args).length>2e6)throw new Error('请先加载项目工具并填写有效的 JSON 对象。');
    if(/^(?:claim|run|finish|progress|stop)_.*dispatch|^worker_dispatch_(?:claim|run|progress|stop|finish)/.test(name))throw new Error('请在已分配的独立执行聊天中操作，以便保留接单身份。');
    if(/^chat-prd-/.test(args.taskId||'')&&/^(?:run_requirement|run_pending_requirement|enqueue_|submit_requirement|resume_)/.test(name))throw new Error('聊天提测须沿原任务串行派单。');
  }
  async invoke(name,args){
    this.checkTool(name,args);
    return this.external('tool',name,progress=>this.executeTool(name,args,progress));
  }
  async executeTool(name,args,progress){
    return this.mcp(async (client,t)=>{
      progress({pid:t.pid});
      const reply=await client.callTool({name,arguments:args},undefined,{timeout:600000});
      const text=reply.content.filter(x=>x.type==='text').map(x=>x.text).join('\n');
      const data=json(text);
      return {state:reply.isError?'error':data?.status==='BLOCKED'?'blocked':data?.status==='FAIL'?'failed':'finished',output:data?stringify(data):text};
    });
  }
}
