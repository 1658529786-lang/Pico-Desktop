import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,cpSync,readdirSync,statSync} from 'node:fs';
import {dirname,join,relative,resolve,delimiter,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';

export const desktop=fileURLToPath(new URL('..',import.meta.url));
export const root=dirname(resolve(desktop));
// Source verification also runs on macOS where LOCALAPPDATA is absent.
const localData=process.env.LOCALAPPDATA||join(homedir(),process.platform==='darwin'?'Library/Caches':'.cache');
export const cache=resolve(process.env.QAH_BUILD_CACHE||join(localData,'QAHD-build'));
export const image=join(cache,'image');
export const rt=join(image,'rt');
export const app=join(image,'resources','app');
export const dist=join(desktop,'dist');
export const version=JSON.parse(readFileSync(join(desktop,'package.json'),'utf8')).version;
export const exe=join(image,'Pico.exe');
export const z7=process.env.QAH_7ZIP||[join(localData,'Codex','miniapp-tools','7zip-26.06','7z.exe'),
  ...[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).map(p=>join(p,'7-Zip','7z.exe')),
  ...(process.env.PATH||'').split(delimiter).filter(p=>p&&isAbsolute(p)).map(p=>join(p,'7z.exe'))].find(existsSync)||'7z.exe';
export const hash=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
export const copy=(src,dst)=>{mkdirSync(dirname(dst),{recursive:true});cpSync(src,dst,{recursive:true});};
export function verify(file,digest) {
  if(!existsSync(file)) throw new Error('缺少构建输入 '+file);
  if(hash(file).toLowerCase()!==digest.toLowerCase()) throw new Error('SHA-256 校验失败 '+file);
  return file;
}
export function run(bin,args,opts={}) {
  return execFileSync(bin,args,{encoding:'utf8',windowsHide:true,stdio:'pipe',maxBuffer:10e6,...opts});
}
export function extract(src,out,items=[]) {
  mkdirSync(out,{recursive:true});
  run(z7,['x','-y','-bso0','-bsp0','-o'+out,src,...items]);
}
export function bulk(src,dst,exclude=[]) {
  mkdirSync(dst,{recursive:true});
  // Copy only new or changed files. Source and destination are never mirrored/deleted.
  try {run('robocopy.exe',[src,dst,'/E','/XJ','/R:2','/W:1','/MT:4','/NFL','/NDL','/NJH','/NJS','/NP','/XD','.git','__pycache__',...exclude,'/XF','*.pyc','*.pyo','.env','.npmrc','*.log','.DS_Store']);}
  catch(error) {if(!(error.status>=0 && error.status<=7)) throw error;}
}
export const vendorPath=(...parts)=>join(process.env.QAH_VENDOR||join(desktop,'vendor'),...parts);
export const from=(...choices)=>choices.find(x=>x&&existsSync(x))||choices[0];
