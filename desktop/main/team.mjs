import {join,dirname,relative,resolve,posix} from 'node:path';
import {mkdir,lstat,readdir,readFile,realpath,rename,writeFile,unlink,open} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {spec} from '../shared/schema.mjs';
import {inside,readJson,atomic,scrub} from './config.mjs';
import {TeamRemote} from './team-remote.mjs';
import {teamProject,teamUrl,verifiedDir,mapName,validSegment,notePath,inspectText,maxNoteSize,canonical,sha} from './note-policy.mjs';
export const teamPaths=home=>({vault:join(home,'团队知识库'),meta:join(home,'pico-team'),file:join(home,'pico-team','status.json')});
export const isTeamEnabled=c=>!!(c?.syncNotes&&c.enabled.includes('gitlab')&&c.values?.GITLAB_PAT);
const empty=()=>({version:1,head:'',branch:'main',last:0,remote:{},base:{},pending:{},submissions:[]});
const validPath=p=>{if(!notePath(p,true))throw Error('仅可访问团队知识库中的 Markdown 笔记。');};
const safeSubdir=async(root,dir)=>{
  if(!inside(root,dir))throw Error('目录超出知识库。');
  await mkdir(root,{recursive:true});
  if(!(await lstat(root)).isDirectory())throw Error('知识库目录不能是链接。');
  let path=root;
  for(const child of relative(root,dir).split(/[\\/]/).filter(Boolean)){
    path=join(path,child);
    await mkdir(path).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await lstat(path)).isDirectory())throw Error('知识库不能使用链接目录。');
  }
};
export async function localNote(root,name){
  validPath(name);
  const path=join(root,name);
  const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!info)return null;
  if(!info.isFile()||info.nlink>1||info.size>maxNoteSize||!inside(await realpath(root),await realpath(path)))throw Error('笔记不是普通文件、超出 1 MB 或位置无效。');
  const text=canonical(await readFile(path,'utf8'));
  if(text.includes('\uFFFD')||text.includes('\0'))throw Error('请选择 UTF-8 格式的 Markdown。');
  return {name,text,hash:sha(text),at:info.mtimeMs};
}
export async function listLocal(root){
  const result={};
  async function walk(dir=''){
    if(dir.split('/').length>16)return;
    const rows=await readdir(join(root,dir),{withFileTypes:true}).catch(e=>{if(e.code!=='ENOENT')throw e;return [];});
    for(const ent of rows){
      if(!validSegment(ent.name))continue;
      const name=posix.join(dir,ent.name);
      if(ent.isDirectory())await walk(name);
      else if(ent.isFile()&&notePath(name,true)){
        if(Object.keys(result).length>6000)throw Error('笔记过多，请检查知识库目录。');
        try{const row=await localNote(root,name);if(row)result[name]=row;}
        catch{result[name]={name,hash:'unreadable',error:true};}
      }
    }
  }
  if(existsSync(root)&&!(await lstat(root)).isDirectory())throw Error('知识库路径不能为链接。');
  await walk();
  return result;
}
export function stateFor(local,base,remote,submission){
  if(local==='unreadable')return 'invalid';
  if(local&&local===remote)return 'clean';
  if(local&&local===submission&&base===remote)return 'pending';
  if(base===remote)return local?'local':'deleted';
  if(local===base)return remote?'incoming':'retired';
  return 'conflict';
}
export function classifyNotes(index,local){
  const names=new Set([...Object.keys(index.remote),...Object.keys(local),...Object.keys(index.base)]);
  const result=[];
  for(const name of names){
    if(!notePath(name,true))continue;
    const record=local[name],prior=index.base[name],remote=index.remote[name];
    if(!record&&!remote)continue;
    const state=stateFor(record?.hash,prior,remote?.hash,index.pending[name]?.hash);
    result.push({name,hash:record?.hash||'',at:record?.at||0,state,heading:record?.text?.match(/^#\s+(.{1,140})$/m)?.[1]||posix.basename(name,'.md'),
      folder:posix.dirname(name)==='.'?'导航':posix.dirname(name),remote:remote?.hash||'',submitted:index.pending[name]?.branch||''});
  }
  return result.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
}
export function noteSummary(state,rows){
  const changes=rows.filter(r=>r.state==='local').length,conflicts=rows.filter(r=>['conflict','deleted','invalid'].includes(r.state)).length;
  return {project:teamProject,at:state.last,head:state.head,branch:state.branch,total:rows.filter(x=>x.name!==mapName).length,
    changes,conflicts,pending:rows.filter(r=>r.state==='pending').length,submissions:state.submissions.slice(0,18)};
}
const localClock=()=>new Date().toISOString().replace(/\D/g,'').slice(0,17);
export class TeamLibrary {
  constructor({home,config,git,remote,change=()=>{}}){
    this.home=home;this.paths=teamPaths(home);this.config=config;this.change=change;this.enabled=isTeamEnabled(config);this.closed=false;
    this.remote=remote||new TeamRemote({dir:join(this.paths.meta,'history.git'),git,token:config.values.GITLAB_PAT});
    this.state=empty();this.busy=false;this.error='';this.rows=[];this.lock=null;this.work=Promise.resolve();
    this.secrets=Object.entries(config.values).filter(([key,v])=>v&&spec.get(key)?.type==='secret').map(r=>r[1]);
  }
  snapshot(){
    return {enabled:this.enabled,root:this.paths.vault,busy:this.busy,error:this.error,...noteSummary(this.state,this.rows)};
  }
  close(){this.closed=true;}
  async init(){
    if(!this.enabled)return;
    await safeSubdir(this.home,this.paths.meta);
    await safeSubdir(this.home,this.paths.vault);
    await this.reload();
    await this.scan();
  }
  async reload(){
    const record=await readJson(this.paths.file);
    if(record&&(record.version!==1||!record.base||!record.remote||!record.pending||!Array.isArray(record.submissions)))throw Error('团队知识索引格式异常。已保留本地文件。');
    this.state=record||empty();
  }
  async save(){await atomic(this.paths.file,JSON.stringify(this.state));}
  assert(){if(this.closed||!this.enabled)throw Error('请先保存 GitLab 个人令牌并启用团队知识库。');}
  async locked(fn){
    this.assert();
    const task=this.work.then(async()=>{
      this.assert();
      await safeSubdir(this.home,this.paths.meta);
      const file=join(this.paths.meta,'sync.lock');
      let fh;
      try{
        fh=await open(file,'wx');
      }catch(e){
        if(e.code!=='EEXIST')throw e;
        const running=await readJson(file).catch(()=>null);
        if(running?.pid&&Number.isInteger(running.pid)){
          let alive=true;try{process.kill(running.pid,0);}catch(ex){if(ex.code==='ESRCH')alive=false;}
          if(!alive){await unlink(file);fh=await open(file,'wx');}
        }
        if(!fh)throw Error('另一条会话正在同步，请稍后重试。');
      }
      try{
        this.busy=true;this.change();
        await fh.writeFile(JSON.stringify({pid:process.pid,at:Date.now()}));
        await this.reload();
        return await fn();
      }finally{
        await fh.close();await unlink(file).catch(()=>{});
        this.busy=false;this.change();
      }
    });
    this.work=task.catch(()=>{});
    return task;
  }
  async scan(){
    this.assert();
    const contents=await listLocal(this.paths.vault);
    const rows=classifyNotes(this.state,contents);
    for(const row of rows){
      row.heading=scrub(row.heading,this.config);
      if(row.state==='local'){
        row.issues=inspectText(row.name,contents[row.name].text,this.secrets);
        if(row.name===mapName)row.issues=[{reason:'地图由维护者管理',line:0}];
      }
    }
    this.rows=rows;
    return {rows,contents};
  }
  async list(query=''){
    this.assert();
    if(this.busy)await this.work;
    await this.reload();
    const {rows,contents}=await this.scan();
    const q=String(query||'').slice(0,150).toLowerCase().trim();
    this.change();
    const matched=q?rows.filter(r=>(r.name+'\n'+contents[r.name]?.text).toLowerCase().includes(q)):rows;
    return {rows:matched,...this.snapshot()};
  }
  async replace(name,content,expected,reason){
    validPath(name);
    const {meta,vault}=this.paths;
    const file=join(vault,name);
    await safeSubdir(vault,dirname(file));
    const before=await localNote(vault,name);
    if((before?.hash||'')!==(expected||''))throw Error('笔记刚刚发生变化，请刷新后重新核对。');
    if(!before){
      if(content==null)return;
      await writeFile(file,content,{flag:'wx',mode:0o600});return;
    }
    // Move aside the exact previous bytes first. A racing editor can create a new
    // file, but we never overwrite it or discard either revision.
    const backup=join(meta,'backups',localClock()+'-'+reason+'-'+randomUUID().slice(0,8),name);
    await safeSubdir(meta,dirname(backup));
    await rename(file,backup);
    const prev=canonical(await readFile(backup,'utf8'));
    if(sha(prev)!==expected){
      await writeFile(file,prev,{flag:'wx'}).catch(()=>{});
      throw Error('保存期间笔记有变化，已保留两个版本。');
    }
    if(content!=null)try{await writeFile(file,content,{flag:'wx',mode:0o600});}
    catch(e){await writeFile(file,prev,{flag:'wx'}).catch(()=>{});throw Error('外部编辑器已修改笔记，原版已备份。');}
  }
  async sync(force=false){
    if(!this.enabled||this.closed)return this.snapshot();
    if(this.inflight)return this.inflight;
    this.inflight=this.locked(async()=>{
      try{
        if(!force&&Date.now()-this.state.last<60000&&this.state.head){await this.scan();return;}
        await this.pull();this.error='';
      }catch(e){this.error=scrub(e.message||'同步未完成',this.config);await this.scan();}
    }).then(()=>this.snapshot()).finally(()=>{this.inflight=null;});
    return this.inflight;
  }
  async pull(){
    this.assert();
    const db=this.state;
    const fetched=await this.remote.pull(db.head);this.assert();
    const files=await listLocal(this.paths.vault);
    if(!fetched.unchanged){
      const newer={};
      for(const [name,{text,hash,blob}] of Object.entries(fetched.notes)){
        validPath(name);
        if(sha(text)!==hash)throw Error('远端内容校验失败。');
        if(inspectText(name,text).length)throw Error('远端笔记包含待核对内容，已保留上次版本。请检查 '+name);
        newer[name]={hash,blob};
      }
      const existingNames=new Map(Object.keys(files).map(name=>[name.toLowerCase().normalize('NFC'),name]));
      for(const name of Object.keys(newer)){
        const actual=existingNames.get(name.toLowerCase().normalize('NFC'));
        if(actual&&name!==actual)throw Error('存在大小写冲突的笔记，请先检查 '+name);
      }
      const updates=classifyNotes({...db,remote:newer},files);
      for(const item of updates){
        const {name,state,hash:old}=item;
        if(state==='incoming'){
          await this.replace(name,fetched.notes[name].text,old,'sync');
          db.base[name]=newer[name].hash;
        }else if(state==='retired'){
          await this.replace(name,null,old,'archive');
          delete db.base[name];
        }else if(state==='clean'){
          db.base[name]=newer[name].hash;
          delete db.pending[name];
        }
      }
      for(const name of Object.keys(db.base))if(!files[name]&&!newer[name])delete db.base[name];
      db.head=fetched.head;db.branch=fetched.branch;db.remote=newer;
    }
    for(const record of db.submissions.filter(s=>['branch','opened','locked'].includes(s.state)).slice(0,10)){
      const status=await this.remote.mergeStatus(record.branch).catch(()=>null);
      if(!status)continue;
      Object.assign(record,status);
      if(['closed','merged'].includes(record.state)){
        for(const [name,submit] of Object.entries(db.pending)){
          if(submit.branch!==record.branch)continue;
          delete db.pending[name];
          if(record.state==='merged'&&db.remote[name]?.hash===submit.hash)db.base[name]=submit.hash;
        }
      }
    }
    this.assert();db.last=Date.now();
    await this.save();await this.scan();
  }
  async read(name){
    this.assert();validPath(name);
    if(this.busy)await this.work;
    const local=await localNote(this.paths.vault,name);
    const meta=this.state.remote[name];
    const [remote]=meta?(meta.hash===local?.hash?[local.text]:await this.remote.contents([meta.blob])):[''];
    if(meta&&sha(remote)!==meta.hash)throw Error('缓存的共享版本不可用，请重新同步。');
    return {name,hash:local?.hash||'',text:local?.text||'',remote,remoteHash:meta?.hash||'',
      issues:local?inspectText(name,local.text,this.secrets):[],state:stateFor(local?.hash,this.state.base[name],meta?.hash,this.state.pending[name]?.hash)};
  }
  async edit({name,text,hash:expected,remoteHash,resolveConflict=false,restore=false}){
    return this.locked(async()=>{
      if(!notePath(name)||!name.endsWith('.md'))throw Error('请填写有效的 Markdown 文件名。');
      const meta=this.state.remote[name];
      if((meta?.hash||'')!==(remoteHash||''))throw Error('共享版本发生变化，请对比后再保存。');
      const status=stateFor(expected||undefined,this.state.base[name],meta?.hash,this.state.pending[name]?.hash);
      if(status==='conflict'&&!resolveConflict&&!restore)throw Error('先对照双方内容，合并后再保存。');
      if(!expected&&!meta){
        const twin=this.rows.find(row=>row.name.toLowerCase().normalize('NFC')===name.toLowerCase().normalize('NFC'));
        if(twin)throw Error('已存在同名笔记，请从列表打开。');
      }
      if(restore){
        if(!meta)throw Error('没有可恢复的共享版本。');
        [text]=await this.remote.contents([meta.blob]);if(sha(text)!==meta.hash)throw Error('远端内容校验失败。');
      }
      if(typeof text!=='string')throw Error('请填写有效的笔记。');
      const content=canonical(text);
      const issues=inspectText(name,content,this.secrets);
      if(issues.length)throw Error('请先处理第 '+issues[0].line+' 行的'+issues[0].reason+'。');
      await this.replace(name,content,expected,'edit');
      if(meta)this.state.base[name]=meta.hash;else delete this.state.base[name];
      if(restore)delete this.state.pending[name];
      await this.save();await this.scan();return true;
    });
  }
  async prepare(rows,title){
    this.assert();
    if(!Array.isArray(rows)||!rows.length||rows.length>60||new Set(rows.map(r=>r?.name)).size!==rows.length)throw Error('请选择 1 至 60 篇需要提交的笔记。');
    if(typeof title!=='string'||!title.trim()||title.trim().length>100||/[\p{Cc}\p{Cf}]/u.test(title)||inspectText('说明.md',title,this.secrets).length)throw Error('请填写不含敏感信息的单行提交说明。');
    const {rows:current,contents}=await this.scan();
    return rows.map(input=>{
      const item=current.find(row=>row.name===input.name);
      if(!item||item.state!=='local'||!notePath(item.name)||item.issues.length)throw Error('包含尚未解决或待脱敏的笔记，请重新核对。');
      if(item.hash!==input.hash||item.remote!==input.remote)throw Error('待上传内容发生了变化，请先重新预览。');
      if(this.state.pending[item.name])throw Error('这篇笔记已有待处理合并请求，请先处理上一轮。');
      return contents[item.name];
    });
  }
  async publish(rows,title,confirm){
    return this.locked(async()=>{
      await this.pull();
      const entries=await this.prepare(rows,title);
      await confirm(entries.map(n=>n.name),title.trim());
      this.assert();
      const checked=await this.prepare(rows,title);
      const result=await this.remote.publish(this.state.head,checked,title.trim());
      for(const item of checked)this.state.pending[item.name]={hash:item.hash,branch:result.branch};
      this.state.submissions=[{...result,title:title.trim(),count:entries.length},...this.state.submissions].slice(0,100);
      await this.save();await this.scan();return result;
    });
  }
}
