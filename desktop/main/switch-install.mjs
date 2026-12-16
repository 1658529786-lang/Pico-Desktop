// In-use, unchanged runtimes must stay at their existing path. The rest of
// the verified image is swapped under a rollback log. No process is killed.
import fs from 'node:fs';
import {join,dirname,relative,basename} from 'node:path';
import {scanFiles} from './delta.mjs';

const fixed={node:'node',hud:'Agent HUD',android:'android',ios:'ios'};
const stop=()=>{throw Error('location');};
const busy=group=>{throw Object.assign(Error('runtime in use'),{code:'EBUSY',group});};
function folder(path){
  if(!fs.lstatSync(path).isDirectory()||relative(fs.realpathSync.native(path),path))stop();
  return path;
}
export function keptRuntimes(value=''){
  const keys=value?value.split(','):[];
  if(keys.length>4||keys.some(k=>!Object.hasOwn(fixed,k)))stop();
  return new Map(keys.map(k=>[fixed[k],k]));
}
export function retainedFile(kept,path){
  const [dir,name]=path.split('/');
  return dir==='rt'&&kept.has(name);
}
function exactTree(base,expected){
  const files=new Set(expected),dirs=new Set();
  for(const path of expected){
    const parts=path.split('/');
    while(parts.length>1){parts.pop();dirs.add(parts.join('/'));}
  }
  const walk=(path,prefix)=>{
    for(const d of fs.readdirSync(folder(path),{withFileTypes:true})){
      const name=prefix+d.name;
      if(d.isFile()&&files.delete(name))continue;
      if(!d.isDirectory()||!dirs.delete(name))return false;
      if(!walk(join(path,d.name),name+'/'))return false;
    }
    return true;
  };
  return walk(base,'')&&!files.size&&!dirs.size;
}
export async function verifyRetained({app,files},kept){
  if(!kept.size)return;
  folder(app);folder(join(app,'rt'));
  for(const [name,group] of kept){
    const prefix='rt/'+name+'/',rows=files.filter(f=>f.path.startsWith(prefix));
    try{
      if(!rows.length||rows.some(f=>!f.same)||!exactTree(join(app,'rt',name),rows.map(f=>f.path.slice(prefix.length))))busy(group);
      await scanFiles({app,files:rows},(_f,match)=>{if(!match)busy(group);});
    }catch{busy(group);}
  }
}
const scope=(app,stage,previous,full)=>{
  const root=folder(dirname(app)),suffix=basename(stage).slice(10);
  if(basename(app)!=='app'||dirname(stage)!==root||dirname(previous)!==root||fs.existsSync(previous))stop();
  if(full?basename(stage)!=='.pico-stage'||basename(previous)!=='.pico-old':
    !/^\.pico-new-[0-9a-f-]{36}$/.test(basename(stage))||basename(previous)!=='.pico-backup-'+suffix)stop();
  folder(app);folder(stage);
};
function siblings(path,kept){
  const list=[];
  for(const dir of ['','rt']){
    for(const d of fs.readdirSync(folder(join(path,dir)),{withFileTypes:true})){
      if(!d.isDirectory()&&!d.isFile()||/[\\/:]/.test(d.name))stop();
      if(!dir&&d.name==='rt'||dir&&kept.has(d.name))continue;
      list.push(join(dir,d.name));
    }
  }
  if(!list.includes('Pico.exe')||!list.includes('.pico.ini'))stop();
  // Remove the old entry point first, expose the new one only after all data.
  const rank=n=>n==='Pico.exe'?0:n==='.pico.ini'?1:2;
  return list.sort((a,b)=>rank(a)-rank(b));
}
export function switchImage({app,stage,previous,kept,rename=fs.renameSync,split=false,full=false}){
  scope(app,stage,previous,full);
  const moves=[];
  let created=false;
  const move=(src,dst)=>{
    if(fs.existsSync(dst))stop();
    rename(src,dst);moves.push([src,dst]);
  };
  try{
    if(!kept.size&&!split){
      move(app,previous);
      move(stage,app);
      return;
    }
    const old=siblings(app,kept),fresh=siblings(stage,kept).reverse();
    fs.mkdirSync(previous);created=true;
    fs.mkdirSync(join(previous,'rt'));
    for(const name of old)move(join(app,name),join(previous,name));
    for(const name of fresh)move(join(stage,name),join(app,name));
  }catch(e){
    try{
      for(const [src,dst] of moves.reverse()){
        if(fs.existsSync(src))stop();
        fs.renameSync(dst,src);
      }
    }catch{
      // Preserve both sibling directories if another application prevents recovery.
      throw Object.assign(Error('rollback'),{code:'EACCES',preserve:true});
    }
    if(created){
      // Only remove empty transaction directories created in this attempt.
      try{fs.rmdirSync(join(previous,'rt'));}catch{}
      try{fs.rmdirSync(previous);}catch{}
    }
    throw e;
  }
}

// A server can hold the app directory as its working directory even when
// its executable lives elsewhere. Leave that directory in place. Roll back
// each attempt before retrying so an antivirus scan cannot strand half an app.
// This runs only in the signed installer worker, never on the Electron UI.
export async function replaceImage(options,{wait=ms=>new Promise(r=>setTimeout(r,ms)),recheck=async()=>{}}={}){
  let split=!!options.kept.size;
  for(let attempt=0;;attempt++){
    try{
      await recheck();
      switchImage({...options,split});
      return {split};
    }catch(e){
      if(e.preserve||e.group||!['EBUSY','EPERM','EACCES','ENOTEMPTY'].includes(e.code)||attempt>=6)throw e;
      if(!split&&e.path===options.app)split=true;
      await wait([100,220,420,750,1100,1500][attempt]);
    }
  }
}
