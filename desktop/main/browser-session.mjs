// Read-only capability selection. Never return server text, env values or
// credentials. Missing, ambiguous or non-extension configurations keep the
// existing authorized desktop route; no browser is launched by this module.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {join,resolve,relative,win32} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {parse} from 'smol-toml';

export {sameBrowserRule,extensionCheck,extensionSteps} from './browser-policy.mjs';

const bundled=fileURLToPath(new URL('../extension/cli.js',import.meta.url));
const flags=new Set(['--extension','--background','--resume-session','--no-webmcp']);
const pairs=new Set(['--browser','--profile-dir-name','--session-name','--timeout-action','--timeout-navigation','--timeout-settle','--cdp-timeout']);
export function extensionIdentity(server){
  if(!server||server.enabled===false||server.url!=null||typeof server.command!=='string'||
      !Array.isArray(server.args)||!server.args.every(a=>typeof a==='string'&&a.length>0))return;
  const command=win32.basename(server.command).toLowerCase();
  const args=server.args.slice();
  if(['node','node.exe'].includes(command)){
    const entry=args.shift();
    if(!entry||!(win32.isAbsolute(entry)||entry.startsWith('/'))||
       relative(bundled,entry)!==''&&!/[\\/]@playwright[\\/]mcp[\\/]cli\.js$/iu.test(entry))return;
  }else if(['npx','npx.cmd'].includes(command)){
    if(['-y','--yes'].includes(args[0]))args.shift();
    if(!/^@playwright\/mcp(?:@(?:latest|\d+\.\d+\.\d+))?$/u.test(args.shift()||''))return;
  }else return;
  for(const tools of [server.enabled_tools,server.disabled_tools])
    if(tools!=null&&(!Array.isArray(tools)||!tools.every(t=>typeof t==='string')))return;
  for(const name of ['browser_tabs','browser_snapshot'])
    if(server.disabled_tools?.includes(name)||(server.enabled_tools&&!server.enabled_tools.includes(name)))return;
  const opts=new Map();
  for(let i=0;i<args.length;i++){
    const name=args[i];
    if(opts.has(name))return;
    if(flags.has(name))opts.set(name,true);
    else if(pairs.has(name)&&args[i+1]&&!args[i+1].startsWith('-'))opts.set(name,args[++i]);
    else return;
  }
  if(!['--extension','--background','--resume-session'].every(f=>opts.get(f)===true))return;
  const browser=opts.get('--browser'),profile=opts.get('--profile-dir-name'),session=opts.get('--session-name');
  if(!['chrome','msedge'].includes(browser)||!/^(?:Default|Profile [0-9]{1,6})$/u.test(profile||'')||
     !/^[a-zA-Z0-9_.-]{1,64}$/u.test(session||''))return;
  for(const [name,value] of opts)if(name.includes('timeout')&&!/^\d{1,8}$/.test(value))return;
  return {browser,profile,session};
}

async function readServer(file,cwd){
  let info;
  try{info=await lstat(file);}catch(e){if(e.code==='ENOENT')return;throw e;}
  if(!info.isFile()||info.size>1024*1024||relative(file,await realpath(file)))return false;
  const tables=parse(await readFile(file,'utf8')).mcp_servers;
  if(!tables)return;
  if(tables.playwright_extension!=null)return false;
  if(!Object.hasOwn(tables,'playwright-extension'))return;
  const server=tables['playwright-extension'];
  if(server?.cwd!=null&&(typeof server.cwd!=='string'||relative(cwd,resolve(server.cwd))))return false;
  return extensionIdentity(server)||false;
}
export async function registeredExtension(workspace,home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  try{
    const cwd=await realpath(workspace);
    const [project,global]=await Promise.all([readServer(join(cwd,'.codex','config.toml'),cwd),readServer(join(home,'config.toml'),cwd)]);
    if(project===false||global===false)return false;
    if(project&&global)return project.browser===global.browser&&project.profile===global.profile&&project.session===global.session;
    return Boolean(project||global);
  }catch{return false;}
}
