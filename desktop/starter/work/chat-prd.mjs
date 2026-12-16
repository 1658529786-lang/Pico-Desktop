// Local, generic PRD intake. Contains no company test material.
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join,relative,resolve,dirname,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const cwd=fs.realpathSync(process.cwd());
const valid=id=>typeof id==='string'&&/^chat-prd-[a-f0-9]{64}$/.test(id);
const digest=data=>createHash('sha256').update(data).digest('hex');
function folder(...parts){
  let current=cwd;
  for(const name of parts){
    current=join(current,name);
    if(!fs.existsSync(current))fs.mkdirSync(current);
    if(!fs.lstatSync(current).isDirectory()||relative(current,fs.realpathSync.native(current))!=='')throw Error('请检查任务目录。');
  }
  return current;
}
function pathFor(id,filename){
  if(!valid(id))throw Error('任务编号无效。');
  return join(folder('outputs','tasks',id),filename);
}
function read(path){
  const stat=fs.lstatSync(path);
  if(!stat.isFile()||stat.size>4*1024**2||stat.nlink!==1)throw Error('无法安全读取任务文件。');
  return JSON.parse(fs.readFileSync(path,'utf8'));
}
function load(id){
  const doc=read(pathFor(id,'requirement.json'));
  if(doc.taskId!==id||doc.picoStarter!==1)throw Error('请连接原项目后接续这项任务。');
  return doc;
}
export function list(limit=30){
  const tasks=[];
  for(const name of fs.readdirSync(folder('outputs','tasks')).filter(valid)){
    try{const {taskId,title,createdAt,scope}=load(name);tasks.push({taskId,title,createdAt,scope});}catch{}
  }
  tasks.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  return {total:tasks.length,tasks:tasks.slice(0,Number.isSafeInteger(limit)?Math.min(100,Math.max(1,limit)):30)};
}
function material(body){
  if(body.source){
    const u=URL.parse(body.source.reference);
    if(body.path||body.text!==undefined||body.source.kind!=='link'||!u||!['https:','http:'].includes(u.protocol)||
       u.username||u.password||body.source.reference.length>4096)throw Error('需求链接无效，请重新提交原文。');
    return body.source.text?.trim();
  }
  if(!body.path)return body.text?.trim();
  const file=resolve(body.path),inbox=folder('outputs','prd-inbox'),sub=relative(inbox,file);
  if(!sub||sub.startsWith('..'+sep)||isAbsolute(sub)||relative(file,fs.realpathSync.native(file))!==''||!fs.lstatSync(file).isFile())throw Error('请选择项目材料中的附件。');
  const python=process.env.PRD_SPREADSHEET_PYTHON;
  if(!python||!isAbsolute(python))throw Error('需要内置文档读取器。');
  const script=fileURLToPath(new URL('./read-pico-material.py',import.meta.url));
  const data=JSON.parse(execFileSync(python,['-I','-B',script,file,body.sheet||'',body.range||''],
     {cwd:dirname(file),timeout:90000,windowsHide:true,maxBuffer:12*1024**2}));
  if(data.error||data.notes?.length||data.images?.length)throw Error(data.error||'请提交可直接读取的选区或截图。');
  return data.text?.trim();
}
export function plan(taskId){
  const doc=load(taskId);
  return {...doc,registered:true,gaps:[],dispatches:[],dispatchQueue:{taskId,action:'idle',running:[]},
    overallStatus:'PENDING',testingComplete:false,knowledgeComplete:false};
}
export function intake(body){
  const text=material(body);
  if(!text||text.length>262144)throw Error('请提供内容完整、长度不超过 26 万字的原文。');
  const scope={subject:String(body.scope?.subject||'').slice(0,60),environment:body.scope?.environment||'qa'};
  if(!['qa','stage','product'].includes(scope.environment))throw Error('环境无效。');
  const taskId='chat-prd-'+digest(JSON.stringify({text,scope,link:body.source?.reference,cycle:body.cycleId||''}));
  const file=pathFor(taskId,'requirement.json');
  if(fs.existsSync(file))return {...plan(taskId),created:false};
  const title=String(body.title||text.split(/\r?\n/)[0].replace(/^#+\s*/,'' )).slice(0,120);
  const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const criteria=(lines.length>160?[text]:lines).map((line,i)=>({id:'item-'+(i+1),criterionId:'item-'+(i+1),text:line,verification:'pending'}));
  const doc={taskId,title,source:body.source?{kind:'link',reference:body.source.reference,text}:{text},scope,picoStarter:1,createdAt:new Date().toISOString(),criteria};
  fs.writeFileSync(file,JSON.stringify(doc,null,2),{flag:'wx',flush:true});
  return {...plan(taskId),created:true};
}
export function report(id){
  const doc=load(id),path=pathFor(id,'report.md'),receipt=pathFor(id,'pico-run.json');
  const result=fs.existsSync(receipt)?read(receipt):null;
  const text=['# '+doc.title,'','- 当前测试结论 PENDING','- 任务编号 '+id,'','## 需求原文','',
    ...doc.source.text.split(/\r?\n/).map(l=>'> '+l),'','## 执行记录','',result?.taskId===id?result.summary:'等待运行或人工复核。',''].join('\n');
  const temp=path+'.'+randomUUID();
  fs.writeFileSync(temp,text,{flag:'wx'});fs.renameSync(temp,path);return {written:true};
}
