// Called from NSIS only after unpack and the pinned verifier succeeded.
import fs from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {indexDir,parseGroup} from '../main/file-pack.mjs';
import {keptRuntimes,retainedFile} from '../main/switch-install.mjs';
import {replaceInstalled,failedInstall} from './replace-installed.mjs';

async function repair(){
  const [root,,mode]=process.argv.slice(2),{version,groups}=PICO_TARGET;
  const app=join(root,'app'),stage=join(root,'.pico-stage'),previous=join(root,'.pico-old');
  const invalid=()=>{throw Error('location');};
  if(root!==resolve(root)||!['installed','isolated'].includes(mode)||fs.existsSync(previous))invalid();
  for(const base of [root,app,stage,join(stage,indexDir)]){
    if(!fs.lstatSync(base).isDirectory()||relative(fs.realpathSync.native(base),base))invalid();
  }
  for(const base of [app,stage]){
    const path=join(base,'.pico.ini');
    if(!fs.lstatSync(path).isFile())invalid();
    const ini=fs.readFileSync(path,'utf8');
    if(!/^id=io\.pico\.qa\.desktop\r?$/m.test(ini)||/^isolated=yes\r?$/mi.test(ini)!==(mode==='isolated'))invalid();
    if(base===stage&&/^version=([0-9.]+)\r?$/m.exec(ini)?.[1]!==version)invalid();
  }
  const kept=keptRuntimes(process.env.PICO_REUSE),files=[];
  if(kept.size){
    const core=groups.find(g=>g.name==='core');
    const parsed=parseGroup(fs.readFileSync(join(stage,indexDir,'core.br')),{...core,start:0});
    for(const row of parsed.files)if(retainedFile(kept,row.path))files.push({...row,same:true});
    // verifyRetained checks actual hashes against the pack index, not just sizes.
  }
  await replaceInstalled({plan:{app,files},stage,previous,kept,full:true});
}
repair().catch(failedInstall);
