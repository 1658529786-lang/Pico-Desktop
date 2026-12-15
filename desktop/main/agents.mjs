import {join,basename} from 'node:path';
import {existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {scrub} from './config.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const num=v=>Number.isFinite(v)?v:null;
const short=v=>scrub(String(v??'')).replace(/\s+/g,' ').slice(0,175);
const rows=v=>Array.isArray(v)?v:[];
function series(row){
  return {name:short(row.name),id:short(row.id),provider:short(row.provider),sessions:num(row.sessionCount),total:num(row.selectedTokens),
    cost:num(row.cost?.amounts?.USD),unpriced:num(row.cost?.unpricedTokens)};
}
export function statsView(record) {
  const totals=record.totals||{};
  return {at:record.generatedAt,from:record.query?.from,to:record.query?.to,total:num(totals.selectedTokens),
    cost:num(totals.cost?.amounts?.USD),unpriced:num(totals.cost?.unpricedTokens),previous:num(record.previous?.selectedTokens),
    sessions:num(record.sessionCount),kinds:totals.tokens,partial:record.coverage?.partial,coveredFrom:record.coverage?.observedFrom,
    providers:rows(record.providers).map(series),models:rows(record.models).map(series).sort((a,b)=>b.total-a.total),
    buckets:rows(record.buckets).map(r=>({at:r.timestamp,value:num(r.selectedTokens),sessions:num(r.sessions),
      input:num(r.tokens?.input),output:num(r.tokens?.output),cache:num(r.tokens?.cacheRead)}))};
}
export function linkFor(session) {
  const kind=session?.navigationTarget?.kind,id=session?.navigationTarget?.id??session?.id;
  if((session?.source==='codex'||kind==='codexThread'||kind==='codex-thread')&&UUID.test(id))return 'codex://threads/'+id;
  if(['claude-desktop','claude-desktop-session','claudeDesktopSession','claude-cowork','claude-cowork-session','claudeCoworkSession'].includes(kind)
    && UUID.test(String(id).replace(/^local_/,'')))return 'claude://claude.ai/'+(/cowork/i.test(kind)?'cowork':'epitaxy')+'/'+id;
  if(['claude-code','claudeCode','claudeCodeSession','claude-code-session'].includes(kind)&&UUID.test(session.navigationTarget.projectId)&&UUID.test(id))
    return 'claude://claude.ai/code/project/'+session.navigationTarget.projectId+'?thread='+id;
  return '';
}
// Titles are a view over local history. Never change the original thread, its identifier or destination.
export function hudTitle(value){
  const title=short(value).replace(/^The agent[- ]?hud plugin sent a message\s*[:：]?\s*/i,'Pico HUD · 会话交接 ')
    .replace(/(?<![a-z0-9])agent[-_ ]?hud(?![a-z0-9])/gi,'Pico HUD').trim();
  return title||'未命名会话';
}
function sessionView(s) {
  return {id:short(s.id),name:hudTitle(s.title),client:short(s.client),source:short(s.source),model:short(s.modelName||s.model),
    project:short(basename(s.cwd||s.project||'')),tokens:num(s.tokens),state:short(s.state),at:s.updatedAt,context:num(s.contextPercent),
    parent:short(s.parentId),jump:!!linkFor(s),cost:num(s.pricedCost),unpriced:num(s.unpricedTokens)};
}
export function snapshotView(s) {
  return {online:true,at:s.generatedAt,providers:rows(s.providers).filter(p=>p.detected||p.sessions||p.dataStatus==='ready')
    .map(p=>({id:p.id,name:short(p.name),sessions:num(p.sessions),enabled:p.enabled,detected:p.detected})),
    accounts:rows(s.accounts).map(a=>({provider:short(a.provider),plan:short(a.planLabel||a.plan),current:a.current,stale:a.stale,
      resetCredits:num(a.resetCredits?.availableCount)})),
    quotas:rows(s.quotas).map(q=>({vendor:short(q.vendor),label:short(q.shortLabel||q.name),used:num(q.usedPercent),
      reset:q.resetAt,status:short(q.status),observed:q.observedAt})),
    billing:rows(s.billing).map(b=>({vendor:short(b.vendor),label:short(b.label),amount:num(b.amount),
      plan:num(b.planCredits),reward:num(b.rewardCredits),currency:short(b.currency),reset:b.resetAt})),
    sessions:rows(s.sessions).map(sessionView),indexing:!s.indexing?.complete,approvals:rows(s.approvals).length,
    messages:!!s.settings?.agentMessages, total:num(s.totals?.total)};
}

// Only pass specific guidance into the renderer, never the raw MCP response.
const toolPath='请从系统托盘打开「设置 → 智能体插件 → 智能体工具」，检查「允许智能体调整 HUD」。';
const toolHint=toolPath+'开启后再点「重新连接」。';
const help={
  missing:'找不到会话程序。请在「连接设置」中清空失效的程序路径，或选择可用的程序。',
  offline:'未连接到本机会话服务。点「重新连接」，Pico 会检查并尝试启动服务。',
  starting:'会话服务正在加载本机数据，请稍候。',
  permission:'会话服务未允许读取数据。'+toolHint,
  stopped:'服务已运行，但没有响应。'+toolHint,
  timeout:'连接超时。请检查托盘里的会话服务是否正在运行，再重试。',
  launch:'无法启动会话服务。请在「连接设置」检查程序位置和运行权限，再重试。',
  failed:'无法读取会话。请检查程序路径和连接设置后重试。'
};
export function hudIssue(error) {
  const text=String(error?.message??error??'');
  const reason=Object.hasOwn(help,error?.hudReason)?error.hudReason:
    /local tools are disabled|permission denied|not permitted|access denied|not allowed|unauthorized/i.test(text)?'permission':
    /not listening|econnrefused|connection refused/i.test(text)?'offline':
    /application data is loading/i.test(text)?'starting':
    /timed? ?out|timeout/i.test(text)?'timeout':
    /ENOENT|找不到 Pico HUD 程序/i.test(text)?'missing':'failed';
  return {online:false,reason,message:help[reason],sessions:[],providers:[],quotas:[],billing:[],accounts:[]};
}
function hudError(error){
  const issue=hudIssue(error);
  return Object.assign(new Error(issue.message),{hudReason:issue.reason});
}

// Starting an MCP relay alone does not start the desktop indexer. Reuse a
// running host, wait for cold indexing, and never change its tool permissions.
export async function connectHudService({snapshot,hostAge,launch,progress,current,wait=delay,now=Date.now}) {
  progress('正在检查本机会话服务…');
  let state=await snapshot();
  if(!current()||!['starting','offline'].includes(state.reason))return state;
  const start=now();
  let started=false;
  if(state.reason==='offline'){
    const age=await hostAge();
    if(!current())return state;
    if(age===null){
      progress('正在启动本机会话服务…');
      try{await launch();started=true;}catch{return hudIssue({hudReason:'launch'});}
    }else if(age>=60){
      // An older host might have finished starting during the process query.
      state=await snapshot();
      if(state.reason==='offline')return hudIssue({hudReason:'stopped'});
      if(state.reason!=='starting')return state;
    }
  }
  while(current()&&now()-start<60000){
    const elapsed=Math.max(0,Math.floor((now()-start)/1000));
    const label=(started?'正在启动会话服务':'正在等待会话服务就绪')+(elapsed?' · 已等待 '+elapsed+' 秒':'…');
    progress(elapsed>=5&&state.reason==='offline'?label+'。'+toolPath:label);
    await wait(elapsed<3?750:1800);
    if(!current())return state;
    state=await snapshot();
    if(!['starting','offline'].includes(state.reason))return state;
  }
  return hudIssue({hudReason:state.reason==='offline'?'stopped':'timeout'});
}

// The HUD owns indexing and provider authentication. Only ask it for public
// projections. Do not scan raw transcripts or fabricate an MCP caller identity.
export class AgentHud {
  constructor(rt,bin){this.rt=rt;this.bin=bin;this.known=new Map();this.cached=new Map();this.ready=null;this.current=null;this.generation=0;}
  async connect() {
    if(!this.bin||!existsSync(this.bin))throw new Error('找不到 Pico HUD 程序，请核对设置。');
    if(this.ready)return this.ready;
    const generation=++this.generation;
    this.ready=(async()=>{
      const sdk=name=>import(pathToFileURL(join(this.rt,'node_modules/@modelcontextprotocol/sdk/dist/esm/client',name+'.js')).href);
      const [{Client},{StdioClientTransport}]=await Promise.all([sdk('index'),sdk('stdio')]);
      if(generation!==this.generation)throw new Error('已切换连接。');
      const client=new Client({name:'pico-qa-desktop',version:'1.0.0'});
      const t=new StdioClientTransport({command:this.bin,args:['--mcp'],stderr:'ignore',env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>
        /^(?:systemroot|systemdrive|windir|temp|tmp|userprofile|localappdata|appdata|programdata|pathext|path|comspec|homepath|homedrive|programfiles)$/i.test(k)))}});
      this.current=client;
      client.onclose=()=>{if(generation===this.generation){this.current=null;this.ready=null;}};
      try {
        await client.connect(t,{timeout:12000});
        if(generation!==this.generation){await client.close();throw new Error('已切换连接。');}
        return client;
      }catch(e) {await client.close().catch(()=>{});throw e;}
    })();
    try{return await this.ready;}catch(e){if(generation===this.generation){this.ready=null;this.current=null;}throw hudError(e);}
  }
  async close() {
    ++this.generation;
    const client=this.current;
    this.current=null;this.ready=null;this.known.clear();this.cached.clear();
    if(client)await client.close().catch(()=>{});
  }
  async call(name,args={}) {
    try{
      const client=await this.connect();
      const result=await client.callTool({name,arguments:args},undefined,{timeout:15000});
      const text=result.content?.find(c=>c.type==='text')?.text;
      if(result.isError)throw hudError(text);
      return result.structuredContent||JSON.parse(text);
    }catch(error){throw hudError(error);}
  }
  remember(items) {
    for(const s of rows(items))this.known.set(s.id,{url:linkFor(s),source:s.source,cwd:s.cwd,client:s.client});
    while(this.known.size>1200)this.known.delete(this.known.keys().next().value);
  }
  async snapshot() {
    try{
      const s=await this.call('hud_snapshot');
      this.remember(s.sessions);
      this.revision=s.statisticsRevision;
      return snapshotView(s);
    }catch(error){return hudIssue(error);}
  }
  async stats(range='24h',provider='',force=false) {
    if(!['24h','7d','30d'].includes(range)||typeof provider!=='string'||provider.length>80)throw new Error('统计范围无效。');
    const key=range+'|'+provider,prior=this.cached.get(key);
    if(!force&&prior && prior.revision===this.revision && Date.now()-prior.at<60000)return prior.data;
    const now=Date.now(),start=now-({'24h':1,'7d':7,'30d':30})[range]*86400000;
    const stats=await this.call('hud_statistics',{from:new Date(start).toISOString(),to:new Date(now).toISOString(),
      bucketMinutes:range==='24h'?60:range==='7d'?60:1440,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,...(provider&&{providers:[provider]})});
    const data=statsView(stats);
    this.cached.set(key,{at:now,revision:this.revision,data});
    return data;
  }
  async sessions({scope,search,offset,source}) {
    const s=await this.call('hud_sessions',{scope:['active','all','recent'].includes(scope)?scope:'recent',limit:50,
      offset:Number.isSafeInteger(offset)&&offset>0?offset:0,...(search&&{search:String(search).slice(0,140)}),...(source&&{source:String(source).slice(0,80)})});
    this.remember(s.items);
    return {items:rows(s.items).map(sessionView),total:s.total,next:s.nextOffset};
  }
  async recipients() {
    const result=await this.call('list_sessions');
    this.targets=rows(result.sessions).map(s=>({id:short(s.id),name:hudTitle(s.title),client:short(s.client),
      project:short(basename(s.project||'')),reachable:s.reachable,reason:short(s.reason),state:short(s.state)}));
    return this.targets;
  }
  threadLink(id) {
    const url=this.known.get(id)?.url;
    if(!url)throw new Error('该客户端没有提供可用的会话链接。');
    return url;
  }
}
