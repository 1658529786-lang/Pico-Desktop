// Desktop adapter for manual Web observations. The registered runner remains
// responsible for scripted cases. This module never completes a dispatch.
import {join,relative,basename,isAbsolute} from 'node:path';
import {lstat,realpath,readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {configFile,runtimePaths,scrub} from './config.mjs';
import {webCode} from '../shared/web-accounts.mjs';
import {openManagedBrowser} from './web-login.mjs';

const blocked=(reason,message)=>({status:'BLOCKED',reason,message});
const messages={
  authorization:'请在已保留的 Pico 测试浏览器中完成网站登录或统一授权，随后在原任务继续。',
  unavailable:'后台入口返回错误，已保留原页。请核对站点服务或当前网络。',
  changed:'页面已变化。已保留原页，请重新读取后选择当前可见的菜单或详情。',
  empty:'页面尚未显示可读内容。请在原窗口继续读取，不要重复登录。',
  busy:'原页有正在编辑的内容。已保留现场，待编辑完成后继续。'
};
const resultFor=code=>blocked(code,messages[code]);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const deny=()=>{throw Object.assign(Error('dispatch'),{code:'PICO_SCOPE'});};
async function json(file){
  const info=await lstat(file);
  if(!info.isFile()||info.nlink!==1||info.size>4*1024*1024||relative(file,await realpath(file)))deny();
  return JSON.parse(await readFile(file,'utf8'));
}
export function pageRequest(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return false;
  const {action,label,index,...rest}=input;
  if(Object.keys(rest).length)return false;
  if(action==='open'||action==='read')return label===undefined&&index===undefined;
  return action==='view'&&typeof label==='string'&&/^[\p{L}\d（）() ·-]{1,40}$/u.test(label)&&
    !/新增|编辑|修改|删除|导入|导出|下载|上传|保存|支付|退款|撤销|发起|发放|提交|退出|登录|审核|审批|发送|授权|创建|启用|停用|作废|重置|结算$|^打款$|^确认$|执行|密码|验证码|打印|绑定|切换账号|取消|移除|拒绝|同意|通过|执行|结清|变更/i.test(label)&&
    (index===undefined||Number.isSafeInteger(index)&&index>=1&&index<=100);
}
// This function is serialized by Playwright. Do not return form values,
// markup, links, query strings, page globals or contents of a login screen.
function observeDom({origin,appPath,action,label,index}){
  if(location.origin!==origin||location.username||location.password||!location.pathname.startsWith(appPath))return 'authorization';
  const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible';
  const text=document.body?.innerText?.trim()||'';
  if([...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code]')].some(visible)||
      /扫码登录|请先登录|登录已过期|重新登录|登录失效|滑块验证|账号登录|统一身份认证/.test(text)||
      /(?:^|\/)(?:login|auth)(?:\/|$)/i.test(location.pathname))return 'authorization';
  if(!text||/^(?:加载中|loading)[.。… ]*$/i.test(text))return 'empty';
  if(action!=='view')return {text:text.slice(0,16000)};
  if(document.activeElement?.matches('textarea,input,[contenteditable=true]')||
      [...document.querySelectorAll('textarea,[contenteditable=true]')].some(visible))return 'busy';
  const items=new Set();
  for(const el of document.querySelectorAll('a,button,li,span,[role=menuitem],[role=button],[role=tab],.el-submenu__title,div')){
    if(el.textContent.trim().replace(/\s+/g,' ')!==label||!visible(el))continue;
    const item=el.closest('a,button,[role=button],[role=tab],.el-submenu__title,[role=menuitem],li.el-menu-item')||el;
    if(item.closest('form,[contenteditable=true],[aria-disabled=true],[disabled],[download]')||
       item.innerText?.trim().replace(/\s+/g,' ')!==label)continue;
    const nav=item.matches('li.el-menu-item,[role=tab],[role=menuitem],.el-submenu__title')||
      !!item.closest('nav,aside,[role=menu],[role=menubar],.el-menu');
    if(!nav&&!/^(?:查看|详情|查看详情|明细|查看明细|订单详情|交易详情|打款详情|返回|下一页|上一页|查询|搜索)$/.test(label))continue;
    const link=item.closest('a');
    if(link){
      const url=new URL(link.href||location.href,location.href);
      if(link.target&&link.target!=='_self'||url.origin!==origin||!url.pathname.startsWith(appPath)||url.username||url.password)continue;
    }
    if(![...items].some(other=>other.contains(item)))items.add(item);
  }
  if(!index&&items.size!==1||items.size<(index||1))return 'changed';
  [...items][(index||1)-1].click();
  return 'navigated';
}
export async function observePage({page,entry,appPath,reused,signIn},input,check){
  const read=async request=>page.evaluate(observeDom,{origin:entry.origin,appPath,...request});
  const inspect=async()=>{
    for(let i=0;i<12;i++){
      const result=await read({action:'read'}).catch(()=>null);
      if(result&&result!=='empty')return result;
      await page.waitForTimeout(250);
    }
    return 'empty';
  };
  let result=await inspect();
  if(result==='authorization'&&input.action==='open'&&!reused&&entry.protocol==='https:'){
    await check();
    if(await signIn()==='submitted'){
      await page.waitForTimeout(800);
      result=await inspect();
    }
  }
  if(typeof result==='string')return result;
  if(input.action==='view'){
    await check();
    const changed=await read(input).catch(()=>'changed');
    if(changed!=='navigated')return changed;
    await page.waitForTimeout(450);
    result=await inspect();
    if(typeof result==='string')return result;
  }
  const text=scrub(result.text)
    .replace(/(?:https?|wss?):\/\/\S+|[a-zA-Z0-9_-]{24,}|\b\d{7,}\b/g,'[已隐藏]')
    .replace(/((?:姓名|患者|收件人|收货人|账号|用户名|地址|手机号|身份证号|密码|验证码)[：: \t]+)[^\n\t]+/g,'$1[已隐藏]');
  return {status:'PAGE',protocol:entry.protocol,reused,text};
}
export async function dispatchPage({home,root,rt},input){
  const {taskId,dispatchId,attempt,claimToken,...request}=input||{};
  if(typeof taskId!=='string'||typeof dispatchId!=='string'||!/^chat-prd-[a-f0-9]{64}$/.test(taskId)||!/^prd-[a-f0-9]{24}$/.test(dispatchId)||
      !Number.isSafeInteger(attempt)||attempt<1||!uuid(claimToken)||!pageRequest(request))deny();
  const key={taskId,dispatchId,attempt,claimToken};
  const load=name=>import(pathToFileURL(join(root,'work',name+'.mjs')).href);
  const {createQaDispatchStore}=await load('qa-dispatch-store');
  const store=createQaDispatchStore({outputDirectory:join(root,'outputs')});
  const check=()=>store.assertClaim(key);
  const packet=await check();
  const {scope,worker,requiredResources,checks}=packet;
  if(scope.scenario!=='operations-web'||scope.channel!=='web'||worker.role!=='operations-web'||
     worker.skill!=='qa-operations-web'||checks.length!==1||!checks[0].manual||!packet.execution.observation||
     !['qa','stage'].includes(scope.environment))deny();
  const browsers=requiredResources.filter(s=>s.startsWith('browser:'));
  if(browsers.length!==1)deny();
  const {verifyContextPacket,checkDispatchRelease}=await load('qa-dispatch-contract');
  await verifyContextPacket(packet,{projectRoot:root});
  await checkDispatchRelease(packet);
  const {resolveWebTarget}=await load('web-targets');
  const target=await resolveWebTarget({targetId:browsers[0].slice(8),subject:scope.subject,environment:scope.environment}).catch(deny);
  if(target.subject!==webCode(scope.subject)||target.environment!==scope.environment||
      target.id!==browsers[0].slice(8))deny();
  const options=(await json(configFile(home))).options;
  const {chrome,edge}=runtimePaths(rt);
  let executable;
  for(const path of [options?.values?.QA_BROWSER_EXECUTABLE,chrome,edge]){
    if(typeof path==='string'&&isAbsolute(path)&&!/^\\\\/.test(path)&&
       /^(?:chrome|msedge|chromium)\.exe$/i.test(basename(path))&&(await lstat(path).catch(()=>null))?.isFile()){
      executable=path;break;
    }
  }
  if(!executable)
    return blocked('browser','找不到本机 Chrome 或 Edge，请检查 Pico 的浏览器路径。');
  Object.assign(process.env,{PICO_DATA_DIR:home,PICO_RUNTIME_DIR:rt,QA_BROWSER_EXECUTABLE:executable});
  await check();
  const result=await openManagedBrowser({root,taskId,target},{
    resumeOnly:request.action==='view',
    visit:ctx=>observePage(ctx,request,check)
  });
  await check();
  return {target:target.id,...(typeof result==='string'?resultFor(result):result)};
}
export function pageFailure(e){
  if(e.code==='EEXIST')return blocked('busy','此测试窗口正在使用中，请等当前操作结束后继续。');
  if(e.code==='PICO_SCOPE'||/^QA_/.test(e.code))return blocked('dispatch','未匹配当前已领取的运营 Web 现场派单和后台目标，请沿原任务核对派单。');
  const msg=String(e.message);
  if(/ERR_BLOCKED_BY_(?:CLIENT|ADMINISTRATOR)/.test(msg))return blocked('policy','浏览器或终端策略阻止了当前站点。请在原测试窗口核对提示，页面已保留。');
  if(/ERR_(?:CERT|SSL)/.test(msg))return blocked('certificate','登录站点证书校验失败，已保留窗口。请核对网络和证书。');
  if(/ERR_|Timeout/.test(msg))return blocked('network','访问目标站点失败或超时，请核对网络和站点状态。');
  if(/调试连接|connectOverCDP|可复用的浏览器/.test(msg))return blocked('connection','未连接到本机专用窗口，请检查浏览器运行状态和调试策略。');
  if(/任务范围|工作区|项目已/.test(msg))return blocked('scope','当前任务与登记后台或工作区不匹配。');
  return blocked('runtime','无法连接 Pico 运营页面，请检查本机检测结果及团队工程版本。');
}
export async function pageCommand(options){
  try{
    let body='';
    process.stdin.setEncoding('utf8');
    for await(const chunk of process.stdin){body+=chunk;if(body.length>4096)deny();}
    return await dispatchPage(options,JSON.parse(body));
  }catch(e){return pageFailure(e);}
}
