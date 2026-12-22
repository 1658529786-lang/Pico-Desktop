import {macPaths,macProgram,macVault} from './macos.mjs';
import {hudOptions} from '../shared/hud-options.mjs';
import {execFile} from 'node:child_process';
import {existsSync, realpathSync, statSync} from 'node:fs';
import {readFile, writeFile, mkdir, rename, stat, lstat, realpath, readdir, copyFile, unlink} from 'node:fs/promises';
import {join, resolve, relative, isAbsolute, dirname, delimiter} from 'node:path';
import {randomUUID, createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {defaults, spec, groups, validPort, isId} from '../shared/schema.mjs';
import {wechatDirectory,hbuilderDirectory,browserCandidates,wechatVersion,isPinnedIde} from '../shared/local-tools.mjs';
import {verifiedDir} from './note-policy.mjs';
import {loginKeys,usernameKeys,legacyLogin,webAccounts} from '../shared/web-accounts.mjs';

export const powershell = join(process.env.SystemRoot || process.env.WINDIR || join(process.env.SystemDrive || resolve('/'),'Windows'), 'System32/WindowsPowerShell/v1.0/powershell.exe');
export const hash = data => createHash('sha256').update(data).digest('hex');
export const inside = (base, path) => {
  const rel = relative(resolve(base), resolve(path));
  return !isAbsolute(rel) && !/^\.\.(?:[\\/]|$)/.test(rel);
};
export async function readJson(file, otherwise = null) {
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return otherwise; }
}
const pendingWrites=new Map();
// Windows may briefly deny a replacement while another process reads the
// current snapshot. Keep the previous complete file visible throughout.
async function replaceSnapshot(tmp,file){
  for(let attempt=0;;attempt++){
    try{await rename(tmp,file);return;}
    catch(e){
      if(process.platform!=='win32'||attempt>=8||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e;
      await delay(Math.min(10*2**attempt,160));
    }
  }
}
async function writeSnapshot(file, data) {
  await mkdir(dirname(file),{recursive:true});
  const tmp = file+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(tmp, data, {flag:'wx', mode:0o600, flush:true});
    await replaceSnapshot(tmp,file);
  } finally { await unlink(tmp).catch(()=>{}); }
}
export async function atomic(file,data){
  // A delayed progress update must never replace a newer pause or receipt.
  const path=resolve(file),key=process.platform==='win32'?path.toLowerCase():path;
  const previous=pendingWrites.get(key);
  const next=previous?previous.catch(()=>{}).then(()=>writeSnapshot(path,data)):writeSnapshot(path,data);
  pendingWrites.set(key,next);
  try{await next;}
  finally{if(pendingWrites.get(key)===next)pendingWrites.delete(key);}
}

