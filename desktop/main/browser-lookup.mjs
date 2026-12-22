// Hints stay inside one verified dispatch attempt. No tab IDs, URLs, login state
// or browser contents are passed to another worker or written to the history.
import {randomUUID} from 'node:crypto';

// Selected is per window. A background window also has a selected tab.
// This hint has no effect on authorization, navigation or the worker lock.
export const tabSourceGuide='合并定位。已初始化时，按当前工具说明在一次调用内并行核对 management.windows.getAll({populate:true})、原浏览器的已绑定标签与 user.openTabs() 返回的用户标签。只筛选目标，不输出清单。窗口管理编号只做关联，绝不能直接交给 tabs.get。已绑定就用工具返回的绑定引用，未绑定仅在确认同窗空闲、授权、来源路径及唯一对应且可保持后台后，用原浏览器 user.claimTab(那条用户标签记录)。同次确认实际 URL 再观察。匹配不明时停。先定义全部变量，引用只取自本轮真实结果，勿假定前一次失败调用中的函数或赋值已保存。';
export const documentTargetGuide='原型快速定位。已初始化并确认浏览器后，在一次调用中并行查询该浏览器已绑定标签、user.openTabs() 及 management.windows.getAll({populate:true}) 支持的后台状态，按原链接与选中页筛选。窗口管理编号不交给 tabs.get，已绑定者用真实绑定引用，需绑定时只能用已确认同窗空闲可保持后台的用户标签记录交给 user.claimTab。目标未明确前不绑定。先在同次读取正文并核实加载、内框尺寸和原坐标，几何条件明确后直接按要求一次分区读取和还原，不为复查窗口或能力另起多轮。工具说明不支持时保留原状。';
export const idleTabGuide='优先复用同一授权窗口的原标签。标签 active 仅表示窗内选中。使用工具公开的 management.windows.getAll({populate:true}) 一次核对原窗口 focused 和标签 active，并按完整来源与应用路径筛选，不输出清单。若能力不可用，按工具说明用现有标签和窗口状态核对，不能推断焦点。active=true 且 focused=false 仍是后台候选，不能仅因选中就跳过、另开页或报告占用。对未选中或明确处于后台的唯一匹配候选，先用原授权扩展在同一次调用中只读核对可见内容、身份、权限、编辑输入、草稿、弹层和占用。不隐藏状态或改变焦点。实际空闲且满足本单要求才可复用。选中且窗口在前台、焦点不明、用户接管、正在编辑、有未保存内容、身份冲突或占用无法核实时保留原页，不操作该标签。已授权只读详情不算编辑。';
export const idleNavigateGuide='只在本单允许通过菜单导航时，优先在已确认空闲的后台原页内使用站内菜单和页签。动作前复查该标签仍处于后台、站点未变且无人接管。禁止覆盖用户原页、关闭原有弹层或更改表单。若同窗没有可用原页，才找同一授权窗口内已获准的空闲后台空白页。确能指定同一窗口且不改变焦点时才可在该窗口仅开一张后台标签直达原 entry，核实实际身份权限。普通扩展的 tabs.new() 无指定窗口参数，不得用它猜测窗口，不移动或切换标签。工具无法保持后台或同窗、仅许原页、发生冲突时停。禁止复制地址参数或登录信息，禁止因缺样或取证重开。';
export const lookupGuide='只做一次定位。初次或重置必须按当前工具说明只调用一个允许的入口，有确切目标时优先定向入口。已经初始化的同一会话只查扩展可用性时用 cua.listBrowsers({emit:false}) 过滤普通扩展，不为此重复查桌面、窗口、标签或页面。领单前禁止读页面。领单后优先使用本轮有效的原标签引用，缺少引用时只在已核准浏览器用 cua.listTabs({browser:browserId,emit:false}) 一次筛选，browserId 取当前已核准的实际标识。按实际工具说明核对原窗口、完整来源及应用路径边界，不能仅靠标题或域名。实际操作前仍要核实当前页、主体、环境、身份、权限和占用。句柄失效只在该浏览器重新定位一次，匹配冲突先只读核实，仍不唯一或原页有草稿时保留现场，不猜测、不抢占。';
// The extension was already selected for this invocation. A live reference
// can avoid enumeration, not replace scope, owner and identity checks.
export const connectedLookupGuide='本轮普通扩展通道已核实。只用原窗口，已有同一会话的授权浏览器对象时直接用它，不先查浏览器列表或桌面窗口。若本轮有同键标签引用，先直接用该页一次可见观察核对站点、身份及目标。否则在已核实的浏览器上一次 cua.listTabs({browser:browserId,emit:false})，按完整协议、主机、端口、应用路径首段及边界筛选，允许应用根末尾有无斜杠，禁止同站其他系统。只统计是否匹配，不打印清单。只要原窗口已有合法的详情页，目标相符且本单不要求重新走路径，优先在一次读取中同时核对当前身份、权限、只读目标及关联行，无需再回首页或展开原菜单。任务要求走入口时须按指定路径操作。工具允许时同一次调用完成筛选、取唯一匹配原页和首个可见观察。不要拆成逐项问答。多匹配需在后台安全核实，仍不唯一或有未保存内容则保留现场。仅绑定失效、工具重置或命令异常时，按当前工具说明重新核准通道一次。首次或重置后首条调用仅用一个允许的入口。不得使用其他浏览器、命令、系统输入或抢焦点。';
export const documentGuide='已知文档完整 URL。按当前工具规则操作。初次或重置后如支持按 URL 匹配浏览器，先单独调用 cua.getBrowser({url})，url 为本单原链接，再核对已授权浏览器及匹配的原标签。不要先做全桌面清点。已初始化且有原标签引用时，先复核该引用。在同一已授权浏览器确需重新筛选时，最多定向列一次标签，同时核对完整来源、文档路径及选中页。不要对每张图或每段文字重复枚举。发现原标签被占用时，先确认同窗口有无其他相同页面的空闲标签。保留所有用户页、草稿与待验证现场。结束时仅在工具允许且确定由本轮新建、已还原、无待办、无人接管时关闭本轮临时页。不得关闭原有标签。不要保存或输出窗口、标签和身份信息。';
export const timingGuide='仅在可以实测时附加 lookup 对象。用同一调用前后的毫秒差，providerMs 记扩展列举，tabsMs 记原浏览器标签筛选，identityMs 记当前页及身份核对，reuse 为是否确实沿用同一标签引用。未测的项省略，不能估算，不带标签和窗口标识。';

