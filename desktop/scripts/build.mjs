import {build} from 'esbuild';
import {checkFixes} from './fix-guard.mjs';
import {gatewayRoot as gateway,gatewayFiles} from './check-public.mjs';
import sharp from 'sharp';
import {deflateRawSync} from 'node:zlib';
import {tools} from '../main/hardware.mjs';
import {join,relative,resolve,dirname} from 'node:path';
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,statSync,lstatSync,renameSync,realpathSync,unlinkSync,cpSync} from 'node:fs';
import {desktop,app,image,exe,root,cache,rt,hash,version,copy,run,verify} from './paths.mjs';
checkFixes(join(desktop,'main'),'public');
if(!existsSync(exe)) throw new Error('请先构建桌面运行环境。');
const icon=join(desktop,'assets','mark.svg');
const assets=join(app,'assets');
mkdirSync(assets,{recursive:true});
copy(icon,join(assets,'mark.svg'));
copy(verify(join(desktop,'runtime','go-ios-LICENSE.txt'),'d368be6f632f8f928369c6f1923cf2f884a1ae42a5f0dd218acd96f9bcfa75b4'),join(assets,'go-ios-LICENSE.txt'));
// Use a small GUI-subsystem worker so Windows can finish setup after Electron exits.
const compiler=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const updater=join(assets,'PicoUpdate.exe');
run(compiler,['/nologo','/target:winexe','/platform:x64','/optimize+','/reference:System.Management.dll',
  '/out:'+updater,join(desktop,'scripts','PicoUpdate.cs'),join(desktop,'scripts','PicoLocks.cs')]);
