import {existsSync,statSync} from 'node:fs';
import {posix} from 'node:path';
import {homedir,release} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

const exec=promisify(execFile);
const {join,isAbsolute}=posix;

export function macPaths(rt,env=process.env,arch=process.arch,exists=existsSync,darwinMajor=Number(release().split('.')[0])){
  const home=env.HOME||homedir();
  const dirs=[...new Set([...(env.PATH||'').split(':'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].filter(isAbsolute))];
  const pick=(...values)=>values.find(v=>v&&isAbsolute(v)&&exists(v))||'';
  const bin=name=>pick(...dirs.map(folder=>join(folder,name)));
  const app=(name,rel)=>pick(...['/Applications',join(home,'Applications')].map(base=>join(base,name+'.app','Contents',rel)));
  const vendor=arch==='arm64'?'aarch64-apple-darwin':'x86_64-apple-darwin';
  const brew=arch==='arm64'?'/opt/homebrew':'/usr/local';
  const java=pick(env.JAVA_HOME,join(rt,'jdk'),join(brew,'opt/openjdk/libexec/openjdk.jdk/Contents/Home'),
    join(brew,'opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'),'/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home');
  const wechat=pick(env.QA_WECHAT_DEVTOOLS_DIR,app('wechatwebdevtools','MacOS'),app('微信开发者工具','MacOS'));
  return {node:join(rt,'node/node'),git:bin('git'),pwsh:pick(darwinMajor>=24&&join(rt,'pwsh/pwsh'),bin('pwsh')),
    codex:pick(join(rt,'codex/package/vendor',vendor,'bin/codex'),app('Codex','Resources/codex'),bin('codex')),
    sdk:pick(env.ANDROID_HOME,env.ANDROID_SDK_ROOT,join(home,'Library/Android/sdk')),
    java,jdk8:pick(env.HOSPITAL_WHITEBOX_JAVA_HOME,join(rt,'jdk8'),join(brew,'opt/openjdk@8/libexec/openjdk.jdk/Contents/Home')),
    maven:pick(env.HOSPITAL_WHITEBOX_MAVEN_HOME,env.MAVEN_HOME,join(rt,'maven'),join(brew,'opt/maven/libexec')),jars:pick(join(rt,'jars')),
    pnpm:pick(join(rt,'pnpm.tgz')),python:pick(join(rt,'python/bin/python3'),bin('python3')),ios:pick(env.HOSPITAL_IOS_GO_IOS,join(rt,'ios/ios'),bin('ios')),
    modules:pick(env.APPIUM_MCP_NODE_MODULES,join(rt,'node_modules'),join(brew,'lib/node_modules')),
    dms:pick(join(env.CODEX_HOME||join(home,'.codex'),'skills/dms-readonly/scripts/dms.mjs')),
    wechat,hbuilder:pick(env.HBUILDERX_HOME,app('HBuilderX','MacOS')),
    chrome:app('Google Chrome','MacOS/Google Chrome'),edge:app('Microsoft Edge','MacOS/Microsoft Edge')};
}
export function shellCommand(argv){
  return argv.map(v=>"'"+v.replaceAll("'","'\"'\"'")+"'").join(' ');
}
export function macBundlePath(path,field,available=existsSync){
  if(!isAbsolute(path))throw Error('请选择本机工具。');
  const app=path.endsWith('.app');
  if(app&&['QA_WECHAT_DEVTOOLS_DIR','HBUILDERX_HOME','codex'].includes(field)){
    const suffix=field==='codex'?'Resources/codex':'MacOS';
    const resolved=join(path,'Contents',suffix);
    const binary=field==='codex'?resolved:join(resolved,field==='HBUILDERX_HOME'?'HBuilderX':'cli');
    if(!available(binary))throw Error('该应用没有对应的工具入口，请重新选择。');
    return resolved;
  }
  if(path.endsWith('.jdk')&&['JAVA_HOME','HOSPITAL_WHITEBOX_JAVA_HOME'].includes(field)){
    const dir=join(path,'Contents','Home');
    if(!available(join(dir,'bin','java')))throw Error('所选目录没有完整的 Java 工具。');
    return dir;
  }
  return path;
}
export function macProgram(path){
  try{const st=statSync(path);return isAbsolute(path)&&st.isFile()&&!!(st.mode&0o111);}catch{return false;}
}
// Only a 32-byte encryption key is placed in Keychain. Electron and its
// standalone Node bridge use the same item; no secret in argv or plaintext fallback.
let keyOperation=Promise.resolve();
async function key(create){
  const {AsyncEntry}=await import('@napi-rs/keyring');
  const entry=new AsyncEntry('Pico Desktop','local-settings-v1');
  let text=await entry.getPassword();
  if(!text&&create){
    text=randomBytes(32).toString('base64');
    await entry.setPassword(text);
    if(await entry.getPassword()!==text)throw Error('Keychain changed');
  }
  if(!text||Buffer.from(text,'base64').length!==32)throw Error('Keychain unavailable');
  return Buffer.from(text,'base64');
}
const header=Buffer.from('Pico macOS vault v1\n');
export async function macVault(action,data,provider=key){
  const buffer=Buffer.from(data);
  if(!['Protect','Unprotect'].includes(action))throw Error('无效的凭据操作。');
  const op=keyOperation.then(()=>provider(action==='Protect'));
  keyOperation=op.then(()=>{},()=>{});
  const secret=await op.catch(()=>{throw Error('无法访问 macOS 钥匙串，原凭据保持不变。');});
  try{
    if(action==='Protect'){
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv);
      cipher.setAAD(header);
      const encrypted=Buffer.concat([cipher.update(buffer),cipher.final()]);
      return Buffer.concat([header,iv,cipher.getAuthTag(),encrypted]);
    }
    const offset=header.length;
    if(buffer.length<offset+28||!buffer.subarray(0,offset).equals(header))throw Error('Invalid vault');
    const cipher=createDecipheriv('aes-256-gcm',secret,buffer.subarray(offset,offset+12));
    cipher.setAAD(header);
    cipher.setAuthTag(buffer.subarray(offset+12,offset+28));
    return Buffer.concat([cipher.update(buffer.subarray(offset+28)),cipher.final()]);
  }catch{throw Error('无法解密本机凭据，请用当前 Mac 的钥匙串。原文件已保留。');}
  finally{secret.fill(0);}
}

