// Run from the workspace or a clean source export. This is an explicit list of
// distribution inputs. A new project, fixture or test library is never picked up.
import fs from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {desktop} from './paths.mjs';

const scripts=['apply-delta.mjs','build-patch.mjs','build.mjs','check-public.mjs','codex-runtime.mjs',
  'file-pack.mjs','frontend.mjs','installer.nsi','office-runtime.mjs','package.mjs','paths.mjs',
  'compile-update.mjs','replace-installed.mjs','repair-full.mjs','PicoPatch.cs','PicoUpdate.cs','PicoLocks.cs','powershell.mjs','runtime.mjs','sign-project.mjs','sign-update.mjs',
  'signing.mjs','source-snapshot.mjs','start.mjs','unpack.mjs'];
const runtime=['frontend/package.json','frontend/package-lock.json','package.json','package-lock.json',
  'go-ios-LICENSE.txt','office.lock.json','PicoOffice.java','requirements.lock','tools.lock.json'];
const starter=['agent.mjs','AGENTS.md','TESTING.md','qa-service.mjs','regression-mcp.mjs','work/chat-prd.mjs',
  'work/runtime-paths.mjs','work/read-pico-material.py','work/check-android-connection.mjs','work/check-ios-connection.mjs',
  'work/start-appium-http.mjs','work/android-appium-session.mjs','work/ios-execution-lock.mjs','work/ios-native-touch.mjs',
  'work/appium-toolchain.mjs','work/android-helpers.mjs'];
const files=['assets/mark.svg','Pico-使用指南.md','PUBLIC.md','BUILD.md','package.json','package-lock.json',
  ...scripts.map(x=>'scripts/'+x),...runtime.map(x=>'runtime/'+x),...starter.map(x=>'starter/'+x)];
const rules={
  main:/^[a-z][a-z0-9-]*\.(mjs|cjs)$/,shared:/^(?:attention\.mjs|local-tools\.mjs|web-accounts\.mjs|source-refs\.mjs|prd-links\.mjs|hud-options\.mjs|schema\.mjs|update-key\.json)$/,
  ui:/^(?:index\.html|Criteria\.jsx|(?:criteria-model|mark-motion|task-progress)\.mjs|[a-z][a-z0-9-]*\.(?:css|jsx))$/
};
for(const [dir,re] of Object.entries(rules)){
  for(const name of fs.readdirSync(join(desktop,dir)).sort()){
    if(!re.test(name))throw Error('请复核发布目录 '+dir);
    files.push(dir+'/'+name);
  }
}
export function checkedSources(){
  const out=new Map();
  for(const file of files){
    const path=join(desktop,file),stat=fs.lstatSync(path);
    if(!stat.isFile()||relative(path,fs.realpathSync.native(path))!==''||stat.size>2_000_000)throw Error('来源异常 '+file);
    const bytes=fs.readFileSync(path),s=bytes.toString('utf8');
    if(!Buffer.from(s).equals(bytes)||/(?:\x00|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\s*[a-zA-Z\d+/]{12,}|github_pat_[a-zA-Z0-9_]{30,}|gh[pousr]_[a-zA-Z0-9_]{25,}|glpat-[a-zA-Z0-9_-]{20,}|sk-[a-zA-Z0-9_-]{32,}|eyJ[\w-]{20,}\.[\w-]{16,}\.[\w-]{15,}|00008[0-9A-F]{3}-[\da-f]{16}|https?:\/\/[^/\s"'@]+:[^/\s"'@]+@|\b[a-z]:[\\/]Users[\\/][^%$])/i.test(s)){
      throw Error('发布文件中发现可疑内容 '+file);
    }
    out.set('desktop/'+file,bytes);
  }
  return out;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log('Checked public inputs:',checkedSources().size);
