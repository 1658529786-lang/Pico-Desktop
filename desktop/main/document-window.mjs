// An explicit intake URL is the only input to this reader. Document access
// shares the existing desktop extension. Pico has no secondary web profile.
import {submittedDocument,checkedDocumentText} from './document-tool.mjs';
import {randomUUID} from 'node:crypto';
import {accessFailure} from './prd-access.mjs';
import {intakeIssue,repairIssue} from './compatibility.mjs';
import {readDesktopDocument} from './desktop-link.mjs';

// Keep retries inside documentTool's single cached request. Never share
// content across tasks or pass command text, credentials or KB notes to a tab.
export async function readWithRecovery(open,doc,options){
  const {signal,progress}=options;
  const read=repair=>open(doc,signal,progress,{...options,documentRecovery:repair});
  try{return await read(false);}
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
        return {manual:['BROWSER_MISSING','DESKTOP_HOST','DESKTOP_PENDING'].includes(reason),method:'REBIND_DOCUMENT'};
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
