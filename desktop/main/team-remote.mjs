import {join} from 'node:path';
import {readFile,writeFile,mkdir,lstat,unlink,realpath} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {gitRun,gitEnv,validBranch} from './gitlab.mjs';
import {inside} from './config.mjs';
import {notePath,marker,maxNoteSize,mapName,canonical,sha,teamProject,teamServer,teamUrl} from './note-policy.mjs';

const oid=/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const pin='refs/pico/team';
const remote=teamUrl+'.git';
const workBranch=/^knowledge\/\d{8}-[a-f0-9]{12}$/;
export function batchContents(data,expected){
  let at=0;
  return expected.map(id=>{
    const e=data.indexOf(10,at);
    if(e<0)throw Error('读取远端对象失败。');
    const [object,type,len]=data.subarray(at,e).toString('ascii').split(' ');
    const n=Number(len);
    if(object!==id||type!=='blob'||!Number.isSafeInteger(n)||n<0||n>maxNoteSize||e+1+n>=data.length)throw Error('知识库包含无法安全读取的文件。');
    const value=data.subarray(e+1,e+1+n).toString('utf8');
    at=e+2+n;
    if(value.includes('\uFFFD')||value.includes('\0'))throw Error('知识库包含非 UTF-8 文件。');
    return canonical(value);
  });
}
export async function gitlabGet(url,token,fetcher=fetch){
  if(!token)throw Error('请先在设置中保存个人访问令牌。');
  if(typeof url!=='string'||!url.startsWith('/')||url.startsWith('//')||url.includes('..'))throw Error('项目地址无效。');
  const endpoint=teamServer+'/api/v4'+url;
  let response;
  try{response=await fetcher(endpoint,{redirect:'error',headers:{'PRIVATE-TOKEN':token,Accept:'application/json'},signal:AbortSignal.timeout(16000)});}
  catch{throw Error('暂时无法连接 GitLab，请检查网络或公司 VPN。');}
  if(!response.ok)throw Error(({401:'个人令牌无效或已过期，请在设置中替换。',403:'GitLab 拒绝访问，请检查令牌权限和项目成员资格。',404:'当前账户无法访问该项目或分支。',429:'GitLab 访问频繁，请稍后重试。'})[response.status]||'GitLab 暂不可用，HTTP '+response.status+'。');
  return response.json().catch(()=>{throw Error('GitLab 返回格式异常。');});
}
export class TeamRemote{
  constructor({dir,git,token,fetcher=fetch,run=gitRun}){
    Object.assign(this,{dir,git,token,fetcher,run});
    this.project='/projects/'+encodeURIComponent(teamProject);
  }
  async provision(){
    await mkdir(this.dir,{recursive:true});
    if(!(await lstat(this.dir)).isDirectory())throw Error('知识库缓存目录不可用。');
    const head=await lstat(join(this.dir,'HEAD')).catch(()=>null);
    if(!head)await this.cmd(['init','--quiet','--bare','--initial-branch=main','.']);
    const config=await readFile(join(this.dir,'config'),'utf8');
    // Only the local bare repository created by this module can be used. A remote
    // project cannot supply config, attributes, a worktree or hooks to our Git.
    if(!/^\s*\[core\]\s*$/mi.test(config)||/^\s*\[(?!core\])/mi.test(config)||!/bare\s*=\s*true/i.test(config))throw Error('知识库缓存配置异常，已停止同步。');
  }
  cmd(args,opts={}){return this.run(this.git,args,{cwd:this.dir,timeout:45000,...opts});}
  get(path){return gitlabGet(path,this.token,this.fetcher);}
  async pull(prev=''){
    const project=await this.get(this.project);
    if(project.path_with_namespace!==teamProject||project.visibility!=='private')throw Error('只同步指定的私有团队知识库。');
    if(!validBranch(project.default_branch))throw Error('未识别到知识库默认分支，请确认仓库已初始化。');
    this.branch=project.default_branch;
    const head=await this.get(this.project+'/repository/branches/'+encodeURIComponent(this.branch));
    const expected=head?.commit?.id;
    if(!oid.test(expected))throw Error('默认分支引用不可用。');
    await this.provision();
    if(expected===prev&&await this.cmd(['rev-parse','--verify',pin+'^{commit}']).catch(()=>'')===expected)
      return {head:prev,branch:this.branch,unchanged:true};
    await this.cmd(['fetch','--no-tags','--no-recurse-submodules','--no-auto-maintenance',remote,'refs/heads/'+this.branch+':'+pin],{env:gitEnv(this.token,teamProject),timeout:80000});
    const latest=await this.cmd(['rev-parse','--verify',pin+'^{commit}']);
    if(!oid.test(latest)||latest!==expected)throw Error('知识库分支在同步期间发生变化，请重新同步。');
    const tree=await this.cmd(['ls-tree','-rz','--full-tree',latest],{raw:true});
    const names=new Set(),entries=[];
    for(const line of tree.toString('utf8').split('\0').filter(Boolean)){
      const [,mode,sha1,name]=/^(\d+) blob ([a-f0-9]+)\t([^\n]+)$/u.exec(line)||[];
      if(name==='.gitignore')continue;
      if(!oid.test(sha1)||mode!=='100644'||(name!==marker&&!notePath(name,true)))throw Error('团队库含未登记类型、脚本或链接，请维护者检查。');
      const lower=name.toLowerCase().normalize('NFC');
      if(names.has(lower))throw Error('知识库中有 Windows 无法区分的重名笔记。');
      names.add(lower);entries.push([name,sha1]);
    }
    if(entries.length>6000||!names.has(marker))throw Error('请核对仓库内的知识库格式声明。');
    const contents=await this.contents(entries.map(r=>r[1]));
    const notes={};
    for(let i=0;i<entries.length;i++){
      const [name,blob]=entries[i],text=contents[i];
      if(name===marker){
        let format;
        try{format=JSON.parse(text);}catch{}
        if(format?.format!=='pico-team-knowledge'||format.version!==1)throw Error('当前知识库格式与应用不匹配。');
        continue;
      }
      if(name===mapName){
        const map=JSON.parse(text);
        if(!Array.isArray(map.nodes)||map.nodes.some(n=>!['file','group','text'].includes(n.type)||n.type==='file'&&!notePath(n.file)))throw Error('业务地图存在未支持的内容。');
      }
      notes[name]={text,blob,hash:sha(text)};
    }
    return {head:latest,branch:this.branch,notes};
  }
  async contents(ids){
    if(!ids.length)return [];
    if(!ids.every(s=>oid.test(s)))throw Error('提交对象无效。');
    const data=await this.cmd(['cat-file','--batch'],{input:ids.join('\n')+'\n',raw:true});
    return batchContents(data,ids);
  }
  async mergeStatus(branch){
    if(!workBranch.test(branch))throw Error('知识提交分支无效。');
    const path=this.project+'/merge_requests?scope=all&per_page=10&source_branch='+encodeURIComponent(branch);
    const all=await this.get(path);
    const row=Array.isArray(all)&&all.find(r=>r.source_branch===branch&&Number.isSafeInteger(r.iid));
    return row?{state:row.state,url:teamUrl+'/-/merge_requests/'+row.iid,iid:row.iid}:{
      state:'branch',url:teamUrl+'/-/merge_requests/new?merge_request%5Bsource_branch%5D='+encodeURIComponent(branch)+'&merge_request%5Btarget_branch%5D='+encodeURIComponent(this.branch||'main')};
  }
  async publish(head,notes,message){
    if(!oid.test(head)||!validBranch(this.branch)||!notes.length||notes.some(n=>!notePath(n.name)))throw Error('提交内容或分支无效。');
    await this.provision();
    const identity=await this.get('/user');
    if(!Number.isSafeInteger(identity?.id)||!/^[\w.-]{1,255}$/.test(identity.username))throw Error('无法核实 GitLab 提交身份。');
    const username=identity.username;
    const author={GIT_AUTHOR_NAME:username,GIT_COMMITTER_NAME:username,
      GIT_AUTHOR_EMAIL:identity.id+'-'+username+'@users.noreply.git.tgnsz.com',
      GIT_COMMITTER_EMAIL:identity.id+'-'+username+'@users.noreply.git.tgnsz.com'};
    const index=join(this.dir,'local-index-'+randomUUID());
    const branch='knowledge/'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+randomUUID().replaceAll('-','').slice(0,12);
    const env={...gitEnv(),GIT_INDEX_FILE:index,...author};
    try{
      await this.cmd(['read-tree',head],{env});
      const lines=[];
      for(const item of notes){
        const blob=await this.cmd(['hash-object','-w','--stdin'],{input:item.text});
        if(!oid.test(blob))throw Error('无法暂存笔记。');
        lines.push('100644 '+blob+'\t'+item.name+'\0');
      }
      await this.cmd(['update-index','-z','--index-info'],{env,input:lines.join('')});
      const tree=await this.cmd(['write-tree'],{env});
      const changes=await this.cmd(['diff-tree','-r','--no-commit-id','--name-only','-z',head,tree],{raw:true});
      const paths=changes.toString('utf8').split('\0').filter(Boolean);
      if(!oid.test(tree)||paths.length!==notes.length||paths.some(n=>!notes.some(v=>v.name===n)))throw Error('提交清单发生变化，请重新检查。');
      const commit=await this.cmd(['commit-tree',tree,'-p',head],{env,input:message+'\n'});
      if(!oid.test(commit))throw Error('无法创建知识提交。');
      const args=['push','--porcelain','-o','merge_request.create','-o','merge_request.target='+this.branch,
        '-o','merge_request.remove_source_branch',remote,commit+':refs/heads/'+branch];
      const auth=gitEnv(this.token,teamProject);
      try{await this.cmd(args,{env:auth,timeout:95000});}
      catch(e){
        const check=await this.cmd(['ls-remote',remote,'refs/heads/'+branch],{env:auth}).catch(()=>null);
        if(check?.split(/\s/)[0]!==commit){
          if(check===null)throw Error('推送结果未确认。请先在 GitLab 核对 '+branch+' 分支，再重试。');
          throw Error('推送失败，请检查网络、知识库写权限和 write_repository 权限。');
        }
      }
      const mr=await this.mergeStatus(branch).catch(()=>({state:'branch',url:teamUrl+'/-/merge_requests'}));
      return {branch,commit,at:Date.now(),...mr};
    }finally{await unlink(index).catch(()=>{});}
  }
}
