// Public, pinned analysis dependencies. Keep them isolated from Appium and
// any locally checked-out source. Never package a business working copy.
import {join} from 'node:path';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {rt,cache,desktop,hash,copy,bulk,run} from './paths.mjs';

export function prepareFrontend(){
  const src=join(desktop,'runtime/frontend');
  const lock=join(src,'package-lock.json'),digest=hash(lock);
  const dest=join(rt,'frontend'),deps=join(cache,'frontend-'+digest.slice(0,12));
  const {packages}=JSON.parse(readFileSync(lock));
  for(const [path,meta] of Object.entries(packages)){
    if(!path)continue;
    if(!path.startsWith('node_modules/')||path.includes('..')||path.includes('\\')||
      !/^https:\/\/registry\.npmjs\.org\//.test(meta.resolved)||!/^sha512-/.test(meta.integrity))
      throw Error('前端依赖来源或锁文件完整性异常 · '+path);
  }
  const node=join(rt,'node/node.exe');
  const npm=join(cache,'node-v24.24.0-win-x64/node_modules/npm/bin/npm-cli.js');
  const stamp=join(dest,'.lock-sha256');
  if(existsSync(stamp)&&readFileSync(stamp,'utf8')!==digest)throw Error('前端锁文件已变化，请使用干净的构建缓存准备运行环境。');
  if(!existsSync(stamp)){
    for(const name of ['package.json','package-lock.json'])copy(join(src,name),join(deps,name));
    run(node,[npm,'ci','--ignore-scripts','--omit=dev','--no-audit','--no-fund','--legacy-peer-deps','--registry=https://registry.npmjs.org'],
      {cwd:deps,stdio:'inherit'});
    bulk(join(deps,'node_modules'),join(dest,'node_modules'),['.bin','.cache']);
    copy(join(src,'package.json'),join(dest,'package.json'));
    writeFileSync(stamp,digest);
  }
  const expected=JSON.parse(readFileSync(join(src,'package.json'))).dependencies;
  const smoke="for(const [name,v] of Object.entries(require('./package.json').dependencies)){if(require('./node_modules/'+name+'/package.json').version!==v)throw Error(name);require(name)};require('vue/compiler-sfc').parse('<template>ok</template>')";
  run(node,['-e',smoke],{cwd:dest,stdio:'inherit'});
  for(const name of Object.keys(expected))if(!existsSync(join(dest,'node_modules',name,'package.json')))throw Error('缺少前端工具 '+name);
  return Object.entries(packages).filter(([path])=>path&&existsSync(join(dest,path))).map(([path,meta])=>
    [path.split('node_modules/').at(-1),meta.version,meta.license||'See package',meta.resolved]);
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log('离线前端依赖',prepareFrontend().length);
