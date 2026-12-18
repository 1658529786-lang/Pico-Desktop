import {DatabaseSync} from 'node:sqlite';
import {join,relative} from 'node:path';
import {lstat,realpath} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {hash} from './config.mjs';
import {localFolder} from './materials.mjs';

// One database per Pico home, shared by tasks and independent processes.
// The short write transaction never spans a model turn, a network call or I/O.
export async function incidentStore(home,{now=Date.now,lease=60000,cooldown=120000}={}){
  const folder=await localFolder(home,'本地数据','兼容性');
  const file=join(folder,'incidents.sqlite');
  const st=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(st&&(!st.isFile()||st.nlink!==1||relative(file,await realpath(file))))throw Error('INCIDENT_PATH');
  const db=new DatabaseSync(file,{allowExtension:false});
  db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS incidents (scope TEXT PRIMARY KEY,kind TEXT,epoch INTEGER,state TEXT,owner TEXT,'+
    'lease INTEGER,started INTEGER,updated INTEGER,method TEXT,guide TEXT,notified INTEGER DEFAULT 0) STRICT;'+
    'CREATE TABLE IF NOT EXISTS members (scope TEXT,epoch INTEGER,ticket TEXT,phase TEXT,at INTEGER,'+
    'PRIMARY KEY(scope,epoch,ticket)) STRICT;'+
    'CREATE TABLE IF NOT EXISTS history (scope TEXT,epoch INTEGER,kind TEXT,state TEXT,method TEXT,guide TEXT,at INTEGER,'+
    'PRIMARY KEY(scope,epoch)) STRICT;'+
    'CREATE TABLE IF NOT EXISTS lessons (kind TEXT,method TEXT,guide TEXT,count INTEGER,at INTEGER,'+
    'PRIMARY KEY(kind,method,guide)) STRICT;'+
    'CREATE TABLE IF NOT EXISTS page_steps (request TEXT PRIMARY KEY,action TEXT,phase TEXT,result TEXT,'+
    'changed TEXT,retries INTEGER,at INTEGER) STRICT;');
  const get=(sql,...params)=>db.prepare(sql).get(...params);
  const run=(sql,...params)=>db.prepare(sql).run(...params).changes;
  const transaction=fn=>{
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value;}
    catch(e){db.exec('ROLLBACK');throw e;}
  };
  const read=scope=>get('SELECT * FROM incidents WHERE scope=?',scope);
  const describe=(row,ticket,owner='')=>({
    scope:row.scope,epoch:row.epoch,state:row.state,method:row.method,guide:row.guide,owner,ticket,
    count:get('SELECT COUNT(*) AS n FROM members WHERE scope=? AND epoch=?',row.scope,row.epoch).n,
    expires:row.lease,kind:row.kind
  });
  const acquire=({resource,kind,phase,ticket,tickets=[],changed=false})=>transaction(()=>{
    if(!/^[A-Z_0-9]{2,42}$/.test(kind)||!['intake','claim','worker','setup'].includes(phase)||!ticket||!resource)throw Error('BAD_INCIDENT');
    if(!Array.isArray(tickets)||tickets.some(t=>!t||typeof t!=='string'))throw Error('BAD_MEMBERS');
    const scope=hash(JSON.stringify([kind,resource])),member=hash(ticket),at=now();
    let row=read(scope),owner='';
    const active=row?.state==='diagnosing'&&row.lease>at;
    const recent=row&&row.state!=='diagnosing'&&row.state!=='interrupted'&&at-row.updated<cooldown;
    const prior=row&&get('SELECT epoch FROM members WHERE scope=? AND ticket=? ORDER BY epoch DESC LIMIT 1',scope,member);
    if(prior&&prior.epoch<row.epoch&&!changed){
      // A delayed receipt cannot reopen a newer incident or wake a new turn.
      return {...describe(row,member),state:'superseded'};
    }
    if(!active&&(!recent||changed&&row.state!=='verified')){
      owner=randomUUID();
      const takeover=row&&['diagnosing','interrupted'].includes(row.state);
      const epoch=takeover?row.epoch:(row?.epoch||0)+1;
      run('INSERT OR REPLACE INTO incidents VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        scope,kind,epoch,'diagnosing',owner,at+lease,at,at,'','',takeover?row.notified:0);
      row=read(scope);
    }
    for(const key of new Set([member,...tickets.map(t=>hash(t))]))
      run('INSERT OR IGNORE INTO members VALUES (?,?,?,?,?)',scope,row.epoch,key,phase,at);
    return {...describe(row,member,owner),duplicate:prior?.epoch===row.epoch};
  });
  const matches=(row,h)=>row?.owner===h.owner&&!!h.owner&&row.epoch===h.epoch&&row.state==='diagnosing';
  const renew=h=>{
    const at=now();
    return !!run("UPDATE incidents SET lease=? WHERE scope=? AND owner=? AND epoch=? AND state='diagnosing' AND lease>?",
      at+lease,h.scope,h.owner,h.epoch,at);
  };
  const inspect=h=>{
    const row=read(h.scope);
    if(!row||row.epoch!==h.epoch)return {...h,owner:'',state:'superseded'};
    return describe(row,h.ticket);
  };
  const finish=(h,{state,method='',guide=''})=>transaction(()=>{
    const row=read(h.scope);
    if(!matches(row,h)||row.lease<=now())return {...h,state:'superseded',owner:''};
    if(!['verified','waiting','manual','interrupted'].includes(state)||
       !/^[A-Z_0-9-]{0,48}$/.test(method)||!/^[A-Z0-9-]{0,32}$/.test(guide))throw Error('BAD_INCIDENT_RESULT');
    const at=now();
    run('UPDATE incidents SET state=?,method=?,guide=?,updated=?,lease=0,owner=? WHERE scope=?',
      state,method,guide,at,'',row.scope);
    run('INSERT OR REPLACE INTO history VALUES (?,?,?,?,?,?,?)',h.scope,h.epoch,h.kind,state,method,guide,at);
    if(state==='verified'&&method&&guide)
      run('INSERT INTO lessons VALUES (?,?,?,1,?) ON CONFLICT(kind,method,guide) DO UPDATE SET count=count+1,at=excluded.at',
        h.kind,method,guide,at);
    run('DELETE FROM members WHERE at<?',at-30*86400000);
    run('DELETE FROM history WHERE at<?',at-90*86400000);
    return inspect(h);
  });
  const notify=h=>!!run("UPDATE incidents SET notified=1 WHERE scope=? AND epoch=? AND state='manual' AND notified=0",h.scope,h.epoch);
  // Keep only protocol metadata, never a request, URL, identity, title or
  // rendered text. An interrupted request remains distinguishable from a reply.
  const pageStep=({request,action,phase,result,changed,retries})=>transaction(()=>{
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request)||
       !['connect','document','inspectConnection','observe','navigate','login','query'].includes(action)||
       !['queue','pickup','running','reply','complete'].includes(phase)||
       !['PENDING','CANCELED','ERROR','OFFLINE','CONNECTED','OBSERVED','BLOCKED','LOGIN','DOCUMENT','SIGNEDIN','READABLE','IDENTITY','UNAVAILABLE',
         'DESKTOP_HOST','DESKTOP_BUSY','DESKTOP_RECEIPT','DESKTOP_UNAVAILABLE','DESKTOP_PENDING','FORBIDDEN','TIMEOUT','UNREADABLE',
         'AXURE_PAGE','NO_PREVIEW','ERR_INTERNET_DISCONNECTED','HTTP_ERROR'].includes(result)||
       !['yes','no','unknown'].includes(changed)||![0,1].includes(retries))throw Error('PAGE_EVENT');
    const at=now();
    run('INSERT OR REPLACE INTO page_steps VALUES(?,?,?,?,?,?,?)',request,action,phase,result,changed,retries,at);
    run('DELETE FROM page_steps WHERE at<? OR rowid IN (SELECT rowid FROM page_steps ORDER BY rowid DESC LIMIT -1 OFFSET 512)',at-30*86400000);
  });
  return {acquire,inspect,renew,finish,notify,lease,pageStep,
    pageHistory:()=>db.prepare('SELECT * FROM page_steps ORDER BY rowid DESC LIMIT 30').all(),
    lessons:kind=>db.prepare('SELECT method,guide,count,at FROM lessons WHERE kind=? ORDER BY at DESC LIMIT 3').all(kind),
    close:()=>db.close()};
}
