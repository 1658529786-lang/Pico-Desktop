import fs from 'node:fs';
import {replaceImage,verifyRetained} from '../main/switch-install.mjs';

// The signed parent owns process identity and the update gate. Only three
// fixed replies are accepted. No paths or commands travel over this channel.
async function releaseOwners(){
  if(process.env.PICO_GATE!=='1')return;
  console.log('RECHECK');
  const line=Buffer.alloc(16);
  let n=0;
  while(n<line.length){
    const read=fs.readSync(0,line,n,1,null);
    if(!read||line[n++]===10)break;
  }
  const reply=line.subarray(0,n).toString('ascii').trim();
  if(reply!=='ok')throw Object.assign(Error(reply==='working'?'working':'busy'),{code:'EBUSY'});
}
export async function replaceInstalled({plan,stage,previous,kept,full=false}){
  await releaseOwners();
  return replaceImage({app:plan.app,stage,previous,kept,full},{recheck:()=>verifyRetained(plan,kept)});
}
export function failedInstall(e){
  const reason=e.preserve?'rollback':e.message==='working'?'working':
    /下载|服务器|GitHub|连接超时|ENOTFOUND|ETIMEDOUT|ECONN/.test(e.message)?'network':
    /磁盘|ENOSPC/.test(e.message)?'space':['EACCES','EPERM'].includes(e.code)?'permission':
    ['EBUSY','ENOTEMPTY'].includes(e.code)?'busy':e.message==='location'?'location':'verify';
  if(e.group)console.log('LOCKED '+e.group);
  console.log('FAILED '+reason+' '+(e.code||''));process.exitCode=1;
}
