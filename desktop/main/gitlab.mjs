import {spawn} from 'node:child_process';
import {mkdir, readdir, lstat, readFile, realpath, rename} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join, dirname, resolve, relative} from 'node:path';
import {inside} from './config.mjs';
import {isId} from '../shared/schema.mjs';
import {teamProject,teamUrl} from './note-policy.mjs';

export const origin = 'https://git.tgnsz.com';
export const groups = {healthhospital:'后端', 'hospital-web':'前端'};
export const knownProjects = [
  'hospital-web/hospital-uni','hospital-web/hospital-mini','hospital-web/hospital-bff','hospital-web/hospital-admin-new','hospital-web/tongxin-drug',
  'hospital-web/tongxin-manage','healthhospital/hospital-tongxing-all','healthhospital/hospital-interface-web',
  'healthhospital/hospital-admin-api-web','healthhospital/health-marketing',
];
export function checkPath(full) {
  const parts=String(full).split('/');
  if(parts.length<2 || parts.length>12 || !Object.hasOwn(groups,parts[0]) ||
      !parts.every(isId) || full.endsWith('.git')) throw new Error('只能访问指定前后端组的仓库。');
  return full;
}
export const remoteUrl = name => origin+'/'+checkPath(name)+'.git';
// Compare identities only. A local SSH remote never receives the GitLab PAT.
// Fetches always use the canonical HTTPS URL, never a string from .git/config.
export function sameProject(remote,full){
  const canonical=remoteUrl(full).slice(0,-4),host=new URL(origin).hostname;
  if(typeof remote!=='string'||remote!==remote.trim())return false;
  const name=remote.replace(/\.git$/,'');
  return name===canonical||name==='git@'+host+':'+full||
    name==='ssh://git@'+host+'/'+full||name==='ssh://git@'+host+':22/'+full;
}
export function reposRoot(config) {
  return (config.enabled.includes('source') && config.values.QA_EXTERNAL_DIR) || join(config.workspace,'work','external');
}
export function repoPath(root, full) {
  checkPath(full);
  return ['healthhospital/hospital-tongxing-all','hospital-web/tongxin-manage'].includes(full)
    ? join(root,full.split('/')[1]) : join(root,'gitlab-audit',full);
}
function httpError(status) {
  return ({401:'GitLab 令牌无效或已过期，请在设置中更新。',403:'令牌缺少 read_api 权限，或当前用户无权访问此组。',
    404:'此账号看不到该 GitLab 组。',429:'GitLab 请求过多，请稍后重试。'})[status] || 'GitLab 返回 HTTP '+status+'。';
}
async function pages(path, token, fetcher) {
  if(!token) throw new Error('请先在设置中保存 GitLab 个人令牌。');
  const seen=new Set(), rows=[];
  let page=1;
  for (;;) {
    if(seen.has(page)||page>200) throw new Error('GitLab 分页异常，请稍后重试。');
    seen.add(page);
    const response=await fetcher(origin+'/api/v4/'+path+'&per_page=100&page='+page,{
      headers:{'PRIVATE-TOKEN':token, Accept:'application/json'},redirect:'error', signal:AbortSignal.timeout(25000),
    }).catch(()=>{throw new Error('无法连接 git.tgnsz.com，请检查内网、VPN 或证书。');});
    if(!response.ok) throw new Error(httpError(response.status));
    const data=await response.json().catch(()=>null);
    if(!Array.isArray(data)) throw new Error('GitLab 未返回项目数据，请检查登录和网络。');
    rows.push(...data);
    const next=response.headers.get('x-next-page');
    if(next==='' || (next===null && data.length<100)) return rows;
    page=next===null?page+1:Number(next);
    if(!Number.isSafeInteger(page)||page<1) throw new Error('GitLab 分页格式无效。');
  }
}
export async function projects(token,fetcher=fetch) {
  const list=new Map(), errors=[];
  await Promise.all(Object.keys(groups).map(async group=>{
    try {
      const rows=await pages('groups/'+group+'/projects?include_subgroups=true&with_shared=false&simple=true&order_by=path&sort=asc',token,fetcher);
      for(const row of rows) {
        const full=row.path_with_namespace;
        if(!full?.startsWith(group+'/')) continue;
        try {checkPath(full);} catch {continue;}
        list.set(full,{full,group,branch:row.default_branch || '',archived:!!row.archived});
      }
    } catch(e) { errors.push(groups[group]+' · '+e.message); }
  }));
  return {items:[...list.values()].sort((a,b)=>a.full.localeCompare(b.full)),errors};
}
export function validBranch(s) {
  return typeof s==='string'&&/^[a-zA-Z0-9_][\w./-]{0,198}$/.test(s) &&
    !s.includes('..')&&!s.includes('//')&&!s.includes('/.')&&!s.endsWith('/')&&!s.endsWith('.')&&!/\.lock(?:\/|$)/i.test(s);
}
export async function branches(full,token,fetcher=fetch) {
  return (await pages('projects/'+encodeURIComponent(checkPath(full))+'/repository/branches?order_by=name',token,fetcher))
    .filter(r=>validBranch(r.name)).map(r=>({name:r.name,commit:r.commit?.id,default:!!r.default}));
}

