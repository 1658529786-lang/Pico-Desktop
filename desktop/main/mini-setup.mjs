// Only start this workflow after the user confirms the mini program channel.
// The model can choose a repair from an allowlist, never supply a command,
// download address, privilege, credential or replacement project scope.
import {randomUUID} from 'node:crypto';
import {repairIssue} from './compatibility.mjs';
import {runtimePaths,scrub} from './config.mjs';
import {miniProfile,miniCheckout,cleanMiniCheckout} from './mini-source.mjs';
import {prepareIde,validIde} from './wechat-tools.mjs';
import {ideReady,attachMini,portKey} from './mini-runtime.mjs';
import {wechatVersion} from '../shared/local-tools.mjs';

const manual=message=>message+' 暂挂小程序项，继续其他独立测试。已核实的微信工程信任和小程序原生授权由系统处理。';
const limit=(value,config)=>scrub(value,config).replace(/[\r\n]+/g,' ').slice(0,190);
export async function prepareMini({plan,options,ready,codex,authorizeIde,refresh=async()=>{},
  handlers={}}){
  const {home,config,rt,signal,checkpoint,progress,cwd}=options;
  const api={install:prepareIde,valid:validIde,profile:miniProfile,checkout:miniCheckout,
    login:ideReady,attach:attachMini,...handlers};
  const custom=config.enabled.includes('mini')?config.values:{};
  const paths=runtimePaths(rt);
  const state={};
  const tick=()=>{signal.throwIfAborted();checkpoint?.();};
  const advance=(stage,values={})=>{
    state.stage=stage;
    progress({miniCheck:{...state,...values},phase:'devices'});
  };
  const recoveryMode=options.repairing&&({DEFAULTS:'defaults',CLEAN_COPY:'fresh'})[options.recoveryStrategy];
  let asked=false,allowed=false,mode=recoveryMode||'',ide,source,profile,port,diagnosis='';
  const authorize=async detail=>{
    if(!asked){asked=true;allowed=await authorizeIde?.(detail)===true;}
    tick();return allowed;
  };
  const errorDetails=(error,fallback)=>error?.code==='ABORT_ERR'?fallback:
    (error?.message&&!/(\b[A-Z]:[\\/]|https?:\/\/|Command failed|ENOENT|EACCES)/i.test(error.message)?limit(error.message,config):fallback);
  const check=async()=>{
    tick();
    const failures=[];
    const run=async(key,fallback,action)=>{
      try{await action();tick();state[key]='ok';}
      catch(error){
        tick();
        if(error.code==='DECLINED')throw error;
        state[key]='warn';
        if(error.code==='LOGIN')state.login='warn';
        failures.push({key,code:/^(PYTHON|IDE|ACCESS|LOGIN|PORT|CLI|ATTACH|BLANK|MISMATCH|BASELIB|ENV|BUSY|BUILD|TRUST)$/.test(error.code)?error.code:'CHECK',
          message:errorDetails(error,fallback)});
      }
      advance('checking');
    };
    const validExisting=ide&&state.ide==='ok'&&mode!=='defaults'&&api.valid(ide);
    if(!validExisting){
      advance('discover');
      progress({step:'查找微信开发者工具',note:'优先复用本机适配版本'});
      await run('ide','请检查微信开发者工具的版本、文件和可用空间。',async()=>{
        ide=await api.install({home,preferred:mode==='defaults'?'':custom.QA_WECHAT_DEVTOOLS_DIR,
          signal,progress,authorize});
        tick();
        if(!api.valid(ide))throw Error('微信开发者工具安装后复检未通过。');
        progress({step:allowed?'安装完成，重新检测本机环境':'检测小程序运行环境',note:'正在检查运行组件、登录状态与工程'});
        await refresh();
      });
    }
    tick();
    // Opening an IDE project requires only its source and the IDE. The
    // optional local automation pack checks its Python when it is actually used.
    // A visible IDE or an open TCP port alone is never sufficient.
    await Promise.all([
      run('source','未核实授权前端的版本、地域和环境。',async()=>{
        profile=await api.profile(cwd,plan.scope);
        tick();
        source=await api.checkout({home,config,profile,git:paths.git,signal,progress,fresh:mode==='fresh'});
      }),
      state.ide==='ok'?run('login','请在开发者工具核对微信扫码登录和服务端口。',()=>api.login({ide,signal,progress})):null
    ]);
    tick();
    if(!failures.length){
      advance('connecting');
      await run('runtime','未连通已授权工程的调试会话。',async()=>{
        if(options.repairing&&options.env.PICO_MINI_COMMIT&&
           (source.commit!==options.env.PICO_MINI_COMMIT||profile.key!==options.env.PICO_MINI_PROFILE))
          throw Object.assign(Error('本轮小程序版本已变化，保留原工程，重新核对部署。'),{code:'MISMATCH'});
        port=await api.attach({home,config,ide,profile,signal,source,progress,
          onRender:view=>{options.miniPermissionVerified=!!(view?.locationAllowed||view?.grants?.length);},
          canRefresh:(checkout,signal)=>cleanMiniCheckout(checkout,paths.git,signal)});
      });
    }
    tick();return failures;
  };
  try{
    let failures=await check();tick();
    if(failures.some(item=>item.code==='LOGIN'&&item.key==='runtime')){
      // A login that expired during getAppInfo invalidates the first snapshot.
      // Reconnect only the same project after a real login, at most once.
      try{
        await api.login({ide,signal,progress});
        tick();state.login='ok';failures=await check();
      }catch{tick();}
    }
    if(!options.repairing&&failures.length&&!failures.some(item=>['LOGIN','ACCESS','BUSY'].includes(item.code))){
      const actions=['manual'];
      for(const {key,code} of failures){
        if(key==='ide'&&custom.QA_WECHAT_DEVTOOLS_DIR)actions.push('defaults');
        if((key==='source'&&code!=='BUILD'||code==='TRUST')&&config.enabled.includes('gitlab')&&config.values.GITLAB_PAT&&profile)actions.push('fresh');
        if(['CLI','PORT','ATTACH','LOGIN'].includes(code)||key==='ide'&&allowed)actions.push('retry');
      }
      advance('repair');progress({step:'Codex 检查小程序环境',note:failures.map(r=>r.message).join(' ')});
      const allowedActions=[...new Set(actions)];
      const issue={kind:'MINI_RUNTIME',component:'wechat-ide',phase:'setup',ticket:randomUUID(),
        resource:['setup',ide||wechatVersion,profile?.key||plan.scope,source?.commit||'',failures.map(f=>f.key+'/'+f.code).sort()]};
      const recovery=await repairIssue(options,issue,async({active,context})=>{
        let answer;
        await ready();tick();active();
        const text=await codex({...options,readOnly:true,progress:p=>progress({step:'Codex 检查小程序环境',note:'核对诊断结果，选择安全的修复方式',actions:p.actions}),
          prompt:['Pico · 小程序环境诊断。严禁调用任何工具、读取文件、下载、执行命令、授权、输入账号或修改项目。只根据以下诊断数据选择 Pico 可执行的内置动作。',
            'defaults 重新检测默认组件，fresh 用已授权的 GitLab 另取干净副本，retry 重试检测，manual 仅在缺少安装许可、需要本人扫码或缺少项目成员权限时使用。已确认项目的信任与小程序原生授权由系统自动处理。不得跳过服务端校验。只返回 JSON {"action":"...","detail":"一句话说明原因和下一步"}。',
            context,JSON.stringify({version:wechatVersion,available:allowedActions,issues:failures})].join('\n')});
        answer=JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
        if(allowedActions.includes(answer.action)&&typeof answer.detail==='string'){
          mode=answer.action;
          diagnosis=limit(answer.detail,config);
        }
        active();
        if(mode&&mode!=='manual'){
          progress({step:'应用环境修复并重新核对',note:diagnosis});
          failures=await check();
        }
        return {verified:!failures.length,method:mode?mode.toUpperCase():'HOLD'};
      });
      // A coalesced diagnosis is not a substitute for binding this task's
      // exact project, port and environment. Never repeat an installation.
      if(recovery.joined&&recovery.verified){
        mode=recovery.method==='DEFAULTS'?'defaults':'';
        failures=await check();
      }
    }
    if(failures.length){
      const note=failures.map(r=>r.message).join(' ');
      options.miniIssue={code:failures[0].code,detail:note,profile:profile?.key};
      advance('attention',{message:note});
      return manual('小程序环境待处理。'+note+(diagnosis&&mode==='manual'?' Codex 建议 '+diagnosis:''));
    }
    delete options.miniIssue;
    const region=profile.region.toUpperCase();
    const python=mode!=='defaults'&&custom.MINIAPP_MINIUM_PYTHON||paths.python;
    const label=profile.name+' · '+(profile.environment==='qa'?'测试':'预发')+' · '+source.branch+' @ '+source.commit.slice(0,8);
    advance('ready',{message:label+' · 基础库 '+profile.libVersion+' · 端口 '+port,
      paths:{python,project:source.dir,ide,profile:profile.key,branch:source.branch,commit:source.commit}});
    // Only a worker for THIS PRD inherits the approved copy and port. Never
    // persist session values in the user's preferences or change their repository.
    const session={QA_WECHAT_DEVTOOLS_DIR:ide,MINIAPP_MINIUM_PYTHON:python,
      ['MINIAPP_'+region+'_PROJECT_PATH']:source.dir,[portKey(profile.region)]:String(port),
      PICO_MINI_PROFILE:profile.key,PICO_MINI_COMMIT:source.commit};
    Object.assign(options.env,session);
    return '微信开发者工具已连通。'+label+' · 基础库 '+profile.libVersion+' · 调试端口 '+port+
      '。请读取本轮进程的 MINIAPP_'+region+'_PROJECT_PATH 和 PICO_MINI_COMMIT，核对部署和页面现场。此结果仅代表环境可用，业务结论按实际验收。';
  }catch(error){
    tick();
    const message=error.code==='DECLINED'?'本次未安装。小程序等待授权，其他测试可继续。':errorDetails(error,'请检查小程序运行环境。');
    options.miniIssue={code:error.code==='DECLINED'?'DECLINED':'CHECK',detail:message,profile:profile?.key};
    advance(error.code==='DECLINED'?'skipped':'attention',{message});
    return manual(message);
  }
}
