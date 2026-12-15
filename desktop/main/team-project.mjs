import {createPublicKey,verify} from 'node:crypto';
import {join,dirname,relative} from 'node:path';
import {lstat,mkdir,realpath,mkdtempDisposable,writeFile,readFile} from 'node:fs/promises';
import {hash,readJson,provision} from './config.mjs';
import {TeamRemote} from './team-remote.mjs';
import {teamProject,teamUrl} from './note-policy.mjs';
import {gitEnv} from './gitlab.mjs';
import {safeEntry,addLocations} from './file-pack.mjs';

export const projectBranch='pico-project';
export const receipt='.pico-team.json';
export const projectMessage=data=>Buffer.from('PICO-TEAM-PROJECT-V1\n'+teamProject+'\n'+projectBranch+'\n'+data);
export const projectEntry=path=>safeEntry(path)&&/^(?:\.gitignore|(?:agent|qa-service|regression-mcp)\.mjs|Pico\.(?:cmd|ps1)|[^/]+\.md|(?:cases|config|docs|knowledge|locators|skills|test-data|work)\/.+\.(?:md|json|mjs|ps1|py))$/.test(path)&&
  !/(?:^|\/)(?:\.|tmp\/|node_modules\/|outputs?\/|external\/)/i.test(path.replace(/^\.gitignore$/,'ignore'));
const invalid=()=>{throw Error('团队测试项目校验失败。已保留本地用例和脚本。');};
const oid=id=>typeof id==='string'&&/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(id);
function signedIndex(record,publicKey){
  let signature,payload,meta;
  try{
    ({signature,payload}=JSON.parse(record));
    if(typeof payload!=='string'||!/^[-\w]{86}$/.test(signature))invalid();
    const key=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
    const bytes=Buffer.from(signature,'base64url');
    if(key.asymmetricKeyType!=='ed25519'||bytes.toString('base64url')!==signature||!verify(null,projectMessage(payload),key,bytes))invalid();
    meta=JSON.parse(payload);
  }catch{invalid();}
  if(!meta||meta.format!==1||!Number.isSafeInteger(meta.revision)||meta.revision<1||
     !meta.files||!meta.files['agent.mjs']||!meta.files['work/chat-prd.mjs']||!meta.files['AGENTS.md']||
     !Object.keys(meta.files).some(s=>s.startsWith('cases/'))||Object.keys(meta.files).length>=6000)invalid();
  const names=new Set();
  for(const [path,expected] of Object.entries(meta.files)){
    const lower=path.toLowerCase().normalize('NFC');
    if(!projectEntry(path)||names.has(lower)||typeof expected!=='string'||!/^[0-9a-f]{64}$/.test(expected))invalid();
    names.add(lower);
  }
  addLocations(Object.keys(meta.files).map(path=>({path})));
  return meta;
}
export function verifyProject(entries,publicKey){
  const meta=signedIndex(entries.get(receipt)?.toString('utf8'),publicKey);
  if(entries.size!==Object.keys(meta.files).length+1)invalid();
  for(const [path,expected] of Object.entries(meta.files)){
    const data=entries.get(path);
    if(!Buffer.isBuffer(data)||data.length>2_000_000||hash(data)!==expected)invalid();
  }
  return meta;
}
// A matching Git head alone doesn't prove that the user accepted all files.
// Audit against the signed target, not the per-file local merge base.
async function audit(root,meta,head,bases){
  let reconcile=false;
  const paths=Object.keys(meta.files).sort(),changed=[],missing=[];
  const base=await realpath(root);
  if(relative(root,base)!=='')throw Error('请核对内置工程的实际目录。');
  for(let i=0;i<paths.length;i+=12)await Promise.all(paths.slice(i,i+12).map(async name=>{
    const file=join(root,name);
    try{
      const info=await lstat(file);
      if(!info.isFile()||info.size>2_000_000||relative(base,await realpath(file))!==relative(root,file)){
        changed.push(name);return;
      }
      const actual=hash(await readFile(file)),expected=meta.files[name];
      if(actual!==expected)changed.push(name);
      // When a conflict is resolved by restoring either clean version, refresh
      // the merge base too. Otherwise the old version stays pinned indefinitely.
      if(bases&&bases[name]!==expected&&(actual===expected||actual===bases[name]))reconcile=true;
    }catch(e){if(e.code!=='ENOENT')throw e;missing.push(name);}
  }));
  const total=paths.filter(n=>n.startsWith('cases/')&&n.endsWith('.json')).length;
  return {enabled:true,revision:meta.revision,commit:head,total,files:paths.length,
    fingerprint:hash(JSON.stringify(paths.map(n=>[n,meta.files[n]]))),
    verified:!changed.length&&!missing.length,changed:changed.sort(),missing:missing.sort(),reconcile};
}
// Fetch only the dedicated, signed project branch. It never participates in notes or MR publishing.
export class ProjectRemote extends TeamRemote{
  async snapshot(previous=''){
    const info=await this.get(this.project);
    if(info.path_with_namespace!==teamProject||info.visibility!=='private')throw Error('仅从指定的私有 GitLab 项目读取团队用例。');
    const head=await this.get(this.project+'/repository/branches/'+projectBranch);
    const pin=head?.commit?.id;
    if(!oid(pin))invalid();
    if(pin===previous)return {head:pin,unchanged:true};
    await this.provision();
    const ref='refs/pico/project';
    await this.cmd(['fetch','--force','--no-tags','--no-recurse-submodules','--no-auto-maintenance',teamUrl+'.git','refs/heads/'+projectBranch+':'+ref],
      {env:gitEnv(this.token,teamProject),timeout:80000});
    if(await this.cmd(['rev-parse','--verify',ref+'^{commit}'])!==pin)invalid();
    const raw=await this.cmd(['ls-tree','-rz','--full-tree',pin],{raw:true});
    const ids=[];
    for(const line of raw.toString('utf8').split('\0').filter(Boolean)){
      const match=/^100644 blob ([a-f0-9]+)\t(.+)$/u.exec(line);
      if(!match||!oid(match[1])||match[2]!==receipt&&!projectEntry(match[2])||ids.length>=6000)invalid();
      ids.push([match[2],match[1]]);
    }
    const body=await this.cmd(['cat-file','--batch'],{raw:true,input:ids.map(v=>v[1]+'\n').join('')});
    const entries=new Map();let at=0;
    for(const [file,id] of ids){
      const e=body.indexOf(10,at),[actual,type,length]=body.subarray(at,e).toString('ascii').split(' '),n=Number(length);
      if(e<at||actual!==id||type!=='blob'||!Number.isSafeInteger(n)||n<0||n>2_000_000||e+n+1>=body.length||
         entries.has(file)||body[e+n+1]!==10)invalid();
      entries.set(file,body.subarray(e+1,e+1+n));at=e+n+2;
    }
    if(at!==body.length)invalid();
    return {head:pin,entries};
  }
}
export async function syncProject({home,config,git,publicKey,version,remote,force=false,guard=()=>true}){
  if(config.mode!=='bundled'||!config.enabled.includes('gitlab')||!config.values.GITLAB_PAT)return {enabled:false};
  const root=config.workspace,source=remote||new ProjectRemote({dir:join(home,'team-project.git'),git,token:config.values.GITLAB_PAT});
  const prev=await readJson(join(root,'.pico-manifest.json'),{});
  let cached;
  if(!force&&prev.team?.receipt&&oid(prev.team.commit)){
    try{cached=signedIndex(prev.team.receipt,publicKey);}catch{/* Re-fetch the signed tree. */}
  }
  const previous=cached&&cached.revision===prev.team.revision?prev.team.commit:'';
  let {head,entries,unchanged}=await source.snapshot(previous);
  if(unchanged){
    if(!previous||head!==previous)invalid();
    const result=await audit(root,cached,head,prev.files||{});
    if(!result.missing.length&&!result.reconcile)return result;
    // Missing managed files or a restored local copy need a fresh, verified tree.
    ({head,entries,unchanged}=await source.snapshot(''));
  }
  if(unchanged||!oid(head)||!entries)invalid();
  const meta=verifyProject(entries,publicKey);
  if((prev.team?.revision||0)>meta.revision||
     (prev.team?.revision===meta.revision&&prev.team?.commit!==head))throw Error('团队项目修订号未递增，已保留本地版本。');
  const total=Object.keys(meta.files).filter(n=>n.startsWith('cases/')&&n.endsWith('.json')).length;
  const temp=await mkdtempDisposable(join(home,'project-pull-'));
  try{
    if(relative(await realpath(home),dirname(await realpath(temp.path)))!==''||!(await lstat(temp.path)).isDirectory())invalid();
    for(const [path] of Object.entries(meta.files)){
      const file=join(temp.path,path);
      await mkdir(dirname(file),{recursive:true});
      await writeFile(file,entries.get(path),{flag:'wx'});
    }
    await writeFile(join(temp.path,'manifest.json'),JSON.stringify({version,files:meta.files,team:{commit:head,revision:meta.revision,total,receipt:entries.get(receipt).toString('utf8')}}),{flag:'wx'});
    if(!await guard())throw Error('工作区正忙，将在空闲时继续同步团队用例。');
    await provision(temp.path,root);
    return {...await audit(root,meta,head),applied:true};
  }finally{await temp.remove();}
}

