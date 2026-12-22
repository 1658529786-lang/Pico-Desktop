import {lstat,realpath,mkdir,open,rename,unlink,statfs} from 'node:fs/promises';
import {join,relative,dirname} from 'node:path';
import {atomic,readJson} from './config.mjs';
import {PublicReader} from './github-updates.mjs';
import {macFile,verifyMac,differential} from './mac-feed.mjs';
import {prepareDelta,cleanParts} from './delta.mjs';
import {verifyManifest,shaFile,newer,isVersion} from './release.mjs';
import {archivedVersions,notesFor} from './release-notes.mjs';

const absent=e=>{if(e.code!=='ENOENT')throw e;return undefined;};
async function localFile(path) {
  const st=await lstat(path).catch(absent);
  if(st&&(!st.isFile()||st.nlink!==1))throw Error('更新缓存不是独立文件，请检查更新目录。');
  return st;
}
const safeMessage=err=>/^[\u4e00-\u9fff]|^GitHub |^Windows |^Pico /.test(err?.message)?err.message.slice(0,158):'更新未完成，请检查网络和可用空间后重试。';
const isPaused=e=>e?.name==='AbortError';

// These are the fixed exit codes returned by PicoPatch.cs. An earlier client
// might provide no result. Never infer a lock or echo arbitrary command text.
const recovery=new Map([
  [20,'更新文件校验未通过，请重新检查更新。'],
  [21,'安装位置无法核对，请检查安装目录或使用完整包修复。'],
  [23,'当前运行组件无法通过校验，请使用完整包修复。'],
  [24,'已尝试释放 Pico 组件，仍有文件被占用。已保留原版本和任务进度。'],
  [25,'磁盘空间不足，请清理空间后重新检查。'],
  [26,'更新文件下载中断，请检查网络和代理后重新检查。'],
  [27,'Windows 拒绝修改安装目录，请核对当前用户的写入权限。'],
  [28,'另一项安装正在进行，完成后将自动释放。'],
  [29,'提测或设备尚未安全暂停，请在任务中心查看进度。'],
  [30,'安装回滚未完成，已保留新旧目录，请联系维护人员。']
]);
function resultCode(arg,version){
  const prefix='--pico-update-result='+version+'=';
  if(typeof arg!=='string'||!arg.startsWith(prefix))return -1;
  const value=arg.slice(prefix.length);
  return /^(?:2\d|30)$/.test(value)&&recovery.has(Number(value))?Number(value):-1;
}

