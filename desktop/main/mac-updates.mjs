import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolve} from 'node:path';

export async function eligibleMac(exe=process.execPath){
  const app=resolve(exe,'../../..');
  if(!app.endsWith('.app')||app.includes('/AppTranslocation/')||app.startsWith('/Volumes/'))
    throw Error('请先将已签名的 Pico 移到“应用程序”文件夹。');
  try{
    const run=promisify(execFile);
    const options={timeout:90000,maxBuffer:65536,env:{PATH:'/usr/bin:/bin'}};
    await run('/usr/bin/codesign',['--verify','--strict','-R=identifier "io.pico.qa.desktop" and anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',app],options);
  }catch{throw Error('请先使用 Developer ID 签名的 Mac 版 Pico，再通过应用内更新。');}
}

// Squirrel.Mac validates the new bundle against this application's designated
// signing requirement. Only expose the already checked archive over a temporary
// loopback address. No remote URL, workspace path or credential is served.
export async function stageMac({updater,target,version,size,signal,timeout=150000}){
  signal?.throwIfAborted();
  const file=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  const token='/'+randomBytes(32).toString('hex');
  const archive=token+'/Pico.zip';
  const server=createServer();
  let fail,done,missing,timer,abort;
  try{
    const st=await file.stat();
    if(!st.isFile()||st.nlink!==1||st.size!==size)throw Error('安装包已更改，请重新检查更新。');
    await new Promise((ok,no)=>{
      server.once('error',no);
      server.listen(0,'127.0.0.1',()=>{server.off('error',no);ok();});
    });
    const host='127.0.0.1:'+server.address().port;
    const origin='http://'+host;
    server.on('request',(req,res)=>{
      const head=req.method==='HEAD';
      if(req.headers.host!==host||(!head&&req.method!=='GET')||![token,archive].includes(req.url)){
        res.writeHead(404);res.end();return;
      }
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Connection','close');
      if(req.url===token){
        const feed=Buffer.from(JSON.stringify({url:origin+archive,name:version,notes:'Pico '+version}));
        res.writeHead(200,{'Content-Type':'application/json','Content-Length':feed.length});
        res.end(head?undefined:feed);
      }else{
        res.writeHead(200,{'Content-Type':'application/zip','Content-Length':size});
        if(head)return res.end();
        void pipeline(file.createReadStream({start:0,end:size-1,autoClose:false}),res).catch(()=>res.destroy());
      }
    });
    await new Promise((ok,no)=>{
      fail=()=>no(Error('macOS 无法验证或暂存更新。请确认安装目录可写、新旧应用由同一开发者签名。'));
      missing=()=>no(Error('此更新暂不可安装，请重新检查。'));
      abort=()=>no(signal.reason);
      done=()=>ok();
      server.once('error',fail);
      updater.once('error',fail);
      updater.once('update-not-available',missing);
      updater.once('update-downloaded',done);
      timer=setTimeout(fail,timeout);
      signal?.addEventListener('abort',abort,{once:true});
      signal?.throwIfAborted();
      updater.setFeedURL({url:origin+token,serverType:'default'});
      updater.checkForUpdates();
    });
  }finally{
    clearTimeout(timer);
    if(fail){
      updater.off('error',fail);
      updater.off('update-not-available',missing);
      updater.off('update-downloaded',done);
      signal?.removeEventListener('abort',abort);
    }
    server.close();server.closeAllConnections();
    await file.close();
  }
}
