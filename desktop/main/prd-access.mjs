// Classify an actual read failure reported by Codex, without making a request
// or echoing URLs, server messages or credentials to the user.
const outcomes={
  REACHABLE:['ok','站点可达','网页路径有响应。登录状态和正文阅读权限仍需在原浏览器核对。'],
  LOGIN:['notice','需要核对登录状态','在已授权的原浏览器打开文档。在原页完成本人验证后点「登录后继续」，Pico 会沿用本次材料。'],
  REDIRECT:['notice','站点返回跳转','请在原浏览器确认最终页面，返回 Pico 继续。'],
  FORBIDDEN:['warn','访问被拒绝','先在原浏览器核对阅读权限，再检查文档共享范围和公司网络。也可以直接添加导出文件。'],
  BROWSER_POLICY:['warn','浏览器或工具限制访问','请核对浏览器和 Codex 的站点访问权限。受组织策略限制时请联系管理员，或使用导出的文件。'],
  CONNECTION_REFUSED:['warn','目标拒绝连接','检查站点地址、端口和公司网络，确认对应服务已开启。'],
  CONNECT:['warn','无法建立连接','未收到 HTTP 响应。请检查网络可达性及访问策略。'],
  TLS_CREDENTIALS:['warn','Windows HTTPS 握手失败','未收到 HTTP 响应。请在原浏览器打开文档或添加附件，必要时请管理员核对 TLS 和代理策略。'],
  PROXY:['warn','代理连接或认证失败','核对系统代理和公司网络要求。代理要求认证时请在受信任的浏览器中完成。'],
  DNS:['warn','无法解析站点地址','检查网址拼写，确认已接入公司网络或所需的 VPN。'],
  TLS:['warn','证书或安全连接失败','检查系统时间、证书有效期和公司代理，必要时请管理员核对证书。'],
  OFFLINE:['warn','网络不可用','检查网络连接和公司 VPN，然后重新检查。'],
  TIMEOUT:['warn','站点响应超时','检查网络、VPN 和站点状态，稍后再试。'],
  NOT_FOUND:['warn','没有找到对应页面','请在原系统核对分享链接是否过期、文档是否已移动。'],
  METHOD:['notice','文档请求未被接受','请在原浏览器核对文档。请核对原文地址后重试。'],
  RATE:['notice','站点暂时限制请求','请稍后重试，避免连续请求。'],
  SERVER:['warn','站点服务异常','确认站点是否可用，稍后重试或提供导出文件。'],
  BROWSER_MISSING:['notice','未找到可用的 Chrome 或 Edge 连接','在这台电脑的常用浏览器中确认 Codex 扩展已启用并连接，保留文档标签，再点「重新读取」。'],
  DESKTOP_PENDING:['notice','Codex 桌面端未接收读取请求','请打开这台电脑的 Codex 桌面端，点「重新读取」接回原会话。无需再次粘贴链接。'],
  DESKTOP_HOST:['notice','Codex 桌面端的浏览器工具暂不可用','请确认 Codex 桌面端正在运行，再点「重新读取」。原浏览器和登录状态可以保留。'],
  INVALID_DOCUMENT:['notice','链接格式不完整或附带了登录参数','请用文档的分享链接替换此地址。原型链接请保留选中页面的定位信息。'],
  DESKTOP_BUSY:['notice','桌面接单会话仍在处理上一项','已保留本次材料。上一项结束后可点「重新读取」，不需要重新登录。'],
  DESKTOP_RECEIPT:['notice','桌面会话未返回完整的读取结果','查看 Codex 中的「Pico · 桌面接单」会话，待本次读取结束后点「重新读取」。'],
  AXURE_PAGE:['notice','尚未核对到指定的原型页','请保留带页面定位的原型链接，确认原浏览器中显示的是目标页面，再点「重新读取」。'],
  NO_PREVIEW:['notice','链接仅提供下载，未显示预览','点「补充材料」，用可在线预览的分享链接或原文件替换该链接，保留其他测试说明。'],
  UNREADABLE:['notice','文档正文或图表未读完整','在原浏览器确认正文和图表已加载，再点「重新读取」。也可点「补充材料」用原文件替换链接。'],
  UNKNOWN:['notice','暂时无法判断','请在已授权的原浏览器确认能否阅读，或直接添加文件。']
};
export function issue(code,http){
  const [state,title,advice]=outcomes[code];
  return {id:'prd',code,state,title,advice,...(http?{http}:{}),
    ...(code==='TLS_CREDENTIALS'?{windowsCode:'0x8009030E',phase:'tls'}:{})};
}
export function accessStatus(http,location=''){
  if(!Number.isInteger(http)||http<100||http>599)return issue('UNKNOWN');
  if(http>=200&&http<300)return issue('REACHABLE',http);
  if(http>=300&&http<400){
    const dest=URL.parse(location,'https://local.invalid');
    return issue(/(?:^|[./_-])(?:oauth2?|sso|passport|login|sign[_-]?in|authorize|auth)(?:[./_-]|$)/i.test(
      (dest?.hostname||'')+(dest?.pathname||''))?'LOGIN':'REDIRECT',http);
  }
  const byStatus={401:'LOGIN',403:'FORBIDDEN',404:'NOT_FOUND',405:'METHOD',407:'PROXY',408:'TIMEOUT',
    410:'NOT_FOUND',429:'RATE',451:'FORBIDDEN',501:'METHOD',504:'TIMEOUT'};
  return issue(byStatus[http]||(http>=500?'SERVER':'UNKNOWN'),http);
}
export function hasTlsCredentialFailure(message){
  return /\b(?:0x8009030e|8009030e|SEC_E_NO_CREDENTIALS|2148074254)\b|(?:^|\D)-2146893042\b/i.test(String(message||''));
}
export function accessFailure(message){
  const s=String(message||'').slice(0,4096);
  if(/^(?:DESKTOP_PENDING|DESKTOP_BUSY|DESKTOP_RECEIPT|DESKTOP_HOST|AXURE_PAGE|INVALID_DOCUMENT|NO_PREVIEW|UNREADABLE|LOGIN|FORBIDDEN|TIMEOUT|TLS)$/.test(s))return issue(s);
  if(/browser access host is unavailable|浏览器访问宿主不可用|缺少 cua_repl/i.test(s))return issue('DESKTOP_HOST');
  if(s==='DESKTOP_UNAVAILABLE')return issue('BROWSER_MISSING');
  if(hasTlsCredentialFailure(s))return issue('TLS_CREDENTIALS');
  if(/BROWSER_UNAVAILABLE|浏览器.{0,8}(?:未接入|未连接|不可用)|未连接.{0,6}浏览器|browser unavailable/i.test(s))return issue('BROWSER_MISSING');
  if(/ERR_(?:BLOCKED_BY|ACCESS_DENIED|NETWORK_ACCESS_DENIED)|blocked by (?:policy|client|administrator)|not allowed to (?:navigate|open|access)|浏览器.{0,8}(?:拒绝|限制)|策略阻止|受策略限制/i.test(s))return issue('BROWSER_POLICY');
  if(/ERR_(?:PROXY|TUNNEL)|PROXY_AUTH|代理.{0,6}(?:拒绝|失败|认证)/i.test(s))return issue('PROXY');
  if(/ERR_(?:NAME_NOT_RESOLVED|DNS)|ENOTFOUND|EAI_AGAIN|域名解析失败/i.test(s))return issue('DNS');
  if(/ERR_(?:CERT|SSL|TLS)|CERTIFICATE|证书|TLS handshake/i.test(s))return issue('TLS');
  if(/(?:ERR_CONNECTION_REFUSED|ECONNREFUSED|拒绝.{0,4}连接)/i.test(s))return issue('CONNECTION_REFUSED');
  if(/curl:\s*\(7\)|failed to connect to|无法建立连接/i.test(s))return issue('CONNECT');
  if(/ERR_(?:INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE)|ENETUNREACH|网络不可用/i.test(s))return issue('OFFLINE');
  if(/ERR_.*TIMED_OUT|ETIMEDOUT|timed? ?out|访问超时|连接超时/i.test(s))return issue('TIMEOUT');
  const http=/(?:^|\bHTTP(?:\/[\d.]+)?(?:\s+error)?\s*[:=]?\s*|\bstatus(?: code)?\s*[:=]?\s*|状态码[：: ]*)(4\d\d|5\d\d)\b/im.exec(s);
  if(http)return accessStatus(Number(http[1]));
  if(/access (?:denied|forbidden)|forbidden|拒绝访问|访问被拒|无权访问|没有.{0,4}(?:访问|阅读|查看)权限|无权限/i.test(s))return issue('FORBIDDEN');
  if(/需要.{0,5}登录|未登录|登录页|验证码|sign[ -]?in required|login required|unauthorized/i.test(s))return issue('LOGIN');
  return issue('UNKNOWN');
}
