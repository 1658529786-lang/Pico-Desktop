// Only consider the current sealed receipt. A visible login link, an expired
// tab or a passive dependency alone is not a reason to ask for intervention.
export function requiredAction(rows=[]){
  for(const item of rows){
    if(!item.current||item.status!=='BLOCKED'||!item.receiptPath||!item.receiptDigest||
       item.stopped||item.canceled)continue;
    const note=String(item.summary||'');
    const mini=item.scenario==='wechat-miniapp'||item.channel==='miniapp';
    const site=mini?'微信开发者工具中的小程序':item.scenario==='operations-web'?'原浏览器页面':'原执行页面';
    if(/(?:无需|不需|不需要)本人|已成功登录|登录成功|验证已通过|已完成登录|已恢复登录/.test(note))continue;
    if(mini&&/(?:协议|隐私政策).{0,18}(?:未勾选|未选中|需本人|未确认)|(?:未勾选|未同意|未选中).{0,22}(?:协议|隐私政策)/u.test(note)){
      return {item,step:'请在小程序登录页确认协议',
        instruction:'请在微信开发者工具的原小程序登录页阅读协议和隐私政策，并自行决定是否同意。保留当前测试账号和页面。'};
    }
    // Automatic project trust and ordinary WeChat location grants do not
    // become a manual task because an older worker asked for "approval".
    if(mini&&/信任并运行|工程信任|项目信任|定位(?:权限|授权)|授权定位|地理位置/.test(note)&&
       !/扫码|短信|验证码|身份验证|人脸|配对/.test(note))continue;
    const manual=/(?:需要本人|需本人|请本人|需用户|请用户|请在.{0,18}完成)(?:在.{0,30})?(?:完成)?(?:扫码|登录|授权|输入验证码|验证身份|人脸识别|短信验证)/u;
    if(!manual.test(note))continue;
    const operation=/扫码/.test(note)?'扫码确认':/短信|验证码/.test(note)?'完成验证码验证':
      /人脸识别/.test(note)?'完成人脸验证':/登录/.test(note)?'登录测试账号':'确认授权';
    return {item,step:'请在'+site+operation,instruction:'请在'+site+operation+'，完成后从原任务继续。无需发送账号或验证码。'};
  }
}
