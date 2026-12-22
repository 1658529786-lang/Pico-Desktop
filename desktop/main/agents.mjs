import {basename,relative} from 'node:path';
import {scrub} from './config.mjs';
import {LocalHud,localPicoChats,sameHudWorkspace} from './hud-local.mjs';
import {projectChats} from './codex-chats.mjs';
import {desktopDisplayThread} from './desktop-link.mjs';
import {localToolsEndpoint,readLocalTools} from './hud-channel.mjs';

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

// Use verified Pico task/thread records, not matching chat titles. The local
// provider and optional desktop provider have different navigation IDs.
export function associateSessions(view,raw,{chats=[],relay,workspace}={}){
  if(!workspace)return view;
  const owners=new Map();
  for(const chat of chats){
    if(!UUID.test(chat?.threadId)||!/^chat-prd-[0-9a-f]{64}$/.test(chat.taskId))continue;
    const id=chat.threadId.toLowerCase();
    if(owners.has(id)&&owners.get(id)!==chat.taskId)owners.set(id,null);
    else owners.set(id,chat.taskId);
  }
  for(const [index,s] of view.sessions.entries()){
    const item=raw[index];
    if(s.source!=='codex'||!sameHudWorkspace(item?.cwd,workspace))continue;
    s.displayProject=true;
    const id=(linkFor(item)||'').slice('codex://threads/'.length).toLowerCase();
    if(!UUID.test(id))continue;
    if(id===relay?.toLowerCase())s.picoRelay=true;
    else if(owners.get(id))s.picoTaskId=owners.get(id);
  }
  return view;
}

// Use an existing, authorized provider when available. Never start a helper
// or install a plugin. Local indexes work on their own on a clean install.
export class AgentHud {
  constructor(options={}) {
    this.context=options.context||(()=>({}));
    this.sid=options.sid||(()=>null);
    this.provider=new LocalHud(options);
    this.known=new Map();this.cached=new Map();
    this.lifetime=new AbortController();
  }
  async close(){
    this.lifetime.abort();this.provider.close();this.known.clear();this.cached.clear();this.targets=[];
  }
  async call(name,args={}) {
    const {signal}=this.lifetime;
    signal.throwIfAborted();
    const sid=this.sid();
    if(sid&&(!this.unavailableUntil||Date.now()>this.unavailableUntil)){
      try{
        const endpoint=await localToolsEndpoint(sid);
        const payload=await readLocalTools(endpoint,name,args,signal);
        const data=payload.structuredContent||payload;
        if(name==='list_sessions'&&!Array.isArray(data.sessions))throw Error('offline');
        if(name==='hud_snapshot'&&!Array.isArray(data.sessions))throw Error('offline');
        if(name==='hud_sessions'&&!Array.isArray(data.items))throw Error('offline');
        if(name==='hud_statistics'&&!data.totals)throw Error('offline');
        if(name==='list_sessions')return {sessions:data.sessions.map(s=>({...s,direct:false}))};
        const {config}=this.context(),hidden=config?.hud?.hiddenSources||[];
        const shown=s=>!hidden.includes(s.source)&&(!config?.hud?.projectOnly||
          (name==='hud_snapshot'?sameHudWorkspace(s.cwd,config?.workspace):
            typeof s.cwd==='string'&&s.cwd&&config?.workspace&&!relative(s.cwd,config.workspace)));
        if(name==='hud_snapshot')return {...data,sessions:data.sessions.filter(shown),quotas:rows(data.quotas).filter(q=>!hidden.includes(q.vendor))};
        if(name==='hud_sessions')return {...data,items:data.items.filter(shown)};
        return data;
      }catch{this.unavailableUntil=Date.now()+30000;}
    }
    signal.throwIfAborted();
    return this.provider.call(name,args);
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
      const view=snapshotView(s);
      const {config,tasks=[],home}=this.context();
      if(!config?.workspace||!view.sessions.some(r=>r.source==='codex'))return view;
      const current=rows(s.sessions);
      const displayThreads=new Set(current.filter(r=>r.source==='codex')
        .map(r=>(linkFor(r)||'').slice('codex://threads/'.length).toLowerCase()).filter(id=>UUID.test(id)));
      if(!displayThreads.size)return view;
      const [chats,relay]=await Promise.all([
        s[localPicoChats]??projectChats(config,tasks.slice(0,160),{displayThreads}).catch(()=>[]),
        desktopDisplayThread({home,cwd:config.workspace})]);
      return associateSessions(view,current,{chats,relay,workspace:config.workspace});
    }catch{return {...snapshotView({indexing:{complete:true}}),online:false,reason:'index',message:'本机会话索引暂不可读，请稍后刷新。'};}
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
    this.remember(rows(result.sessions).filter(s=>s.direct));
    this.targets=rows(result.sessions).map(s=>({id:short(s.id),name:hudTitle(s.title),client:short(s.client),
      project:short(basename(s.project||'')),direct:!!s.direct,reachable:s.reachable,reason:short(s.reason),state:short(s.state)}));
    return this.targets;
  }
  threadLink(id) {
    const url=this.known.get(id)?.url;
    if(!url)throw new Error('该客户端没有提供可用的会话链接。');
    return url;
  }
}
