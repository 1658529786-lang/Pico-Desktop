import {basename,dirname,extname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,realpath,lstat,writeFile,readFile,copyFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {inside,systemEnv,runtimePaths} from './config.mjs';
import {documentLinks,hasCredentials} from '../shared/prd-links.mjs';
const run=promisify(execFile);
const max=64*1024**2;
const suffixes=new Set('txt md markdown csv tsv json yaml yml html htm xml log rst adoc tex org sql ini toml rtf doc docx docm xls xlsx xlsm ppt pps pptx pptm ppsx pdf odt ods odp xmind eml jpg jpeg png gif bmp tiff tif webp'.split(' '));
const pictures=/^\.(?:gif|png|jpe?g|webp|bmp|tiff?)$/i;
export const fileFilters=[{name:'需求文档、表格、图片与文本',extensions:[...suffixes]},{name:'所有文件',extensions:['*']}];
const sha=data=>createHash('sha256').update(data).digest('hex');
export async function addMaterials(store,inputs){
  if(!Array.isArray(inputs)||inputs.length>12)throw Error('一次最多选择 12 个附件。');
  const rows=[];let bytes=0;
  for(const input of inputs){
    const id=randomUUID(),paste=input.bytes instanceof Uint8Array;
    const name=paste?'粘贴的截图.png':basename(input.path);
    const ext=extname(name).toLowerCase();
    if(!paste&&/\.(?:bat|cmd|dll|com|lnk|ps1|exe|msi|vbs|scr|url|reg|jar|appx|cpl|hta|desktop)$/i.test(name))throw Error('请提供文档、截图或需求正文。');
    const info=paste?null:await lstat(input.path);
    if(info&&!info.isFile())throw Error('请选择普通文件，不能选择链接或文件夹。');
    const size=paste?input.bytes.length:info.size;
    if(!size||size>max||(bytes+=size)>2*max)throw Error('附件不能为空。每份最多 64 MB，合计最多 128 MB。');
    if(paste&&!Buffer.from(input.bytes.slice(0,8)).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('请粘贴 PNG 截图或直接选择文件。');
    rows.push({id,name,ext,size,kind:pictures.test(ext)?'image':ext==='.xlsx'?'sheet':'file',
      ...(paste?{bytes:input.bytes}:{path:input.path,mtime:info.mtimeMs,ino:info.ino})});
  }
  const held=[...store.values()].reduce((a,b)=>a+(b?.bytes?.length||0),0);
  if(store.size+rows.length>100||held+rows.reduce((a,b)=>a+(b?.bytes?.length||0),0)>2*max)
    throw Error('待提交附件过多，请移除不再需要的附件。');
  for(const row of rows)store.set(row.id,row);
  return rows.map(({id,name,size,kind})=>({id,name,size,kind,...(process.platform==='darwin'&&!!store.get(id)?.path&&suffixes.has(store.get(id).ext.slice(1))&&{preview:true})}));
}
export function selection(store,ids=[]){
  if(!Array.isArray(ids)||ids.length>12||new Set(ids).size!==ids.length)throw Error('一次最多提交 12 份不同的材料。');
  let bytes=0;
  return ids.map(id=>{
    const item=store.get(id);
    if(!item?.id)throw Error('附件已失效，请重新选择。');
    if((bytes+=item.size)>2*max)throw Error('附件合计不能超过 128 MB。');
    return item;
  });
}
export async function localFolder(workspace,...parts){
  const root=await realpath(workspace);let dir=root;
  for(const part of parts){
    const parent=dir;dir=join(dir,part);
    if(dirname(dir)!==parent||!inside(root,dir))throw Error('材料存放位置无效。');
    await mkdir(dir).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await lstat(dir)).isDirectory()||relative(dir,await realpath(dir))!=='')throw Error('材料目录不能指向其他位置。');
  }
  return dir;
}
function checkLinks(text){
  const links=documentLinks(text);
  if(links.some(url=>{try{return hasCredentials(new URL(url));}catch{return true;}}))
    throw Error('请使用不含凭据的需求链接，或直接上传文档。');
  return links.length?documentLinks(text,{targetsOnly:true}):links;
}
async function officeDocument(rt,file,kind,signal){
  const folder=join(rt,'..','office'),java=process.platform==='darwin'?join(runtimePaths(rt).java||'/usr','bin/java'):join(rt,'jdk/bin/java.exe');
  try{
    const {stdout}=await run(java,['-Xms16m','-Xmx384m','-Djava.awt.headless=true','-Dfile.encoding=UTF-8',
      '-cp',process.platform==='darwin'?'.:*':'.;*','PicoOffice',file,kind],{cwd:folder,windowsHide:true,signal,timeout:60000,maxBuffer:8*1024*1024,env:systemEnv()});
    const frame=/\nPICO-OFFICE (\d+) (\d+)\r?\n/.exec(stdout);
    if(!frame||+frame[1]>20)throw Error();
    const stem=basename(file,extname(file));
    return {text:stdout.slice(frame.index+frame[0].length).replaceAll('\r','\n').trim(),
      images:Array.from({length:+frame[1]},(_,i)=>stem+'-'+(i+1)+'.png'),
      notes:+frame[2]?['旧版文档中有图像无法读取']:[]};
  }catch(err){
    signal?.throwIfAborted();
    if(err.code==='ENOENT')throw Error('缺少旧版 Office 文档读取组件，请修复 Pico 安装。');
    throw Error('旧版文档格式无法读取。请检查加密和文件完整性，或直接提供截图、PDF 或正文。');
  }
}
const reader=fileURLToPath(new URL('../template/work/read-pico-material.py',import.meta.url));
export async function prepareMaterials({rt,workspace,body,files,signal,script=reader}){
  const text=String(body.text||'').trim();
  if(!text&&!files.length)throw Error('请粘贴需求文字、链接或添加附件。');
  if(text.length>1200000)throw Error('正文超过 120 万字，请拆分后提交。');
  const links=checkLinks(text);
  const parts=text?[text]:[],images=[],warnings=[],sources=[];
  let dir,workbook;
  if(files.length||text.length>200000||/https?:\/\//i.test(text)){
    dir=await localFolder(workspace,'outputs','prd-inbox','pico-'+randomUUID());
    if(text)await writeFile(join(dir,'输入.md'),text,{flag:'wx'});
  }
  const py=runtimePaths(rt).python;
  for(const [i,entry] of files.entries()){
    signal?.throwIfAborted();
    const ext=/^\.[a-z0-9]{1,12}$/.test(entry.ext)?entry.ext:'.txt';
    const file=join(dir,'source-'+(i+1)+ext);
    if(entry.path){
      const meta=await lstat(entry.path);
      if(!meta.isFile()||entry.mtime!==meta.mtimeMs||entry.ino!==meta.ino||entry.size!==meta.size)throw Error('附件在选择后发生变化，请重新选择。');
      await copyFile(entry.path,file,constants.COPYFILE_EXCL);
      const after=await lstat(entry.path);
      if(after.mtimeMs!==meta.mtimeMs||after.ino!==meta.ino||entry.size!==(await lstat(file)).size)throw Error('读取期间附件发生变化，请重新选择。');
    }else await writeFile(file,entry.bytes,{flag:'wx'});
    const data=await readFile(file);
    sources.push({name:entry.name,file:basename(file),sha256:sha(data)});
    const legacy=data.subarray(0,5).toString('ascii')==='{\\rtf'?'rtf':
      data.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1'&&['.doc','.xls','.ppt','.pps'].includes(ext)?(ext==='.pps'?'ppt':ext.slice(1)):null;
    if(ext==='.xlsx'&&files.length===1&&!text&&(body.sheet||body.range)){
      workbook={path:file,sheet:body.sheet,range:body.range};continue;
    }
    let parsed;
    if(legacy)parsed=await officeDocument(rt,file,legacy,signal);
    else{
      if(!py)throw Error('未找到随包的文档读取器，请修复 Pico 安装。');
      try{
        const {stdout}=await run(py,['-I','-B',script,file],{cwd:dir,windowsHide:true,signal,timeout:90000,maxBuffer:10*1024*1024,
          env:{...systemEnv(),PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}});
        parsed=JSON.parse(stdout);
      }catch{signal?.throwIfAborted();throw Error('读取附件 '+(i+1)+' 超时或未完成，请检查文件能否正常打开。');}
    }
    if(parsed.error)throw Error('附件 '+(i+1)+' · '+parsed.error);
    if(parsed.text)checkLinks(parsed.text);
    if(parsed.text)parts.push((files.length===1&&!text?'':'附件 '+(i+1)+'\n')+parsed.text);
    if(parsed.notes?.length)warnings.push(...parsed.notes);
    for(const name of parsed.images||[]){
      if(!/^source-\d+-\d+\.png$/.test(name))throw Error('图片文件名无效。');
      images.push(join(dir,name));
    }
  }
  const full=parts.join('\n\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,' ').trim();
  if(full.length>1200000||images.length>20)throw Error('材料过多，请按主题分批提交。原件没有被修改。');
  if(dir){
    await writeFile(join(dir,'sources.json'),JSON.stringify(sources,null,2),{flag:'wx'});
    if(full)await writeFile(join(dir,'内容.md'),full,{flag:'wx'});
  }
  return {full,images,warnings,links,workbook,dir,reference:dir?relative(workspace,dir).replaceAll('\\','/'):'',sources};
}
