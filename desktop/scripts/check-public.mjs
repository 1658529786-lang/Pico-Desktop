// Run from the workspace or a clean source export. This is an explicit list of
// distribution inputs. A new project, fixture or test library is never picked up.
import fs from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {desktop} from './paths.mjs';
import {checkFixes,isMain} from './fix-guard.mjs';

// Include only the reviewed offline tests when exporting public source.
// Never copy a local test workspace, captures or other fixture directories.
export const publicTests=['scripts/continuation.test.mjs','scripts/tab-recovery.test.mjs','scripts/native-pickup.test.mjs','scripts/fix-guard.test.mjs','scripts/self-build.test.mjs','scripts/browser-session.test.mjs','scripts/browser-stability.test.mjs'];
export const publicTestCommand='node scripts/check-public.mjs && node --test '+publicTests.join(' ');
const scripts=['browser-context.mjs','prepare-playwright-connector.mjs','self-browser.mjs','self-browser.json','install-browser-rules.mjs',
  'fix-guard.mjs','fix-baselines.json','self-release.mjs','self-1.1.13.json',
  'self-inputs.json','self-base-1.1.13.json','self-mac-seal.json','self-source.mjs','self-windows.mjs',
  'self-mac.mjs','self-mac-adhoc.mjs','self-pair.mjs','self-build.mjs','self-publish.mjs',
  'apply-delta.mjs','build-patch.mjs','build.mjs','check-public.mjs','codex-runtime.mjs',
  'file-pack.mjs','frontend.mjs','installer.nsi','office-runtime.mjs','package.mjs','paths.mjs',
  'compile-update.mjs','replace-installed.mjs','repair-full.mjs','PicoPatch.cs','PicoUpdate.cs','PicoLocks.cs','powershell.mjs','runtime.mjs','sign-project.mjs','sign-update.mjs',
  'signing.mjs','source-snapshot.mjs','start.mjs','unpack.mjs','mac-inputs.json','mac-urls.json','mac_runtime_check.py','fetch-mac.py','package-mac.py','verify-mac.py','smoke-mac.py','release-mac.py','preview-mac.py','preview-mac.command','preview-tools.py','portable-mac.mjs','mac-python.json','mac-manifest.mjs'];
const runtime=['frontend/package.json','frontend/package-lock.json','package.json','package-lock.json',
  'go-ios-LICENSE.txt','office.lock.json','PicoOffice.java','requirements.lock','tools.lock.json'];
const starter=['agent.mjs','AGENTS.md','TESTING.md','qa-service.mjs','regression-mcp.mjs','work/chat-prd.mjs',
  'work/runtime-paths.mjs','work/read-pico-material.py','work/check-android-connection.mjs','work/check-ios-connection.mjs',
  'work/start-appium-http.mjs','work/android-appium-session.mjs','work/ios-execution-lock.mjs','work/ios-native-touch.mjs',
  'work/appium-toolchain.mjs','work/android-helpers.mjs'];
const files=[...publicTests,'Pico上游接口对接文档.md','assets/mark.svg','Pico-使用指南.md','Pico-Mac-使用指南.md','PUBLIC.md','BUILD.md','package.json','package-lock.json',
  ...scripts.map(x=>'scripts/'+x),...runtime.map(x=>'runtime/'+x),...starter.map(x=>'starter/'+x)];
const rules={
  main:/^[a-z][a-z0-9-]*\.(mjs|cjs)$/,shared:/^(?:attention\.mjs|requirements\.mjs|acceptance\.mjs|local-tools\.mjs|web-accounts\.mjs|source-refs\.mjs|prd-links\.mjs|hud-options\.mjs|schema\.mjs|update-key\.json)$/,
  ui:/^(?:index\.html|Criteria\.jsx|(?:criteria-model|mark-motion|task-progress)\.mjs|[a-z][a-z0-9-]*\.(?:css|jsx))$/
};
for(const [dir,re] of Object.entries(rules)){
  for(const name of fs.readdirSync(join(desktop,dir)).sort()){
    if(!re.test(name))throw Error('请复核发布目录 '+dir);
    files.push(dir+'/'+name);
  }
}
export const gatewayRoot=fs.existsSync(join(desktop,'upstream/lib/desktop-runtime.mjs'))?
  join(desktop,'upstream'):resolve(desktop,'../../04-上游接入服务');
export const gatewayFiles=['pico.config.example.json',...['axure-review','bridge','budget','common','config','desktop-runtime',
  'http','intake','outline','preparation','prototype','publication','results','runner','store','transport'].map(x=>'lib/'+x+'.mjs')];
files.push(...gatewayFiles.map(f=>'upstream/'+f));
export function checkedSources(){
  checkFixes(join(desktop,'main'),'public');
  const out=new Map();
  for(const file of files){
    const path=file.startsWith('upstream/')?join(gatewayRoot,file.slice(9)):join(desktop,file),stat=fs.lstatSync(path);
    if(!stat.isFile()||relative(path,fs.realpathSync.native(path))!==''||stat.size>2_000_000)throw Error('来源异常 '+file);
    const bytes=fs.readFileSync(path),s=bytes.toString('utf8');
    if(!Buffer.from(s).equals(bytes)||/(?:\x00|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\s*[a-zA-Z\d+/]{12,}|github_pat_[a-zA-Z0-9_]{30,}|gh[pousr]_[a-zA-Z0-9_]{25,}|glpat-[a-zA-Z0-9_-]{20,}|sk-[a-zA-Z0-9_-]{32,}|eyJ[\w-]{20,}\.[\w-]{16,}\.[\w-]{15,}|00008[0-9A-F]{3}-[\da-f]{16}|https?:\/\/[^/\s"'@]+:[^/\s"'@]+@|\b[a-z]:[\\/]Users[\\/][^%$])/i.test(s)){
      throw Error('发布文件中发现可疑内容 '+file);
    }
    out.set('desktop/'+file,bytes);
  }
  return out;
}
if(isMain(import.meta))console.log('Checked public inputs:',checkedSources().size);
