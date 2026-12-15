import fs from 'node:fs';
import {intake,plan,report,list} from './work/chat-prd.mjs';

function run([name,action,value]){
  if(name==='chat-prd'&&action==='--json'&&value==='-')return intake(JSON.parse(fs.readFileSync(0,'utf8')));
  if(name==='chat-prd'&&action==='--resume')return plan(value);
  if(name==='report'&&value==='--write')return report(action);
  if(name==='list')return list();
  if(name==='worker-dispatch'&&action==='status')return plan(value).dispatchQueue;
  if(name==='check-knowledge')return {taskId:plan(action).taskId,status:'PENDING',reason:'当前为本地通用项目。'};
  if(name==='search-knowledge')return {hits:[],businessReferences:[],message:'连接 GitLab 后可检索团队资料。'};
  if(name==='get-requirement-candidates')return {taskId:plan(action).taskId,candidates:[]};
  throw Error('此命令需要团队工程，请在偏好设置连接 GitLab，或选择已有项目。');
}
try{console.log(JSON.stringify(run(process.argv.slice(2))));}
catch(e){console.error(e.message);process.exitCode=1;}
