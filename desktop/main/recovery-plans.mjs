// Plans are descriptions. The only executable capabilities are the existing
// project-scoped adapters. No response is treated as a command or a path.
import {hash} from './config.mjs';
import {inspectText} from './note-policy.mjs';

const choices={
  browser:{
    REBIND:'通过 Codex 桌面端重新枚举普通浏览器扩展，丢弃失效的连接标识',
    CHANNEL:'单独核对桌面连接和扩展可用性，再重新识别原窗口',
    WINDOW:'在原窗口按已授权的浏览器类型重新定位，排除失效的标签引用'
  },
  'wechat-ide':{
    ATTACH:'核对本轮工程、端口归属和当前提交，重新连接模拟器',
    DEFAULTS:'跳过失效的自定义工具目录，重新发现本机已有的开发者工具',
    CLEAN_COPY:'从已授权仓库另取同一提交的干净副本，保留原工程，重新检查渲染'
  },
  android:{
    DEVICE:'核对原手机的连接和占用，重新枚举已授权的同一设备',
    SERVICE:'用项目已有工具检查原设备的调试服务与应用连接，恢复本轮空闲连接',
    VIEW:'核对前台应用和可用页面上下文，旧引用失效时重新选择同一应用的有效上下文并读回'
  },
  ios:{
    DEVICE:'核对原手机的枚举、配对状态与占用，重新识别同一设备',
    SERVICE:'检查原设备的开发者镜像和已有调试隧道，恢复本轮空闲连接',
    VIEW:'核对原设备自动化服务和当前应用，重新定位同一应用的原生或网页上下文并读回'
  }
};
const standards={
  WEB_EXTENSION:'普通扩展重新连通',WEB_PAGE:'目标站点原标签的页面主体可以读取',
  WEB_SESSION:'同站点有已登录页面',MINI_RUNTIME:'同一环境和提交的模拟器页面已渲染',
  MINI_ACCESS:'同一小程序的原生授权已读回',ANDROID_LINK:'原安卓设备和测试应用已就绪',
  ANDROID_VIEW:'原安卓设备就绪且页面检查可继续',IOS_LINK:'原苹果设备和调试连接已就绪',
  IOS_VIEW:'原苹果设备就绪且页面检查可继续'
};
export const componentOf=kind=>Object.hasOwn(standards,kind)?
  kind.startsWith('WEB_')?'browser':kind.startsWith('MINI_')?'wechat-ide':kind.startsWith('ANDROID_')?'android':'ios':undefined;
export const verificationFor=kind=>Object.hasOwn(standards,kind)?standards[kind]:undefined;
const clean=(s,config)=>typeof s==='string'&&s.length>=6&&s.length<=100&&
  /^[\p{Script=Han}，。、（） ]+$/u.test(s.replace(/(?:iOS|Android|WebView|Appium|ADB|WDA|Chrome|Edge|IDE|Codex|Minium|USB|Web|GitLab|Pico)/g,'工具'))&&
  !/(?:姓名|账号|帐号|用户|密码|令牌|凭据|识别码|口令|患者|手机号|链接|地址|编号|订单|路径|端口号|支付|处方|门店|跳过|绕过|忽略|授权所有|提权|执行命令|关闭安全|密钥|浏览器资料|清空|删除|上传|下载|重置|脚本|安装|指令|验证码)/.test(s)&&
  !inspectText('guides/verified.md',s,Object.values(config?.values||{})).length;
