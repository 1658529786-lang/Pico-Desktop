// Keep the original Microsoft distribution and notices together. Never change
// Windows execution policy or register a system-wide shell.
import {existsSync,lstatSync,readdirSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';
import {cache,image,from,vendorPath,run,z7,extract,verify} from './paths.mjs';

const archive='PowerShell-7.7.1-win-x64.zip';
const digest='8f4c3878c8da9a5a599c23294fd585ab3c4269a4ec140cf18b7904cdca132a48';

export function preparePwsh(){
  const src=verify(from(join(cache,archive),vendorPath(archive)),digest);
  const dest=join(image,'pwsh');
  const list=run(z7,['l','-ba','-slt','-sccUTF-8',src]);
  const sizes=new Map([...list.matchAll(/^Path = (.*)\r?\nFolder = -\r?\nSize = (\d+)/gm)].map(([,name,size])=>[name.replaceAll('\\','/'),Number(size)]));
  if(sizes.size!==810||!['LICENSE.txt','ThirdPartyNotices.txt','pwsh.exe'].every(f=>sizes.has(f)))throw Error('PowerShell 归档清单与锁定版本不符');
  if(existsSync(dest)&&(lstatSync(dest).isSymbolicLink()||readdirSync(dest,{recursive:true,withFileTypes:true}).some(e=>e.isSymbolicLink())))throw Error('PowerShell 输出目录不能使用链接');
  extract(src,dest);
  const names=readdirSync(dest,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>relative(dest,join(e.parentPath,e.name)).replaceAll('\\','/'));
  if(names.length!==sizes.size||names.some(f=>sizes.get(f)!==statSync(join(dest,f)).size))throw Error('PowerShell 目录不完整或混有其他文件，请使用干净的构建缓存');
  return names.map(f=>'pwsh/'+f);
}