// A queued packet already contains exact rule digests. Changing its Skill
// before claim breaks that dispatch just as surely as changing it while running.
export function projectInUse(data,reader){
  if(data.projectError||reader?.issues?.length||data.service?.some(t=>t.queued>0))return true;
  if(data.tasks.some(t=>['running','starting','queued','waiting'].includes(t.status))||data.devices.some(d=>d.busy))return true;
  for(const item of reader?.tasks?.values()||[]){
    if(item.issue||item.dispatches?.some(d=>['queued','waiting_resource','running'].includes(d.state)))return true;
  }
  return false;
}
export function workflowNotice(config,status={},notes){
  if(config.mode!=='bundled')return null;
  const rev=status.revision?'本地修订 '+status.revision:'本地项目';
  const reason=!status.enabled?'未连接团队工程，按本地项目执行。':
    status.deferred?'有任务、派单或设备正在使用，空闲后自动重试。':
    status.error?'暂时无法核对团队版本，将保留本地文件。':
    status.conflicts?'有 '+status.conflicts+' 个文件与团队版不同，请核对本地修改。':
    !status.verified?'工程尚未完成校验。':'';
  const knowledge=notes?.enabled?notes.error?'知识库未完成刷新。':notes.conflicts?'知识库有待处理的本地修改。':!notes.head?'知识库尚未同步。':'':'';
  const detail=[reason,knowledge].filter(Boolean).join(' ');
  return {verified:!detail,revision:status.revision||0,detail,
    text:detail?rev+' · '+detail:'团队工程 · 修订 '+status.revision+' · 已核对 '+status.files+' 个文件'};
}
