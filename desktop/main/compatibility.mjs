// On-demand compatibility work. No polling or GitLab request on a healthy
// dispatch. A task never treats another task's result as its own evidence.
import {setTimeout as delay} from 'node:timers/promises';
import {tabScopeMarker} from './tab-recovery.mjs';
import {hash} from './config.mjs';
import {incidentStore} from './compatibility-store.mjs';
import {guideFor,guideNote} from './compatibility-guides.mjs';
import {recoveryReferences} from './recovery-sync.mjs';

const labels={
  WEB_EXTENSION:'Codex 普通浏览器连接',WEB_PAGE:'浏览器原标签读取',WEB_SESSION:'站点登录状态',
  DOC_TARGET:'文档正文读取',MINI_RUNTIME:'小程序模拟器',MINI_ACCESS:'小程序原生授权',MINI_LOGIN:'微信开发者登录',
  ANDROID_LINK:'Android 设备连接',ANDROID_VIEW:'Android 页面通道',IOS_LINK:'iPhone 设备连接',IOS_VIEW:'iPhone 页面通道'
};
export const labelFor=kind=>labels[kind]||'设备连接';
const componentFor=kind=>kind.startsWith('MINI_')?'wechat-ide':kind.startsWith('ANDROID_')?'android':kind.startsWith('IOS_')?'ios':'browser';
const repeatedWrite=/(?:已(?:经)?(?:点(?:击)?|下单|发起|写入|提交|支付|导入|保存|导出|下载)|(?:结果|是否成功|提交|回执|支付|下单|下载).{0,8}(?:不明|未知|不确定|超时|中断|未核实)|重复下单|无法确认是否|扣款|发送中|正在提交)/u;
const actionRequired=/(?:短信验证|人脸|验证码|本人扫码|需(?:要)?(?:本人|用户).{0,8}(?:登录|扫码|验证身份|解锁|配对)|隐私协议未|协议未勾选|未授予访问权限|无权访问)/u;
const nonTechnical=/(?:样本不足|无(?:适用|可用|匹配)(?:样本|订单|优惠券|测试数据)|数据不足|没有可用订单|未部署|待部署|未合并|权限不足|业务(?:缺陷|失败)|金额不符|不满足业务|已有其他会话占用|明确禁止|已取消|已停止)/u;
const one=(resources,re)=>resources.filter(k=>typeof k==='string'&&re.test(k)).sort();
const keyOf=row=>row.dispatchId+'/'+row.attempt;
const validKind=(component,kind)=>Object.hasOwn(labels,kind)&&componentFor(kind)===component;
export function classifyFailure(row){
  if(!row?.current||!row.receiptDigest||!row.receiptPath||row.canceled||row.stopped||
     !['BLOCKED','ERROR'].includes(row.status)||row.verification==='whitebox')return;
  // A confirmed visibility boundary cannot be repaired by starting more
  // extension sessions. Keep this receipt for review and run independent work.
  if(['operations-web','patient-h5'].includes(row.scenario)&&typeof row.summary==='string'&&
     (row.summary===tabScopeMarker||row.summary?.startsWith(tabScopeMarker+' ')))return;
  const text=[row.summary,row.operation,row.actual,...(row.risks||[]),...(row.openQuestions||[])].join(' ').slice(0,6000);
  if(repeatedWrite.test(text)||nonTechnical.test(text)||actionRequired.test(text))return;
  const code=/^PICO_ENV\s+([A-Z_]{3,24})\s+(PRE_ACTION|READ_ONLY)\b/.exec(row.summary||'');
  // The page was read successfully. Missing local evidence storage is not
  // an extension outage, even if a legacy worker chose that incident code.
  if((!code||code[2]==='READ_ONLY')&&['operations-web','patient-h5'].includes(row.scenario)&&
     /(?:已(?:读取|核实|观察|看到|截取)|位置符合|符合(?:位置|预期)|页面可读|截图.{0,8}会话内)/u.test(text)&&
     /(?:截图|图片|截屏|证据).{0,18}(?:无法|不能|不支持|未能|未完成|失败).{0,12}(?:持久化|落盘|写入|归档|保存)|(?:截图|图片|截屏).{0,10}(?:持久化|落盘|写入|归档|保存).{0,5}(?:失败|受限)/u.test(text))return;
  const component=({'operations-web':'browser','patient-h5':'browser','wechat-miniapp':'wechat-ide',
    'app-android':'android','app-ios':'ios'})[row.scenario];
  if(!component||code&&!validKind(component,code[1]))return;
  let kind=code?.[1];
  if(!kind&&component==='browser'){
    if(/(?:浏览器|普通扩展|页面通道|扩展|cua_repl).{0,14}(?:未连接|不可用|无法连接|断开|离线|未接入|未找到|缺失)|(?:未连接|无法连接).{0,12}浏览器|PICO_DESKTOP_REQUIRED/i.test(text))kind='WEB_EXTENSION';
    else if(/(?:标签|标签页|页面快照|原页|页面读取|浏览器页面|可见正文).{0,10}(?:失效|超时|不可读|无法读取|已关闭|未找到|找不到|断开)|(?:无法读取|未找到).{0,8}(?:原页|标签)/.test(text))kind='WEB_PAGE';
    else if(/登录态(?:已失效|过期)|会话过期|跳转(?:至|到)登录页/.test(text))kind='WEB_SESSION';
  }else if(!kind&&component==='wechat-ide'){
    if(/(?:定位|地理位置|小程序原生).{0,9}(?:权限|授权).{0,9}(?:弹窗|未处理|等待|受阻|遮挡)|信任并运行|工程信任|项目信任|授权定位|定位授权/.test(text))kind='MINI_ACCESS';
    else if(/(?:模拟器|微信开发者工具|Minium|IDE|调试端口|调试连接).{0,14}(?:白屏|编译失败|连接失败|未连接|不可用|断开|未就绪|超时|未启动|连接异常)/i.test(text))kind='MINI_RUNTIME';
  }else if(!kind&&component==='android'){
    if(/(?:ADB|Android|安卓设备).{0,12}(?:离线|未连接|断开|不可用|未识别|offline|未发现)/i.test(text))kind='ANDROID_LINK';
    else if(/(?:Appium|WebView|UiAutomator2).{0,12}(?:连接失败|不可用|超时|缺失|未找到)/i.test(text))kind='ANDROID_VIEW';
  }else if(!kind&&component==='ios'){
    if(/(?:iPhone|iOS|苹果设备).{0,12}(?:离线|未连接|断开|不可用|未识别|未发现)/i.test(text))kind='IOS_LINK';
    else if(/(?:WebView|WDA|WebDriverAgent|调试镜像).{0,12}(?:未连通|连接失败|不可用|超时|缺失|未找到|未挂载)/i.test(text))kind='IOS_VIEW';
  }
  if(!kind||!validKind(component,kind)||kind==='DOC_TARGET'||kind==='MINI_LOGIN')return;
  return {kind,component,beforeAction:code?.[2]==='PRE_ACTION'};
}
const bridge='codex-desktop/regular-extension';
export function claimIssue(taskId,key){
  return {resource:bridge,component:'browser',kind:'WEB_EXTENSION',phase:'claim',ticket:taskId+'/'+keyOf(key)};
}
export function intakeIssue(code,doc,request){
  const connected=['BROWSER_MISSING','DESKTOP_HOST','DESKTOP_PENDING','DESKTOP_UNAVAILABLE'].includes(code);
  if(!connected&&!['TIMEOUT','DESKTOP_RECEIPT','OFFLINE','CONNECTION_REFUSED','DNS','DESKTOP_BUSY','CONNECT'].includes(code))return;
  return {phase:'intake',component:'browser',kind:connected?'WEB_EXTENSION':'DOC_TARGET',
    resource:connected?(['DESKTOP_PENDING','DESKTOP_HOST'].includes(code)?[bridge,code]:bridge):hash(doc.link),ticket:request+'/'+hash(doc.link)};
}
// Enforced on both sides of the desktop/project boundary. Only a positive
// read operation qualifies. Explicit prohibitions do not grant write access.
export function retryableReads(operations){
  if(!Array.isArray(operations)||!operations.length)return false;
  const read=/^(?:(?:只读|仅限|仅|只)(?:进行|允许)?)?(?:打开|进入|查询|搜索|浏览|查看|观察|筛选|读取|读页面|核对|比对|校验|检查|截图|取证|验证|登录|定位|加载|翻页|read\b|view\b|observe\b|query\b|check\b|open\b)|^只读$/i;
  const writes=/(?:下单|造单|提交|修改|删除|保存|写入|发送|上传|导入|导出|下载|审核|发货|变更|新建|确认订单|取消订单|重置|注册|创建|编辑|点击|撤销|绑定|授权|启用|停用|切换账号|重发|确认收货|兑换|领取|执行|调用|(?:支付|退款|打款)(?!明细|详情|记录|时间|金额|状态|编号|方式|流水|日期|结果|渠道|凭证)|post|put|delete|patch)/i;
  const banned=/^(?:禁止|不得|不允许|不要|不可|不)(?:(?:提交|修改|写入|保存|删除|支付|打款|退款|导出|下载|上传|发货|审核|造单|下单|新建|发送|点击)(?:操作|订单|数据|测试订单|表单|文件|按钮)?(?:[、和或]|$))+$/;
  let someRead=false;
  for(const value of operations){
    if(typeof value!=='string'||!value.trim()||value.length>500)return false;
    for(const part of value.split(/[。；;，,\r\n]/)){
      const s=part.trim();
      if(!s||banned.test(s))continue;
      if(!read.test(s)||writes.test(s))return false;
      someRead=true;
    }
  }
  return someRead;
}
export function workerIssue(plan,row,packet,env={}){
  const failure=classifyFailure(row);
  if(!failure||!packet||packet.taskId!==plan.taskId||packet.dispatchId!==row.dispatchId||packet.attempt!==row.attempt||
     packet.scope?.subject!==plan.scope?.subject||packet.scope?.environment!==plan.scope?.environment||
     packet.scope?.scenario!==row.scenario||packet.scope.environment==='product')return;
  const {component,kind,beforeAction}=failure;
  const resources=packet.requiredResources;
  if(!Array.isArray(resources)||!resources.length)return;
  const ops=packet.execution?.allowedOperations;
  if(!Array.isArray(ops)||!ops.length||!ops.every(s=>typeof s==='string'))return;
  // A blocked write may have succeeded even without a visible result.
  // Retrying a packet with writes requires a separate reconciliation, even
  // if the blocked worker describes its failure as pre-action.
  const canRetry=packet.checks?.length===1&&packet.checks[0].manual===true&&retryableReads(ops)&&!row.runId;
  const scoped=[packet.scope.subject,packet.scope.environment];
  const slots=component==='browser'?one(resources,/^browser:/):component==='wechat-ide'?one(resources,/^miniapp-ide:/):
    one(resources,component==='ios'?/^device:ios:/:/^device:android:/);
  if(slots.length!==1)return;
  const resource=kind==='WEB_EXTENSION'?bridge:component==='browser'?
    [scoped,slots,one(resources,/^(?:account|session|identity):/),packet.execution?.entry||'',row.scenario]:
    component==='wechat-ide'?[scoped,env.PICO_MINI_PROFILE,env.PICO_MINI_COMMIT,slots]:
    kind.endsWith('_LINK')?slots:[scoped,slots,packet.execution?.terminal||''];
  return {kind,component,resource,phase:'worker',ticket:plan.taskId+'/'+keyOf(row)+'/'+row.receiptDigest,canRetry,beforeAction};
}
export const incidentKey=i=>hash(JSON.stringify([i.kind,i.resource]));
const check=o=>{o.signal?.throwIfAborted();o.checkpoint?.();};
function publish(o,issue,h,step,note){
  o.progress?.({step,note,repair:{phase:issue.phase,kind:issue.kind,label:labelFor(issue.kind),state:h.state,count:Math.max(h.count||1,issue.count||1),epoch:h.epoch,guide:h.guide||''}});
}
export async function repairIssue(options,issue,diagnose,{
  store=incidentStore,guide=guideFor,sleep=delay,joinLimit=240,joinInterval=1000}={}){
  check(options);
  const name=labelFor(issue.kind);
  let db,h,timer,lost=false;
  try{
    db=await store(options.home);
    h=db.acquire(issue);
    // Old installations classified the extension connector as a user
    // action for two minutes, even on a fresh ticket. Reopen only obsolete
    // connector incidents. Real site verification keeps its own lease.
    if(issue.kind==='WEB_EXTENSION'&&!h.owner&&h.state==='manual'&&
       ['REBIND_EXTENSION','REBIND_DOCUMENT'].includes(h.method))h=db.acquire({...issue,changed:true});
    const joined=!h.owner;
    for(let i=0;!issue.continuous&&!h.owner&&h.state==='diagnosing'&&i<joinLimit;i++){
      if(!i)publish(options,issue,h,'等待同一故障的排查结果',name+' · 已合并 '+h.count+' 项，保留各自的原任务和轮次。');
      await sleep(joinInterval,undefined,{signal:options.signal});check(options);
      h=db.inspect(h);
      if(h.state==='diagnosing'&&h.expires<=Date.now())h=db.acquire(issue);
    }
    check(options);
    if(h.owner){
      const handle=h;
      timer=setInterval(()=>{try{if(!db.renew(handle))lost=true;}catch{lost=true;}},Math.max(100,Math.floor(db.lease/3)));
      timer.unref?.();
      const active=()=>{check(options);if(lost||!db.renew(handle))throw Error('INCIDENT_SUPERSEDED');};
      publish(options,issue,h,'正在排查'+name,'只核对此次受阻的环节，保留原派单。');
      const book=await guide(options,issue.component);
      active();
      const methods=db.lessons(issue.kind).map(r=>r.method);
      const known=issue.continuous?await recoveryReferences(options,issue.kind,book):[];
      active();
      const context=guideNote(book)+(methods.length?'\n本机同类故障曾通过验证的方法编号 '+methods.join('、')+'。本次仍须单独验证。':'')+
        (known.length?'\n原派单已独立复验的方案，仅作参考 '+JSON.stringify(known):'');
      const result=await diagnose({active,context,book,methods,
        record:issue.continuous?db.journal(handle)||{round:0,history:[]}:undefined,
        save:detail=>{active();db.checkpoint(handle,detail);}});
      active();
      h=db.finish(handle,{state:result?.verified===true?'verified':result?.manual===true?'manual':
        issue.continuous&&result?.method==='CHANGED'?'interrupted':'waiting',
        method:result?.method||'',guide:book.id,detail:result?.detail,due:result?.due});
    }
    const notify=h.state==='manual'&&db.notify(h);
    const verified=h.state==='verified';
    if(issue.continuous){
      const detail=db.journal(h);
      if(h.method==='CHANGED')return {...h,joined,verified:false,again:true,wait:300};
      if(h.state==='diagnosing'||h.state==='waiting'||h.state==='interrupted'||h.state==='superseded'){
        const wait=h.state==='diagnosing'?1500:Math.max(300,(h.due||Date.now()+2500)-Date.now());
        const again=h.state==='diagnosing'?'等待同一故障的排查结果':issue.kind==='WEB_EXTENSION'?'Pico 正在自动重连':'主会话继续排查'+name;
        const note=h.state==='diagnosing'?'共用同一轮排查，其他独立项可继续。':
          '复验未通过，已保留第 '+(detail?.round||1)+' 次排查结果。约 '+Math.ceil(wait/1000)+' 秒后重新核对并换方案。';
        publish(options,issue,h,again,note);
        return {...h,joined,verified:false,again:true,wait};
      }
    }
    publish(options,issue,h,verified?(issue.continuous?'连接检查通过，等待原步骤复验':'已恢复'+name):
      h.state==='manual'?'等待本人操作':'保留原任务，等待环境恢复',
      name+' · '+(joined?'复用同一故障的排查结果，':'')+(verified?'逐项核对各自的执行条件。':'其他独立项可继续。'));
    return {state:h.state,kind:h.kind,count:h.count,verified,notify,joined,guide:h.guide,method:h.method,
      ...(issue.continuous?{scope:h.scope,epoch:h.epoch}:{})};
  }catch(error){
    if(h?.owner)try{db.finish(h,{state:'interrupted'});}catch{}
    check(options);
    if(error?.name==='PicoPause'||error?.reason||error?.code==='ERR_ASSERTION')throw error;
    if(issue.continuous){
      publish(options,issue,{state:'diagnosing',count:1},'正在重新核对排障记录',name+'暂未连通，保留当前轮次，稍后接回原主会话。');
      return {state:'waiting',kind:issue.kind,verified:false,again:true,wait:5000};
    }
    publish(options,issue,{state:'waiting',count:1},'等待环境复核',name+'暂时不能确认，已保留原轮次，不重复操作。');
    return {state:'waiting',kind:issue.kind,verified:false};
  }finally{clearInterval(timer);db?.close();}
}
