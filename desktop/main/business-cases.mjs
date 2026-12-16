// Only the private project owns the catalogue text. Never execute catalogue fields.
import {isId} from '../shared/schema.mjs';
import {scrub,hash} from './config.mjs';

export const scenarioBook='pico-scenarios.json';
const own=(value,key)=>Object.hasOwn(value,key);
const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'?v.trim().replace(/\s+/gu,' '):'';
const list=v=>Array.isArray(v)?v:[];
const surfaces=new Set(['app','h5','web','miniapp']);
const technical=/(?:^|[^a-z0-9])(?:white[-_ ]?box|source|api|mock|stub|fixtures?|simulation|simulate|sql|db|database|unit|protocol|diagnos(?:is|tic)|setup|seed|contract|backend|internal)(?:[^a-z0-9]|$)/i;
const uiRunner=/(?:^|[-_.])(?:browser|webview|appium|ide|playwright|xcuitest|uiautomator2?|minium|ui)(?:[-_.]|$)/i;
const internalText=/白盒|源码|源代码|查库|数据库校验|模拟接口|接口(?:模拟|核对|测试|对照)|样本观察|造数|诊断取证/;

// A public app channel is not proof of a user workflow. Recheck the resolved
// executor in the subprocess as verification is derived during planning.
export function isBusinessCase(c){
  if(!isId(c?.id)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id)||!Number.isSafeInteger(c.version)||c.version<1||
     !text(c.executor)||c.verification!=null&&c.verification!=='blackbox'||
     c.channels!=null&&(!Array.isArray(c.channels)||!c.channels.length||c.channels.some(v=>!surfaces.has(v)))||
     c.platformExecutors!=null&&!record(c.platformExecutors)||
     c.prerequisiteCases!=null&&(!Array.isArray(c.prerequisiteCases)||c.prerequisiteCases.length))return false;
  const executors=[c.executor,...Object.values(c.platformExecutors||{}),...(c.selectedExecutor?[c.selectedExecutor]:[])];
  return executors.every(v=>text(v)&&!technical.test(v)&&uiRunner.test(v))&&
    !technical.test(c.id)&&!technical.test(text(c.scenario))&&!internalText.test(text(c.name));
}

export function parseBook(value){
  if(value?.format!==1||!record(value.scenes)||Object.keys(value.scenes).length>6000)
    throw Error('业务场景清单格式有误，请重新同步用例。');
  return value.scenes;
}

// Older private snapshots have no reviewed catalogue. Only use user-readable
// labels, never locators, failure strings or technical diagnostic assertions.
function legacy(c,channels){
  const raw=text(c.name);
  const prerequisites=list(c.preconditions).map(text).join(' ');
  if(!raw||/(?:^|-)(?:sample|control|public-scope)$/.test(c.scenario)||
    /取证|历史样本|入口核验|正向回归/.test(raw)||
    /登记链接|测试分类名称|数据池登记/.test(prerequisites)||
    channels.includes('h5')&&/兼容回归$/.test(raw)||
    channels.includes('web')&&/(?:与|及).{1,8}配置$/.test(raw)&&!list(c.areas).length)return;
  const clean=v=>text(v).replace(/^(?:QA\s+|App\s+|H5\s+|iPhone\s+|小程序\s*|Web\s+|旧版\s+|预发\s+)+/i,'')
    .replace(/实际查询|实际筛选|实际展示|历史营销|响应与|兼容回归|点击回归|旧分类|视口|核验|只读核对/g,m=>
      ({实际筛选:'筛选',实际展示:'展示',点击回归:'点击',视口:'端'})[m]||'').replace(/[和与及]$/,'').trim();
  let title=raw;
  const subject=text(c.scope?.subject);
  if(subject&&title.startsWith(subject))title=title.slice(subject.length);
  title=clean(title);
  if(!title||/https?:|[\\{}]|[A-Z]{2,}_|\b(?:SQL|HTTP|API|JSON|XPath|WebView)\b/i.test(title))return;
  const audience=channels.includes('web')?'operator':'user';
  const module=[[/搜索|热词/,'搜索'],[/排序|筛选|销量/,'排序与筛选'],[/公告|规则|协议|政策|文案/,'公告与协议'],
    [/分类|商品流/,'首页与分类'],[/优惠|券|支付|结算|报价|价格|预估价/,'价格与优惠'],
    [/活动|秒杀|广告|轮播/,'活动与广告']].find(([re])=>re.test(title))?.[1]||'常用功能';
  const verbs={navigate:'打开',open:'进入',click:'点击',tap:'点选',switch:'切换到',scroll:'滑动浏览',filter:'筛选',
    'type-and-search':'搜索','verify-form':'查看','read-saved':'打开',verify:'查看',assert:'核对',observe:'查看'};
  const usable=s=>s&&/[\u4e00-\u9fff]/u.test(s)&&!/(?:[=\\{}]|https?:|(?:[a-z_]+\.)+[a-z_]+|[A-Z_]{3,}|接口|版本号|响应|请求|渠道码|调用|探针|埋点|节点|路由|断言|样本|运营登记|网关|会话|构建|查询参数|取证|白盒|脚本|真实|第\s*\d+\s*行|不可见|未找到|失败)/.test(s);
  const steps=[];
  for(const step of list(c.steps)){
    const target=text(step?.target),verb=verbs[step?.action];
    if(step?.precondition||!own(verbs,step?.action)||!usable(target))continue;
    const expectation=text(step.expectation||step.expected).split(/[，。；]/).filter(usable).join('，');
    steps.push([verb+target,expectation]);
  }
  const before=list(c.preconditions).map(text).filter(usable).slice(0,2).join('。');
  const goal=steps.findLast(s=>s[1])?.[1]||'在'+(audience==='operator'?'运营后台':'用户端')+'核对「'+title+'」的页面表现。';
  if(!steps.length)steps.push(['在'+(audience==='operator'?'运营后台':'用户端')+'打开相关页面',title]);
  return {title,module,audience,goal,before,steps};
}

