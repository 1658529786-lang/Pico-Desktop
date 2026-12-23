// Connection is not inventory, and inventory is not authority to read a page.
// No tab identifier, URL, title, tool arguments or personal data leave the relay.
export const tabScopeMarker='PICO_ENV WEB_PAGE PRE_ACTION TAB_SCOPE';
export const tabScopeNote='扩展已连接，当前授权范围未能唯一定位空闲原页。保留原页与派单，待同一授权窗口的目标页可安全读取后复核。未判定登录失效，不重复开页或提交。';
export const workerTabGuide='仅当工具返回 tabScope=unavailable，且本单尚未操作页面时，按受阻回执以“'+tabScopeMarker+' ”开头，说明可见范围与恢复条件。不要要求反复重开网页、重连或登录。继续其他独立项。缺少说明字段时省略，禁止拼接未定义值。';

export function tabGuide(request,provider){
  if(!eligible(request))return '';
  const shared='连接成功不代表原页可见。定位状态与实测耗时分开，未计时也可填写以下状态。只在同一已授权后台窗口按完整来源、端口及应用路径边界精确匹配，不输出清单。不可按同组名称、索引、current 或空白页推断窗口、空闲或登录状态。';
  if(!request.freshTabs)return shared+
    '若本次仅定位、尚未读业务内容或操作页面，首份清单缺页或旧引用失效，返回 blocked、pageChanged=false，另附 lookup.inventoryOnly=true 和 lookup.tabState=missing 或 stale。已完成复查仍不可见填 outside。授权提示、忙碌、歧义、登录、身份或权限问题不填这些标记，原位停止。';
  const source=provider==='playwright'?
    '只用本次 Playwright Extension 同一授权会话的 browser_tabs(action=list) 一次，丢弃旧索引。仅确认可保持后台时才可选定新清单的唯一原页。不得创建标签或触发新授权。':
    '只用同一普通扩展和原窗口。丢弃旧引用，按当前工具允许的 API 一次合并核对已绑定标签及 user.openTabs() 的可见标签，不能只查已绑定清单。仅在确认同窗、唯一、获权且空闲时，才用原浏览器的真实记录接回后台原页。禁止切换浏览器或猜测窗口。';
  return shared+source+
    '这是本单唯一一次只读复核。严禁跳转、刷新、重新登录、输入、点击业务控件、开关页面、重放操作或切到前台。重新核对主体、环境、应用、身份、受限入口和占用，实际读到同一目标才填 lookup.tabState=matched、targetChecked=true、actionKind=read、actionAt=实测毫秒和 pageChanged=false。不能用当前页证明指定路径。仅定位后仍无可用原页，返回 blocked、pageChanged=false、lookup.inventoryOnly=true、lookup.tabState=outside。';
}

function eligible(r){
  return r?.environment==='qa'&&!!r.lookupKey&&['observe','navigate'].includes(r.action);
}

// Use the connector's inventory only to reject contradictions. The desktop
// summary may omit output. Absence of metadata never *grants* page access.
// Indices live only while checking the calls in this one correlated turn.
function tabList(event,target){
  if(!target?.origin||!target.applicationPath)return;
  const content=event.result?.content;
  if(!Array.isArray(content))return;
  const rows=content.filter(c=>c?.type==='text'&&typeof c.text==='string')
    .flatMap(c=>c.text.split(/\r?\n/)).filter(line=>/^- \d+:/.test(line));
  if(!rows.length)return;
  const matches=new Set(),root=target.applicationPath;
  let current;
  for(const [i,line] of rows.entries()){
    const m=/^- (\d+):( \(current\))? \[.*\]\((\S+)\)$/.exec(line);
    if(!m||Number(m[1])!==i||m[2]&&current!==undefined)return {matches:new Set()};
    if(m[2])current=i;
    const u=URL.parse(m[3]);
    if(!u||u.username||u.password||!['http:','https:'].includes(u.protocol)||u.origin!==target.origin)continue;
    if(u.pathname===root.slice(0,-1)||u.pathname.startsWith(root))matches.add(i);
  }
  return {matches,current};
}

