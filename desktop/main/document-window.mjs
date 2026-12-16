// Invoked only for explicit links during intake, never as a connectivity probe.
// This session belongs to the local Pico user. It has no preload or application IPC.
import {BrowserWindow,session} from 'electron';
import {setTimeout as delay} from 'node:timers/promises';
import {submittedDocument} from './document-tool.mjs';
import {readPage} from './document-page.mjs';

const partition='persist:pico-prd-browser';
let browserSession;
// One owner for the document profile, even across concurrent Codex turns.
// Waiting requests may be cancelled without closing the current user's page.
let owner=Promise.resolve(),pending=0;
function profile(){
  if(!browserSession){
    const s=session.fromPartition(partition,{cache:false});
    s.setPermissionCheckHandler(()=>false);
    s.setPermissionRequestHandler((_wc,_name,reply)=>reply(false));
    s.on('will-download',event=>event.preventDefault());
    browserSession=s;
  }
  return browserSession;
}
function matches(value,doc){
  const u=URL.parse(value);
  if(!u)return false;
  u.hash='';
  return u.href===doc.link;
}
function permitted(value,doc){
  if(matches(value,doc))return true;
  if(doc.type!=='pms')return false;
  const u=URL.parse(value);
  if(!u||u.username||u.password)return false;
  return u.origin==='https://pms.tgnsz.com'&&/^\/(?:login|auth|oauth|callback|workspace)(?:\/|$)/.test(u.pathname)||
    u.origin==='https://comservice.txhmo.com'&&u.pathname.startsWith('/authority/');
}
export async function openSubmittedDocument(doc,signal,progress){
  const checked=submittedDocument(doc?.link);
  if(!checked||checked.type!==doc.type)throw Error('INVALID_DOCUMENT');
  signal.throwIfAborted();
  if(pending)progress({step:'等待当前文档',note:'沿用同一文档会话，当前操作完成后继续。'});
  pending++;
  const read=owner.then(()=>{
    signal.throwIfAborted();
    return readDocumentWindow(checked,signal,progress);
  });
  const release=()=>{pending--;};
  owner=read.then(release,release);
  let cancel;
  const aborted=new Promise((_,reject)=>{
    cancel=()=>reject(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
  });
  try{return await Promise.race([read,aborted]);}
  finally{signal.removeEventListener('abort',cancel);}
}
async function readDocumentWindow(doc,signal,progress){
  const win=new BrowserWindow({width:1180,height:825,show:false,autoHideMenuBar:true,
    title:'Pico · 需求文档',backgroundColor:'#ffffff',webPreferences:{session:profile(),
      contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,sandbox:true,
      webSecurity:true,webviewTag:false,spellcheck:false,backgroundThrottling:false,devTools:false}});
  const wc=win.webContents;
  let failure='',waiting=false,closed=false,returned=false;
  const close=()=>{if(!win.isDestroyed())win.destroy();};
  const guard=(event,url)=>{if(!permitted(url,doc)){failure='FORBIDDEN';event.preventDefault();}};
  wc.on('will-navigate',guard);wc.on('will-redirect',guard);
  wc.on('will-attach-webview',e=>e.preventDefault());
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('page-title-updated',e=>e.preventDefault());
  wc.on('did-fail-load',(_e,n,desc,_url,main)=>{
    if(main&&n!==-3)failure||=n<=-200&&n>=-299?'TLS':
      (/^ERR_(?:NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED|BLOCKED_BY_ADMINISTRATOR|NETWORK_ACCESS_DENIED)$/.test(desc)?desc:'UNREADABLE');
  });
  wc.on('did-navigate',(_event,url,status)=>{
    if(!permitted(url,doc))failure='FORBIDDEN';
    else if(status>=400&&status<600)failure='HTTP '+status;
  });
  win.once('closed',()=>{closed=true;});
  signal.addEventListener('abort',close,{once:true});
  try{
    progress({step:'正在打开需求文档',note:'正在核对原文和表格。'});
    let deadline=Date.now()+28000,last='',stable=0;
    const code='('+readPage.toString()+')('+(doc.type==='pms')+')';
    wc.loadURL(doc.link).catch(e=>{if(e.code!=='ERR_ABORTED')failure||='UNREADABLE';});
    while(Date.now()<deadline){
      await delay(280,undefined,{signal});
      if(closed||failure)throw Error(failure||'LOGIN');
      if(wc.isLoadingMainFrame())continue;
      const current=wc.getURL();
      if(!current||current==='about:blank')continue;
      if(!permitted(current,doc))throw Error('FORBIDDEN');
      let page;
      if(matches(current,doc)){
        page=await wc.executeJavaScriptInIsolatedWorld(884,[{code}]).catch(()=>null);
        if(closed||failure||wc.getURL()!==current)continue;
      }
      if(!matches(current,doc)||page?.code==='LOGIN'){
        last='';stable=0;
        // Some SSO deployments return to the project home after verification.
        // Reopen the submitted preview once, in this window and this session.
        if(!matches(current,doc)&&/^https:\/\/pms\.tgnsz\.com\/workspace(?:[/?#]|$)/.test(current)){
          if(returned)throw Error('LOGIN');
          returned=true;
          wc.loadURL(doc.link).catch(e=>{if(e.code!=='ERR_ABORTED')failure||='UNREADABLE';});
          continue;
        }
        if(!waiting){
          waiting=true;deadline=Date.now()+5*60*1000;
          win.setTitle('Pico · 请完成文档登录 · '+new URL(current).hostname);
          win.showInactive();
          progress({step:'等待本人登录文档',note:'请在 Pico 文档窗口完成登录，返回原文后会自动继续。'});
        }
        continue;
      }
      if(page?.code)throw Error(page.code);
      if(!page?.text)continue;
      if(page.text!==last){last=page.text;stable=Date.now();continue;}
      if(Date.now()-stable<900)continue;
      progress({step:'Codex 正在分析需求',note:'已读到 '+last.length+' 字，'+page.tables+' 个表格。'});
      return {text:last};
    }
    throw Error(waiting?'LOGIN':'TIMEOUT');
  }finally{
    signal.removeEventListener('abort',close);close();
  }
}
