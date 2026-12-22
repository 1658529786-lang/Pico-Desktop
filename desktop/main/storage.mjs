// A tiny per-user pointer identifies the active profile. The selected folder
// owns Pico data, independent of the application drive and Electron's lock.
import {join,dirname,basename,relative,resolve,isAbsolute} from 'node:path';
import {createReadStream,constants} from 'node:fs';
import {homedir} from 'node:os';
import {copyFile,lstat,readFile,readdir,mkdir,rename,realpath,statfs,writeFile,mkdtempDisposable,utimes} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {atomic,inside,hash,backupSettings,readJson} from './config.mjs';
import {spec} from '../shared/schema.mjs';

const marker='.pico-data.json',location='pico-location.json',inactive='.pico-inactive.json';
const uuid=id=>typeof id==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);
export const defaultHome=(env=process.env)=>join(process.platform==='darwin'?join(env.HOME||homedir(),'Library','Application Support'):env.LOCALAPPDATA||env.APPDATA||homedir(),'Pico','user');
export const projectAt=home=>join(home,'项目','app自动化');
const same=(a,b)=>relative(a,b)==='';
const optional=err=>{if(err.code!=='ENOENT')throw err;return null;};
const safePath=p=>typeof p==='string'&&isAbsolute(p)&&!/^\\\\[?.]\\/.test(p)&&!/[\r\n\0"]/.test(p);
async function smallFile(path){
  const stat=await lstat(path).catch(optional);
  if(!stat)return null;
  if(!stat.isFile()||stat.nlink!==1||stat.size>65536)throw Error('数据位置记录无效，请重新选择原目录。');
  const value=JSON.parse(await readFile(path,'utf8'));
  if(value?.version!==1||!uuid(value.id))throw Error('数据位置标记无效，请重新选择原目录。');
  return value;
}
async function folder(path){
  if(!safePath(path))throw Error('请选择可访问的磁盘或文件夹。');
  const dir=await realpath(path);
  if(!(await lstat(dir)).isDirectory())throw Error('请选择文件夹。');
  return dir;
}
export async function readLocation(boot){
  let path='',id='';
  try{
    const entry=await smallFile(join(boot,location));
    if(!entry)return {path:boot,custom:false,project:projectAt(boot)};
    if(!safePath(entry.path))throw Error();
    path=entry.path;id=entry.id;
    if(!same(await folder(path),path)|| (await smallFile(join(path,marker)))?.id!==id ||
      await lstat(join(path,inactive)).catch(optional)||!(await lstat(join(path,'settings.json'))).isFile())throw Error();
    return {path,custom:true,id,project:projectAt(path)};
  }catch{
    return {path,id,custom:true,error:'数据目录暂时不可用。请接回原磁盘，或重新定位包含原数据的文件夹。不会在其他位置创建空项目。'};
  }
}
export async function activeHome(input){
  if(input==='@current'){
    const state=await readLocation(defaultHome());
    if(state.error)throw Error(state.error);
    return state.path;
  }
  if(!safePath(input))throw Error('个人设置目录无效。');
  if(await lstat(join(input,location)).catch(optional)||await lstat(join(input,inactive)).catch(optional))
    throw Error('Pico 数据位置已切换，请在新工作区重新载入 Codex。');
  return input;
}
function publicPlan(path,existing=false){
  return {key:randomUUID(),path,project:projectAt(path),existing};
}
export async function chooseLocation({boot,state,selected,installation,workspace,mode='new'}){
  const parent=await folder(selected);
  const direct=await smallFile(join(parent,marker));
  let path=direct?parent:join(parent,'Pico 数据');
  let tagged=direct||await smallFile(join(path,marker));
  if(tagged&&await lstat(join(path,inactive)).catch(optional))tagged=null;
  if(mode==='reconnect'||(mode==='first'&&tagged)){
    if(!tagged||mode==='reconnect'&&state.id&&state.id!==tagged.id)
      throw Error('这里没有找到匹配的 Pico 数据。请选择原来的「Pico 数据」文件夹。');
    path=await folder(path);
    const settings=await lstat(join(path,'settings.json')).catch(optional);
    if(!settings?.isFile()||settings.nlink!==1)throw Error('找不到完整的个人设置，请保留原件并检查备份。');
    return {...publicPlan(path,true),id:tagged.id};
  }
  if(direct&&same(parent,state.path||boot))return null;
  // Never replace an earlier profile or unrelated material. A drive root,
  // mounted volume, USB drive or ordinary folder all use the same picker.
  if(direct)path=join(dirname(parent),'Pico 数据');
  const base=path;
  for(let n=2;await lstat(path).catch(optional);n++)path=base+' ('+n+')';
  for(const root of [boot,state.error?'':state.path,installation,workspace].filter(Boolean)){
    if(inside(root,path)||inside(path,root))throw Error('请选择项目、程序和当前数据目录以外的位置，避免循环复制。');
  }
  return {...publicPlan(path),id:randomUUID()};
}
const stable=(s)=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('/');
const owned=name=>['项目','团队知识库','pico-team','team-project.git','设备授权','recovery','updates','settings.json','updates.json','wda-approved.json','本地数据','后台提测','upstream'].includes(name)||
    /^devices-[a-f0-9]{16}\.json$/.test(name);
async function snapshot(root,legacy){
  const files=new Map(),dirs=[],dates=new Map();
  async function walk(path,rel=''){
    for(const e of (await readdir(path,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      if(!rel&&(legacy?!owned(e.name):[location,inactive,marker].includes(e.name)))continue;
      const name=join(rel,e.name),entry=join(path,e.name);
      const info=await lstat(entry);
      if(info.isSymbolicLink()||(!info.isFile()&&!info.isDirectory()))
        throw Error('发现链接或特殊文件，已保留原目录。请核对 '+name);
      dates.set(name,info.mtime);
      if(info.isDirectory()){dirs.push(name);await walk(entry,name);}
      else files.set(name,{size:info.size,signature:stable(info)});
    }
  }
  await walk(root);
  return {files,dirs,dates};
}
const changed=()=>Error('迁移期间有文件被修改。请先关闭写入这些数据的程序，再重试。原目录已保留。');
const digest=async file=>{
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
};
async function duplicate(source,dest,legacy,progress){
  const {files,dirs,dates}=await snapshot(source,legacy);
  if(!files.has('settings.json'))throw Error('当前设置文件缺失，已停止迁移。');
  let size=0,done=0,bytes=0;
  for(const file of files.values())size+=file.size;
  const free=await statfs(dest).catch(()=>null);
  if(free&&free.bavail>0&&free.bavail*free.bsize<size)throw Error('所选磁盘空间不足，至少需要 '+Math.ceil(size/1024/1024)+' MB。');
  const report=()=>progress({step:'复制并校验',done,count:files.size,bytes,size});
  report();
  for(const dir of dirs)await mkdir(join(dest,dir));
  const todo=Array.from(files.entries()).values();
  const worker=async()=>{
    for(const [name,file] of todo){
      const from=join(source,name),to=join(dest,name);
      if(stable(await lstat(from))!==file.signature)throw changed();
      await copyFile(from,to,constants.COPYFILE_EXCL);
      const [a,b]=await Promise.all([digest(from),digest(to)]);
      if(a!==b||stable(await lstat(from))!==file.signature)throw changed();
      // FAT and some external volumes have coarser dates or read-only files.
      const mtime=dates.get(name);
      await utimes(to,mtime,mtime).catch(()=>{});
      bytes+=file.size;done++;
      if(done%16===0||done===files.size)report();
    }
  };
  const results=await Promise.allSettled(Array.from({length:4},worker));
  const failure=results.find(r=>r.status==='rejected');
  if(failure)throw failure.reason;
  for(const dir of [...dirs].reverse())await utimes(join(dest,dir),dates.get(dir),dates.get(dir)).catch(()=>{});
  return {count:done,bytes,verify:async()=>{
    const after=await snapshot(source,legacy);
    if(after.files.size!==files.size||JSON.stringify(after.dirs)!==JSON.stringify(dirs)||
       [...files].some(([name,file])=>after.files.get(name)?.signature!==file.signature))throw changed();
  }};
}
// Rebase only managed, typed paths. Keep encrypted credentials byte-for-byte,
// never rewrite arbitrary evidence, Git files or external workspaces.
async function relocateOptions(stage,source,target){
  const settings=join(stage,'settings.json'),doc=await readJson(settings),opts=doc?.options;
  if(doc?.version!==1||!opts?.workspace)throw Error('原设置无法识别，迁移已停止。');
  const move=p=>safePath(p)&&inside(source,p)?join(target,relative(source,p)):p;
  const previous=opts.workspace;
  opts.workspace=opts.mode==='bundled'?projectAt(target):move(previous);
  for(const [name,field] of spec){
    if(['file','folder'].includes(field.type)&&opts.values?.[name])opts.values[name]=move(opts.values[name]);
  }
  if(!same(previous,opts.workspace)){
    const history=p=>'devices-'+hash(p).slice(0,16)+'.json';
    const old=join(stage,history(previous)),next=join(stage,history(opts.workspace));
    if(await lstat(old).catch(optional)&&!(await lstat(next).catch(optional)))await copyFile(old,next,constants.COPYFILE_EXCL);
  }
  const gateway=join(stage,'upstream','pico.config.json');
  if(await lstat(gateway).catch(optional)){
    const raw=await readJson(gateway);
    const update=(obj,keys)=>{for(const key of keys)if(typeof obj?.[key]==='string'&&isAbsolute(obj[key]))obj[key]=move(obj[key]);};
    update(raw,['database']);
    update(raw?.listen?.tls,['key','cert']);
    for(const project of raw.projects||[]){
      update(project,['workspace','teamRoot','queue','exchange','deployments']);
      update(project.publication,['directory']);
      update(project.axure,['workspace','picoHome']);
    }
    await atomic(gateway,JSON.stringify(raw,null,2));
  }
  await backupSettings(stage);
  await atomic(settings,JSON.stringify(doc,null,2));
}
async function activate(boot,plan){
  if((await smallFile(join(plan.path,marker)))?.id!==plan.id||
      !(await lstat(join(plan.path,'settings.json'))).isFile())throw Error('目标数据已变化，未切换位置。');
  await atomic(join(boot,location),JSON.stringify({version:1,path:plan.path,id:plan.id}));
}
export async function openLocation(boot,plan){
  if(!plan.existing||!same(plan.path,await folder(plan.path))||await lstat(join(plan.path,inactive)).catch(optional))
    throw Error('原位置已经改变，请重新选择。');
  await activate(boot,plan);
}
export async function storeLocation({boot,state,plan,initialize,progress=()=>{}}){
  const source=state.path,target=plan.path,parent=dirname(target);
  if(plan.existing||!uuid(plan.id)||!same(parent,await folder(parent))||await lstat(target).catch(optional))
    throw Error('目标已变化，请重新选择数据位置。');
  if(!initialize&&(!source||state.error||inside(source,target)||inside(target,source)))throw Error('无法在此位置迁移。');
  const before=await readFile(join(boot,location),'utf8').catch(optional);
  const temp=await mkdtempDisposable(join(parent,'.pico-copy-'));
  let moved=false;
  try{
    const stage=temp.path;
    await writeFile(join(stage,marker),JSON.stringify({version:1,id:plan.id}),{flag:'wx',flush:true});
    let result={count:0,bytes:0};
    if(initialize)await initialize(stage);
    else{
      result=await duplicate(source,stage,!state.custom,progress);
      await relocateOptions(stage,source,target);
      await result.verify();
    }
    progress({step:'正在切换',count:result.count,done:result.count,bytes:result.bytes,size:result.bytes});
    if((await readFile(join(boot,location),'utf8').catch(optional))!==before||await lstat(target).catch(optional))throw changed();
    await rename(stage,target);moved=true;
    try{
      if(!initialize&&state.custom)await writeFile(join(source,inactive),JSON.stringify({version:1,id:state.id}),{flag:'wx',flush:true});
      await activate(boot,plan);
    }catch(e){
      if(!initialize&&state.custom){
        const path=join(source,inactive);
        if((await smallFile(path))?.id===state.id)await rename(path,join(source,'.pico-retry-'+randomUUID()+'.json'));
      }
      throw e;
    }
    return {count:result.count,bytes:result.bytes};
  }finally{
    if(!moved&&dirname(temp.path)===parent&&basename(temp.path).startsWith('.pico-copy-'))await temp.remove();
  }
}
