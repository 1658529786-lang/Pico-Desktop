// Packaging is an allowlist. Never include global caches, test results, logged-in
// browser profiles, working copies, local credentials, or arbitrary files from D:.
import {existsSync,readFileSync,writeFileSync,readdirSync,statSync,mkdirSync,renameSync} from 'node:fs';
import {dirname,join,resolve,basename} from 'node:path';
import {prepareFrontend} from './frontend.mjs';
import {homedir} from 'node:os';
import {desktop,root,cache,image,rt,app,exe,run,extract,verify,bulk,copy,hash,from,vendorPath} from './paths.mjs';
if(process.platform!=='win32'||process.arch!=='x64') throw new Error('需要 Windows x64 构建机。');
const local=process.env.LOCALAPPDATA;
const android=process.env.QAH_ANDROID_SDK||join(local,'Android','Sdk');
const wb=join(local,'Codex','whitebox');
const locked=(name,digest,other)=>verify(from(join(cache,name),vendorPath(name),other),digest);
const component=(name,archive,inner='')=>{
  const dest=join(rt,name);
  const temp=join(cache,'unpack',name);
  if(existsSync(join(dest,'.source-sha256')) && readFileSync(join(dest,'.source-sha256'),'utf8')===hash(archive))return;
  extract(archive,temp);
  const sub=inner==='*'?readdirSync(temp,{withFileTypes:true}).find(x=>x.isDirectory()).name:inner;
  bulk(join(temp,sub),dest);
  writeFileSync(join(dest,'.source-sha256'),hash(archive));
};
console.log('桌面运行环境');
mkdirSync(rt,{recursive:true});
const electron=locked('electron-v45.zip','911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82');
if(!existsSync(exe)){
  extract(electron,image);
  renameSync(join(image,'electron.exe'),exe);
}
const nodeZip=locked('node-v24.zip','97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc');
const node=join(cache,'node-v24.24.0-win-x64');
if(!existsSync(join(node,'node.exe')))extract(nodeZip,cache);
for(const file of ['node.exe','LICENSE'])copy(join(node,file),join(rt,'node',file));
verify(join(rt,'node','node.exe'),'48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e');
const hudZip=locked('Agent-HUD-0.6.6-windows-x86_64-unsigned-setup.exe','81563a342baea2436ce7dc35df6a0283b299fdb6d529012149df9f7ade96c97f',join(homedir(),'Downloads','Agent-HUD-0.6.6-windows-x86_64-unsigned-setup.exe'));
const hud=join(rt,'Agent HUD');
extract(hudZip,hud,['Agent HUD.exe','agent-hud-engine.exe','agent-hud-mcp.exe']);
const files={'LICENSE':'agenthud-license.txt','docs/third-party.md':'third-party.md','src/packages/hud/src/assets/THIRD_PARTY_NOTICES.txt':'THIRD_PARTY_NOTICES.txt','src/packages/hud/src/assets/LobeIcons-LICENSE.txt':'LobeIcons-LICENSE.txt'};
for(const [f,n] of Object.entries(files))copy(from(join(cache,'hud-src',f),join(cache,n),vendorPath(n)),join(hud,n));
console.log('Git 与移动端工具');
component('git',locked('mingit.zip','e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28'));
component('ios',locked('go-ios-win.zip','939c6bcaafed183a92afb9f79cc11b1f935fa6389bfc94d3902e3f52c4dff3fe',process.env.QAH_GO_IOS_ZIP));
const pinned=JSON.parse(readFileSync(join(desktop,'runtime/tools.lock.json')));
for(const [rel,digest] of Object.entries(pinned)) {
  const src=rel.startsWith('jars/')?join(wb,'lib',basename(rel)):rel.startsWith('android/')?
    join(android,rel.slice(8)):vendorPath(rel);
  const source=verify(from(vendorPath(rel),src),digest),target=join(rt,rel);
  // A running device monitor may have opened exactly this ADB binary.
  // Reuse byte-identical content without interrupting the operator's server.
  if(!existsSync(target)||hash(target)!==digest)copy(source,target);
}
copy(locked('pnpm.tgz','fa0f513aa8191764d2b6b432420788c270f07b4f999099b65bb2010eec702a30'),join(rt,'pnpm.tgz'));
console.log('Java 与白盒工具');
component('jdk',locked('jdk.zip','eafba0944f777abdc74d5aad16049c9b5a1275b6ce99e2939ba9f7f3e6f08c87'),'*');
component('jdk8',locked('zulu8.98.0.111-ca-jdk8.0.512-win_x64.zip','68549cc971a00e4407de1cef569c0851c8dee00c71eab461fe9ca62684bb161b',join(wb,'zulu8.98.0.111-ca-jdk8.0.512-win_x64.zip')),'*');
component('maven',locked('apache-maven-3.8.5-bin.zip','d53e045bc5c02aad179fae2fbc565d953354880db6661a8fab31f3a718d7b62c',join(wb,'apache-maven-3.8.5-bin.zip')),'*');
console.log('Python、Minium、表格、iOS Web Inspector');
component('python',locked('python.3.13.5.nupkg','fc496ae8aa3f7318704e24c4885c0cc0e3e6060c6e8af28aaa266226c01d96a1',join(local,'Codex/miniapp-tools/downloads/python.3.13.5.nupkg')),'tools');
const py=join(rt,'python','python.exe');
const modules=join(cache,'pymods');
if(!existsSync(join(modules,'minium')))run(py,['-m','pip','install','--no-compile','--require-hashes','--target',modules,'-r',join(desktop,'runtime/requirements.lock')],{stdio:'inherit'});
bulk(modules,join(rt,'python','Lib','site-packages'),['bin']);
console.log('Appium、驱动、MCP 和 Playwright');
const npm=join(node,'node_modules/npm/bin/npm-cli.js');
const drivers=join(cache,'drivers');
const driverModules=join(drivers,'node_modules');
for(const f of ['package.json','package-lock.json'])copy(join(desktop,'runtime',f),join(drivers,f));
if(!existsSync(join(driverModules,'appium-mcp/dist/index.js')))run(join(rt,'node/node.exe'),[npm,'ci','--ignore-scripts','--omit=dev','--no-audit','--no-fund'],{cwd:drivers,stdio:'inherit'});
bulk(driverModules,join(rt,'node_modules'),['.bin','.cache']);
for(const name of ['playwright','playwright-core'])bulk(join(desktop,'node_modules',name),join(rt,'node_modules',name));
for(const name of ['node/node.exe','git/cmd/git.exe','android/platform-tools/adb.exe','ios/ios.exe','jdk/bin/javac.exe',
  'jdk8/bin/javac.exe','maven/bin/mvn.cmd','node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js',
  'node_modules/appium-mcp/dist/index.js','node_modules/appium-xcuitest-driver/scripts/tunnel-creation.mjs',
  'node_modules/playwright/index.js','Agent HUD/Agent HUD.exe','Agent HUD/agent-hud-mcp.exe','Agent HUD/agent-hud-engine.exe']) {
  if(!existsSync(join(rt,name))) throw new Error('缺少组件 '+name);
}
const notices=[['Agent HUD','0.6.6','Apache-2.0','https://github.com/jazzenchen/agent-hud-open/tree/v0.6.6'],
 ['Electron','45.7.0','MIT, Chromium notices','https://github.com/electron/electron/releases/tag/v45.7.0'],
 ['Node.js','24.24.0','MIT and included notices','https://nodejs.org/dist/v24.24.0/'],
 ['git-for-windows','2.56.1.windows.2','GPL-2.0','https://github.com/git-for-windows/git/releases/tag/v2.56.1.windows.2'],
 ['Temurin','17.0.21.1+2','GPL-2.0 with Classpath Exception','https://github.com/adoptium/temurin17-binaries/releases/tag/jdk-17.0.21.1%2B2'],
 ['Zulu','8.98.0.111','GPL-2.0 with Classpath Exception','https://www.azul.com/downloads/'],
 ['go-ios','1.3.2','MIT','https://github.com/danielpaulus/go-ios/tree/v1.3.2'],
 ['Android platform tools and build tools (selected components)','37.0.1 / 36.0.0','AOSP, see NOTICE.txt','https://android.googlesource.com/'],
 ['Apache Maven','3.8.5','Apache-2.0','https://archive.apache.org/dist/maven/'],
 ['Python','3.13.5','PSF','https://www.python.org/downloads/release/python-3135/']];