// Keep both the input and the result off the command line. DPAPI is shared with
// the bundled standalone Node process which serves Codex even after the UI exits.
export function dpapi(action, bytes) {
  if(process.platform==='darwin')return macVault(action,bytes);
  if(!['Protect','Unprotect'].includes(action))throw Error('Windows 加密操作无效。');
  const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String([Console]::In.ReadToEnd())
$d=[Security.Cryptography.ProtectedData]::${action}($b,[Text.Encoding]::UTF8.GetBytes('Pico v1'),[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($d))`;
  return new Promise((accept,reject)=>{
    const child = execFile(powershell,['-NoLogo','-NonInteractive','-NoProfile','-Command',script],{windowsHide:true,timeout:15000,maxBuffer:16*1024**2},
      (err,out)=> err || !out.trim() ? reject(new Error('当前进程无法使用 Windows 加密配置。请在 Pico 中复查账户和项目授权，原设置已保留。')) : accept(Buffer.from(out.trim(),'base64')));
    child.stdin.on('error',()=>{});
    child.stdin.end(bytes.toString('base64'));
  });
}
export async function decrypt(vault) {
  return vault ? JSON.parse((await dpapi('Unprotect', Buffer.from(vault,'base64'))).toString('utf8')) : {};
}
export const configFile = home => join(home,'settings.json');
export function personal(config,home){
  Object.defineProperty(config,'personalDir',{value:home,configurable:true});
  return config;
}
export async function loadConfig(home) {
  const doc = await readJson(configFile(home));
  if (!doc) return null;
  if (doc.version !== 1 || !doc.options?.workspace || !Array.isArray(doc.options.enabled)) throw new Error('无法读取配置版本。原设置已保留。');
  const secrets = await decrypt(doc.vault);
  // v1.0.3 used a single token username for QA and an already encrypted
  // staging password. Keep its old pairing limited to staging only.
  if(secrets[legacyLogin[1]]&&!secrets[legacyLogin[2]]&&secrets.AUTOMATED_TEST_TOKEN_USERNAME)
    secrets[legacyLogin[2]]=secrets.AUTOMATED_TEST_TOKEN_USERNAME;
  const values={...doc.options.values,...secrets};
  // Legacy interactive overrides would skip the normal session lookup. Discard
  // them in memory on load. The next regular save drops them from the file.
  delete values.HOSPITAL_HN_QA_MANAGE_INTERACTIVE;
  delete values.HOSPITAL_HN_QA_CONSUMER_INTERACTIVE;
  return personal({...defaults,...doc.options,hud:hudOptions(doc.options?.hud),hudPath:'',startAgent:false,values},home);
}
// Preserve encrypted settings verbatim before changing any persisted paths.
export async function backupSettings(home){
  const source=configFile(home),target=join(home,'recovery'),info=await lstat(source).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!info)return '';
  if(!info.isFile()||info.nlink!==1||info.size>4*1024*1024)throw Error('设置文件不是独立的普通文件，请先检查原文件。');
  await mkdir(target,{recursive:true});
  if(!(await lstat(target)).isDirectory()||!inside(await realpath(home),await realpath(target)))throw Error('恢复目录不能是链接。');
  const data=await readFile(source),dest=join(target,'settings-'+randomUUID()+'.json.bak');
  await writeFile(dest,data,{flag:'wx',mode:0o600,flush:true});
  if(hash(await readFile(dest))!==hash(data)||hash(await readFile(source))!==hash(data))throw Error('设置文件已变化，已停止迁移。');
  return dest;
}
const isProgram=p=>{if(process.platform==='darwin')return macProgram(p);try{return typeof p==='string'&&isAbsolute(p)&&/\.exe$/i.test(p)&&statSync(p).isFile();}catch{return false;}};
const replaceableTools=new Set(['ANDROID_HOME','JAVA_HOME','APPIUM_MCP_NODE_MODULES','HOSPITAL_IOS_GO_IOS',
  'HOSPITAL_IOS_INSPECTOR_PYTHON','QA_BROWSER_EXECUTABLE','MINIAPP_MINIUM_PYTHON','QA_WECHAT_DEVTOOLS_DIR','PRD_SPREADSHEET_PYTHON',
  'HOSPITAL_WHITEBOX_JAVA_HOME','HOSPITAL_WHITEBOX_MAVEN_HOME','HOSPITAL_WHITEBOX_JARS','HOSPITAL_BFF_PNPM_TARBALL']);
export function rebaseOptions(current,workspace){
  const prev=current.workspace;
  const moved=!!prev&&relative(prev,workspace)!=='';
  const values={...current.values},config={...current,values,workspace},adjusted=[],missing=[];
  if(moved)adjusted.push('工作目录');
  for(const key of ['codex','hudPath']){
    if(config[key]&&!isProgram(config[key])){config[key]='';adjusted.push(key==='codex'?'Codex':'Pico HUD');}
  }
  for(const [key,path] of Object.entries(values)){
    const field=spec.get(key);
    if(!['file','folder'].includes(field?.type)||!path)continue;
    if(moved&&isAbsolute(path)&&inside(prev,path)){
      const next=join(workspace,relative(prev,path));
      if(inside(workspace,next)){values[key]=next;adjusted.push(field.label);}
    }
    if(!existsSync(values[key])){
      if(replaceableTools.has(key)){delete values[key];adjusted.push(field.label);}
      else if(!['QA_SERVICE_DB','PRD_SPREADSHEET_INBOX','QA_SERVICE_RECONCILIATION_DIR','TEST_DATA_POOL_DIR'].includes(key))missing.push(field.label);
    }
  }
  return {config,adjusted:[...new Set(adjusted)],missing};
}
export function publicConfig(config) {
  if (!config) return null;
  const values={}, saved=[];
  for(const [k,v] of Object.entries(config.values)) {
    if (spec.get(k)?.type==='secret') { if(v) saved.push(k); }
    else if(spec.has(k)) values[k]=v;
  }
  return {...config,values,saved};
}
export function normalize(input, current = null) {
  if (!input || typeof input !== 'object' || !['bundled','existing'].includes(input.mode)) throw new Error('请先选择项目。');
  const o = Object.fromEntries(Object.keys(defaults).map(k=>[k,input[k] ?? current?.[k] ?? defaults[k]]));
  o.hud=hudOptions(o.hud,true);
  // Legacy program paths and autostart flags are never executed.
  o.hudPath='';o.startAgent=false;
  if(!o.values||typeof o.values!=='object'||Array.isArray(o.values))throw Error('配置字段无效。');
  if(!Array.isArray(o.enabled) || !o.enabled.every(k=>Object.hasOwn(groups,k))) throw new Error('启用模块无效。');
  if(!['qa','stage','product'].includes(o.environment) || !['light','system','dark'].includes(o.appearance) ||
      !['normal','small'].includes(o.compact) || ![3,5,10,30].includes(o.refresh) || !validPort(o.port) || Number(o.port)<1024 ||
      ['overlay','agentHud','startAgent','minimizeTray','motion','autoSetup','syncNotes'].some(k=>typeof o[k]!=='boolean') ||
      typeof o.subject!=='string' || o.subject.length>48 || (o.pinnedTask && !isId(o.pinnedTask))) throw new Error('请核对环境、显示方式、刷新时间和服务端口。');
  o.port=Number(o.port);
  o.subject=o.subject.trim();
  for(const key of ['workspace','codex','hudPath']) {
    if(typeof o[key]!=='string' || (o[key] && (!isAbsolute(o[key])||/[\r\n\0]/.test(o[key])))) throw new Error('请选择有效的本机绝对路径。');
  }
  for(const key of ['codex','hudPath']) if(o[key] && !isProgram(o[key])) throw new Error('找不到所选程序，请选择本机可执行文件。');
  const values = {};
  const changed = current && (o.mode!==current.mode || o.mode==='existing' && relative(current.workspace,o.workspace)!=='');
  for (let [k, {type,label}] of spec) {
    let v=Object.hasOwn(o.values,k) ? o.values[k] : changed ? '' : current?.values[k] || '';
    if (v===null || v==='') continue;
    if (typeof v!=='string' || v.length>16384 || /[\r\n\0]/.test(v)) throw new Error(label+' 含有无效字符。');
    if(type!=='secret' || k==='GITLAB_PAT'||usernameKeys.has(k)) v=v.trim();
    if(loginKeys.has(k)&&!v.trim())continue;
    if(!v) continue;
    if(type==='port'&&!validPort(v)) throw new Error(label+' 应为 1 至 65535。');
    if(type==='flag'&&!['0','1'].includes(v)) throw new Error(label+' 的开关无效。');
    if(['file','folder'].includes(type)&&!isAbsolute(v)) throw new Error(label+' 需要绝对路径。');
    if(type==='url') {
      const url = URL.parse(v);
      if(!url || k==='IOS_WEBVIEW_CDP_URL'&&url.protocol!=='http:' || url.username || url.password || url.search || url.hash || !['https:','http:'].includes(url.protocol) ||
        (url.protocol==='http:' || k==='IOS_WEBVIEW_CDP_URL') && !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) {
        throw new Error(label+' 需使用 HTTPS 或本机调试地址，不能带凭据或参数。');
      }
    }
    if(k==='GITLAB_PAT' && (/[\s\x00-\x1f]/u.test(v) || v.length>1024)) throw new Error('GitLab 令牌格式无效。');
    if(k==='TEST_IPHONE_UDID'&&!/^[A-Za-z0-9-]{4,80}$/.test(v))throw Error('请核对 iPhone UDID，或从设备卡片选择。');
    values[k]=v;
  }
  // A replacement username must never silently inherit a different identity's password.
  for(const a of webAccounts){
    if(!changed&&current?.values[a.username]&&values[a.username]!==current.values[a.username]&&
       !Object.hasOwn(o.values,a.password))delete values[a.password];
    if(a.id==='yc.consumer-admin.shared'&&[a.username,a.password].some(k=>Object.hasOwn(o.values,k))){
      delete values[legacyLogin[1]];delete values[legacyLogin[2]];
    }
  }
  o.values=values;
  if(changed) o.pinnedTask='';
  return o;
}
// Display changes leave the DPAPI vault, project and session caches untouched.
export async function saveDisplay(home,config,keys){
  const file=configFile(home),doc=await readJson(file);
  if(doc?.version!==1||!doc.options||typeof doc.vault!=='string')throw Error('个人设置已变化，请重新打开设置。');
  for(const k of keys){
    if(!['pinnedTask','overlay','appearance','motion','minimizeTray','compact','agentHud','hud'].includes(k))throw Error('显示选项无效。');
    doc.options[k]=config[k];
  }
  await atomic(file,JSON.stringify(doc,null,2));
}
export async function saveConfig(home, config) {
  const options=publicConfig(config);
  const secret=Object.fromEntries(options.saved.map(k=>[k,config.values[k]]));
  delete options.saved;
  const vault = Object.keys(secret).length ? (await dpapi('Protect',Buffer.from(JSON.stringify(secret)))).toString('base64') : '';
  if(existsSync(join(home,'本地数据','web-login'))){
    const {discardChangedLogins}=await import('./web-login.mjs');
    const before=await loadConfig(home).catch(()=>null);
    await discardChangedLogins(home,before,config);
  }
  await atomic(configFile(home),JSON.stringify({version:1,options,vault},null,2));
}
export async function validateProject(dir) {
  if(!dir || !isAbsolute(dir) || !existsSync(dir)) throw new Error('请选择已存在的测试项目。');
  const root=await realpath(dir);
  for(const item of ['agent.mjs','regression-mcp.mjs','qa-service.mjs','AGENTS.md','cases','work/chat-prd.mjs']) {
    const entry=await lstat(join(root,item)).catch(()=>null);
    if(!entry || !(item==='cases' ? entry.isDirectory() : entry.isFile()) || !inside(root,await realpath(join(root,item)))) {
      throw new Error('项目缺少 '+item+'，请选择 app自动化 的根目录。');
    }
  }
  return root;
}

// Reject a junction before creating any subfolder through it. Keep the
// verified ancestors for this one pass over the template.
async function managedFolder(base,folder,checked){
  if(!inside(base,folder))throw Error('内置项目目录越界。');
  const paths=[];
  for(let dir=folder;!checked.has(dir);dir=dirname(dir)){
    if(dir===dirname(dir))throw Error('项目目录无效。');
    paths.push(dir);
  }
  for(const path of paths.reverse()){
    await mkdir(path).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await lstat(path)).isDirectory()||!inside(await realpath(base),await realpath(path)))
      throw new Error('内置项目包含外部目录链接。');
    checked.add(path);
  }
}

// Only upgrade unmodified template files. Never touch a selected external project,
// the operator's .env, evidence, private notebooks or a locally modified script.
export async function provision(template, workspace) {
  workspace=resolve(workspace);
  const manifest=await readJson(join(template,'manifest.json'));
  if (!manifest?.files?.['agent.mjs']) throw new Error('内置项目清单不可用。请修复安装。');
  await mkdir(workspace,{recursive:true});
  if ((await lstat(workspace)).isSymbolicLink()) throw new Error('内置项目目录不能是链接。');
  const file=join(workspace,'.pico-manifest.json');
  const checked=new Set([workspace]);
  if(existsSync(file)&&!(await lstat(file)).isFile())throw Error('内置项目清单不能是链接。');
  const before=await readJson(file,{files:{}});
  for(const dir of ['cases','outputs/tasks','outputs/runs','outputs/prd-inbox','work/external']) await managedFolder(workspace,join(workspace,dir),checked);
  // A clean public starter must never replace an existing private installation.
  if(manifest.publicStarter&&before?.files?.['agent.mjs']&&!before.publicStarter){
    if(before.version!==manifest.version)await atomic(file,JSON.stringify({...before,version:manifest.version}));
    return [];
  }
  const next={version:manifest.version,files:{},...(manifest.publicStarter?{publicStarter:true}:{}),...(manifest.team?{team:manifest.team}:{})}, modified=[];
  for(const [name,expected] of Object.entries(manifest.files)) {
    const dest=join(workspace,name);
    if(!inside(workspace,dest)||!inside(template,join(template,name))) throw new Error('项目清单路径不合法。');
    await managedFolder(workspace,dirname(dest),checked);
    const info=await lstat(dest).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if(info && !info.isFile()) throw new Error('项目文件被文件夹或链接占用。');
    const prior=info && hash(await readFile(dest));
    if(prior && prior!==expected && prior!==before.files[name]) {
      modified.push(name);
      if(before.files[name]) next.files[name]=before.files[name];
      continue;
    }
    if(prior!==expected) {
      const source=await readFile(join(template,name));
      if(hash(source)!==expected) throw new Error('内置项目校验失败，请修复安装。');
      await atomic(dest,source);
    }
    next.files[name]=expected;
  }
  await atomic(file,JSON.stringify(next));
  return modified;
}
export function findBinary(name, ...options) {
  const paths=(process.env.PATH || '').split(delimiter).filter(p=>p&&isAbsolute(p)).map(p=>join(p,name));
  return [...options,...paths].find(isProgram) || '';
}
export function runtimePaths(rt,env=process.env) {
  if(process.platform==='darwin')return macPaths(rt,env);
  const pick=(...paths)=>paths.filter(Boolean).find(existsSync)||'';
  const user=env.USERPROFILE||homedir(),local=env.LOCALAPPDATA||join(user,'AppData','Local');
  return {
    node:join(rt,'node','node.exe'), git:pick(join(rt,'git','cmd','git.exe'),...(env.PATH||env.Path||'').split(delimiter).filter(p=>p&&isAbsolute(p)).map(p=>join(p,'git.exe'))),
    codex:pick(join(rt,'..','codex/package/vendor/x86_64-pc-windows-msvc/bin/codex.exe')),
    pwsh:pick(join(rt,'..','pwsh','pwsh.exe')),
    sdk:pick(join(rt,'android'),join(local,'Android','Sdk')),
    java:pick(join(rt,'jdk'),env.JAVA_HOME),
    jdk8:pick(join(rt,'jdk8')), jars:pick(join(rt,'jars')), maven:pick(join(rt,'maven')),
    python:pick(join(rt,'python','python.exe')), ios:pick(join(rt,'ios','ios.exe')),
    modules:join(rt,'node_modules'), pnpm:pick(join(rt,'pnpm.tgz')),
    dms:pick(join(env.CODEX_HOME||join(user,'.codex'),'skills','dms-readonly','scripts','dms.mjs')),
    wechat:wechatDirectory(env),hbuilder:hbuilderDirectory(env),
    ...browserCandidates(env,rt),
  };
}
export function systemEnv(base=process.env){
  const allowed = /^(?:path|systemroot|systemdrive|windir|temp|tmp|comspec|userprofile|homedrive|homepath|localappdata|appdata|programdata|pathext|programfiles(?:\(x86\))?|commonprogramfiles|programw6432|number_of_processors|processor_architecture|os|username|userdomain|computername|lang|codex_thread_id|codex_home|home|tmpdir|user|logname|lc_all|__pslockdownpolicy)$/i;
  return Object.fromEntries(Object.entries(base).filter(([k])=>allowed.test(k)));
}
export function executionEnv(rt, config, base = process.env, kind = '') {
  const p=runtimePaths(rt,base);
  const env=systemEnv(base);
  for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
  const inherits={PICO_RUNTIME_DIR:rt,PICO_PWSH:p.pwsh,PICO_WORKSPACE:config.workspace,ANDROID_HOME:p.sdk,JAVA_HOME:p.java,HOSPITAL_IOS_GO_IOS:p.ios,HOSPITAL_IOS_INSPECTOR_PYTHON:p.python,
    MINIAPP_MINIUM_PYTHON:p.python, PRD_SPREADSHEET_PYTHON:p.python,QA_DMS_SCRIPT:config.workspace&&existsSync(join(config.workspace,'work/dms-readonly.mjs'))?join(config.workspace,'work/dms-readonly.mjs'):p.dms,
    HOSPITAL_WHITEBOX_JAVA_HOME:p.jdk8, HOSPITAL_BFF_PNPM_TARBALL:p.pnpm,HOSPITAL_WHITEBOX_JARS:p.jars,HOSPITAL_WHITEBOX_MAVEN_HOME:p.maven,
    HBUILDERX_HOME:p.hbuilder,QA_WECHAT_DEVTOOLS_DIR:p.wechat,
    APPIUM_MCP_NODE_MODULES:p.modules, PICO_ANDROID_HELPERS:'1', NODE_PATH:p.modules, PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1',
    PYTHONNOUSERSITE:'1',LOCALE:'zh-CN',NO_COLOR:'1',APPIUM_SKIP_CHROMEDRIVER_INSTALL:'1'};
  for(const [k,v] of Object.entries(inherits)) if(v) env[k]=v;
  for(const [k,{group}] of spec) {
    if(group==='gitlab'||loginKeys.has(k)||!config.enabled.includes(group)) continue;
    const value=config.values[k] ?? base[k];
    if(value!==undefined && value!=='') env[k]=value;
  }
  // Applies to every child launched by Pico, including the untyped project
  // command and older configurations without a personal data directory.
  // Empty paths would let legacy runners auto-discover and launch a browser.
  env.PICO_BROWSER_MODE='codex-desktop';
  env.QA_BROWSER_EXECUTABLE='codex-desktop:';
  if(config.personalDir){
    env.PICO_DATA_DIR=config.personalDir;
    if(process.platform==='darwin'&&!config.values?.ANDROID_HOME){
      const own=join(config.personalDir,'本地数据','android','sdk-37.0.3');
      const ok=dir=>!!dir&&macProgram(join(dir,'platform-tools','adb'));
      if(!ok(env.ANDROID_HOME)&&ok(own))env.ANDROID_HOME=own;
    }
    const managedIde=join(config.personalDir,'本地数据','wechat',wechatVersion,...(process.platform==='darwin'?['wechatwebdevtools.app','Contents','MacOS']:[]));
    if(!isPinnedIde(env.QA_WECHAT_DEVTOOLS_DIR)&&isPinnedIde(managedIde))env.QA_WECHAT_DEVTOOLS_DIR=managedIde;
    if(!kind||['agent','mcp','service'].includes(kind))env.PICO_LOGIN_MODULE=new URL('./web-login.mjs',import.meta.url).href;
    env.PICO_LOCAL_STORE=join(config.personalDir,'本地数据');
    if(existsSync(join(config.personalDir,'.pico-data.json')))
      env.TEST_DATA_POOL_DIR ||= join(env.PICO_LOCAL_STORE,'test-data');
  }
  if(kind==='ios'&&env.TEST_IPHONE_UDID)env.PYMOBILEDEVICE3_UDID=env.TEST_IPHONE_UDID;
  if(config.personalDir&&config.syncNotes&&config.enabled.includes('gitlab')&&config.values.GITLAB_PAT){
    const vault=join(config.personalDir,'团队知识库');
    env.PICO_TEAM_VAULT=vault;
    env.PICO_PROJECT_KNOWLEDGE=join(vault,'项目知识');
    if(!config.values.QA_VERIFIED_NOTE_DIR)env.PICO_VERIFIED_NOTE_DIR=join(vault,verifiedDir);
  }
  if(!env.HOSPITAL_APP_SOURCE_REPO) {
    const uni=join(env.QA_EXTERNAL_DIR || join(config.workspace,'work/external'),'gitlab-audit/hospital-web/hospital-uni');
    if(existsSync(join(uni,'package.json'))) env.HOSPITAL_APP_SOURCE_REPO=uni;
  }
  const apiRepo=join(env.QA_EXTERNAL_DIR||join(config.workspace,'work/external'),'gitlab-audit/healthhospital/hospital-interface-web');
  if(existsSync(join(apiRepo,'.git')))env.QA_PHARMACY_INTERFACE_DIR=apiRepo;
  env.PATH=[dirname(p.node),p.pwsh&&dirname(p.pwsh),process.platform==='win32'&&dirname(powershell),p.git && dirname(p.git),p.python && dirname(p.python),env.JAVA_HOME&&join(env.JAVA_HOME,'bin'),process.platform==='darwin'&&'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    env.ANDROID_HOME&&join(env.ANDROID_HOME,'platform-tools'),base.PATH||base.Path].filter(Boolean).join(delimiter);
  return env;
}
export function scrub(value, config) {
  let text=String(value??'').replaceAll('找不到已配置的浏览器，请在 Pico 偏好设置中核对路径。','此脚本需要独立浏览器。请在 Codex 桌面会话中使用已授权的普通浏览器。');
  for(const [k,v] of Object.entries(config?.values || {})) if(spec.get(k)?.type==='secret'&&v) text=text.replaceAll(v,'••••');
  return text.replace(/\b(?:glpat-|sk-)[a-zA-Z0-9_.-]{6,}/gu,'••••')
    .replace(/(https?:\/\/)[^\s/@]+@/giu,'$1••••@')
    .replace(/(\b(?:bearer|basic)\s+)[A-Za-z0-9_~+./=-]{5,}/gi,'$1••••')
    .replace(/((?:(?:access|refresh|private|id|claim)[_-]?)?token|password|passcode|secret|api[_-]?key|authorization|(?:set-)?cookie)(["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\r\n,}]+)/gi,'$1$2••••')
    .replace(/\b1[3-9]\d{9}\b/g, s=>s.slice(0,3)+'****'+s.slice(7))
    .replace(/\b\d{17}[\dXx]\b/g,'[证件号]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi,'[邮箱]')
    .replace(/\b00008[\da-f]{3}-[\da-f]{12,}\b/gi,'[iPhone]');
}
