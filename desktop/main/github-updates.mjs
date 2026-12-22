// The public update channel never calls Git, a credential helper, or the team service.
import https from 'node:https';
import {macFile,macManifest} from './mac-feed.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {repository,releasePage,manifestName,installerName,fullInstallerName,isVersion} from './release.mjs';

const cdn=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
const fail=()=>{throw Error('下载地址未通过检查，已停止。');};
export function redirectUrl(value) {
  const url=URL.parse(value);
  if(!url||url.protocol!=='https:'||!cdn.has(url.hostname)||url.port||url.username||url.password||url.hash)fail();
  return url;
}
const origin='https://github.com/'+repository+'/releases/download/v';
const transient=message=>Object.assign(Error(message),{code:'ETIMEDOUT'});
const retryable=new Set(['ECONNRESET','ETIMEDOUT','EPIPE','EAI_AGAIN','ERR_STREAM_PREMATURE_CLOSE','HTTP_502','HTTP_503','HTTP_504']);
async function retry(fn,signal){
  for(let attempt=0;;attempt++){
    signal?.throwIfAborted();
    try{return await fn();}
    catch(e){
      signal?.throwIfAborted();
      if(attempt>=2||!retryable.has(e?.code))throw e;
      await delay(500*(2**attempt),undefined,{signal});
    }
  }
}
function get(url,headers,signal){
  return new Promise((ok,no)=>{
    signal?.throwIfAborted();
    const req=https.get(url,{headers,signal,minVersion:'TLSv1.2',rejectUnauthorized:true},res=>{
      clearTimeout(limit);ok(res);
    });
    const limit=setTimeout(()=>req.destroy(transient('连接超时，请检查网络。')),30000);
    req.setTimeout(45000,()=>req.destroy(transient('下载超时，请重试。')));
    req.on('error',err=>{clearTimeout(limit);no(signal?.aborted?signal.reason:err);});
  });
}
export function verifyRange(headers,status,start,length,total){
  if(status!==206||headers['content-range']!=='bytes '+start+'-'+(start+length-1)+'/'+total||
    headers['content-encoding']&&headers['content-encoding']!=='identity'||
    headers['content-length']!=null&&Number(headers['content-length'])!==length){
    throw Error('服务器或代理未返回指定分段，已停止下载，避免重复获取完整安装包。');
  }
}
async function read(res,limit,signal,exact=true){
  let n=0;
  const chunks=[];
  try{
    for await(const bytes of res){
      signal?.throwIfAborted();
      n+=bytes.length;
      if(n>limit)throw Error('下载内容超过预期大小。');
      chunks.push(bytes);
    }
    if(exact&&n!==limit)throw Error('下载中断，请继续下载。');
    return Buffer.concat(chunks,n);
  }finally{res.destroy();}
}
export class PublicReader {
  constructor(request=get,arch=''){
    this.request=request;this.links=new Map();this.arch=arch;
    this.catalog=arch?macManifest(arch):manifestName;
  }
  async open({version,file,range,signal}){
    const latest=file===this.catalog&&!version;
    if(!latest){
      if(!isVersion(version))fail();
      const names=this.arch?[macFile(version,this.arch),macFile(version,this.arch)+'.blocks.json']:[installerName(version),fullInstallerName(version)];
      if(!names.includes(file))fail();
    }
    const link=latest?releasePage+'/download/'+this.catalog:origin+version+'/'+file;
    const cached=!latest&&this.links.get(link);
    let url=cached||new URL(link);
    const headers={'User-Agent':this.arch?'Pico-macOS-Update':'Pico-Windows-Update','Accept':'application/octet-stream','Accept-Encoding':'identity','Cache-Control':'no-cache'};
    if(range)headers.Range='bytes='+range.start+'-'+(range.start+range.length-1);
    for(let i=0;i<6;i++){
      signal?.throwIfAborted();
      const res=await this.request(url,headers,signal);
      const status=res.statusCode;
      try{
        if([301,302,303,307,308].includes(status)){
          res.destroy();
          const next=URL.parse(res.headers.location||'',url);
          if(!next)fail();
          if(latest&&url.hostname==='github.com'&&next.href.startsWith(origin)&&
             next.href.endsWith('/'+this.catalog)&&isVersion(next.href.slice(origin.length,-this.catalog.length-1))){
            url=next;
          }else url=redirectUrl(next.href);
          continue;
        }
        if(cached&&i===0&&[401,403,404,410,618].includes(status)){
          res.destroy();this.links.delete(link);url=new URL(link);continue;
        }
        if(status>=400)throw Object.assign(Error('GitHub 暂时无法提供更新文件（'+status+'），请稍后重试。'),{code:'HTTP_'+status});
        if(range)verifyRange(res.headers,status,range.start,range.length,range.total);
        else if(status!==200||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){
          throw Error('下载响应不符合预期。');
        }
        if(!latest&&cdn.has(url.hostname))this.links.set(link,url);
        return res;
      }catch(e){res.destroy();throw e;}
    }
    fail();
  }
  async document(signal){
    const body=await retry(async()=>read(await this.open({file:this.catalog,signal}),8192,signal,false),signal);
    try{return JSON.parse(body.toString('utf8'));}catch{throw Error('无法读取更新清单。');}
  }
  async download(meta,signal,start){
    const {file,version,size}=meta;
    if(!isVersion(version)||!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(size)||start>=size||
       size>(this.arch?2147483647:8*1024**2)||file!==(this.arch?macFile(version,this.arch):installerName(version)))fail();
    const stream=await retry(()=>this.open({version,file,signal,range:start?{start,length:size-start,total:size}:null}),signal);
    if(stream.headers['content-length']!==undefined&&Number(stream.headers['content-length'])!==size-start){
      stream.destroy();throw Error('更新程序大小不符合签名记录。');
    }
    return {stream,start};
  }
  async macIndex({version,file},signal){
    if(!this.arch||file!==macFile(version,this.arch))fail();
    return retry(async()=>read(await this.open({version,file:file+'.blocks.json',signal}),1024**2,signal,false),signal);
  }
  async macRange({version,file,size:total},start,length,signal){
    if(!this.arch||file!==macFile(version,this.arch)||![start,length,total].every(Number.isSafeInteger)||start<0||length<1||
       length>4*1024**2||start+length>total||total>2147483647)fail();
    return retry(async()=>read(await this.open({version,file,signal,range:{start,length,total}}),length,signal),signal);
  }
  async range(version,total,start,length,signal){
    if(!isVersion(version)||![start,total,length].every(Number.isSafeInteger)||start<1||length<1||
       length>16*1024**2||start+length>total||total>2147483647)fail();
    return retry(async()=>{
      const stream=await this.open({file:fullInstallerName(version),version,signal,range:{start,length,total}});
      return read(stream,length,signal);
    },signal);
  }
}
