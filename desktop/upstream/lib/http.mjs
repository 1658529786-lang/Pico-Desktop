import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { timingSafeEqual, createHash } from 'node:crypto';
import { ApiError, fail, missing, uid } from './common.mjs';

const digest=s=>createHash('sha256').update(s).digest();
const pathPattern=/^\/api\/v1\/test-requests(?:\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(?:\/(context|rounds|defects|events))?)?$/u;
function route(req) {
  const parts=req.url.split('?');
  const match=pathPattern.exec(parts[0]);
  if (!match) missing();
  const [,id,sub]=match;
  const action=sub ?? (id ? 'status':'create');
  const post=['create','rounds','context'].includes(action);
  if (req.method!==(post?'POST':'GET')) fail(405,'METHOD_NOT_ALLOWED','请核对请求方法。');
  let after=0;
  if (parts.length>1) {
    if (action!=='events' || parts.length!==2 || !/^after=(?:0|[1-9][0-9]*)$/u.test(parts[1]) ||
      !Number.isSafeInteger(after=Number(parts[1].slice(6)))) fail(400,'BAD_QUERY','仅事件接口接受非负整数 after。');
  }
  return {path:parts[0],id,action,after,post};
}
async function jsonBody(req) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu.test(req.headers['content-type'] ?? '') ||
      req.headers['content-encoding'] && req.headers['content-encoding']!=='identity')
    fail(415,'JSON_REQUIRED','请使用 UTF-8 application/json。');
  const chunks=[];
  let size=0;
  const limit=512*1024;
  if (Number(req.headers['content-length'])>limit) fail(413,'BODY_TOO_LARGE','请求体上限 512 KiB。');
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((size+=chunk.length)>limit) fail(413,'BODY_TOO_LARGE','请求体上限 512 KiB。');
    chunks.push(chunk);
  }
  try {
    const json=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
    // Bound nesting before canonicalizing unknown input.
    let depth=0, quoted=false;
    for (let i=0;i<json.length;i++) {
      const c=json[i];
      if (quoted && c==='\\') i++;
      else if (c==='"') quoted=!quoted;
      else if (!quoted && (c==='[' || c==='{')) { if (++depth>16) throw Error(); }
      else if (!quoted && (c===']' || c==='}')) depth--;
    }
    return JSON.parse(json);
  } catch { fail(400,'INVALID_JSON','JSON 格式、编码或嵌套层数无效。'); }
}
export function createHttp(config,store,wake,logger=console.error,hooks={}) {
  const tokens=config.clients.map(c=>[digest(c.token),c.id]);
  const limits=new Map();
  function authenticate(req) {
    const auth=req.headersDistinct.authorization;
    const match=auth?.length===1 && /^Bearer ([A-Za-z0-9._~+\/=-]+)$/iu.exec(auth[0]);
    const fingerprint=digest(match?.[1] ?? '');
    let client;
    for (const [token,id] of tokens) if (timingSafeEqual(token,fingerprint)) client=id;
    if (!client) fail(401,'UNAUTHORIZED','缺少或无法识别调用凭据。');
    const now=store.clock();
    const entry=limits.get(client);
    if (!entry || now>=entry.until) limits.set(client,{count:1,until:now+60000});
    else if (++entry.count>config.perMinute)
      throw Object.assign(new ApiError(429,'RATE_LIMIT','请求过于频繁。'),{retryAfter:Math.ceil((entry.until-now)/1000)});
    return client;
  }
  async function handle(req,res) {
    const traceId=uid('tr_');
    const send=(status,data)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','X-Trace-Id':traceId});
      res.end(JSON.stringify(data));
    };
    try {
      if(req.method==='GET' && req.url==='/healthz' && hooks.health) {
        const ready=hooks.health();
        return send(ready?200:503,{ready});
      }
      if(hooks.accepting && !hooks.accepting())fail(503,'UNAVAILABLE','接入服务尚未就绪，请保留原请求稍后重试。');
      const client=authenticate(req);
      const {path,id,action,after,post}=route(req);
      if (!post) {
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'])>0)
          fail(400,'BODY_NOT_ALLOWED','查询接口不接受请求体。');
        send(200,store.query(client,id,action,after));
        return;
      }
      const keys=req.headersDistinct['idempotency-key'];
      if (keys?.length!==1 || !/^[\x21-\x7e]{1,128}$/u.test(keys[0]))
        fail(400,'IDEMPOTENCY_REQUIRED','请提供一个 1 至 128 位可见 ASCII 幂等键，不含空格。');
      const body=await jsonBody(req);
      const {reply,replay}=store.post(client,path,id,action,keys[0],body);
      res.setHeader('Idempotency-Replayed',String(replay));
      send(202,reply);
      hooks.accepted?.();
      if (!replay) setImmediate(wake);
    } catch (err) {
      if (res.headersSent || res.destroyed) return;
      if (!req.complete) {res.setHeader('Connection','close');req.resume();}
      if (!(err instanceof ApiError)) {
        logger({traceId,issue:'REQUEST_FAILED',code:err.code ?? 'INTERNAL'});
        err=new ApiError(503,'UNAVAILABLE','服务暂时不可用，请保留原幂等键重试。');
      }
      const {code,message,status,details,retryAfter}=err;
      if (status===401) res.setHeader('WWW-Authenticate','Bearer');
      if (retryAfter) res.setHeader('Retry-After',String(retryAfter));
      send(status,{code,message,traceId,retryable:status===429 || status===503,details});
    }
  }
  const options={headersTimeout:10000,requestTimeout:15000,connectionsCheckingInterval:2000,
    keepAliveTimeout:5000,maxHeaderSize:16384};
  const server=config.listen.tls ? https({...options,...config.listen.tls},handle) : http(options,handle);
  server.maxConnections=256;
  return server;
}
