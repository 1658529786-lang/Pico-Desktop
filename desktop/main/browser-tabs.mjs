import {setTimeout as delay} from 'node:timers/promises';

// Called only with a leased Playwright context. Do not enumerate user profiles
// or attach to another window. Match the created tab by id, never by position.
export async function backgroundTab(context){
  const original=context.pages().filter(page=>!page.isClosed());
  const anchor=original.find(page=>page.url()!=='about:blank')||original[0];
  if(!anchor)throw Error('未找到可复用的测试窗口。');
  const source=await context.newCDPSession(anchor);
  let created,committed=false;
  try{
    const {targetInfo}=await source.send('Target.getTargetInfo');
    const {browserContextId}=targetInfo;
    const {windowId}=await source.send('Browser.getWindowForTarget');
    if(!Number.isInteger(windowId)||!browserContextId)throw Error('无法核对测试窗口。');
    const {targetId}=await source.send('Target.createTarget',{
      url:'about:blank',browserContextId,newWindow:false,background:true
    });
    if(!targetId)throw Error('无法建立后台标签。');
    created=targetId;
    const deadline=Date.now()+5000;
    const seen=new Set(original);
    while(Date.now()<deadline){
      for(const page of context.pages()){
        if(page.isClosed()||seen.has(page))continue;
        seen.add(page);
        const probe=await context.newCDPSession(page).catch(()=>null);
        if(!probe)continue;
        try{
          const info=(await probe.send('Target.getTargetInfo')).targetInfo;
          if(info.targetId!==targetId)continue;
          const win=await probe.send('Browser.getWindowForTarget');
          if(info.browserContextId!==browserContextId||win.windowId!==windowId||page.url()!=='about:blank')
            throw Error('后台标签未在原窗口中创建。');
          committed=true;
          return page;
        }finally{await probe.detach().catch(()=>{});}
      }
      await delay(40);
    }
    throw Error('未能接回原窗口的后台标签。');
  }finally{
    if(created&&!committed){
      const info=await source.send('Target.getTargetInfo',{targetId:created}).catch(()=>null);
      if(info?.targetInfo?.targetId===created&&info.targetInfo.url==='about:blank')
        await source.send('Target.closeTarget',{targetId:created}).catch(()=>{});
    }
    await source.detach().catch(()=>{});
  }
}
