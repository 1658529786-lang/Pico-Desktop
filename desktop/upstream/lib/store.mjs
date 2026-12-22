import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { conflict, hash, iso, missing, uid } from './common.mjs';
import { authorize, initial, ref, snapshot, update } from './intake.mjs';

export function openStore(config,clock=Date.now) {
  if (config.database!==':memory:') mkdirSync(dirname(config.database),{recursive:true,mode:0o700});
  const db=new DatabaseSync(config.database);
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS tasks(
      id TEXT PRIMARY KEY,client TEXT NOT NULL,project TEXT NOT NULL,external TEXT NOT NULL,
      state TEXT NOT NULL,due INTEGER,lease TEXT,until_ms INTEGER,
      UNIQUE(client,project,external));
    CREATE INDEX IF NOT EXISTS task_due ON tasks(due);
    CREATE TABLE IF NOT EXISTS rounds(
      id TEXT NOT NULL REFERENCES tasks(id),round INTEGER NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(id,round));
    CREATE TABLE IF NOT EXISTS requests(
      client TEXT NOT NULL,path TEXT NOT NULL,idem TEXT NOT NULL,body_hash TEXT NOT NULL,
      reply TEXT NOT NULL,PRIMARY KEY(client,path,idem));
    CREATE TABLE IF NOT EXISTS outbox(
      eid TEXT PRIMARY KEY,id TEXT NOT NULL REFERENCES tasks(id),seq INTEGER NOT NULL,
      body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempt INTEGER NOT NULL DEFAULT 0,
      due INTEGER NOT NULL,lease TEXT,until_ms INTEGER,reason TEXT,UNIQUE(id,seq));
    CREATE INDEX IF NOT EXISTS event_due ON outbox(status,due);
  `);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result=fn();
      db.exec('COMMIT');
      return result;
    } catch(error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  function read(id,round) {
    const row=round ? get('SELECT state FROM rounds WHERE id=? AND round=?',id,round)
      :get('SELECT state FROM tasks WHERE id=?',id);
    if (!row) missing();
    return JSON.parse(row.state);
  }
  function persist(t,due,keep=false) {
    const state=JSON.stringify(t);
    if (keep) run('UPDATE tasks SET state=? WHERE id=?',state,t.testId);
    else run('UPDATE tasks SET state=?,due=?,lease=NULL,until_ms=NULL WHERE id=?',state,due,t.testId);
    run('INSERT INTO rounds(id,round,state) VALUES(?,?,?) ON CONFLICT(id,round) DO UPDATE SET state=excluded.state',
      t.testId,t.round,state);
  }
  function assertLease(t,token) {
    if (!get('SELECT 1 FROM tasks WHERE id=? AND lease=? AND until_ms>?',t.testId,token,clock()))
      throw Object.assign(new Error('任务已由新请求或其他进程接管。'),{code:'LEASE_LOST'});
  }
  function post(client,path,id,action,idem,body) {
    const fingerprint=hash(body);
    return transaction(()=>{
      const prior=get('SELECT * FROM requests WHERE client=? AND path=? AND idem=?',client,path,idem);
      if (prior) {
        if (prior.body_hash!==fingerprint) conflict('IDEMPOTENCY_CONFLICT','当前幂等键已绑定不同请求。');
        const reply=JSON.parse(prior.reply);
        authorize(config,client,read(reply.testId));
        return {reply,replay:true};
      }
      const now=clock();
      let task;
      if (action==='create') {
        task=initial(config,client,body,now);
        if (get('SELECT 1 FROM tasks WHERE client=? AND project=? AND external=?',client,task.projectKey,task.requestId))
          conflict('REQUEST_EXISTS','该项目下已存在此上游单号，请使用原幂等键重试。');
        run('INSERT INTO tasks(id,client,project,external,state) VALUES(?,?,?,?,?)',
          task.testId,client,task.projectKey,task.requestId,'{}');
      } else task=update(config,client,read(id),action,body,now);
      const reply={...ref(task),status:'QUEUED'};
      persist(task,now);
      run('INSERT INTO requests VALUES(?,?,?,?,?)',client,path,idem,fingerprint,JSON.stringify(reply));
      return {reply,replay:false};
    });
  }
  function query(client,id,action,after=0) {
    const t=read(id);
    authorize(config,client,t);
    if (action==='defects') return {...ref(t),items:t.defects};
    if (action!=='events') return snapshot(t,clock());
    const rows=all('SELECT body FROM outbox WHERE id=? AND seq>? ORDER BY seq LIMIT 101',id,after);
    const items=rows.slice(0,100).map(row=>JSON.parse(row.body));
    return {items,nextAfter:items.at(-1)?.sequence ?? after,hasMore:rows.length>100};
  }
  function claim() {
    return transaction(()=>{
      const now=clock();
      const row=get('SELECT state FROM tasks WHERE due<=? AND (lease IS NULL OR until_ms<=?) ORDER BY due,rowid LIMIT 1',now,now);
      if (!row) return;
      const task=JSON.parse(row.state);
      const token=uid('job_');
      run('UPDATE tasks SET lease=?,until_ms=? WHERE id=?',token,now+90000,task.testId);
      if (!task.timing.preparationStartedAt) {
        task.timing.preparationStartedAt=iso(now);
        task.updatedAt=iso(now);
        persist(task,null,true);
      }
      return {task,token};
    });
  }
  function checkpoint({task,token}) {
    transaction(()=>{
      assertLease(task,token);
      persist(task,null,true);
    });
  }
  function settle({task:t,token},events,delay) {
    transaction(()=>{
      assertLease(t,token);
      const now=clock();
      for (const [type,data] of events) {
        const event={eventId:uid('evt_'),type,...ref(t),sequence:++t.lastSequence,occurredAt:iso(now),data};
        run('INSERT INTO outbox(eid,id,seq,body,due) VALUES(?,?,?,?,?)',
          event.eventId,t.testId,event.sequence,JSON.stringify(event),now);
      }
      if (events.length || read(t.testId).status!==t.status) t.updatedAt=iso(now);
      persist(t,delay===null ? null:now+delay);
    });
  }
  function claimMessage() {
    return transaction(()=>{
      const now=clock();
      const row=get(`SELECT * FROM outbox o WHERE status='pending' AND due<=? AND (lease IS NULL OR until_ms<=?)
        AND NOT EXISTS (SELECT 1 FROM outbox e WHERE e.id=o.id AND e.seq<o.seq AND e.status='pending')
        ORDER BY due,rowid LIMIT 1`,now,now);
      if (!row) return;
      const token=uid('msg_');
      run('UPDATE outbox SET lease=?,until_ms=? WHERE eid=?',token,now+30000,row.eid);
      return {...row,token,task:read(row.id)};
    });
  }
  function finishMessage(row,status,reason,delay=0) {
    return run(`UPDATE outbox SET status=?,reason=?,due=?,attempt=attempt+1,lease=NULL,until_ms=NULL
      WHERE eid=? AND lease=?`,status,reason,clock()+delay,row.eid,row.token).changes;
  }
  return {clock,post,read,query,claim,checkpoint,settle,claimMessage,finishMessage,
    extend:({task,token})=>run('UPDATE tasks SET until_ms=? WHERE id=? AND lease=? AND until_ms>?',
      clock()+90000,task.testId,token,clock()),
    wake:id=>run('UPDATE tasks SET due=? WHERE id=? AND due IS NOT NULL',clock(),id).changes,
    redeliver:eid=>run("UPDATE outbox SET status='pending',due=?,attempt=0,reason=NULL WHERE eid=? AND status='dead'",clock(),eid).changes,
    dead:()=>all("SELECT eid,id,seq,attempt,reason FROM outbox WHERE status='dead' ORDER BY due"),
    tasks:()=>all("SELECT id,project,json_extract(state,'$.taskId') AS taskId,json_extract(state,'$.round') AS round,"+
      "json_extract(state,'$.status') AS status,json_extract(state,'$.issue') AS issue FROM tasks ORDER BY rowid DESC LIMIT 200"),
    stats:()=>({
      ...get("SELECT count(*) AS total,coalesce(sum(due IS NOT NULL),0) AS active,"+
        "coalesce(sum(due IS NOT NULL AND json_extract(state,'$.status')='RUNNING'),0) AS running FROM tasks"),
      ...get("SELECT count(*) AS pending FROM outbox WHERE status='pending'"),
      ...get("SELECT count(*) AS dead FROM outbox WHERE status='dead'"),
      recent:all("SELECT external AS requestId,json_extract(state,'$.status') AS status,json_extract(state,'$.round') AS round,json_extract(state,'$.issue') AS issue FROM tasks ORDER BY rowid DESC LIMIT 4")
    }),
    close:()=>db.close()};
}
