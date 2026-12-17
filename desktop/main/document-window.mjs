// An explicit intake URL is the only input to this reader. Document access
// shares the existing desktop extension. Pico has no secondary web profile.
import {submittedDocument} from './document-tool.mjs';
import {readDesktopDocument} from './desktop-link.mjs';

export async function openSubmittedDocument(doc,signal,progress,options){
  const checked=submittedDocument(doc?.link);
  if(!checked||checked.type!==doc.type||doc.link!==checked.link)throw Error('INVALID_DOCUMENT');
  signal.throwIfAborted();
  if(!options?.home||!options?.cwd)throw Error('DESKTOP_UNAVAILABLE');
  progress({step:'正在读取需求文档',note:'通过 Codex 桌面端在原浏览器核对正文和表格。'});
  return readDesktopDocument({...options,signal},checked);
}
