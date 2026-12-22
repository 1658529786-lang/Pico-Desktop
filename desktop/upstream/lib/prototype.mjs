import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkedCanvas } from './axure-review.mjs';
import { isText } from './common.mjs';

// No HTTP request is made by the gateway for these links. A local, pre-authorized
// Pico reader must verify an existing desktop binding. There is no create/open fallback.
export function axurePage(p,value) {
  if (!p.axure || !isText(value,2048) || /[\s\\\x00-\x1f]|%(?![a-f0-9]{2})/iu.test(value)) return;
  const url=URL.parse(value);
  if (!url || !p.axure.prefixes.some(prefix=>url.href.startsWith(prefix)) || url.username || url.password ||
    url.search || !/^\/(?:[a-zA-Z0-9_-]+\/)+(?:start|index)\.html?$/u.test(url.pathname)) return;
  const args=new URLSearchParams(url.hash.slice(1));
  for (const [key,v] of args) {
    if (args.getAll(key).length!==1 || !['g','id','p','sc','hi','c'].includes(key)) return;
    if (!['p','id'].includes(key) && !(key==='sc' ? /^[012]$/u : /^[01]$/u).test(v)) return;
  }
  if (!/^[A-Za-z0-9_-]{1,80}$/u.test(args.get('id')??'') || !isText(args.get('p'),300) ||
      /[\x00-\x1f\x7f<>\\?#=:/\u202a-\u202e\u2066-\u2069\ufffd]/u.test(args.get('p'))) return;
  return url.href;
}
// A project has a single desktop relay. Serialize only that relay, without
// serializing text documents, deployment probes or unrelated projects.
const tails=new Map();
export function withDesktopReader(cwd,signal,read) {
  const key=process.platform==='win32'?cwd.toLowerCase():cwd;
  const prior=tails.get(key)??Promise.resolve();
  const job=prior.then(()=>{signal.throwIfAborted();return read();});
  const tail=job.catch(()=>{}).finally(()=>{if (tails.get(key)===tail) tails.delete(key);});
  tails.set(key,tail);
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    job.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
export async function readPrototype(p,url,signal) {
  const link=axurePage(p,url);
  if (!link) throw Error('AXURE_PAGE');
  const {desktopRoot,cwd,home,bin}=p.axure;
  const started=Date.now();
  return withDesktopReader(cwd,signal,async()=>{
    const active=Date.now();
    const measurements={};
    const recordTiming=(name,ms)=>{
      if (['documentPickup','browserList','browserTabs','browserIdentity','browserReused'].includes(name) &&
          Number.isSafeInteger(ms) && ms>=0 && ms<=Date.now()-active) measurements[name]=ms;
    };
    const local=name=>import(pathToFileURL(join(desktopRoot,'main',name+'.mjs')).href);
    const [{readDesktopDocument},{submittedDocument}]=await Promise.all([local('desktop-link'),local('document-tool')]);
    const doc=submittedDocument(link);
    if (doc?.type!=='axure') throw Error('AXURE_PAGE');
    const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
      /^(?:path|systemroot|windir|temp|tmp|home|userprofile|localappdata|appdata|programfiles|programdata|codex_home|comspec|pathext|lang)$/iu.test(key)));
    const result=await readDesktopDocument({cwd,home,bin,signal,env,recordTiming,passiveReader:true,traceHome:p.exchange,config:{values:{}}},doc);
    const end=Date.now();
    const reading={queuedMs:Math.max(0,active-started),totalMs:Math.max(0,end-started),...measurements};
    return {text:result.text,canvas:checkedCanvas(result.canvas),reading};
  });
}
