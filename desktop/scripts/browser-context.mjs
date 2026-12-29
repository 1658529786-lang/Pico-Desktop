// Only the signed, bundled connector is transformed. Keep these routines
// self-contained so the same code can be tested before embedding it.
import {Script} from 'node:vm';
export function namedPico(config){
  return /^Pico-[0-9a-f]{16}$/i.test(config?.sessionName||'');
}
export function originalBrowser(config,cli,url){
  const browser=config.browser;
  const profile=cli?.profileDirName;
  if(!config.extension||!config.background||!config.resumeSession||config.tabGroup===false||
     config.closeTabsOnDisconnect||!browser||browser.remoteEndpoint||browser.isolated||
     browser.userDataDir||browser.launchOptions?.executablePath||Object.keys(browser.cdpHeaders||{}).length||
     !['chrome','msedge'].includes(cli?.browser)||!/^(?:Default|Profile [0-9]{1,6})$/.test(profile||'')||
     url!=='extension://'+cli.browser+'/'+encodeURIComponent(profile)||
     browser.cdpEndpoint&&browser.cdpEndpoint!==url&&browser.cdpEndpoint!=='extension://'+cli.browser)
    throw Error('PICO_BROWSER_ROUTE: 原浏览器、配置或恢复会话不匹配，未启动其他浏览器。');
}
export function sharedContext(id){
  if(id&&id!=='default')throw Error('PICO_BROWSER_CONTEXT: 请使用原浏览器上下文。');
}
export async function existingTab(ctx,params,out){
  const key=value=>{
    try{
      const u=new URL(value);
      if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)return u.href;
    }catch{}
  };
  const url=key(params.url);
  if(!url)return false;
  ctx.checkUrlAllowed(url);
  const matches=t=>!t.page.isClosed()&&key(t.page.url())===url;
  const tabs=ctx.tabs(),found=tabs.filter(matches);
  if(!found.length)return false;
  const tab=found[0];
  if(found.length!==1||tab.crashed||tab.isolatedContext&&tab.isolatedContext!=='default')
    throw Error('PICO_TAB_UNCERTAIN: 匹配页不唯一或不可用，请核对原页。');
  const selected=await ctx.selectTab(tabs.indexOf(tab));
  const after=ctx.tabs().filter(matches);
  if(selected!==tab||after.length!==1||after[0]!==tab||tab.crashed||
     tab.isolatedContext&&tab.isolatedContext!=='default'||!matches(tab))
    throw Error('PICO_TAB_CHANGED: 标签已变化，请核实现场。');
  out.addTextResult('已复用原授权组内唯一匹配标签，未刷新或新建。操作前核对环境、账号及页面占用。');
  return true;
}

export function protectContext(input){
  function replace(search,next){
    const start=input.indexOf(search);
    if(start<0||start!==input.lastIndexOf(search))throw Error('Unexpected extension adapter');
    input=input.slice(0,start)+next+input.slice(start+search.length);
  }
  if(input.includes('picoOriginalContext'))throw Error('Extension adapter already installed');
  const declaration='async function createBrowser(config, clientInfo, cliOptions, bindOptions) {';
  const routines=[namedPico,originalBrowser,sharedContext,existingTab];
  // Initialize before any context is created. The code uses the runtime's
  // configuration and keeps no separate profile or account registry.
  const source=routines.map(fn=>fn.name+': '+fn.toString().replaceAll('\r\n','\n')).join(',\n');
  replace(declaration,'var picoOriginalContext = { '+source+' };\n'+declaration+
    '\n  if (picoOriginalContext.namedPico(config))\n'+
    '    picoOriginalContext.originalBrowser(config, cliOptions, resolveExtensionURL(config, cliOptions));');
  const context='async ensureBrowserContext(isolatedContext) {';
  replace(context,context+'\n        if (picoOriginalContext.namedPico(this.config)) picoOriginalContext.sharedContext(isolatedContext);');
  const select='await tab2.page.bringToFront();\n        await tab2.updateWebMCPTools();';
  replace(select,'if (!picoOriginalContext.namedPico(this.config))\n          '+select);
  const create='const tab2 = await context.newTab(params2.isolatedContext);';
  replace(create,'if (picoOriginalContext.namedPico(context.config)) {\n'+
    '              picoOriginalContext.sharedContext(params2.isolatedContext);\n'+
    '              if (await picoOriginalContext.existingTab(context, params2, response2)) break;\n'+
    '            }\n            '+create);
  new Script(input,{filename:'coreBundle.js'});
  return input;
}
