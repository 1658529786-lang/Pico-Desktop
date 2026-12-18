// Some machines have a read_api token and an existing Git-for-Windows
// sign-in. Git may reuse that sign-in, never prompt or expose it to Pico.
import {mkdtempDisposable} from 'node:fs/promises';
import {join} from 'node:path';
import {gitRun,gitEnv} from './gitlab.mjs';
import {runtimePaths} from './config.mjs';
import {teamServer,inspectText} from './note-policy.mjs';
import {localFolder} from './materials.mjs';
import {compatibilityProject} from './compatibility-guides.mjs';

const remote=teamServer+'/'+compatibilityProject+'.git';
const oid=/^[a-f0-9]{40}$/;
export async function submitRecoveryFile(options,{file,branch,head,content,title},{execute=gitRun}={}){
  const match=/^guides\/(verified|isolated)\/[A-Z_]{2,30}\/([a-f0-9]{64})\.md$/.exec(file);
  if(!match||!oid.test(head)||branch!=='knowledge/pico-'+(match[1]==='isolated'?'lab-':'')+match[2].slice(0,24)||
    !options.rt||inspectText(file,content,Object.values(options.config?.values||{})).length||
    !/^补充 [A-Z_]+ 的(?:隔离排障验证记录|已复验兼容性方案)$/.test(title))throw Error('BAD_RECOVERY_NOTE');
  const git=runtimePaths(options.rt).git;
  if(!git)throw Error('RECOVERY_GIT');
  const folder=await localFolder(options.home,'本地数据','兼容性','提交');
  const work=await mkdtempDisposable(join(folder,'note-'));
  const env={...gitEnv(),GIT_AUTHOR_NAME:'Pico',GIT_COMMITTER_NAME:'Pico',
    GIT_AUTHOR_EMAIL:'pico@users.noreply.git.tgnsz.com',GIT_COMMITTER_EMAIL:'pico@users.noreply.git.tgnsz.com'};
  const signal=AbortSignal.any([...(options.signal?[options.signal]:[]),AbortSignal.timeout(45000)]);
  const run=(args,params={})=>{
    options.checkpoint?.();signal.throwIfAborted();
    return execute(git,args,{cwd:work.path,env,signal,timeout:30000,...params});
  };
  const auth=['-c','credential.helper=manager','-c','credential.interactive=never'];
  try{
    await run(['init','--quiet','--bare','--initial-branch=main','.']);
    await run([...auth,'fetch','--no-tags','--no-recurse-submodules','--no-auto-maintenance','--depth=1',remote,'refs/heads/main']);
    if(await run(['rev-parse','--verify','FETCH_HEAD^{commit}'])!==head)throw Error('RECOVERY_NOTE_CONFLICT');
    if(await run(['ls-tree',head,'--',file]))throw Error('RECOVERY_NOTE_CONFLICT');
    await run(['read-tree',head]);
    const blob=await run(['hash-object','-w','--stdin'],{input:content});
    if(!oid.test(blob))throw Error('BAD_RECOVERY_NOTE');
    await run(['update-index','-z','--index-info'],{input:'100644 '+blob+'\t'+file+'\0'});
    const tree=await run(['write-tree']);
    if(!oid.test(tree)||await run(['diff-tree','-r','--no-commit-id','--name-only',head,tree])!==file)
      throw Error('RECOVERY_NOTE_CONFLICT');
    const commit=await run(['commit-tree',tree,'-p',head],{input:title+'\n'});
    if(!oid.test(commit))throw Error('BAD_RECOVERY_NOTE');
    await run([...auth,'push','--porcelain','-o','merge_request.create','-o','merge_request.target=main',
      '-o','merge_request.remove_source_branch',remote,commit+':refs/heads/'+branch]);
  }finally{await work.remove();}
}
