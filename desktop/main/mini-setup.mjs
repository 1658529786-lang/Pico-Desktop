// Only start this workflow after the user confirms the mini program channel.
// The model can choose a repair from an allowlist, never supply a command,
// download address, privilege, credential or replacement project scope.
import {runtimePaths,scrub} from './config.mjs';
import {miniProfile,miniCheckout,cleanMiniCheckout} from './mini-source.mjs';
import {prepareIde,validIde} from './wechat-tools.mjs';
import {pythonReady,ideReady,attachMini,portKey} from './mini-runtime.mjs';
import {wechatVersion} from '../shared/local-tools.mjs';

const manual=message=>message+' 暂挂小程序项，继续其他独立测试。请勿另行安装、代替扫码或跳过授权。';
const limit=(value,config)=>scrub(value,config).replace(/[\r\n]+/g,' ').slice(0,190);
export async function prepareMini({plan,options,ready,codex,authorizeIde,refresh=async()=>{},
  handlers={}}){
  const {home,config,rt,signal,checkpoint,progress,cwd}=options;
  const api={install:prepareIde,valid:validIde,profile:miniProfile,checkout:miniCheckout,
    python:pythonReady,login:ideReady,attach:attachMini,...handlers};
  const custom=config.enabled.includes('mini')?config.values:{};
  const paths=runtimePaths(rt);
  const state={};
  const tick=()=>{signal.throwIfAborted();checkpoint?.();};
  const advance=(stage,values={})=>{
    state.stage=stage;
    progress({miniCheck:{...state,...values},phase:'devices'});
  };
  let asked=false,allowed=false,mode='',ide,source,profile,port,diagnosis='';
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
        failures.push({key,code:/^(PYTHON|IDE|ACCESS|LOGIN|PORT|CLI|ATTACH|BLANK|MISMATCH|BASELIB|ENV|BUSY)$/.test(error.code)?error.code:'CHECK',
          message:errorDetails(error,fallback)});
      }
      advance('checking');
    };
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
    tick();
    // Detect all prerequisites again, even when the download was successful.
    // A visible IDE or an open TCP port alone is never sufficient.
    await Promise.all([
      run('python','内置 Python 或 Minium 未通过导入验证。',()=>api.python({
        python:mode!=='defaults'&&custom.MINIAPP_MINIUM_PYTHON||paths.python,signal})),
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
        port=await api.attach({home,config,ide,profile,signal,source,progress,
          canRefresh:(checkout,signal)=>cleanMiniCheckout(checkout,paths.git,signal)});
      });
    }
    tick();return failures;
  };
  try{
    let failures=await check();tick();
    if(failures.length){
      const actions=['manual'];
      for(const {key,code} of failures){
        if(key==='python'&&custom.MINIAPP_MINIUM_PYTHON||key==='ide'&&custom.QA_WECHAT_DEVTOOLS_DIR)actions.push('defaults');
        if(key==='source'&&config.enabled.includes('gitlab')&&config.values.GITLAB_PAT&&profile)actions.push('fresh');
        if(['CLI','PORT','ATTACH','LOGIN'].includes(code)||key==='ide'&&allowed)actions.push('retry');
      }
      advance('repair');progress({step:'Codex 检查小程序环境',note:failures.map(r=>r.message).join(' ')});
      const allowedActions=[...new Set(actions)];
      let answer;
      try{
        await ready();tick();
        const text=await codex({...options,readOnly:true,progress:p=>progress({step:'Codex 检查小程序环境',note:'核对诊断结果，选择安全的修复方式',actions:p.actions}),
          prompt:['Pico · 小程序环境诊断。严禁调用任何工具、读取文件、下载、执行命令、授权、输入账号或修改项目。只根据以下诊断数据选择 Pico 可执行的内置动作。',
            'defaults 重新检测默认组件，fresh 用已授权的 GitLab 另取干净副本，retry 重试检测，manual 需本人扫码、授权或核对。不得跳过服务端校验。只返回 JSON {"action":"...","detail":"一句话说明原因和下一步"}。',
            JSON.stringify({version:wechatVersion,available:allowedActions,issues:failures})].join('\n')});
        answer=JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
        if(allowedActions.includes(answer.action)&&typeof answer.detail==='string'){
          mode=answer.action;
          diagnosis=limit(answer.detail,config);
        }
      }catch{tick();}
      if(mode&&mode!=='manual'){
        progress({step:'应用环境修复并重新核对',note:diagnosis});
        failures=await check();
      }
    }
    if(failures.length){
      const note=failures.map(r=>r.message).join(' ');
      advance('attention',{message:note});
      return manual('小程序环境待处理。'+note+(diagnosis&&mode==='manual'?' Codex 建议 '+diagnosis:''));
    }
    const region=profile.region.toUpperCase();
    const label=profile.name+' · '+(profile.environment==='qa'?'测试':'预发')+' · '+source.branch+' @ '+source.commit.slice(0,8);
    advance('ready',{message:label+' · 基础库 '+profile.libVersion+' · 端口 '+port});
    // Only a worker for THIS PRD inherits the approved copy and port. Never
    // persist session values in the user's preferences or change their repository.
    const session={QA_WECHAT_DEVTOOLS_DIR:ide,MINIAPP_MINIUM_PYTHON:mode!=='defaults'&&custom.MINIAPP_MINIUM_PYTHON||paths.python,
      ['MINIAPP_'+region+'_PROJECT_PATH']:source.dir,[portKey(profile.region)]:String(port),
      PICO_MINI_PROFILE:profile.key,PICO_MINI_COMMIT:source.commit};
    Object.assign(options.env,session);
    return '微信开发者工具已连通。'+label+' · 基础库 '+profile.libVersion+' · 调试端口 '+port+
      '。请读取本轮进程的 MINIAPP_'+region+'_PROJECT_PATH 和 PICO_MINI_COMMIT，核对部署和页面现场。此结果仅代表环境可用，业务结论按实际验收。';
  }catch(error){
    tick();
    const message=error.code==='DECLINED'?'本次未安装。小程序等待授权，其他测试可继续。':errorDetails(error,'请检查小程序运行环境。');
    advance(error.code==='DECLINED'?'skipped':'attention',{message});
    return manual(message);
  }
}
