// In-process provider. Open metadata indexes read-only. No companion executable,
// background service, desktop hooks, IPC listener or account login is needed.
import {homedir} from 'node:os';
import {basename,isAbsolute,join,relative,resolve,toNamespacedPath} from 'node:path';
import {lstat,open,readdir,realpath} from 'node:fs/promises';
import {projectChats} from './codex-chats.mjs';

// A displayed Windows session may have an extended-length path even when
// the workspace uses a drive path. Only compare the two forms for display.
// Do not resolve links, change raw cwd or widen any authorization check.
export function sameHudWorkspace(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!isAbsolute(a)||!isAbsolute(b))return false;
  if(process.platform!=='win32')return relative(a,b)==='';
  const displayPath=p=>{
    if(p.includes('\0')||/^\\\\\.\\/u.test(p))return;
    if(/^\\\\\?\\/u.test(p)){
      if(!/^\\\\\?\\(?:[a-z]:\\|UNC\\[^\\]+\\[^\\]+(?:\\|$))/iu.test(p)||
        /(?:^|\\)\.\.?(?:\\|$)/u.test(p)||p.includes('/'))return;
    }else if(!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/iu.test(p))return;
    return toNamespacedPath(resolve(p));
  };
  const x=displayPath(a),y=displayPath(b);
  return !!x&&!!y&&relative(x,y)==='';
}

const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const iso=value=>new Date(value).toISOString();
const date=v=>typeof v==='number'?(v<1e11?v*1000:v):Date.parse(v);
const numeric=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const short=s=>typeof s==='string'?s.trim().replace(/[\r\n\t]+/g,' ').slice(0,180):'';
const names={codex:'Codex',claude:'Claude Code',copilot:'GitHub Copilot',workbuddy:'WorkBuddy'};
const listed=path=>readdir(path,{withFileTypes:true}).catch(()=>[]);
const safeDir=async p=>(await lstat(p).catch(()=>null))?.isDirectory();
async function regular(file,root){
  if(!isAbsolute(file)||!isAbsolute(root))return;
  const delta=relative(root,file);
  if(!delta||isAbsolute(delta)||delta.startsWith('..'))return;
  const meta=await lstat(file).catch(()=>null);
  if(!meta?.isFile())return;
  const real=await realpath(root).catch(()=>null),target=await realpath(file).catch(()=>null);
  if(!real||!target||relative(target,resolve(real,delta)))return;
  return meta;
}
async function tail(file,root,bytes,whole=false){
  const meta=await regular(file,root);
  if(!meta||!meta.size||whole&&meta.size>bytes)return;
  const fd=await open(file,'r');
  try{
    const size=(await fd.stat()).size;
    const start=Math.max(0,size-bytes);
    const {buffer,bytesRead}=await fd.read({buffer:Buffer.alloc(Math.min(bytes,size)),position:start});
    const offset=start?buffer.indexOf(10)+1:0;
    return {partial:start>0,data:start&&!offset?'':buffer.toString('utf8',offset,bytesRead)};
  }finally{await fd.close();}
}
async function dbRows(path,root,table,fields){
  if(!await regular(path,root))return [];
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path,{readOnly:true,allowExtension:false,enableDoubleQuotedStringLiterals:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=60;');
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))return [];
    const keys=new Set(db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name));
    const selected=fields.filter(f=>keys.has(f));
    if(!selected.length)return [];
    const sort=['updated_at_ms','updated_at','created_at'].find(k=>keys.has(k));
    return db.prepare('SELECT '+selected.join(',')+' FROM '+table+(keys.has('archived')?' WHERE archived=0':'')+
      (sort?' ORDER BY '+sort+' DESC':'')+' LIMIT 5000').all();
  }finally{db.close();}
}
const parse=line=>{try{return JSON.parse(line);}catch{return null;}};
async function codexRows(root){
  const db=(await listed(root)).filter(f=>f.isFile()&&/^state_\d+\.sqlite$/i.test(f.name))
    .sort((a,b)=>b.name.localeCompare(a.name,'en',{numeric:true}))[0];
  if(db){
    const rows=await dbRows(join(root,db.name),root,'threads',
      ['id','title','name','cwd','model','tokens_used','updated_at_ms','updated_at','rollout_path']).catch(()=>[]);
    if(rows.length)return rows.map(r=>({id:r.id,title:r.title||r.name,cwd:r.cwd,model:r.model,tokens:r.tokens_used,
      stamp:date(r.updated_at_ms||r.updated_at),file:r.rollout_path}));
  }
  const block=await tail(join(root,'session_index.jsonl'),root,2*1024**2);
  return (block?.data||'').split('\n').reverse().map(parse).filter(Boolean).slice(0,5000)
    .map(r=>({id:r.id,title:r.thread_name,stamp:date(r.updated_at)}));
}
async function others(home){
  const rows=[];
  for(const source of ['claude','workbuddy']){
    const folder=join(home,'.'+source,'projects');
    if(!await safeDir(folder))continue;
    for(const f of (await listed(folder)).filter(f=>f.isDirectory()).slice(0,100)){
      const block=await tail(join(folder,f.name,'sessions-index.json'),folder,2*1024**2,true).catch(()=>null);
      const items=block&&parse(block.data)?.entries;
      if(!Array.isArray(items))continue;
      for(const r of items.slice(0,600)){
        if(!r||!uuid.test(r.sessionId))continue;
        rows.push({source,id:r.sessionId,title:r.customTitle||r.summary,cwd:r.projectPath,stamp:date(r.modified||r.created)});
      }
    }
  }
  const root=join(home,'.copilot');
  const records=await dbRows(join(root,'session-store.db'),root,'sessions',['id','session_id','summary','cwd','updated_at','created_at']).catch(()=>[]);
  for(const r of records)rows.push({source:'copilot',id:r.id||r.session_id,title:r.summary,cwd:r.cwd,stamp:date(r.updated_at||r.created_at)});
  return rows;
}

