import {resolve,join,dirname,relative,basename} from 'node:path';
import {readFileSync,writeFileSync,existsSync,statSync,mkdirSync,readdirSync,copyFileSync,renameSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import sharp from 'sharp';
import {gatewayFiles,gatewayRoot} from './check-public.mjs';
import {checkImage} from './fix-guard.mjs';
import {prepareCodex} from './codex-runtime.mjs';
import {prepareOffice} from './office-runtime.mjs';
import {preparePwsh} from './powershell.mjs';
import {gzipSync} from 'node:zlib';
import {sources,packInstaller,installerDelta} from './file-pack.mjs';
import {fullInstallerName} from '../main/release.mjs';
import {compileUpdate} from './compile-update.mjs';
import {checkDelta} from '../main/file-pack.mjs';
import {root,desktop,app,image,cache,exe,dist,rt,z7,hash,verify,version,run} from './paths.mjs';

const flags=process.argv.slice(2);
if(!flags.includes('--skip-build'))await import('./build.mjs');
// An existing build cache may predate the verified source tree.
checkImage(app,'public');
if(!existsSync(join(app,'ui/ui.js')))throw Error('请先构建工作台');
mkdirSync(dist,{recursive:true});
const runtime=join(cache,'runtime.7z'),sig=join(cache,'runtime-hash.json');
const frontendLock=hash(join(desktop,'runtime/frontend/package-lock.json'));
const marker=join(rt,'frontend','.lock-sha256');
if(!existsSync(marker)||readFileSync(marker,'utf8')!==frontendLock)throw Error('请先准备前端检查依赖，运行 node desktop/scripts/runtime.mjs。');
// The NSIS reader does not understand 7-Zip's ARM64 BCJ filter (including
// vendor helper binaries inside Python/Appium on an otherwise x64 build).
const zipargs=['-t7z','-mx=5','-mf=off','-mmt=4','-ms=64m','-mqs=on','-bsp0','-bso1','-y'];
const nsis=verify(join(cache,'nsis','makensis.exe'),'f2b2b7726ac0d4e720dff52bfca11a5518d550fc75ed34a48dc47921527293f0');
const plugs=join(cache,'nsis-resources','plugins','x86-unicode');
verify(join(plugs,'nsis7z.dll'),'b393f05e8ff919ef071181050e1873c9a776e1a0ae8329aefff7007d0cadf592');
if(!existsSync(runtime)||flags.includes('--runtime')||!existsSync(sig)||JSON.parse(readFileSync(sig)).frontendLock!==frontendLock){
  console.log('生成离线运行组件…');
  const fresh=join(cache,'runtime-'+Date.now()+'.7z');
  run(z7,['a',...zipargs,'-xr!__pycache__','-xr!*.pyc',fresh,'rt'],{cwd:image,stdio:'inherit'});
  const digest=hash(fresh);
  renameSync(fresh,runtime);writeFileSync(sig,JSON.stringify({digest,frontendLock}));
}
const digest=existsSync(sig)?JSON.parse(readFileSync(sig,'utf8')).digest:'8028bc31d17dd5d155897d30ce95f1f25e4a7bb1e1aaf1870988743a8d1b8afd';
verify(runtime,digest);
const list=run(z7,['l','-ba','-slt','-sccUTF-8',runtime],{maxBuffer:80*1024*1024});
if(/^Method = .*ARM64/m.test(list))throw Error('旧缓存含安装程序不支持的 ARM64 过滤器。请用 --runtime 重新打包。');
const paths=[...list.matchAll(/^Path = (.*)\r?\nSize = (\d+)\r?\nPacked Size = [^\n]*\nModified = [^\n]*\nAttributes = ([^\n]+)/gm)];
const sizes=paths.filter(p=>!p[3].trim().startsWith('D')).map(([_,name,n])=>[name.trimEnd().replaceAll('\\','/'),Number(n)])
  .filter(([path])=>!/^rt\/(?:dms|Agent HUD)\//i.test(path)&&path!=='rt/THIRD-PARTY.txt'); // also filter legacy build caches
if(sizes.length<45000||sizes.some(([p])=>!p.startsWith('rt/')||p.includes('/../')||p.includes(':')||/(?:^|\/)(?:\.env|\.npmrc|\.git|\.p12|id_rsa|auth\.json|settings\.local\.json|\.codex|\.claude)(?:\/|$)/.test(p)))throw Error('离线包清单异常，文件数 '+sizes.length);
console.log('运行组件清单 '+sizes.length);
const files=['Pico.exe','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','electron_wer.dll','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll','resources/app','locales/zh-CN.pak','locales/zh-TW.pak','locales/en-US.pak'];
const vital=['rt/node/node.exe',
 'rt/frontend/.lock-sha256','rt/frontend/node_modules/typescript/lib/typescript.js','rt/frontend/node_modules/vue/package.json',
 'rt/frontend/node_modules/@vue/compiler-sfc/package.json','rt/frontend/node_modules/unocss/package.json',
 'rt/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js','rt/python/python.exe','rt/android/platform-tools/adb.exe','rt/ios/ios.exe','rt/git/cmd/git.exe','rt/jdk/bin/java.exe','rt/jdk8/bin/java.exe','rt/maven/bin/mvn.cmd',
 'Pico.exe','resources/app/package.json','resources/app/main/index.mjs','resources/app/template/manifest.json','resources/app/ui/ui.js','resources/app/ui/ui.css'];
writeFileSync(join(image,'components.gz'),gzipSync(JSON.stringify(sizes)));
const appNames=readdirSync(app,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>relative(image,join(e.parentPath,e.name)).replaceAll('\\','/'));
const intake=new Map(gatewayFiles.map(file=>['resources/app/upstream/'+file,file]));
for(const [entry,file] of intake){
  if(!appNames.includes(entry)||hash(join(image,entry))!==hash(join(gatewayRoot,file)))throw Error('接单服务文件缺失或与源码不一致 '+file);
}
if(appNames.some(f=>!intake.has(f)&&!/^resources\/app\/(?:[a-zA-Z-.]+\.json$|(?:shared|template|node_modules\/smol-toml|ui|repair|assets|main)\/)/.test(f)))throw Error('应用中存在未登记文件。');
const shellTools=[...preparePwsh(),...prepareCodex(),...prepareOffice()];
// Override the stale binary notice in a pre-1.1 runtime cache. It will
// still be authenticated as a normal, independently changeable entry.
const notice=join(image,'rt/THIRD-PARTY.txt');
const notices=readFileSync(notice,'utf8')
  .replace(/^Agent HUD Windows binaries .*$/m,'Provider artwork attribution and licenses are in resources/app/assets/providers/.')
  .replace(/^Agent HUD\t/m,'Provider artwork from Agent HUD\t');
writeFileSync(notice,notices);
files.push('pwsh','codex','office','rt/THIRD-PARTY.txt');
const checks=[...new Set([...vital,...appNames,...shellTools])].map(f=>[f,hash(join(image,f))]);
const verification=`const fs=require('fs'),path=require('path'),crypto=require('crypto');
try {
 for(const [file,checksum] of ${JSON.stringify(checks)})if(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,file))).digest('hex')!==checksum)throw Error('invalid component');
 const known=JSON.parse(require('zlib').gunzipSync(fs.readFileSync(path.join(__dirname,'components.gz'))));
 const current=fs.readdirSync(path.join(__dirname,'rt'),{recursive:true,withFileTypes:true});
 const files=new Set(current.filter(e=>e.isFile()).map(e=>path.relative(__dirname,path.join(e.parentPath,e.name)).split(path.sep).join('/')));
 const missing=known.filter(([file,n])=>!files.has(file)||fs.statSync(path.join(__dirname,file)).size!==n);
 if(missing.length)throw Error('incomplete tools '+missing.length+' '+missing.slice(0,4).map(([file])=>file).join(', '));
 console.log('OK');
} catch(e) { console.error(e.message);process.exitCode=1;}`;
writeFileSync(join(image,'verify.cjs'),verification);
files.push('verify.cjs','components.gz');
const screen=join(cache,'pico-art.bmp');
const art=`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
<defs><radialGradient id="r" cy="44%" r="63%"><stop stop-color="#27272a"/><stop offset="1" stop-color="#101012"/></radialGradient></defs>
<rect width="164" height="314" fill="url(#r)"/>
<svg x="49" y="101" width="66" height="66" viewBox="0 0 64 64">${readFileSync(join(desktop,'assets/mark.svg'),'utf8').split('>').slice(1).join('>').replace('</svg>','')}</svg>
<rect x="60" y="276" width="44" height="3" rx="1.5" fill="#55555b"/><rect x="60" y="276" width="32" height="3" rx="1.5" fill="#eeeeee"/></svg>`;
const rgb=await sharp(Buffer.from(art)).removeAlpha().raw().toBuffer();
const bmp=Buffer.alloc(54+rgb.length);bmp.write('BM');bmp.writeUInt32LE(bmp.length,2);bmp.writeUInt32LE(54,10);bmp.writeUInt32LE(40,14);bmp.writeUInt32LE(164,18);bmp.writeUInt32LE(314,22);bmp.writeUInt16LE(1,26);bmp.writeUInt16LE(24,28);bmp.writeUInt32LE(rgb.length,34);
for(let y=0;y<314;y++)for(let x=0;x<164;x++)for(let c=0;c<3;c++)bmp[54+(y*164+x)*3+c]=rgb[((313-y)*164+x)*3+2-c];
writeFileSync(screen,bmp);
console.log('按文件和内容块封装桌面资源…');
const packed=await packInstaller(sources(runtime,digest,sizes,files));
// NSIS already counts the two temporary archives. Include the expanded tree
// as well, even when the Windows user's installer lives on a different drive.
const kib=n=>Math.ceil(n/4096)*4;
const diskKiB=sizes.reduce((sum,[,n])=>sum+kib(n),0)+files.reduce((sum,f)=>{
  const path=join(image,f),info=statSync(path);
  if(info.isFile())return sum+kib(info.size);
  return sum+readdirSync(path,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .reduce((total,e)=>total+kib(statSync(join(e.parentPath,e.name)).size),0);
},0);
console.log('展开后预计占用',diskKiB,'KiB');
const filename=fullInstallerName(version);
const setup=join(dist,filename),output=join(cache,'Pico-setup-'+Date.now()+'.exe');
const repair=await compileUpdate({groups:packed.groups});
const defs={REPAIR:repair,VER:version,INSTALLKIB:diskKiB,PLUGINS:plugs,ART:screen,APPICON:join(app,'assets','icon.ico'),PAYLOAD:packed.pack,BOOT7Z:packed.boot,OUTPUT:output};
const script=join(cache,'pico.nsi');
writeFileSync(script,'\uFEFF'+readFileSync(join(desktop,'scripts','installer.nsi'),'utf8'));
console.log('生成 Windows 安装程序…');
run(nsis,['/V3',...Object.entries(defs).map(([k,v])=>'/D'+k+'='+v),script],{stdio:'inherit'});
copyFileSync(output,setup);
copyFileSync(join(desktop,'Pico-使用指南.md'),join(dist,'Pico-使用指南.md'));
copyFileSync(join(desktop,'assets','mark.svg'),join(dist,'Pico.svg'));
copyFileSync(join(app,'assets','icon.ico'),join(dist,'Pico.ico'));
await sharp(join(desktop,'assets','mark.svg'),{density:576}).resize(512,512).png().toFile(join(dist,'Pico.png'));
const delta=checkDelta(await installerDelta(setup,packed));
const result=delta.sha256;
if(result!==hash(output))throw Error('安装包复制异常');
writeFileSync(join(cache,'Pico-'+version+'-delta.json'),JSON.stringify(delta));
writeFileSync(join(dist,filename+'.sha256'),result+'  '+filename+'\r\n');
console.log('Pico 安装包',setup,statSync(setup).size,result);
await import('./build-patch.mjs');