export class Updates {
  constructor({home,rt,version,publicKey,macArch=process.platform==='darwin'?process.arch:'',onRelease=()=>{},change=()=>{},blocker=()=>'',reader,now=Date.now,installResult=process.argv.find(a=>a.startsWith('--pico-update-result='))}) {
    if(!isVersion(version))throw Error('当前版本无效。');
    Object.assign(this,{home,version,publicKey,onRelease,change,blocker,now,installResult});
    this.app=dirname(rt);
    this.macArch=macArch;
    this.reader=reader||new PublicReader(undefined,macArch);
    this.dir=join(home,'updates');
    this.configPath=join(home,'updates.json');
    this.config={auto:true,lastChecked:0,paused:''};
    this.progress={state:'idle',received:0,size:0,available:'',error:'',notice:''};
  }
  verify(signed,legacyReceipt=false){
    return this.macArch?verifyMac(signed,this.publicKey,this.macArch):verifyManifest(signed,this.publicKey,{legacyReceipt});
  }
  async init(){
    try{
      const saved=await readJson(this.configPath);
      if(saved){
        this.config={auto:saved.account===''||saved.auto!==false,ready:saved.ready,lastChecked:Number.isSafeInteger(saved.lastChecked)?saved.lastChecked:0,
          paused:isVersion(saved.paused)?saved.paused:''};
        if(this.macArch&&isVersion(saved.base)&&/^[0-9a-f]{64}$/.test(saved.baseSha)){
          this.config.base=saved.base;this.config.baseSha=saved.baseSha;
        }
        this.progress.state='idle';
        if(isVersion(saved.installing)){
          if(newer(saved.installing,this.version)){
            this.config.paused=saved.installing;
            this.config.retry=resultCode(this.installResult,saved.installing);
          }else{
            this.config.paused='';
            this.progress.notice='已更新到 '+this.version+'，工作区和个人设置已保留。';
          }
        }else if(Number.isInteger(saved.retry)&&this.config.paused&&newer(this.config.paused,this.version)){
          this.config.retry=recovery.has(saved.retry)?saved.retry:-1;
        }
        if(this.config.retry!==undefined){
          const reason=recovery.get(this.config.retry)||'请重新检查更新，Pico 会核对本机文件并补齐缺失内容。';
          Object.assign(this.progress,{state:'retry',available:this.config.paused,notice:'上次安装未完成。'+reason});
        }
        if(isVersion(saved.installing)||'account' in saved)await this.save();
      }
      await this.restore();
    }catch(e){this.progress.error='更新设置或缓存需要重新验证。请手动检查更新。';}
  }
  start(){
    if(this.started||this.closed)return;
    this.started=true;
    this.startTimer=setTimeout(()=>this.checkDue(true),6500);this.startTimer.unref?.();
    this.interval=setInterval(()=>this.checkDue(),3600000);this.interval.unref?.();
  }
  checkDue(startup=false){
    if(!this.started||this.closed||!this.config.auto||this.busy)return;
    const age=this.now()-this.config.lastChecked;
    if(startup||age<0||age>=3600000-30000)void this.check(false);
  }
  close(){this.closed=true;clearInterval(this.interval);clearTimeout(this.startTimer);this.controller?.abort();}
  snapshot(){
    const {auto,lastChecked}=this.config;
    const {available}=this.progress;
    if(this.archive?.[0].version!==this.version){
      const previous=archivedVersions.filter(v=>newer(this.version,v)).sort((a,b)=>newer(a,b)?-1:1);
      this.archive=[this.version,...previous].map(version=>({version,items:notesFor(version)}));
    }
    const releases=[...this.archive];
    // Never attach notes for an earlier download to a new target, even on a failed recheck.
    const offer=this.candidate?.version===available?this.candidate:this.offer;
    if(available&&offer?.version===available&&newer(available,this.version)){
      releases.unshift({version:available,items:offer.notes??notesFor(available)});
    }
    return {version:this.version,auto,lastChecked,...this.progress,releases,busy:!!this.busy,
      blocker:this.progress.state==='ready'?this.blocker():''};
  }
  set(patch){
    Object.assign(this.progress,patch);
    if(!this.closed)this.change();
  }
  async save(){await atomic(this.configPath,JSON.stringify(this.config));}
  async folder(){
    await mkdir(this.dir).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await lstat(this.dir)).isDirectory()||relative(join(await realpath(this.home),'updates'),await realpath(this.dir))!=='')throw Error('本机更新目录无效。');
  }
  async restore(){
    await this.folder();
    const receipt=join(this.dir,'verified.json');
    const saved=await localFile(receipt);
    if(!saved||saved.size>8192)return;
    const signed=await readJson(receipt);
    const meta=this.verify(signed,true);
    const target=join(this.dir,meta.file);
    const exists=await localFile(target);
    if(!newer(meta.version,this.version)){
      // Keep one verified ZIP as the source for the next Mac differential update.
      if((!this.macArch||meta.version!==this.version)&&exists?.size===meta.size&&await shaFile(target)===meta.sha256)await unlink(target);
      if(this.macArch&&meta.version===this.version&&isVersion(this.config.base)&&newer(this.version,this.config.base)){
        const old=join(this.dir,macFile(this.config.base,this.macArch));
        if((await localFile(old))&&this.config.baseSha&&await shaFile(old)===this.config.baseSha)await unlink(old);
        delete this.config.base;delete this.config.baseSha;await this.save();
      }
      if(meta.delta)cleanParts(this.dir,meta.version);
      await unlink(receipt).catch(absent);
      return;
    }
    this.offer=meta;
    // The receipt only covers a previous comparison. After a failed install
    // or paused scan, repeat that comparison before offering another restart.
    if(this.config.paused===meta.version)return;
    if(!exists||exists.size!==meta.size||await shaFile(target)!==meta.sha256)throw Error('更新文件发生变化。');
    this.verify(signed);
    if(!this.macArch&&!meta.delta)throw Error('缺少增量数据。');
    const stats=this.config.ready?.version===meta.version?this.config.ready:{};
    this.candidate={...meta,signed,target};
    const size=Number.isSafeInteger(stats.size)?stats.size:meta.size;
    this.set({state:'ready',received:size,size,available:meta.version,fullSize:meta.delta?.size||meta.size,reusedBytes:stats.reusedBytes,reused:stats.reused,changed:stats.changed});
  }
  async single(fn) {
    if(this.busy||this.closed)throw Error('正在处理更新，请稍候。');
    this.busy=true;this.controller=new AbortController();
    const signal=this.controller.signal;
    try{return await fn(signal);}
    finally{this.busy=false;this.controller=null;this.set({});}
  }
  async configure({auto}){
    if(typeof auto!=='boolean')throw Error('更新设置无效。');
    await this.single(async()=>{
      const updated={...this.config,auto};
      await atomic(this.configPath,JSON.stringify(updated));
      this.config=updated;
    });
    if(auto)void this.check(false);
    return this.snapshot();
  }
  async check(manual=true){
    if(this.busy&& !manual)return;
    await this.single(async signal=>{
      const previous=this.candidate;
      this.set({state:'checking',error:'',notice:manual?'':this.progress.notice});
      try{
        const signed=await this.reader.document(signal);
        const meta=this.verify(signed);
        const available=meta.version;
        if(!newer(available,this.version)){
          this.candidate=null;
          if(this.config.retry!==undefined)this.set({notice:''});
          this.config.lastChecked=this.now();this.config.paused='';delete this.config.retry;await this.save();
          this.set({state:'current',available:'',size:0,received:0,fullSize:0,changed:null,reused:null});return;
        }
        if(!this.macArch&&!meta.delta)throw Error('新版本缺少增量索引，已停止下载。');
        signal.throwIfAborted();
        this.offer=meta;
        // Only a newer, signed stable release can generate a system notification.
        // A paused version stays quiet even on the next automatic check.
        if(this.config.auto&&this.config.paused!==available){
          try{this.onRelease(available);}catch{/* Keep downloading if the OS rejects a toast. */}
        }
        if(!manual&&this.config.paused===available){
          this.config.lastChecked=this.now();await this.save();
          if(this.config.retry!==undefined)this.set({state:'retry',available});
          else if(this.progress.available===available)this.set({state:'paused'});
          else{
            await this.folder();
            const bytes=(await localFile(join(this.dir,meta.file+'.part')))?.size||0;
            this.set({state:'paused',available,received:Math.min(bytes,meta.size),size:meta.size});
          }
          return;
        }
        if(!manual&&previous?.sha256===meta.sha256&&previous.version===available){
          this.config.lastChecked=this.now();await this.save();
          this.set({state:'ready'});return;
        }
        this.config.lastChecked=this.now();
        this.config.paused='';
        if(this.config.retry!==undefined)this.set({notice:''});
        delete this.config.retry;
        await this.save();
        await this.folder();
        this.candidate=null;
        const target=join(this.dir,meta.file);
        const part=target+'.part';
        const existing=await localFile(target);
        this.set({available,size:meta.size,received:0,fullSize:meta.delta?.size||meta.size,reusedBytes:0,changedBlocks:0,count:0,scanned:0,changed:null,reused:null});
        if(existing){
          this.set({state:'verifying',received:existing.size});
          if(existing.size===meta.size&&await shaFile(target,signal)===meta.sha256){
            await this.ready(meta,signed,target,signal);return;
          }
          // Never run, overwrite or delete an unexpected executable.
          await rename(target,target+'.invalid-'+this.now());
        }
        let offset=(await localFile(part))?.size||0;
        if(offset>meta.size){await unlink(part);offset=0;}
        if(offset<meta.size){
          const disk=await statfs(this.dir);
          if(disk.bavail*disk.bsize<meta.size-offset+64*1024*1024)throw Error('磁盘空间不足，请清理后重试。');
          let plan;
          if(this.macArch&&!offset){
            const source=join(this.dir,macFile(this.version,this.macArch));
            if(await localFile(source)){
              this.set({state:'sizing',received:0});
              try{plan=await differential({reader:this.reader,meta,source,signal,progress:p=>this.set(p)});}
              catch{signal.throwIfAborted();} // Full download still requires the signed SHA-256.
            }
          }
          this.set({state:'downloading',received:offset});
          const {stream,start}=plan||await this.reader.download(meta,signal,offset);
          await this.receive(stream,part,start,meta.size,signal);
        }
        this.set({state:'verifying',received:meta.size});
        if((await localFile(part))?.size!==meta.size||await shaFile(part,signal)!==meta.sha256){
          await unlink(part).catch(absent);
          throw Error('安装包校验失败，已丢弃本次下载。当前版本保持不变。');
        }
        if(signal.aborted)throw new DOMException('已暂停','AbortError');
        await rename(part,target);
        await this.ready(meta,signed,target,signal);
      }catch(e){
        if(this.closed)return;
        if(signal.aborted||isPaused(e)){
          this.config.paused=this.progress.available;await this.save().catch(()=>{});
          this.set({state:'paused',error:''});
        }else if(this.macArch&&e?.code==='HTTP_404'&&this.progress.state==='checking'&&!previous){
          this.config.lastChecked=this.now();await this.save();
          this.set({state:'idle',available:'',notice:'当前发布渠道尚未提供本机芯片的 Mac 更新清单。可继续使用当前版本。'});
        }else if(previous&&previous===this.candidate){
          this.set({state:'ready',error:safeMessage(e)});
        }else this.set({state:'error',error:safeMessage(e)});
      }
    });
    return this.snapshot();
  }
  async receive(stream,part,start,total,signal){
    let file,done=start,last=0;
    try{
      file=await open(part,start?'r+':'w',0o600);
      if((await file.stat()).size!==start)throw Error('缓存长度已变化，请重新下载。');
      for await(const bytes of stream){
        if(signal.aborted)throw new DOMException('已暂停','AbortError');
        if(done+bytes.length>total)throw Error('下载超过预期大小。');
        let p=0;
        while(p<bytes.length){
          const {bytesWritten}=await file.write(bytes,p,bytes.length-p,done);
          if(!bytesWritten)throw Error('下载写入失败。');
          p+=bytesWritten;done+=bytesWritten;
        }
        if(this.now()-last>=550||done===total){last=this.now();this.set({received:done});}
      }
      if(done!==total)throw Error('下载中断，点击继续下载。');
      await file.sync();
    }finally{stream.destroy();await file?.close();}
  }
  pause(){
    if(!['downloading','sizing'].includes(this.progress.state))throw Error('当前没有下载任务。');
    this.controller?.abort();
    return true;
  }
  async ready(meta,signed,target,signal){
    if(this.macArch){
      signal.throwIfAborted();
      await atomic(join(this.dir,'verified.json'),JSON.stringify(signed));
      this.config.ready={size:meta.size,version:meta.version,reusedBytes:this.progress.reusedBytes||0};
      await this.save();
      this.candidate={...meta,signed,target};
      this.set({state:'ready',size:meta.size,received:meta.size,available:meta.version,error:''});
      return;
    }
    const plan=await prepareDelta({app:this.app,dir:this.dir,version:meta.version,delta:meta.delta,reader:this.reader,signal,
      progress:patch=>this.set({...patch,received:meta.size+patch.received,...(patch.size!=null?{size:meta.size+patch.size}:{})})});
    signal.throwIfAborted();
    const {size:parts,reused,changed}=plan.stats,size=parts+meta.size;
    this.set({state:'verifying',size,received:size});
    await atomic(join(this.dir,'verified.json'),JSON.stringify(signed));
    this.config.ready={size,reused,changed,version:meta.version};await this.save();
    this.candidate={...meta,signed,target};
    this.set({state:'ready',size,received:size,available:meta.version,error:''});
  }
  async install(handoff,prepare=async()=>{}){
    if(!this.candidate||this.progress.state!=='ready')throw Error('请先完成下载和校验。');
    return this.single(async signal=>{
      const issue=this.blocker();
      if(issue)throw Error(issue);
      const {target,signed}=this.candidate;
      const meta=this.verify(signed);
      if(!newer(meta.version,this.version))throw Error('更新版本无效。');
      await this.folder();
      if(target!==join(this.dir,meta.file)||(await localFile(target))?.size!==meta.size||await shaFile(target,signal)!==meta.sha256){
        this.candidate=null;
        this.set({state:'error',error:'安装文件已改变，请重新检查更新。'});
        throw Error('安装文件已改变，已取消本次安装。');
      }
      if(this.blocker())throw Error(this.blocker());
      // Validate the selected, signed installer before interrupting any work.
      await prepare();
      signal.throwIfAborted();
      if(this.blocker())throw Error(this.blocker());
      if(this.macArch){
        const old=join(this.dir,macFile(this.version,this.macArch));
        if(await localFile(old)){this.config.base=this.version;this.config.baseSha=await shaFile(old,signal);}
      }
      this.config.installing=meta.version;
      await this.save();
      try{await handoff({target,...meta,...(this.macArch&&{signal})});}
      catch(e){delete this.config.installing;await this.save();throw e;}
      return true;
    });
  }
}
