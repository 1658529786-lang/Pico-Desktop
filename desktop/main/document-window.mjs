// An explicit intake URL is the only input to this reader. Document access
// shares the existing desktop extension. Pico has no secondary web profile.
import {submittedDocument,checkedDocumentText} from './document-tool.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {accessFailure} from './prd-access.mjs';
import {intakeIssue,repairIssue} from './compatibility.mjs';
import {readDesktopDocument} from './desktop-link.mjs';

// Keep retries inside documentTool's single cached request. Never share
// content across tasks or pass command text, credentials or KB notes to a tab.
const transport=new Set(['BROWSER_MISSING','DESKTOP_PENDING','DESKTOP_HOST','DESKTOP_BUSY']);
export async function readWithRecovery(open,doc,options,{sleep=delay}={}){
  const {signal,progress}=options;
  const read=repair=>open(doc,signal,progress,{...options,documentRecovery:repair});
  // Only an interactive intake can keep the consumer alive. The reader
  // rejoins the exact queued document, never displaces another submission.
  // Authorization, incomplete receipts and site errors are not transport.
  const interactive=async()=>{
    const waits=[1000,3000,10000,30000,60000,120000,300000];
    for(let attempt=0;;attempt++){
      signal.throwIfAborted();options.checkpoint?.();
      try{return await read(attempt>0);}
      catch(e){
        signal.throwIfAborted();options.checkpoint?.();
        const code=accessFailure(e.message).code;
        if(e.reason||!transport.has(code))throw e;
        const ms=waits[Math.min(attempt,waits.length-1)];
        progress?.({step:code==='DESKTOP_BUSY'?'等待原接单会话空闲':'Pico 正在自动恢复文档连接',
          note:'保留原请求和登录状态，'+ms/1000+' 秒后自动接续。可随时暂停。'});
        const stop=options.startTiming?.('browserRepair');
        try{await sleep(ms,undefined,{signal});}finally{stop?.();}
      }
    }
  };
  try{return await (options.wakeDocument&&options.home?interactive():read(false));}
  catch(first){
    signal.throwIfAborted();options.checkpoint?.();
    const code=accessFailure(first.message).code;
    const issue=intakeIssue(code,doc,randomUUID());
    if(first.pageTrace)first.repair={stage:'intake',cause:code,retries:first.pageTrace.retries,trace:first.pageTrace};
    if(!issue||!options.home||code==='DESKTOP_BUSY'||first.reason)throw first;
    let page,error;
    const recovery=await repairIssue(options,issue,async({active,book})=>{
      progress({step:'Codex 重新定位原文档',note:book.id+' · 核对普通浏览器连接、原窗口和目标页，仅重试一次。'});
      active();
      try{
        const next=await read(true);
        checkedDocumentText(next?.text);
        page=next;
        return {verified:true,method:'REBIND_DOCUMENT'};
      }catch(e){
        active();error=e;
        if(e.reason)throw e;
        const reason=accessFailure(e.message).code;
        return {method:transport.has(reason)?'BRIDGE_OFFLINE':'REBIND_DOCUMENT'};
      }
    });
    signal.throwIfAborted();options.checkpoint?.();
    if(page)return page;
    if(recovery.verified){
      // A recovered bridge still needs a separate result for this document.
      try{return await read(true);}
      catch(e){signal.throwIfAborted();if(e.reason)throw e;error=e;}
    }
    const failure=error||first;
    failure.repair={stage:'intake',cause:code,retries:error?1:0,joined:!!recovery.joined,
      ...(failure.pageTrace&&{trace:failure.pageTrace}),
      suppressed:recovery.state==='manual'&&!recovery.notify,guide:recovery.guide||''};
    throw failure;
  }
}
export async function openSubmittedDocument(doc,signal,progress,options){
  const checked=submittedDocument(doc?.link);
  if(!checked||checked.type!==doc.type||doc.link!==checked.link)throw Error('INVALID_DOCUMENT');
  signal.throwIfAborted();
  if(!options?.home||!options?.cwd)throw Error('DESKTOP_PENDING');
  progress({step:'正在读取需求文档',note:'通过 Codex 桌面端在原浏览器核对正文和表格。'});
  return readDesktopDocument({...options,signal},checked);
}
