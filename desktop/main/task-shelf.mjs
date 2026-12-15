// Personal task controls. The recycle bin only changes Pico's local index.
// The workspace, signed team files, service queue and evidence stay in place.
import {randomUUID} from 'node:crypto';
import {join,relative} from 'node:path';
import {lstat,realpath,readFile,writeFile,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {atomic,dpapi,hash} from './config.mjs';
import {localFolder,addMaterials,selection} from './materials.mjs';
import {isId} from '../shared/schema.mjs';

const initial=()=>({version:1,trash:[],drafts:[]});
const validDraft=id=>typeof id==='string'&&/^pico-draft-[0-9a-f-]{36}$/.test(id);
const safeTime=v=>Number.isSafeInteger(v)&&v>0;
const damage=()=>Error('无法验证本机任务记录。请先检查数据目录，原始任务和报告已保留。');
export const working=t=>!!t&&(['running','starting'].includes(t.status)||
  !!t.service&&['running','starting','queued','waiting'].includes(t.service.status));
async function fileAt(path,max){
  const info=await lstat(path);
  if(!info.isFile()||info.nlink!==1||info.size>max||relative(path,await realpath(path))!=='')throw damage();
  return readFile(path);
}
function validate(doc){
  if(doc?.version!==1||!Array.isArray(doc.trash)||!Array.isArray(doc.drafts)||
    !doc.trash.every(t=>isId(t?.id)&&safeTime(t.at))||
    !doc.drafts.every(t=>validDraft(t?.id)&&safeTime(t.at)&&Number.isSafeInteger(t.files)&&t.files>=0&&t.files<=12))throw damage();
  return doc;
}

export class TaskShelf{
  constructor(home,config){
    this.home=home;this.config=config;
    this.scope=config.mode==='bundled'?'bundled':hash(config.workspace.toLowerCase());
    this.doc=initial();this.tail=Promise.resolve();
  }
  async folder(){
    return localFolder(this.home,'后台提测',this.scope);
  }
  async load(){
    try{
      const dir=await this.folder();
      this.doc=validate(JSON.parse(await fileAt(join(dir,'index.json'),4*1024**2)));
    }catch(e){if(e.code!=='ENOENT')this.error=damage().message;}
    return this;
  }
  change(fn){
    const save=async()=>{
      if(this.error)throw damage();
      const dir=await this.folder(),next=structuredClone(this.doc);
      fn(next);
      const raw=JSON.stringify(validate(next));
      if(Buffer.byteLength(raw)>4*1024**2)throw damage();
      await atomic(join(dir,'index.json'),raw);
      this.doc=next;
    };
    const action=this.tail.then(save);
    this.tail=action.catch(()=>{});
    return action;
  }
  async recycle(id,restore=false){
    if(!isId(id))throw damage();
    await this.change(doc=>{
      doc.trash=doc.trash.filter(t=>t.id!==id);
      if(!restore)doc.trash.push({id,at:Date.now()});
    });
  }
  get drafts(){
    return this.doc.drafts.map(({id,at,files})=>({id,at,created:at,draft:true,kind:'提测草稿',status:'paused',
      title:'未登记的提测 · '+new Date(at).toLocaleString('zh-CN',{hour12:false}),step:'已暂停 · '+(files?files+' 份附件':'保留原始需求')+' · 继续后重新读取材料',
      done:0,total:0,unit:'验收项',channels:[],needs:[],subject:'',environment:'',dispatchCount:0,criterionCount:0,runCount:0}));
  }
  split(rows,jobs=[]){
    const removed=new Map(this.doc.trash.map(t=>[t.id,t.at]));
    const active=new Set(jobs.filter(j=>!j.finished).map(j=>j.taskId));
    const tasks=[],trash=[];
    for(const t of rows){
      const at=removed.get(t.id);
      if(!at||working(t)||active.has(t.id)||t.at>at)tasks.push(t);
      else trash.push({...t,deletedAt:at});
    }
    return {tasks,trash:trash.sort((a,b)=>b.deletedAt-a.deletedAt)};
  }
  async saveDraft(input){
    if(input.draftId&&this.doc.drafts.some(t=>t.id===input.draftId))return input.draftId;
    const id='pico-draft-'+randomUUID(),dir=await localFolder(await this.folder(),id);
    const files=[];
    for(const [i,entry] of (input.files||[]).entries()){
      if(i>=12||entry.size>64*1024**2||entry.size<1)throw damage();
      const ext=/^\.[a-z0-9]{1,12}$/.test(entry.ext)?entry.ext:'.txt';
      const name='source-'+(i+1)+ext,file=join(dir,name);
      if(entry.path){
        const info=await lstat(entry.path);
        if(!info.isFile()||info.ino!==entry.ino||info.mtimeMs!==entry.mtime||info.size!==entry.size)
          throw Error('原附件已变化，请重新添加材料后再试。');
        await copyFile(entry.path,file,constants.COPYFILE_EXCL);
      }else await writeFile(file,entry.bytes,{flag:'wx',mode:0o600});
      const bytes=await fileAt(file,64*1024**2);
      if(bytes.length!==entry.size)throw damage();
      files.push({name,sha256:hash(bytes)});
    }
    // Production approval is single-use. Do not retain process state or credentials.
    const {text,title,subject,environment,fresh,sheet,range}=input.body||{};
    const payload={version:1,id,scope:this.scope,body:{text,title,subject,environment,fresh,sheet,range},files};
    const sealed=await dpapi('Protect',Buffer.from(JSON.stringify(payload)));
    await writeFile(join(dir,'input.bin'),sealed,{flag:'wx',mode:0o600,flush:true});
    await this.change(doc=>doc.drafts.unshift({id,at:Date.now(),files:files.length}));
    return id;
  }
  async restoreDraft(id){
    if(!validDraft(id)||!this.doc.drafts.some(t=>t.id===id))throw damage();
    const dir=join(await this.folder(),id);
    if(!(await lstat(dir)).isDirectory()||relative(dir,await realpath(dir))!=='')throw damage();
    const doc=JSON.parse(await dpapi('Unprotect',await fileAt(join(dir,'input.bin'),10*1024**2)));
    if(doc.version!==1||doc.id!==id||doc.scope!==this.scope||!doc.body||!Array.isArray(doc.files)||doc.files.length>12)throw damage();
    const map=new Map(),paths=[];
    for(const [i,file] of doc.files.entries()){
      if(!/^source-\d{1,2}\.[a-z0-9]{1,12}$/.test(file.name)||!file.name.startsWith('source-'+(i+1)+'.'))throw damage();
      const path=join(dir,file.name);
      if(hash(await fileAt(path,64*1024**2))!==file.sha256)throw Error('暂存的附件已变化，请核对原始材料。');
      paths.push({path});
    }
    const rows=await addMaterials(map,paths);
    return {body:{...doc.body,approvedProduction:false},files:selection(map,rows.map(r=>r.id))};
  }
  async consumeDraft(id){
    if(!validDraft(id))throw damage();
    return this.change(doc=>{doc.drafts=doc.drafts.filter(t=>t.id!==id);doc.trash=doc.trash.filter(t=>t.id!==id);});
  }
}
