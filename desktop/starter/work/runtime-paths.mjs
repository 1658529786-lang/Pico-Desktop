import { existsSync, statSync, readFileSync, lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The installed desktop and original CLI share the same layout. Preserve the
// historic in-project cache unless the operator chose an external clone root.
export function externalRepo(...parts) {
  return join(process.env.QA_EXTERNAL_DIR || fileURLToPath(new URL('./external/', import.meta.url)), ...parts);
}

const requireModule = createRequire(import.meta.url);
const applications=(env,app,rel='MacOS')=>['/Applications',env.HOME&&join(env.HOME,'Applications')]
  .filter(Boolean).map(root=>join(root,app+'.app','Contents',rel));
export function browserCandidates(env = process.env, rt = runtimeDirectory(env)) {
  if(process.platform==='darwin'){
    const browser=name=>applications(env,name,'MacOS/'+name).find(file)||'';
    return {chrome:browser('Google Chrome'),edge:browser('Microsoft Edge')};
  }
  const folders = roots(env);
  const pick = (relative,exe) => [...folders.map(dir => join(dir,relative,exe)), ...pathDirs(env).map(dir => join(dir,exe))].find(file) || '';
  return {
    chrome: pick('Google/Chrome/Application','chrome.exe') || (rt && file(join(rt,'browser/chrome.exe')) ? join(rt,'browser/chrome.exe') : ''),
    edge: pick('Microsoft/Edge/Application','msedge.exe')
  };
}
export function configuredBrowser(env = process.env) {
  const path = env.QA_BROWSER_EXECUTABLE;
  if (path && !file(path)) throw new Error('找不到已配置的浏览器，请在 Pico 偏好设置中核对路径。');
  if (path) return path;
  const {chrome,edge} = browserCandidates(env);
  return chrome || edge || undefined;
}
export function loadChromium() {
  // The desktop sets NODE_PATH to its own runtime. Keep a standalone
  // project's explicit dependency and a local Codex installation usable.
  try { return requireModule('playwright').chromium; }
  catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  const rt = runtimeDirectory();
  const paths = [rt && join(rt,'node_modules/playwright'),process.env.USERPROFILE &&
    join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')];
  const location = paths.find(dir => dir && file(join(dir,'package.json')));
  if (!location) throw Error('未找到 Playwright，请从 Pico 打开当前项目或修复安装。');
  return requireModule(location).chromium;
}

export const hospitalAppSource = () => process.env.HOSPITAL_APP_SOURCE_REPO || externalRepo('gitlab-audit', 'hospital-web', 'hospital-uni');
export function frontendToolRoot(repo = hospitalAppSource(), env = process.env) {
  const installed = dir => !!dir && ['vue','typescript'].every(name => existsSync(join(dir,'node_modules',name,'package.json')));
  if (installed(repo)) return repo;
  const rt = runtimeDirectory(env);
  const bundled = rt && join(rt,'frontend');
  return installed(bundled) ? bundled : repo;
}
export function miniProject(region, env = process.env) {
  const manual = env['MINIAPP_' + region + '_PROJECT_PATH'];
  if (manual) return manual;
  const root = env.QA_EXTERNAL_DIR || fileURLToPath(new URL('./external/', import.meta.url));
  const dir = join(root, 'gitlab-audit', 'hospital-web', 'hospital-mini');
  return existsSync(join(dir, 'project.config.json')) ? dir : '';
}
export function miniPort(value, fallback) {
  if (value == null || value === '') return fallback;
  return /^\d{1,5}$/.test(String(value)) && Number(value) >= 1 && Number(value) <= 65535 ? Number(value) : null;
}

const roots = env => [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432,
  env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env.LOCALAPPDATA].filter(p => p && isAbsolute(p));
const pathDirs = env => (env.PATH || env.Path || '').split(delimiter).map(p => p.replace(/^"(.*)"$/, '$1')).filter(p => p && isAbsolute(p));
const file = path => { try { return !!path && isAbsolute(path) && statSync(path).isFile(); } catch { return false; } };
export function runtimeDirectory(env = process.env) {
  const candidates = [env.PICO_RUNTIME_DIR, resolve(dirname(process.execPath),'..'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA,'Programs','Pico','app','rt'), env.USERPROFILE && join(env.USERPROFILE,'Pico','app','rt')];
  return candidates.find(dir => dir && file(join(dir,'node',process.platform==='darwin'?'node':'node.exe')) && (process.platform==='darwin'||existsSync(join(dir,'node_modules')))) || '';
}
export function runtimeTool(envKey, subPath, executable, env = process.env) {
  if (env[envKey]) return file(env[envKey]) ? env[envKey] : '';
  const rt = runtimeDirectory(env);
  if(process.platform==='darwin'){
    executable=executable.replace(/\.exe$/i,'');
    subPath=subPath.replace(/\.exe$/i,'');
  }
  return [rt && join(rt, subPath), ...pathDirs(env).map(dir => join(dir, executable))].find(file) || '';
}
export function hbuilderDirectory(env = process.env) {
  if(process.platform==='darwin')return env.HBUILDERX_HOME||applications(env,'HBuilderX').find(dir=>file(join(dir,'HBuilderX')))||'';
  return env.HBUILDERX_HOME || [...roots(env).map(dir => join(dir, 'HBuilderX')), ...pathDirs(env)]
    .find(dir => file(join(dir,'HBuilderX.exe'))) || '';
}

export const wechatVersion = '1.06.2504010';
export function isPinnedIde(dir) {
  if(process.platform==='darwin'){
    if(!dir||!file(join(dir,'cli'))||basename(dir)!=='MacOS'||!dirname(dir).endsWith('.app/Contents'))return false;
    for(const pkg of ['Resources/app.nw/package.json','Resources/package.nw/package.json','MacOS/code/package.nw/package.json']){
      try{if(JSON.parse(readFileSync(join(dir,'..',pkg),'utf8')).version===wechatVersion)return true;}catch{}
    }
    return false;
  }
  if (!dir || !file(join(dir,'cli.bat'))) return false;
  try { return JSON.parse(readFileSync(join(dir,'code','package.nw','package.json'),'utf8').replace(/^\uFEFF/, '')).version === wechatVersion; }
  catch { return false; }
}
let registered = [], refreshed = 0, loading;
export function wechatDirectory(env = process.env, discovered = registered) {
  if (env.QA_WECHAT_DEVTOOLS_DIR) return env.QA_WECHAT_DEVTOOLS_DIR;
  if(process.platform==='darwin')return ['wechatwebdevtools','微信开发者工具'].flatMap(n=>applications(env,n)).find(isPinnedIde)||'';
  const standard = roots(env).flatMap(root => ['腾讯科技/微信开发者工具','Tencent/微信web开发者工具','Tencent/微信开发者工具',
    'Tencent/WeChat DevTools','微信web开发者工具','微信开发者工具','WeChat DevTools'].map(p => join(root,p)));
  const options = [...discovered,...standard,...pathDirs(env)].filter(dir => dir && isAbsolute(dir));
  const candidates = [...new Set(options.flatMap(p => [p,p+'-'+wechatVersion]))];
  return candidates.find(isPinnedIde) || '';
}
// Discover the running application and installer metadata without running any
// command read from the registry. Only the expected release is auto-selected.
export async function discoverWechat(env = process.env) {
  const known = wechatDirectory(env);
  if (known || process.platform !== 'win32' || Date.now() - refreshed < 60000) return known;
  if (!loading) loading = (async () => {
    const system = env.SystemRoot || env.WINDIR;
    if (!system || !isAbsolute(system)) return;
    const command = String.raw`[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference='SilentlyContinue'
Get-Process -Name wechatdevtools | Where-Object Path | ForEach-Object { Split-Path -Parent $_.Path } | Select-Object -Unique
Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' |
  Where-Object { $_.DisplayName -match '微信.*开发者工具|WeChat.*DevTools' } | ForEach-Object {
    if ($_.InstallLocation) { $_.InstallLocation }
    if ($_.DisplayIcon) { Split-Path -Parent (($_.DisplayIcon -replace ',[-0-9]+$','').Trim('"')) }
  }`;
    try {
      const {stdout} = await promisify(execFile)(join(system,'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoLogo','-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:5500,maxBuffer:65536});
      registered = stdout.split(/\r?\n/).filter(p => /^[a-z]:[\\/]/i.test(p)).slice(0,24);
    } catch { /* The user can select a portable IDE directly. */ }
    refreshed = Date.now();
  })().finally(() => { loading = null; });
  await loading;
  return wechatDirectory(env);
}

export function registeredVault(){return '';}
export function verifiedNotes(env=process.env){return env.QA_VERIFIED_NOTE_DIR||env.PICO_VERIFIED_NOTE_DIR||null;}
