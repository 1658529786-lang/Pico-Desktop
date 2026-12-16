import {join,relative,dirname,basename} from 'node:path';
import {existsSync,mkdirSync,copyFileSync,readdirSync,lstatSync,readFileSync,mkdtempDisposableSync,realpathSync} from 'node:fs';
import {cache,image,from,vendorPath,verify,run,hash} from './paths.mjs';
// Official npm release plus the matching upstream Apache license and NOTICE.
const archive='codex-0.177.4-win32-x64.tgz';
const inputs={
  [archive]:'1974a4c0f4d21b92f01a957c4f98b638abf82c98232c66830743048e4dcbffb1',
  'codex-0.177.4-LICENSE.txt':'d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc',
  'codex-0.177.4-NOTICE.txt':'9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915'
};
export function prepareCodex(){
  const paths=Object.entries(inputs).map(([f,h])=>verify(from(join(cache,f),vendorPath(f)),h));
  const target=join(image,'codex'),exe=join(process.env.SystemRoot,'System32/tar.exe');
  const files=run(exe,['-tf',paths[0]]).trim().split(/\r?\n/);
  if(files.length!==47||files.some(f=>!/^package\/[a-z0-9/_.-]+$/i.test(f)||f.includes('..')))throw Error('Codex 归档异常');
  if(existsSync(target)&&(lstatSync(target).isSymbolicLink()||readdirSync(target,{recursive:true,withFileTypes:true}).some(e=>e.isSymbolicLink())))
    throw Error('Codex 组件目录不能使用链接');
  mkdirSync(target,{recursive:true});
  // A live test can hold codex.exe and its host open. Compare to a fresh
  // extraction of the pinned archive instead of unlinking the active CLI.
  const base=realpathSync.native(cache),temp=mkdtempDisposableSync(join(base,'codex-stage-'));
  const stage=realpathSync.native(temp.path);
  if(dirname(stage)!==base||stage!==temp.path||!/^codex-stage-[a-z0-9_-]{6}$/i.test(basename(stage)))throw Error('Codex 临时目录异常');
  try{
    run(exe,['-xf',paths[0],'-C',stage]);
    const install=(src,file)=>{
      const dst=join(target,file),source=lstatSync(src);
      if(!source.isFile()||source.nlink!==1)throw Error('Codex 构建输入异常');
      if(existsSync(dst)){
        const info=lstatSync(dst);
        if(!info.isFile()||info.nlink!==1)throw Error('Codex 组件路径异常');
        if(info.size===source.size&&hash(dst)===hash(src))return;
      }
      mkdirSync(dirname(dst),{recursive:true});
      copyFileSync(src,dst);
    };
    for(const file of files)install(join(stage,file),file);
    install(paths[1],'LICENSE.txt');install(paths[2],'NOTICE.txt');
  }finally{
    if(realpathSync.native(temp.path)!==stage||lstatSync(stage).isSymbolicLink())throw Error('Codex 临时目录已更改');
    temp.remove();
  }
  files.push('LICENSE.txt','NOTICE.txt');
  const actual=readdirSync(target,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>relative(target,join(e.parentPath,e.name)).replaceAll('\\','/'));
  if(files.length!==actual.length||actual.some(f=>!files.includes(f)))throw Error('Codex 目录中存在未登记文件');
  if(JSON.parse(readFileSync(join(target,'package/package.json'))).version!=='0.177.4-win32-x64')throw Error('Codex 组件版本不符');
  const bin=join(target,'package/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
  if(!run(bin,['--version']).includes('0.177.4'))throw Error('Codex 未能启动');
  return files.map(f=>'codex/'+f);
}
