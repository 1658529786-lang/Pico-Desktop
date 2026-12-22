import { access, allowedSource, isText } from './common.mjs';

export const delays=[30000,120000,600000,1800000,7200000];
const auth=token=>token ? {Authorization:'Bearer '+token}:{};
export function createTransport(request=fetch) {
  async function read(rules,url,document) {
    const source=allowedSource(rules,url);
    if (!source) throw Error('SOURCE_NOT_ALLOWED');
    const response=await request(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{...auth(source.token),Accept:document?'text/plain, text/markdown, application/markdown':'*/*'}});
    const type=response.headers.get('content-type')?.split(';')[0].toLowerCase().trim();
    const chunks=[];
    try {
      if (response.status!==200 || !response.body || !type || (document
        ? !['text/plain','text/markdown','application/markdown'].includes(type)
        : !['text/plain','text/markdown','application/markdown','application/pdf','image/png','image/jpeg',
          'image/webp','application/json','video/mp4'].includes(type))) throw Error('SOURCE_UNAVAILABLE');
      let bytes=0;
      for await (const chunk of response.body) {
        if (!document && chunk.length) return true;
        if ((bytes+=chunk.length)>524288) throw Error('SOURCE_TOO_LARGE');
        chunks.push(chunk);
      }
      const value=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
      if (!isText(value,262144) || /^\s*<(?:html|!doctype)/iu.test(value)) throw Error('INVALID_SOURCE');
      return value;
    } finally {
      if (!response.body?.locked) await response.body?.cancel().catch(()=>{});
    }
  }
  return {
    document:(p,url)=>read(p.documents,url,true),
    verify:(p,url)=>read(p.artifacts,url,false),
    callback:async(grant,row)=>{
      const response=await request(grant.callbackUrl,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
        headers:{...auth(grant.callbackToken),'Content-Type':'application/json; charset=utf-8','X-Pico-Event-Id':row.eid},
        body:row.body});
      await response.body?.cancel().catch(()=>{});
      return {status:response.status,retry:response.headers.get('retry-after')};
    }
  };
}
function retryDelay(value,now) {
  if (!value) return 0;
  const ms=/^\d+$/u.test(value) ? Number(value)*1000:Date.parse(value)-now;
  return Number.isSafeInteger(ms) && ms>0 && ms<Number.MAX_SAFE_INTEGER-now ? ms : 0;
}
export async function deliver(store,config,transport,row,logger) {
  let status,retry,reason;
  try {
    const {grant}=access(config,row.task.client,row.task);
    ({status,retry}=await transport.callback(grant,row));
    reason='HTTP_'+status;
  } catch (err) {reason=err.status===403 ? 'GRANT_DISABLED':'TRANSPORT_ERROR';}
  if (status>=200 && status<300) return store.finishMessage(row,'sent',null);
  if (reason!=='GRANT_DISABLED' && (!status || status===408 || status===429 || status>=500) && row.attempt<delays.length)
    return store.finishMessage(row,'pending',reason,Math.max(delays[row.attempt],retryDelay(retry,store.clock())));
  store.finishMessage(row,'dead',reason);
  logger({issue:'CALLBACK_DEAD',eventId:row.eid,testId:row.id,reason});
}
