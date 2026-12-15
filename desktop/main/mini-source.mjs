import {join,relative,isAbsolute} from 'node:path';
import {lstat,readFile,readdir,realpath,rename,mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {localFolder} from './materials.mjs';
import {webCode,webLabel} from '../shared/web-accounts.mjs';
import {inside} from './config.mjs';
import {gitRun,gitEnv,repoPath,reposRoot,remoteUrl} from './gitlab.mjs';

export const miniRepo='hospital-web/hospital-mini';
const origin=remoteUrl(miniRepo);
export const miniRegion=scope=>webCode(scope?.subject);
export function miniBranch(scope){
  const region=miniRegion(scope),environment=scope?.environment;
  if(!region)throw Error('请确认小程序主体，保留其他渠道的测试。');
  if(!['qa','stage'].includes(environment))throw Error('线上小程序需先核对实际发布版本，本机不会自行推断生产分支。');
  return (region==='yc'?'':region+'/')+(environment==='qa'?'develop':'release');
}
async function trustedText(dir,file){
  const path=join(dir,file),info=await lstat(path);
  if(!info.isFile()||info.nlink!==1||info.size>2*1024*1024||relative(path,await realpath(path))!=='')throw Error('小程序配置文件无效。');
  return (await readFile(path,'utf8')).replace(/^\uFEFF/,'');
}
export async function miniProfile(workspace,scope){
  const branch=miniBranch(scope),region=miniRegion(scope),environment=scope.environment;
  const key=region+'.'+environment;
  const data=JSON.parse(await trustedText(workspace,'config/miniapp-pico.json').catch(()=>{
    throw Error('还没有小程序地域配置。请先从团队 GitLab 同步最新测试项目。');
  }));
  const entry=data.profiles?.[key];
  const marker=region==='yc'?(environment==='qa'?'qa':'t'):'prod';
  if(data.format!==1||!entry||entry.branch!==branch||entry.selector!==marker||!/^wx[a-z0-9]{16}$/.test(entry.appId)||
    data.libVersion!=='3.8.10'||![entry.apiHost,entry.webHost].every(h=>/^[a-z0-9.-]+$/.test(h)&&
      (environment==='qa'?/(?:^|[.-])(?:qa|test)\./.test(h):/\.t\./.test(h))))
    throw Error('地域或环境配置不匹配，请核对团队项目版本。');
  return {...entry,key,branch,region,environment,libVersion:data.libVersion,name:webLabel(region)};
}
export async function checkMiniSource(dir,profile){
  let project,content;
  try{
    project=JSON.parse(await trustedText(dir,'project.config.json'));
    const privateFile='project.private.config.json';
    if(existsSync(join(dir,privateFile))){
      const local=JSON.parse(await trustedText(dir,privateFile));
      if(local.libVersion&&local.libVersion!==profile.libVersion||local.appid&&local.appid!==profile.appId)throw Error();
    }
    content=(await trustedText(dir,'utils/request/env.js')).replace(/^\s*\/\/[^\n]*$/gm,'');
    const app=JSON.parse(await trustedText(dir,'app.json'));
    if(!Array.isArray(app.pages)||!app.pages.length||!existsSync(join(dir,'app.js')))throw Error();
  }catch{throw Error('小程序工程不完整，或项目私有设置与目标版本不一致。');}
  if(project.appid!==profile.appId||project.libVersion!==profile.libVersion||project.compileType!=='miniprogram')
    throw Error('小程序 AppID 或基础库与本轮主体不符，未打开错误工程。');
  // Inspect the checked-in environment declaration without evaluating repository JS.
  const expr=new RegExp('^\\s*'+profile.selector+'\\s*:\\s*\\{([^}]+)\\}','gm');
  const sections=Array.from(content.matchAll(expr));
  if(sections.length!==1||profile.region==='yc'&&!content.includes("wx.getStorageSync('currentEnv') || '"+profile.selector+"'"))
    throw Error('前端环境定义已变化，请核对本轮发布配置。');
  for(const [key,host] of [['baseUrl',profile.apiHost],['webviewBaseUrl',profile.webHost]]){
    const line=new RegExp('^\\s*'+key+'\\s*:\\s*["\\x27]([^"\\x27]+)["\\x27]','gm');
    const values=Array.from(sections[0][1].matchAll(line));
    const u=values.length===1&&URL.parse(values[0][1]);
    if(!u||u.hostname!==host||u.username||u.password||u.port||!['https:','http:'].includes(u.protocol))
      throw Error('小程序服务地址与目标环境不一致，已保留现有代码。');
  }
  return true;
}
// WeChat DevTools may rewrite project.config.json with Windows line endings
// as soon as a project is opened. Never reset a checkout or accept JSON edits.
async function reusableTree({dir,changes,managed,git,signal,run=gitRun}){
  const rows=changes.split(/\r?\n/).filter(s=>s&&s!=='?? project.private.config.json');
  if(!rows.length)return true;
  if(!managed||rows.length!==1||!/^ ?M project\.config\.json$/.test(rows[0]))return false;
  const file='project.config.json',path=join(dir,file),info=await lstat(path);
  if(!info.isFile()||info.nlink!==1||info.size>2*1024*1024||relative(path,await realpath(path)))return false;
  const query=(args,raw=false)=>run(git,args,{cwd:dir,signal,raw,timeout:18000});
  const [staged,summary,original,current]=await Promise.all([
    query(['diff','--no-ext-diff','--cached','--name-only','HEAD','--',file]),
    query(['diff','--no-ext-diff','--summary','HEAD','--',file]),
    query(['show','HEAD:'+file],true),readFile(path)
  ]);
  if(staged||summary||!Buffer.isBuffer(original)||original.length>2*1024*1024)return false;
  const lf=bytes=>bytes.toString('latin1').replaceAll('\r\n','\n');
  return lf(original)===lf(current);
}
export async function miniCheckout({home,config,profile,git,signal,progress=()=>{},run=gitRun,fresh=false}){
  const token=config.enabled.includes('gitlab')&&config.values.GITLAB_PAT;
  const branch=profile.branch,ref='refs/heads/'+branch;
  const local=async(dir,...args)=>run(git,args,{cwd:dir,signal,timeout:20000});
  const configured=config.enabled.includes('mini')&&config.values['MINIAPP_'+profile.region.toUpperCase()+'_PROJECT_PATH'];
  const locations=[configured,repoPath(reposRoot(config),miniRepo)].filter(Boolean);
  const folder=await localFolder(home,'本地数据','miniapp',profile.key);
  const environment=token?gitEnv(token,miniRepo):null;
  const remoteHead=async()=>{
    const raw=await run(git,['ls-remote','--heads',origin,ref],{cwd:folder,env:environment,signal,timeout:30000});
    const [commit,name]=raw.trim().split(/\s+/);
    if(name!==ref||!/^[0-9a-f]{40}$/.test(commit))throw Error('未能核实小程序远端分支 '+branch+'。');
    return commit;
  };
  const check=async(dir,expect)=>{
    if(!isAbsolute(dir)||!existsSync(join(dir,'.git'))||relative(dir,await realpath(dir))!=='')return;
    try{
      const get=(...args)=>local(dir,...args);
      const url=await get('remote','get-url','origin');
      if(![origin,origin.slice(0,-4)].includes(url)||relative(dir,await realpath(await get('rev-parse','--show-toplevel'))))return;
      const [head,tracking,changes,current]=await Promise.all([get('rev-parse','HEAD'),get('rev-parse','refs/remotes/origin/'+branch),
        get('status','--porcelain','--untracked-files=normal'),get('branch','--show-current')]);
      if(!/^[0-9a-f]{40}$/.test(head)||head!==tracking||expect&&head!==expect||current!==branch||
        !await reusableTree({dir,changes,managed:inside(folder,dir),git,signal,run}))return;
      await checkMiniSource(dir,profile);
      return {dir,commit:head,branch,checked:!!expect};
    }catch{signal?.throwIfAborted();}
  };
  progress({step:'核对小程序前端',note:profile.name+' · '+branch});
  const head=token?await remoteHead():null;
  if(!head)throw Error('请在「偏好设置 → GitLab」保存本人的读取令牌，Pico 将自动拉取和核对小程序前端。');
  const short=head.slice(0,16),base=join(folder,short);
  if(!fresh){
    const suffix=new RegExp('^'+short+'-[a-zA-Z0-9]{6}$');
    const others=(await readdir(folder,{withFileTypes:true})).filter(d=>d.isDirectory()&&suffix.test(d.name)).map(d=>join(folder,d.name));
    for(const dir of new Set([...locations,base,...others])){
      const ready=await check(dir,head);
      if(ready&&ready.checked)return {...ready,managed:inside(folder,dir)};
    }
  }
  // Immutable per-revision directories avoid branch switching, reset, stash
  // and any writes to a developer's working tree.
  const tmp=await mkdtemp(join(folder,'.checkout-'));
  const target=existsSync(base)||fresh?base+'-'+tmp.slice(-6):base;
  try{
    progress({step:'拉取小程序前端',note:branch+' · '+head.slice(0,8)});
    await run(git,['clone','--depth=1','--single-branch','--branch',branch,'--no-recurse-submodules','--progress','--no-tags','--',origin,tmp],
      {cwd:folder,env:environment,signal,onProgress:p=>progress({step:'拉取小程序前端',note:p.step+' '+p.percent+'%'})});
    const checked=await check(tmp,head);
    if(!checked||await remoteHead()!==head)throw Error('拉取期间远端版本已变化，或当前工程与环境不一致。请重新核对。');
    signal?.throwIfAborted();
    if(existsSync(target)||!inside(folder,target))throw Error('小程序目录已变化，已保留原文件。');
    await rename(tmp,target);
    return {...checked,dir:target,managed:true};
  }finally{
    if(inside(folder,tmp)&&await realpath(tmp).catch(()=>null)===tmp)await rm(tmp,{recursive:true,force:true}).catch(()=>{});
  }
}

export async function cleanMiniCheckout(source,git,signal){
  if(!source.managed||!isAbsolute(source.dir)||!source.commit)return false;
  try{
    const dir=source.dir;
    if(relative(dir,await realpath(dir)))return false;
    const ask=(...args)=>gitRun(git,args,{cwd:dir,signal,timeout:18000});
    const [commit,changes,url,root]=await Promise.all([ask('rev-parse','HEAD'),ask('status','--porcelain','--untracked-files=normal'),
      ask('remote','get-url','origin'),ask('rev-parse','--show-toplevel')]);
    return !relative(dir,root)&&url===origin&&commit===source.commit&&
      await reusableTree({dir,changes,managed:true,git,signal});
  }catch{signal.throwIfAborted();return false;}
}
