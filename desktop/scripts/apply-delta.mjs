// Compiled into the small Windows update program. Target data and public release
// coordinates are build constants. No URL, script or command is read from user settings.
import fs from 'node:fs';
import {join,dirname,resolve,relative,basename,sep,isAbsolute} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {keptRuntimes,retainedFile,verifyRetained,switchImage} from '../main/switch-install.mjs';
import {PublicReader} from '../main/github-updates.mjs';
import {newer,isVersion} from '../main/release.mjs';
import {materialize,prepareDelta,cleanParts,scanFiles} from '../main/delta.mjs';

const target=PICO_TARGET;
const report=(n,step)=>console.log(Math.max(0,Math.min(100,Math.floor(n)))+' '+step);
const canonical=path=>fs.lstatSync(path).isDirectory()&&!relative(fs.realpathSync.native(path),path);
const stop=()=>{throw Error('location');};
const readIni=app=>{
  const f=join(app,'.pico.ini');
  if(!fs.lstatSync(f).isFile()||!canonical(app))stop();
  const text=fs.readFileSync(f,'utf8');
  const version=/^version=([0-9.]+)\r?$/m.exec(text)?.[1];
  if(!/^id=io\.pico\.qa\.desktop\r?$/m.test(text)||!isVersion(version))stop();
  return {version,isolated:/^isolated=yes\r?$/mi.test(text)};
};
async function verifyStage(plan,path){
  // Validate every staged block and every hard link before running the signed verifier.
  let next=0;
  await scanFiles({app:path,files:plan.files},(file,match)=>{
    if(!match)throw Error('checksum');
    if(++next%1024===0)report(79+15*next/plan.files.length,'verify');
  });
  if(!plan.files.some(f=>f.path==='verify.cjs')||!plan.files.some(f=>f.path==='Pico.exe')||
      JSON.parse(fs.readFileSync(join(path,'resources/app/package.json'),'utf8')).version!==target.version)stop();
  execFileSync(process.execPath,['--no-global-search-paths',join(path,'verify.cjs')],{cwd:path,windowsHide:true,stdio:'pipe',timeout:300000});
}
async function run(){
  const [src,store,mode]=process.argv.slice(2);
  const root=resolve(src),dir=resolve(store);
  const rel=relative(join(root,'app'),dir);
  if(root!==src||root.length<4||root.length>76||!canonical(root)||!canonical(dir)||
    !['isolated','installed'].includes(mode)||!(isAbsolute(rel)||rel.startsWith('..'+sep)))stop();
  const app=join(root,'app'),old=readIni(app),marker=join(root,'Uninstall.exe');
  if(!fs.lstatSync(marker).isFile()||old.isolated!==(mode==='isolated')||!newer(target.version,old.version))stop();
  const uuid=randomUUID(),stage=join(root,'.pico-new-'+uuid),previous=join(root,'.pico-backup-'+uuid);
  if(fs.existsSync(previous)||fs.existsSync(stage)||fs.existsSync(join(root,'.pico-old'))||fs.existsSync(join(root,'.pico-stage')))stop();
  // Never follow junctions during cleanup. Both paths must be private, known siblings.
  function discard(path){
    if(![stage,previous].includes(path)||dirname(path)!==root||!canonical(root)||!canonical(path)||
       basename(path)!==(path===stage?'.pico-new-':'.pico-backup-')+uuid)stop();
    if(path===previous&&(readIni(path).version!==old.version||readIni(app).version!==target.version))stop();
    const list=fs.readdirSync(path,{recursive:true,withFileTypes:true});
    if(list.some(e=>!e.isDirectory()&&!e.isFile()))stop();
    fs.rmSync(path,{recursive:true,maxRetries:4,retryDelay:250});
  }
  report(1,'compare');
  let last=0;
  const plan=await prepareDelta({app,dir,...target,reader:new PublicReader(),progress:s=>{
    if(s.state==='sizing')report(2+(s.count?25*s.scanned/s.count:0),'compare');
    if(s.state==='downloading'){
      if(s.size!==undefined)last=s.size;
      report(27+(last?18*s.received/last:18),'download');
    }
  }});
  console.log('STATS '+JSON.stringify(plan.stats));
  const fresh=readIni(app);
  if(fresh.version!==old.version||fresh.isolated!==old.isolated)stop();
  const kept=keptRuntimes(process.env.PICO_REUSE);
  await verifyRetained(plan,kept);
  fs.mkdirSync(stage);
  let preserve=false,swapped=false;
  try{
    materialize(plan,stage,(n,total)=>report(45+34*n/total,'stage'),name=>retainedFile(kept,name));
    report(79,'verify');
    await verifyStage(plan,stage);
    const ini=['[application]','id=io.pico.qa.desktop','version='+target.version,'isolated='+(old.isolated?'yes':''),''].join('\r\n');
    fs.writeFileSync(join(stage,'.pico.ini'),ini,{flag:'wx',flush:true});
    if(readIni(stage).version!==target.version||readIni(app).version!==old.version||!canonical(root))stop();
    report(95,'replace');
    await verifyRetained(plan,kept);
    switchImage({app,stage,previous,kept});
    swapped=true;
  }catch(e){preserve=!!e.preserve;throw e;}
  finally{
    if(!swapped&&!preserve&&fs.existsSync(stage))discard(stage);
  }
  if(swapped){
    report(97,'finish');
    if(kept.size)try{discard(stage);}catch{console.log('WARN stage');}
    try{discard(previous);}catch{console.log('WARN backup');}
    try{cleanParts(dir,target.version);}catch{console.log('WARN cache');}
    report(100,'done');
  }
}
run().catch(e=>{
  const reason=/下载|服务器|GitHub|连接超时|ENOTFOUND|ETIMEDOUT|ECONN/.test(e.message)?'network':
    /磁盘|ENOSPC/.test(e.message)?'space':/EPERM|EBUSY|ENOTEMPTY|EACCES/.test(e.code)?'busy':
    e.message==='location'?'location':'verify';
  if(e.group)console.log('LOCKED '+e.group);
  console.log('FAILED '+reason+' '+(e.code||''));process.exitCode=1;
});