console.log('校验前端源码分析依赖');
notices.push(...prepareFrontend());
const npmLock=JSON.parse(readFileSync(join(drivers,'package-lock.json')));
for(const [p,pkg] of Object.entries(npmLock.packages))if(p&&existsSync(join(drivers,p))) notices.push([p.split('node_modules/').pop(),pkg.version,pkg.license||'See package',pkg.resolved||'']);
for(const item of ['react','react-dom','scheduler','lucide-react','playwright','playwright-core','smol-toml']) {
  const mod=join(desktop,'node_modules',item);
  const pkg=JSON.parse(readFileSync(join(mod,'package.json')));
  notices.push([item,pkg.version,pkg.license,pkg.homepage]);
  for(const f of readdirSync(mod).filter(x=>/^(license|notice)/i.test(x)))copy(join(mod,f),join(rt,'licenses',item+'-'+f));
}
for(const l of readFileSync(join(desktop,'runtime/requirements.lock'),'utf8').trim().split(/\r?\n/)) {
  const [n,v]=l.split(' ')[0].split('==');
  notices.push([n,v,'See Lib/site-packages','https://pypi.org/project/'+n+'/'+v]);
}
writeFileSync(join(rt,'THIRD-PARTY.txt'),['Pico bundled dependencies. Original license notices are preserved beside their components.',
 'Agent HUD Windows binaries are unmodified. The UI connects through its official local MCP. See Agent HUD/ for full notices.',
 'Upstream sources and versions are listed below. Python and Java archives include their own licenses.','',...notices.map(row=>row.join('\t'))].join('\r\n'));
console.log(run(py,['-I','-B','-c','import openpyxl,pymysql,pypdf,PIL,reportlab,pytest,pymobiledevice3,minium; import platform; print(platform.python_version(), pytest.__version__)']));
console.log(run(join(rt,'node/node.exe'),['-e','console.log(process.version, require("playwright/package.json").version); require("node:sqlite")'],{cwd:rt}));
const {preparePwsh}=await import('./powershell.mjs');
console.log('PowerShell 7',preparePwsh().length,'files');
const {prepareCodex}=await import('./codex-runtime.mjs');
console.log('Codex',prepareCodex().length,'files');
const {prepareOffice}=await import('./office-runtime.mjs');
console.log('Legacy Office',prepareOffice().length,'files');
console.log('已就绪',rt);