export function businessScene(entry,book,config){
  if(!isBusinessCase(entry))return;
  const channels=entry.channels??['app'];
  const reviewed=book!==undefined;
  // The presence of a book is an allowlist, including when empty. A new
  // script version must be reviewed again before using the old description.
  const scene=reviewed?book&&own(book,entry.id)&&book[entry.id]:legacy(entry,channels);
  if(!record(scene)||reviewed&&scene.version!==entry.version||!['operator','user'].includes(scene.audience)||
    ![scene.title,scene.goal,scene.module,...(reviewed?[scene.before]:[])].every(v=>text(v)&&v.length<=500)||
    !list(scene.steps).length||scene.steps.length>50||scene.steps.some(s=>!Array.isArray(s)||s.length!==2||
      !text(s[0])||reviewed&&!text(s[1])||s.some(v=>typeof v!=='string'||v.length>500)))return;
  const clean=value=>scrub(text(value),config).slice(0,500);
  const platforms=Object.keys(entry.platformExecutors||{}).filter(x=>x==='android'||x==='ios');
  const defaultPlatform=platforms.find(k=>entry.platformExecutors[k]===entry.executor);
  const row={id:entry.id,version:entry.version,name:clean(scene.title),audience:scene.audience,module:clean(scene.module),
    goal:clean(scene.goal),before:clean(scene.before),limit:clean(scene.limit),
    subject:clean(entry.scope?.subject),environment:clean(entry.scope?.environment)||(/\bQA\b/i.test(entry.name)?'qa':''),
    platforms,channels,iosOnly:!platforms.length&&channels.includes('app')&&/^ios-/.test(entry.executor),
    defaultPlatform:defaultPlatform==='ios'?'iPhone':defaultPlatform==='android'?'Android':'',
    steps:scene.steps.map(([a,e])=>({action:clean(a),expectation:clean(e)}))};
  return {...row,stamp:hash(JSON.stringify([row,entry]))};
}

export function personalTarget(entry,scene,{platform='',stamp}){
  if(!scene||!isBusinessCase(entry))throw Error('这条用例未开放单独运行，请在用例库选择业务场景。');
  if(stamp!==scene.stamp)throw Error('用例信息已变化，请刷新用例后重新确认。');
  if(platform!==''&&!scene.platforms.includes(platform))throw Error('这条用例不支持所选终端。');
  return {caseId:entry.id,version:entry.version,name:scene.name,platform,
    executor:entry.platformExecutors?.[platform]??entry.executor,subject:text(entry.scope?.subject),environment:text(entry.scope?.environment)};
}