// Only an explicit missing index is an unambiguous failed selection. A
// timeout, rejected authorization or broken handshake cannot take this path.
function staleIndex(event,index){
  if(!Number.isSafeInteger(index)||index<0)return false;
  const lines=[event.error?.message];
  if(Array.isArray(event.result?.content))lines.push(...event.result.content.map(c=>c?.text));
  return lines.some(s=>typeof s==='string'&&s.trim().replace(/^### Error\s+(?:Error: )?/,'')==='Tab '+index+' not found');
}

// Inspect completed calls, not worker prose. A fresh lookup never authorizes
// a new selection outside the original site or a second page action.
export function tabProof(events,provider,target){
  if(!events?.length)return;
  let lists=0,views=0,tabs,index;
  for(const e of events){
    const failed=e.status!=='completed'||e.error||e.result?.isError||e.result?.is_error||
      e.result?.content?.some?.(c=>c.type==='text'&&/^\s*###\s+Error\b/i.test(c.text));
    if(provider==='desktop'){
      if(failed||e.server!=='cua_repl'||e.tool!=='js')return;
      continue;
    }
    if(provider!=='playwright'||!['playwright-extension','playwright_extension'].includes(e.server))return;
    let args=e.arguments;
    if(typeof args==='string')try{args=JSON.parse(args);}catch{return;}
    if(!args||args.isolatedContext)return;
    if(failed){
      if(events.length===1&&e.tool==='browser_tabs'&&args.action==='select'&&staleIndex(e,args.index))
        return {inventory:true,view:false,stale:true};
      return;
    }
    if(e.tool==='browser_tabs'&&args.action==='list'){
      if(lists++||views)return;
      tabs=tabList(e,target);
      index=tabs?.current;
    }else if(e.tool==='browser_tabs'&&args.action==='select'&&Number.isSafeInteger(args.index)&&args.index>=0){
      if(!lists||views)return;
      index=args.index;
    }else if(['browser_snapshot','browser_find','browser_evaluate','browser_take_screenshot'].includes(e.tool)){
      if(!lists||tabs&&!tabs.matches.has(index))return;
      views++;
    }else return;
  }
  // Legacy desktop tools batch inventory and a read. The only possible
  // follow-up is another passive read, never another navigation.
  return provider==='desktop'?{inventory:true,view:true}:
    {inventory:lists===1&&events.length===1,view:lists===1&&views>0};
}

export function tabDecision(request,data,proof){
  if(!eligible(request))return;
  if(data.lookup?.inventoryOnly===true&&['observed','login'].includes(data.status))return 'unverified';
  if(request.freshTabs&&data.status==='observed'){
    if(!proof?.view||request.action!=='observe'||data.lookup?.tabState!=='matched'||
       data.pageChanged!==false||data.targetChecked!==true||data.actionKind!=='read'||
       !Number.isSafeInteger(data.actionAt)||data.fieldAt!==undefined&&data.fieldAt!==data.actionAt)
      return 'unverified';
    return;
  }
  if(data.status!=='blocked'||data.pageChanged!==false||!proof?.inventory||
     data.lookup?.inventoryOnly!==true||data.actionAt!==undefined||data.fieldAt!==undefined||
     data.targetChecked===true||data.actionKind!==undefined)return;
  const state=data.lookup.tabState;
  if(proof.stale&&state!=='stale')return;
  if(state==='outside')return 'unavailable';
  if(state==='missing'||state==='stale')return request.freshTabs?'unavailable':'recheck';
}

export function tabDiagnostic(status,text){
  if(status!=='blocked')return text;
  // Keep literal values in business observations and all prior receipts.
  return text.replace(/^(\s*(?:WEB_PAGE\s+)?)(?:undefined\s*)+(?=请|需|未|无|扩展|$)/u,'$1')
    .replace(/([。！？]\s*)undefined(?=请本人)/gu,'$1').trim()||
    '页面操作受阻，未取得可核对的说明。保留原页，核实本轮权限和占用后再继续。';
}