// Read immutable commit ids and release evidence without touching any clone.
// A failed or partial API response never means that a commit is absent.
export function deploymentApi({token,signal,fetcher=fetch,timeout=6500}){
  const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
  const cache=new Map();
  async function get(full,path){
    if(!token)throw Error('GITLAB_PERMISSION');
    const url=origin+'/api/v4/projects/'+encodeURIComponent(checkPath(full))+'/'+path;
    if(!cache.has(url))cache.set(url,(async()=>{
      const timer=AbortSignal.timeout(timeout);
      const response=await fetcher(url,{method:'GET',headers:{'PRIVATE-TOKEN':token,Accept:'application/json'},
        redirect:'error',signal:signal?AbortSignal.any([timer,signal]):timer});
      if([401,403].includes(response.status))throw Error('GITLAB_PERMISSION');
      if(response.status===404&&path.startsWith('repository/branches/'))throw Error('GITLAB_REF_MISSING');
      if(!response.ok)throw Error('GITLAB_UNAVAILABLE');
      return response.json();
    })());
    return cache.get(url);
  }
  return {
    async head(full,branch){
      if(!validBranch(branch))throw Error('GITLAB_BRANCH');
      const row=await get(full,'repository/branches/'+encodeURIComponent(branch));
      if(row?.name!==branch||!sha(row.commit?.id))throw Error('GITLAB_BRANCH');
      return row.commit.id;
    },
    async includes(full,head,commit){
      if(!sha(head)||!sha(commit))throw Error('GITLAB_COMMIT');
      if(head===commit)return true;
      const row=await get(full,'repository/merge_base?refs[]='+head+'&refs[]='+commit);
      if(!sha(row?.id))throw Error('GITLAB_COMMIT');
      return row.id===commit;
    },
    async release(full,names,now=Date.now()){
      if(!names?.length)return null;
      const rows=await get(full,'deployments?status=success&order_by=finished_at&sort=desc&per_page=50');
      if(!Array.isArray(rows))throw Error('GITLAB_RELEASE');
      const hits=rows.filter(d=>names.includes(d.environment?.name));
      if(!hits.length)return null;
      if(hits.some(d=>d.status!=='success'||!sha(d.sha)||!(Date.parse(d.finished_at)<=now)))throw Error('GITLAB_RELEASE');
      hits.sort((a,b)=>Date.parse(b.finished_at)-Date.parse(a.finished_at));
      const [d]=hits;
      if(hits.some(r=>r.environment.name!==d.environment.name||
        Date.parse(r.finished_at)===Date.parse(d.finished_at)&&r.sha!==d.sha))return {conflict:true};
      return {revision:d.sha,deployedAt:d.finished_at};
    }
  };
}
export function gitEnv(token, full) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:SystemRoot|SystemDrive|ComSpec|TMP|TEMP|Path|PATHEXT|WINDIR|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMFILES|PROGRAMFILES\(X86\))$/i.test(k)));
  Object.assign(env,{GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
    GIT_ALLOW_PROTOCOL:'https',GIT_LFS_SKIP_SMUDGE:'1',GCM_INTERACTIVE:'never',LC_ALL:'C'});
  if(token) {
    // Never put authentication in arguments, .git/config, logs, launch prompts, or an agent's environment.
    env.GIT_CONFIG_COUNT='1';
    env.GIT_CONFIG_KEY_0='http.'+(full===teamProject?teamUrl+'.git':remoteUrl(full))+'.extraHeader';
    env.GIT_CONFIG_VALUE_0='Authorization: Basic '+Buffer.from('oauth2:'+token).toString('base64');
  }
  return env;
}
function describeGit(text) {
  if (/401|403|authentication failed|access denied|not found|permission denied/i.test(text)) return '访问被拒绝，请核对项目成员资格与令牌的 read_repository 权限。';
  if (/ssl|certificate/i.test(text)) return 'GitLab 证书校验失败，请检查企业证书。';
  if (/timed out|resolve host|connect|unable to access/i.test(text)) return 'GitLab 网络不可用，请核对内网连接。';
  if (/filename too long/i.test(text)) return '本地路径过长，请选择更短的外部仓库目录。';
  return 'Git 操作未完成，请检查目录是否被占用、磁盘空间和分支名称。';
}
export function gitRun(bin, args, {env=gitEnv(),cwd,onProgress,signal,input,raw=false,timeout=20*60*1000}={}) {
  if(!bin) return Promise.reject(new Error('未找到 Git，请修复安装。'));
  return new Promise((accept,reject)=>{
    const child=spawn(bin,['-c','core.longpaths=true','-c','protocol.file.allow=never','-c','http.followRedirects=false',
      '-c','credential.helper=','-c','http.sslVerify=true','-c','core.hooksPath='+ (process.platform==='win32'?'NUL':'/dev/null'),
      '-c','http.sslBackend=schannel','-c','core.fsmonitor=false','-c','core.autocrlf=false',...args],{cwd,env,signal,windowsHide:true,stdio:['pipe','pipe','pipe'],timeout});
    let bytes=0,err='',overflow=false;
    const chunks=[];
    child.stdin.on('error',()=>{});child.stdin.end(input);
    child.stdout.on('data',s=>{bytes+=s.length;if(bytes>64*1024*1024){overflow=true;child.kill();}else chunks.push(s);});
    child.stderr.on('data',chunk=>{
      err=(err+chunk.toString()).slice(-4000);
      const last=[...err.matchAll(/(receiving objects|resolving deltas|updating files|counting objects|compressing objects):\s*(\d+)%/ig)].at(-1);
      if(last) onProgress?.({step:({'receiving objects':'接收对象','resolving deltas':'解析增量','updating files':'检出文件','counting objects':'清点对象','compressing objects':'压缩对象'})[last[1].toLowerCase()],percent:Number(last[2])});
    });
    child.once('error',e=>reject(new Error(e.name==='AbortError'?'用户已取消本次同步。':'无法启动 Git。')));
    child.once('close',code=>{
      if(overflow)return reject(new Error('单次读取量过大。'));
      if(code!==0)return reject(new Error(describeGit(err)));
      const out=Buffer.concat(chunks);
      accept(raw?out:out.toString('utf8').trim());
    });
  });
}
export async function inspectRepo(root, full, git, selected) {
  const dir=repoPath(root,full);
  const base={full,dir,group:full.split('/')[0],exists:false};
  if(!existsSync(join(dir,'.git'))) return base;
  const run=(...args)=>gitRun(git,args,{cwd:dir});
  try {
    const [url,commit,branch,dirty]=await Promise.all([run('remote','get-url','origin'),run('rev-parse','HEAD'),run('branch','--show-current'),run('status','--porcelain','--untracked-files=no')]);
    const verified=sameProject(url,full);
    const ref=validBranch(selected)?selected:branch;
    const remoteCommit=validBranch(ref)?await run('rev-parse','--verify','refs/remotes/origin/'+ref+'^{commit}').catch(()=>''):'';
    return {...base,exists:true,verified,branch,commit,ref,remoteCommit,dirty:!!dirty};
  } catch {return {...base,exists:true,verified:false};}
}
export async function localProjects(root,git,names=[]) {
  const all=new Set([...knownProjects,...names.map(checkPath)]);
  async function walk(folder,depth) {
    if(depth>8) return;
    for(const entry of await readdir(join(root,'gitlab-audit',folder),{withFileTypes:true}).catch(()=>[])) {
      if(!entry.isDirectory()||!isId(entry.name)) continue;
      const full=folder+'/'+entry.name;
      if(existsSync(join(root,'gitlab-audit',full,'.git'))) all.add(full);
      else await walk(full,depth+1);
    }
  }
  for(const group of Object.keys(groups)) await walk(group,0);
  const rows=[];
  for(const full of all) {
    const dir=repoPath(root,full);
    if(existsSync(join(dir,'.git'))) rows.push({full,dir,exists:true,group:full.split('/')[0]});
  }
  return rows;
}
// A remote-tracking ref can outlive a deleted or force-updated branch.
// Check the selected head before updating a worktree or briefing Claude.
export async function verifyHead({row,git,token,run=gitRun}){
  if(!row.verified||!validBranch(row.ref)||!row.remoteCommit)throw Error('请先同步目标分支并核对仓库来源。');
  if(!token)return {...row,checked:false};
  const ref='refs/heads/'+row.ref;
  const out=await run(git,['ls-remote','--heads',remoteUrl(row.full),ref],
    {cwd:row.dir,env:gitEnv(token,row.full),timeout:24000});
  const sha=out.split(/\r?\n/).map(v=>v.split(/\s+/)).find(parts=>parts[1]===ref)?.[0];
  if(!sha)throw Error(row.full+' 的远端已没有 '+row.ref+'，请重新选择分支。');
  if(sha!==row.remoteCommit)throw Error(row.full+' 的 '+row.ref+' 已更新，请先同步最新提交。');
  return {...row,checked:true};
}
export async function syncRepo({config,git,full,branch='',onProgress,run=gitRun}) {
  checkPath(full);
  if(branch&&!validBranch(branch)) throw new Error('请指定有效的远端分支名称。');
  const token=config.enabled.includes('gitlab') && config.values.GITLAB_PAT;
  if(!token) throw new Error('请先在设置中启用 GitLab 并保存令牌。');
  const root=reposRoot(config), dir=repoPath(root,full);
  await mkdir(dirname(dir),{recursive:true});
  const parent=await realpath(root);
  if(!inside(parent,await realpath(dirname(dir)))) throw new Error('目标路径跳出了仓库根目录。');
  const exists=await lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e;});
  const env=gitEnv(token,full), url=remoteUrl(full);
  const local=(...args)=>run(git,args,{cwd:dir});
  let note='';
  if(exists) {
    if(!exists.isDirectory() || !existsSync(join(dir,'.git')) || !inside(parent,await realpath(dir))) throw new Error('目标目录已被占用，请检查原有文件。');
    const current=await local('remote','get-url','origin');
    if(!sameProject(current,full)) throw new Error('本地 origin 与指定组不一致，未传递令牌。');
    const actual=await local('rev-parse','--show-toplevel');
    if(relative(await realpath(dir),await realpath(actual))!=='') throw new Error('目录与仓库根目录不一致。');
    onProgress?.({step:'更新远程引用'});
    // Explicit URL and refspec avoid executing a configured remote helper or pulling another host.
    await run(git,['fetch','--no-recurse-submodules','--progress','--no-tags',url,'+refs/heads/*:refs/remotes/origin/*'],{env,cwd:dir,onProgress});
    const currentBranch=await local('branch','--show-current');
    const ref=branch||currentBranch;
    if(!validBranch(ref))throw Error('请选择要同步的远端分支。');
    const remoteCommit=await local('rev-parse','--verify','refs/remotes/origin/'+ref+'^{commit}').catch(()=>'');
    await verifyHead({row:{verified:true,full,dir,ref,remoteCommit},token,git,run});
    note='已核对远端 '+ref+' @ '+remoteCommit.slice(0,8)+'，保留本地分支和工作区。';
  } else {
    const stage=dir+'.qa-clone-'+randomUUID().slice(0,8);
    onProgress?.({step:'连接 GitLab'});
    await run(git,['clone','--no-recurse-submodules','--progress','--no-tags',...(branch?['--branch',branch]:[]),'--',url,stage],
      {cwd:dirname(dir),env,onProgress});
    if(existsSync(dir)) throw new Error('同步期间目录已被占用，未覆盖本地文件。');
    await rename(stage,dir);
    note='已克隆到本地。';
  }
  const row=await inspectRepo(root,full,git,branch);
  if(!row.verified||!row.remoteCommit) throw new Error('目录已保留，尚未核对到目标远端提交，请检查分支。');
  return {...row,note,updatedAt:Date.now()};
}
export function ccBrief(rows,{subject,environment,question,taskId}) {
  if(!rows.length || rows.some(r=>!r.verified||!validBranch(r.ref)||!/^[a-f0-9]{40,64}$/.test(r.remoteCommit))) throw new Error('请先核对所选仓库的远端提交。');
  return ['请在授权范围内做只读白盒核对，按指定远端提交检查，保留本地未提交改动。',
    rows.every(r=>r.checked)?'生成交接内容时已核对 GitLab 分支最新提交。':'本次使用本机缓存的远端引用，执行前须获取最新远端分支并记录比对提交。',
    '目标主体 '+(subject||'待确认')+'，环境 '+(environment||'待确认')+(taskId?'，原任务 '+taskId:'')+'。',
    ...rows.map(r=>[remoteUrl(r.full),r.dir,'origin/'+r.ref+' @ '+r.remoteCommit,
      r.dirty||r.commit!==r.remoteCommit?'本地工作树有差异，请按提交读取文件。':''].filter(Boolean).join('\n')),
    '核对问题与脱敏证据',String(question||'请先向主测试协调人确认本次核对范围。').trim(),
    '请记录前后端调用链、文件和行号、业务断言与待确认项，区分逻辑缺陷、功能缺失、配置与数据问题。源码提交不能代替部署或页面证据。'].join('\n\n');
}