export function lookupSession(now=Date.now){
  let bound,checked,tab;
  function reset(){bound=checked=tab=undefined;}
  function fresh(at,ms){const age=now()-at;return age>=0&&age<ms;}
  return {
    reset,
    boundTo(binding){return !!bound&&bound===binding;},
    confirm(binding){if(bound!==binding)reset();bound=binding;checked=now();},
    recent(binding){return bound===binding&&fresh(checked,8000);},
    // A stable opaque tag tells the same desktop turn which REPL binding to
    // validate. The tag cannot be used to access a page or to prove ownership.
    locate(key){
      if(!tab||key!==tab.key||!fresh(tab.at,60_000))tab={key,tag:randomUUID(),at:now(),seen:false};
      return {lookupKey:tab.tag,reuseHint:tab.seen};
    },
    finish(status){
      if(status==='offline')reset();
      else if(status==='observed'&&tab){tab.seen=true;tab.at=now();}
      else if(status!=='connected')tab=undefined;
    }
  };
}

// Optional observations inform diagnostics only. Ignore unknown/invalid values,
// including estimates longer than the independently measured exchange.
export function recordLookup(data,elapsed,record,check,document=false){
  if(!record||!data||typeof data!=='object'||Array.isArray(data)||!Number.isSafeInteger(elapsed)||elapsed<0)return;
  const prefix=document?'document':'browser';
  const rows=[['providerMs',prefix+'List'],...check?[]:[['tabsMs',prefix+'Tabs'],['identityMs',prefix+'Identity']]];
  const valid=rows.filter(([key])=>Number.isSafeInteger(data[key])&&data[key]>=0);
  if(valid.reduce((sum,[key])=>sum+data[key],0)>elapsed)return;
  for(const [key,stage] of valid)record(stage,data[key]);
  if(!check&&data.reuse===true)record(prefix+'Reused',0);
}

// Geometry belongs only to this page read. Menu/header boxes, extension tab
// size and CSS viewport give different answers. Never use one as permission.
export const screenshotGuide='业务页面需要取证时先记当前文档视口、滚动位置和目标是否可见。先用原标签普通视口截图，原位核对截图前后布局是否一致，禁止对用户原页用 clip、fullPage 或人为改变视口、缩放和滚动。截图失败仅换不会影响现场的可用方式重试。原始截图只留在受控证据内，未脱敏不分享。页面尺寸突变时停止进一步页面动作，分别记录标签尺寸和文档视口、失败步骤与原页保留情况，不把尺寸差异当扩展断线。';
export const layoutGuide='若同站点有多个候选，先在元数据中按本单主体、应用、模块页名和业务路径缩小到唯一原页，再用实际页面交叉核对。不能按前台、顺序或窗口大小猜选，不碰其他候选。在同一次只读调用中分别读取扩展标签尺寸、当前文档根元素 clientWidth/clientHeight（或实际视口 innerWidth/innerHeight）和详情内容区边界。组件、头像、按钮、标题、小弹窗的矩形不是视口。用实际可见的模块页签、已加载列表或受限详情的标题和内容定位，内外嵌套的同一抽屉只算一个。身份核对用真实可见的已登录页头或身份控件与受限入口交叉核实，不限定某一种头像、菜单属性或标签结构。核实身份、权限及空闲后，结合渲染文本、实际行容器和相邻位置一次读取目标。仅可读可见渲染内容，禁止隐藏节点、内部状态、调视口、缩放或滚动用户原页。若得到局部小尺寸、裁切或矛盾，先在原标签同次只读核对文档根与实际详情的边界，勿误报浏览器过小。仍不能确认则原位停。实际量到的尺寸可在回执另附 layout 对象，tab、viewport、panel 分别填标签、文档视口、详情内容区的 [宽,高] 正整数，单位 CSS 像素，未测省略，只填数值不填标识。';
export function measuredLayout(data){
  if(!data||typeof data!=='object'||Array.isArray(data))return;
  const result={};
  for(const key of ['tab','viewport','panel']){
    const a=data[key];
    if(Object.hasOwn(data,key)&&Array.isArray(a)&&a.length===2&&
       [a[0],a[1]].every(n=>Number.isSafeInteger(n)&&n>0&&n<=65535))result[key]=[a[0],a[1]];
  }
  if(Object.keys(result).length)return result;
}
export function layoutSummary(layout){
  const v=measuredLayout(layout);
  return v?['本次只读尺寸（CSS 像素）',...Object.entries(v).map(([k,a])=>
    ({tab:'标签',viewport:'文档视口',panel:'详情内容区'})[k]+' '+a.join(' × '))].join(' · '):'';
}