// Project only structured usage and lifecycle records from a bounded tail.
// Text, prompts, tool inputs, credentials and message bodies are never parsed.
async function usage(root,row,limit){
  if(!row.file||!isAbsolute(row.file)||!uuid.test(row.id))return;
  const base=join(root,'sessions'),part=relative(base,row.file).replaceAll('\\','/');
  if(!/^\d{4}\/\d\d\/\d\d\/rollout-[0-9T_-]+-[\da-f-]+\.jsonl$/i.test(part)||!part.endsWith('-'+row.id+'.jsonl'))return;
  const block=await tail(row.file,base,limit);
  if(!block)return;
  const events=[];
  let latest=0,active=false,rates,context,prior;
  for(const line of block.data.split('\n')){
    if(!/^\{"timestamp":"[^"]{1,48}","type":"event_msg","payload":\{"type":"(?:token_count|task_started|task_complete|turn_aborted)"/.test(line)||line.length>65536)continue;
    const event=parse(line),p=event?.payload,at=date(event?.timestamp);
    if(!p||!Number.isFinite(at))continue;
    if(p.type!=='token_count'){latest=at;active=p.type==='task_started';continue;}
    if(active)latest=at;
    if(p.rate_limits&&(!p.rate_limits.limit_id||p.rate_limits.limit_id==='codex'))rates={at,values:p.rate_limits};
    const info=p.info,last=info?.last_token_usage,total=numeric(info?.total_token_usage?.total_tokens);
    const count=numeric(last?.total_tokens);
    if(count===null)continue;
    if(info.model_context_window>0)context=Math.min(100,Math.round(100*count/info.model_context_window));
    if(total!==null&&total===prior)continue;
    prior=total;
    if(count)events.push({at,count,input:numeric(last.input_tokens)||0,output:numeric(last.output_tokens)||0,cache:numeric(last.cached_input_tokens)||0});
  }
  return {partial:block.partial,events,latest,active,rates,context};
}
function quotas(rates,now){
  if(!rates||rates.at>now+60000||now-rates.at>86400000)return [];
  const result=[];
  for(const k of ['primary','secondary']){
    const item=rates.values[k];
    if(!Number.isFinite(item?.used_percent)||item.used_percent<0||item.used_percent>100)continue;
    const end=date(item.resets_at),mins=numeric(item.window_minutes);
    if(!Number.isFinite(end)||end<=now||end>now+366*86400000)continue;
    const name=mins?(mins%1440===0?mins/1440+' 天':mins%60===0?mins/60+' 小时':mins+' 分钟'):(k==='primary'?'短周期':'长周期');
    result.push({vendor:'codex',shortLabel:name,usedPercent:item.used_percent,resetAt:iso(end),observedAt:iso(rates.at),
      status:now-rates.at>3600000?'stale':'ok'});
  }
  return result;
}

function aggregate(events,args,partial){
  const a=date(args.from),b=date(args.to),period=args.bucketMinutes*60000;
  const buckets=new Map(),byModel=new Map(),bySource=new Map(),sessions=new Set();
  const group=()=>({selectedTokens:0,tokens:{input:0,output:0,cacheRead:0},ids:new Set()});
  const total=group();
  for(let at=a;at<b;at+=period)buckets.set(at,{timestamp:iso(at),...group()});
  for(const e of events){
    if(e.at<a||e.at>b)continue;
    const at=a+Math.floor((Math.min(b-1,e.at)-a)/period)*period;
    sessions.add(e.id);
    if(!byModel.has(e.model))byModel.set(e.model,{id:e.model,name:e.model,provider:e.source,...group()});
    if(!bySource.has(e.source))bySource.set(e.source,{id:e.source,name:names[e.source],...group()});
    for(const g of [total,buckets.get(at),bySource.get(e.source),byModel.get(e.model)]){
      g.selectedTokens+=e.count;g.ids.add(e.id);
      g.tokens.input+=Math.max(0,e.input-e.cache);
      g.tokens.output+=e.output;g.tokens.cacheRead+=e.cache;
    }
  }
  const fmt=({ids,...g})=>({...g,sessions:ids.size,sessionCount:ids.size,cost:{unpricedTokens:g.selectedTokens}});
  return {generatedAt:iso(b),query:args,coverage:{partial},sessionCount:sessions.size,totals:partial&&!sessions.size?{}:fmt(total),
    models:Array.from(byModel.values(),fmt),providers:Array.from(bySource.values(),fmt),buckets:Array.from(buckets.values(),fmt)};
}
// A symbol is local to this host and never serialized to the renderer.
export const localPicoChats=Symbol('Pico chat metadata');
export class LocalHud {
  constructor({home=homedir(),root=process.env.CODEX_HOME||join(home,'.codex'),context=()=>({}),now=Date.now}={}){
    this.home=home;this.root=resolve(root);this.context=context;this.now=now;
    this.samples=new Map();
  }
  close(){this.closed=true;this.samples.clear();this.rows=null;this.latestChats=[];}
  async refresh(force=false){
    if(this.closed)throw Error('closed');
    if(this.loading)return this.loading;
    if(!force&&this.rows&&this.now()-this.last<6000)return;
    this.loading=this.load().finally(()=>{this.loading=null;});
    return this.loading;
  }
  async load(){
    const {config,tasks=[],jobs=[]}=this.context();
    const local=()=>config?.workspace?projectChats(config,tasks.slice(0,60),{}):Promise.resolve([]);
    const [meta,additional,chats]=await Promise.all([codexRows(this.root).catch(()=>[]),others(this.home).catch(()=>[]),local().catch(()=>[])]);
    this.latestChats=chats;
    const sessions=new Map(),now=this.now();
    for(const row of [...meta,...additional]){
      const source=row.source||'codex';
      if(!uuid.test(row.id)||sessions.has(row.id)||!Number.isFinite(row.stamp)||row.stamp<1||row.stamp>now+86400000)continue;
      sessions.set(row.id,{id:row.id,source,title:short(row.title)||names[source]+' 会话',client:names[source],
        cwd:typeof row.cwd==='string'&&isAbsolute(row.cwd)?row.cwd:'',updatedAt:iso(row.stamp),
        model:short(row.model),state:'idle',tokens:numeric(row.tokens),file:source==='codex'&&typeof row.file==='string'?row.file:''});
    }
    for(const r of [...chats,...jobs.filter(j=>!j.finished)]){
      if(!uuid.test(r.threadId))continue;
      const stamp=date(r.at||r.started),existing=sessions.get(r.threadId);
      if(existing&&(existing.source!=='codex'||existing.cwd&&relative(config.workspace,existing.cwd)))continue;
      const row=existing||{id:r.threadId,source:'codex',client:'Codex',title:short(r.title||r.label)||'Pico 会话',updatedAt:iso(now)};
      row.cwd=config.workspace;
      if(Number.isFinite(stamp)&&(!existing||date(row.updatedAt)<stamp))row.updatedAt=iso(stamp);
      row.state=['running','working'].includes(r.state)&&now-stamp<15*60000?'running':r.state==='blocked'?'blocked':'idle';
      sessions.set(row.id,row);
    }
    this.rows=Array.from(sessions.values()).sort((a,b)=>date(b.updatedAt)-date(a.updatedAt));
    for(const key of this.samples.keys())if(!sessions.has(key))this.samples.delete(key);
    let rates;
    for(const row of this.rows.filter(r=>r.file).slice(0,30)){
      if(this.closed)return;
      let u=this.samples.get(row.id);
      if(!u||u.stamp!==row.updatedAt||now-u.readAt>60000&&date(row.updatedAt)>now-1800000){
        const fresh=await usage(this.root,row,192*1024).catch(()=>null);
        u={...fresh,stamp:row.updatedAt,readAt:now};this.samples.set(row.id,u);
      }
      if(u.active&&now-u.latest<10*60000)row.state='running';
      row.contextPercent=u.context;
      if(u.rates&&(!rates||u.rates.at>rates.at))rates=u.rates;
    }
    this.usage=quotas(rates,now);this.last=now;
  }
  async call(name,args={}){
    await this.refresh(name==='hud_snapshot'||name==='list_sessions');
    if(this.closed)throw Error('closed');
    const {config}=this.context();
    const now=this.now(),all=this.rows,visible=all.filter(x=>!config?.hud?.hiddenSources?.includes(x.source));
    const toView=({file,...row})=>row;
    const current=visible.filter(r=>!config?.hud?.projectOnly||
      (name==='hud_snapshot'?sameHudWorkspace(config?.workspace,r.cwd):
        r.cwd&&config?.workspace&&!relative(config.workspace,r.cwd)));
    if(name==='hud_snapshot'){
      const providers=Object.entries(names).map(([id,name])=>({id,name,detected:true,
        enabled:!config?.hud?.hiddenSources?.includes(id),sessions:all.filter(r=>r.source===id).length})).filter(p=>p.sessions);
      const recent=current.filter(s=>s.state==='running'||now-date(s.updatedAt)<7*86400000).slice(0,160);
      return {[localPicoChats]:this.latestChats,generatedAt:iso(now),sessions:recent.map(toView),providers,indexing:{complete:true},
        quotas:config?.hud?.hiddenSources?.includes('codex')?[]:this.usage,settings:{agentMessages:true},
        statisticsRevision:current.length+'-'+current[0]?.updatedAt};
    }
    if(name==='hud_sessions'){
      const term=(args.search||'').toLowerCase(),offset=args.offset||0,limit=args.limit||50;
      const items=current.filter(r=>(!args.source||r.source===args.source)&&
        (args.scope==='all'||(args.scope==='active'?r.state==='running':now-date(r.updatedAt)<7*86400000))&&
        (!term||[r.title,basename(r.cwd),r.model].some(v=>v?.toLowerCase().includes(term))));
      return {items:items.slice(offset,offset+limit).map(toView),total:items.length,nextOffset:offset+limit<items.length?offset+limit:null};
    }
    if(name==='list_sessions'){
      return {sessions:current.filter(r=>r.source==='codex'&&r.cwd&&config?.workspace&&!relative(r.cwd,config.workspace)).slice(0,80)
        .map(r=>({...toView(r),project:r.cwd,direct:true,reachable:true}))};
    }
    if(name!=='hud_statistics')throw Error('Unsupported HUD request');
    const selected=current.filter(r=>date(r.updatedAt)>=date(args.from)&&(!args.providers||args.providers.includes(r.source)));
    const events=[];
    let partial=selected.length>48||all.length>=5000;
    for(const row of selected.slice(0,48)){
      if(this.closed)throw Error('closed');
      const u=await usage(this.root,row,768*1024).catch(()=>null);
      if(!u||u.partial)partial=true;
      for(const e of u?.events||[])events.push({...e,id:row.id,source:row.source,model:row.model||'未标注模型'});
    }
    return aggregate(events,args,partial);
  }
}