export function desktopBorn(text,now=Date.now()){
  // Match only the desktop's main binary. The ps output never includes user arguments.
  const starts=[];
  for(const line of text.split('\n')){
    const m=/^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+\/.*\/(?:Codex|ChatGPT)\.app\/Contents\/MacOS\/(?:Codex|ChatGPT)\s*$/u.exec(line);
    if(!m||+m[3]>59||+m[4]>59)continue;
    const at=Math.floor(now/1000)-((Number(m[1]||0)*24+Number(m[2]||0))*3600+Number(m[3])*60+Number(m[4]));
    if(at>0)starts.push(at);
  }
  return starts.length?Math.min(...starts):0;
}
export async function macDesktopStart(signal){
  try{
    const {stdout}=await exec('/bin/ps',['-U',String(process.getuid()),'-o','etime=,comm='],{signal,timeout:3000,maxBuffer:2*1024*1024});
    return desktopBorn(stdout);
  }catch{return 0;}
}

export async function macProcesses(){
  // No command arguments: process options can contain sensitive content.
  const {stdout}=await exec('/bin/ps',['-axo','pid=,ppid=,rss=,%cpu=,comm='],{timeout:4000,maxBuffer:4*1024*1024});
  const items=[];
  for(const line of stdout.split('\n')){
    const m=/^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.,]+)\s+(.+)\s*$/u.exec(line);
    if(!m)continue;
    const name=posix.basename(m[5]).trim();
    if(!/^(Pico|Codex|codex|Claude|claude|adb|ios|appium|wechatwebdevtools|HBuilderX|Xcode|node)$/iu.test(name))continue;
    items.push({pid:+m[1],parent:+m[2],memory:Math.round(+m[3]/1024),cpu:Number(m[4].replace(',','.'))||0,
      name,kind:/^(adb|ios|appium)$/i.test(name)?'设备':'应用'});
  }
  return {items,checkedAt:Date.now()};
}