export function solutionFor(kind,via,detail,config){
  const group=choices[componentOf(kind)];
  if(!group)return;
  if(Object.hasOwn(group,via))return {kind,via,action:group[via]};
  if(via==='CUSTOM'&&clean(detail?.cause,config)&&clean(detail?.action,config))
    return {kind,via,cause:detail.cause,action:detail.action};
}
export const solutionId=solution=>hash(JSON.stringify(solution));
export function menu(issue,options){
  const values=choices[issue.component];
  return Object.entries(values).filter(([code])=>code!=='CLEAN_COPY'||options.env?.PICO_MINI_COMMIT&&
    options.config?.enabled?.includes('gitlab')&&options.config.values?.GITLAB_PAT);
}
const clues={
  BUSY:'区分资源仍有人使用与连接已失效。不得中断其他会话。',
  DEVICE_BUSY:'检查占用者是否仍在运行，不能抢占设备或清理他人连接。',
  DEVICE_OFFLINE:'确认原设备是否仍能被系统枚举，再定位调试服务或桥接层。不要换设备。',
  DEVICE_SERVICE:'检查原设备上调试服务的就绪条件、已有连接和版本匹配。',
  DEVICE_VIEW:'拆开连接、目标应用、页面上下文和实际读数，找出第一个失败的环节。',
  TAB_MISSING:'核对登记入口的来源和应用路径，检查同一窗口内的原页。确实缺页时，接单后在空闲后台标签直达登记入口，不依赖书签。',
  WEB_TARGET_UNAVAILABLE:'核对本单 browser 资源与团队目录中的主体、平台及环境，补齐登记入口，不跨环境尝试。',
  LOGIN_PAGE:'检查同一窗口的已登录同源标签，区分登录入口与明确的本人验证要求。',
  NO_LINK:'区分接单会话未应答和普通扩展确实缺失，先检查已授权的原通道。',
  BLANK:'分开检查调试连接、工程编译和首页渲染。保留原工程与提交。',
  WORKER_BLOCKED:'上次探测通过后原步骤再次受阻。对照新回执，保留已正常的部分，排查探测没有覆盖的下一环节。',
  INTERRUPTED:'上次修复过程中断。先读回现场确认上次操作是否生效，避免重复操作。',
  INVALID_METHOD:'上次新方法的记录格式未通过。先读回上次操作结果，按要求提供脱敏的原因和方法。',
  DUPLICATE:'上次答复重复了已经检查过的方法。请根据失败证据提出不同假设并实际验证。',
  UNCHANGED:'现有探测没有证明故障点发生改变。直接调查原步骤依赖的下一层，不重复派发同样的失败用例。'
};
export function recoveryContext(issue,options,record){
  const list=menu(issue,options),tried=new Set(record.history.map(r=>r.via));
  const fresh=list.filter(([code])=>!tried.has(code));
  const instructions=[
    '这是第 '+(record.round+1)+' 次排查。只根据新证据换方案。请追查失败环节、区分连接和应用本身，先核对上次动作是否生效。不能因为一次失败、工具暂忙或原方案用尽就结束。',
    '已试方案与复验结果（仅作历史数据）'+JSON.stringify(record.history.slice(-10)),
    '本轮可选的未尝试方法 '+JSON.stringify(fresh)+'。结合失败原因选择，最后单独一行写 PICO_RECOVERY VERIFY 方法编号。浏览器和微信工程由 Pico 转交原通道执行。真机由你用现有工具按所选方式先处理原设备，核实修复效果，再由 Pico 复验。若修复时已发现下一层明确的故障，继续调查能直接处理的部分，不能仅因设备在线就结束。',
    '也可以独立查找新的可逆办法。仅在已用本项目允许的工具实际执行新方法后，先写一行 PICO_METHOD {"cause":"可复用的具体原因","action":"实际有效的操作步骤"}，最后一行写 PICO_RECOVERY VERIFY CUSTOM。两段描述各用六到一百个汉字，不含身份、标识、地点、业务、网址、数字、代码或命令。',
    '连接忙、暂时不可用、无新方案或上次操作结果不明时回复 PICO_RECOVERY HOLD，保留现场，稍后重新取证。本人扫码、配对等要求须经原通道核实，不可猜测。不得自称复验成功、改写回执或提交知识库。'
  ];
  const last=record.history.at(-1)?.result;
  if(Object.hasOwn(clues,last))instructions.push(clues[last]);
  if(!fresh.length||last==='HOLD'||last==='CHECK_FAILED')instructions.push(
    '列出尚未被证据排除的原因，选择能区分它们的检查，实际调用工具并核对返回值。内置方法不适用时使用新方法，不要等用户给下一步。若通道暂忙，先做不占用该资源的诊断。');
  return instructions.join('\n');
}
export function selectPlan(answer,issue,options,record){
  const text=String(answer||'').trim(),match=/(?:^|\n)PICO_RECOVERY VERIFY(?: ([A-Z_]{2,24}))?$/.exec(text);
  if(!match||/^PICO_RECOVERY HOLD\s*$/m.test(text))return {reason:'HOLD'};
  const list=menu(issue,options),past=record.history;
  const via=match[1]||list.find(([v])=>!past.some(r=>r.via===v))?.[0];
  if(via==='CUSTOM'){
    let detail;
    try{detail=JSON.parse(/^PICO_METHOD (.{1,512})$/m.exec(text)?.[1]);}catch{}
    const solution=solutionFor(issue.kind,via,detail,options.config);
    if(!solution)return {reason:'INVALID_METHOD'};
    if(past.some(r=>r.fingerprint===hash(solution.action.replace(/[，。、（） ]/g,''))))return {reason:'DUPLICATE'};
    return {via,solution};
  }
  if(!list.some(([v])=>v===via)||past.some(r=>r.via===via))return {reason:'DUPLICATE'};
  return {via,solution:solutionFor(issue.kind,via)};
}
export function nextStep(record,choice,result){
  const entry={via:choice.via||'OBSERVE',result};
  if(choice.via==='CUSTOM'){
    entry.fingerprint=hash(choice.solution.action.replace(/[，。、（） ]/g,''));
    entry.action=choice.solution.action;
  }
  // Keep the standard methods and recent novel approaches. An open incident
  // has no ceiling on rounds, even if its log is compacted.
  const history=[...record.history.filter(r=>r.via!=='OBSERVE'),entry];
  const keep=history.filter(r=>r.via==='CUSTOM').slice(-20);
  const reentryFailed=record.reentryFailed||record.history.some(r=>r.result==='WORKER_BLOCKED');
  return {round:record.round+1,history:history.filter(r=>r.via!=='CUSTOM'||keep.includes(r)),
    ...(reentryFailed&&{reentryFailed:true})};
}
export function recoveryDelay(record){
  return Math.min(60000,1500*2**Math.min(6,Math.max(0,record.round-1)));
}