writeFileSync(join(assets,'PicoUpdate.sha256'),hash(updater));
const repair={};
for(const name of tools){
  const src=join(rt,name),dest=join(app,'repair',name+'.bin');
  repair[name]=hash(src);
  mkdirSync(dirname(dest),{recursive:true});
  const saved=join(app,'repair','manifest.json');
  if(!existsSync(dest)||!existsSync(saved)||JSON.parse(readFileSync(saved,'utf8'))[name]!==repair[name]){
    writeFileSync(dest,deflateRawSync(readFileSync(src),{level:6}));
  }
}
writeFileSync(join(app,'repair','manifest.json'),JSON.stringify(repair));
const source=readFileSync(icon);
const png=size=>sharp(source,{density:512}).resize(size,size).png().toBuffer();
const sizes=[16,24,32,48,64,128,256];
const parts=await Promise.all(sizes.map(png));
const head=Buffer.alloc(6+16*sizes.length);
head.writeUInt16LE(1,2);head.writeUInt16LE(parts.length,4);
let offset=head.length;
parts.forEach((part,i)=>{
  const start=6+16*i;
  head[start]=head[start+1]=sizes[i]%256;
  head.writeUInt16LE(1,start+4);head.writeUInt16LE(32,start+6);
  head.writeUInt32LE(part.length,start+8);head.writeUInt32LE(offset,start+12);offset+=part.length;
});
const ico=join(assets,'icon.ico');
writeFileSync(ico,Buffer.concat([head,...parts]));
writeFileSync(join(assets,'tray.png'),parts[3]);
const hud=join(cache,'hud-src','src','packages','hud','src','assets');
for(const f of readdirSync(hud).filter(x=>x.endsWith('.png')||x==='README.md'))copy(join(hud,f),join(assets,'providers',f));
// Only provider artwork is distributed. Preserve upstream attribution.
for(const notice of ['THIRD_PARTY_NOTICES.txt','LobeIcons-LICENSE.txt'])copy(join(hud,notice),join(assets,'providers',notice));
copy(join(cache,'hud-src','LICENSE'),join(assets,'providers','LICENSE'));
const editor=verify(join(cache,'rcedit.exe'),'3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a');
if(!existsSync(join(cache,'edited.json'))||readFileSync(join(cache,'edited.json'),'utf8')!==version+hash(ico)+hash(exe)){
  run(editor,[exe,'--set-icon',ico,'--set-version-string','ProductName','Pico','--set-version-string','FileDescription','Pico',
    '--set-version-string','OriginalFilename','Pico.exe','--set-version-string','CompanyName','Pico','--set-file-version',version,'--set-product-version',version]);
  writeFileSync(join(cache,'edited.json'),version+hash(ico)+hash(exe));
}
// A clean build can only include these reviewed generic entry points. Never
// recursively copy the release operator's workspace, run history or private cache.
const manifest={files:{},version,publicStarter:true};
const template=join(app,'template');
const allow=[
  "agent.mjs",
  "regression-mcp.mjs",
  "qa-service.mjs",
  "AGENTS.md",
  "TESTING.md",
  "work/chat-prd.mjs",
  "work/runtime-paths.mjs",
  "work/read-pico-material.py",
  "work/check-android-connection.mjs",
  "work/check-ios-connection.mjs",
  "work/start-appium-http.mjs",
  "work/android-appium-session.mjs",
  "work/ios-execution-lock.mjs",
  "work/ios-native-touch.mjs",
  "work/appium-toolchain.mjs",
  "work/android-helpers.mjs"
];
for(const rel of allow){
  const src=join(desktop,'starter',rel),dest=join(template,rel);
  if(!lstatSync(src).isFile())throw Error('请检查通用项目文件 '+rel);
  copy(src,dest);
  manifest.files[rel]=hash(dest);
}
writeFileSync(join(template,'manifest.json'),JSON.stringify(manifest));
const extras=readdirSync(template,{recursive:true}).filter(p=>statSync(join(template,p)).isFile()&&p!=='manifest.json'&&!manifest.files[p.replaceAll('\\','/')]);
if(extras.length)throw Error('请使用干净的构建缓存，模板包含清单外文件。');
for(const group of ['main','shared','ui','starter']){
  for(const file of readdirSync(join(desktop,group),{recursive:true}).filter(n=>/\.(?:mjs|cjs|jsx|css|html|json|py|md)$/i.test(n))){
    const path=join(desktop,group,file);
    if(!lstatSync(path).isFile()||/(?:\b[a-z]:[\\/]Users[\\/][^%$]|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\s*[a-zA-Z\d+/]{12,}|github_pat_[\w]{30,}|gh[pousr]_[\w]{25,}|glpat-[\w-]{20,}|sk-[\w-]{32,}|https?:\/\/[^/\s"'@]+:[^/\s"'@]+@)/i.test(readFileSync(path,'utf8')))throw Error('请复核发布文件 '+group+'/'+file);
  }
}
// copy() merges with the previous build. Never ship the retired URL probes
// from an incremental build cache.
// Retain the standalone project helpers in the checkout only. Neither CDP
// tab creation nor legacy form automation belongs in the desktop app.
const standalone=new Set(['browser-tabs.mjs','web-form.mjs']);
for(const name of ['prd-reader.mjs','prd-sandbox.mjs','dispatch-page.mjs','web-page-tool.mjs','check-browser.mjs',...standalone]){
  const output=join(app,'main',name);
  if(!existsSync(output)||!standalone.has(name)&&existsSync(join(desktop,'main',name)))continue;
  if(relative(realpathSync.native(image),realpathSync.native(output))!==join('resources','app','main',name)||
    !lstatSync(output).isFile())throw Error('请核对构建目录中的旧文件 '+name);
  unlinkSync(output);
}
const main=join(desktop,'main');
cpSync(main,join(app,'main'),{recursive:true,filter:path=>!standalone.has(relative(main,path))});
checkFixes(join(app,'main'),'public');
copy(join(desktop,'shared'),join(app,'shared'));
writeFileSync(join(app,'shared/local-tools.mjs'),"export * from '../template/work/runtime-paths.mjs';\n");
copy(join(desktop,'node_modules/smol-toml'),join(app,'node_modules/smol-toml'));
// Include only production modules and inert examples, never local databases or live credentials.
for(const rel of gatewayFiles){
  if(!lstatSync(join(gateway,rel)).isFile())throw Error('接入服务文件无效');
  copy(join(gateway,rel),join(app,'upstream',rel));
}
copy(join(desktop,'ui/index.html'),join(app,'ui/index.html'));
writeFileSync(join(app,'package.json'),JSON.stringify({name:'pico-qa-desktop',version,productName:'Pico',type:'module',main:'main/index.mjs'}));
await build({entryPoints:[join(desktop,'ui/main.jsx')],absWorkingDir:desktop,platform:'browser',outfile:join(app,'ui/ui.js'),bundle:true,
  jsx:'automatic',loader:{'.md':'text'},minify:true,legalComments:'eof',target:'chrome144',charset:'utf8',define:{'process.env.NODE_ENV':'"production"'},logLevel:'info'});
console.log('项目文件 '+Object.keys(manifest.files).length+'，用例 '+Object.keys(manifest.files).filter(k=>k.startsWith('cases/')).length);
console.log('启动文件 '+exe);
