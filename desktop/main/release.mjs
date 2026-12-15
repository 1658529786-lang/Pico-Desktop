import {createPublicKey,verify,createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {checkDelta} from './file-pack.mjs';
import {readNotes} from './release-notes.mjs';

export const repository='1658529786-lang/Pico-Desktop';
export const repositoryId=1497216184;
export const apiBase='https://api.github.com/repos/'+repository;
export const releasePage='https://github.com/'+repository+'/releases/latest';
export const manifestName='Pico-update.json';
export const installerName=version=>'Pico-'+version+'-Windows-x64-Setup.exe';
export const fullInstallerName=v=>newer(v,'1.0.2')?'Pico-'+v+'-Windows-x64-Full.exe':installerName(v);
export const isVersion=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(v);
export function newer(a,b) {
  if(!isVersion(a)||!isVersion(b))throw Error('版本号无效。');
  const x=a.split('.').map(Number),y=b.split('.').map(Number);
  return (x[0]-y[0]||x[1]-y[1]||x[2]-y[2])>0;
}
export const signingMessage=payload=>Buffer.from('PICO-WINDOWS-UPDATE-V1\n'+payload,'utf8');
const validSize=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
export function verifyManifest(document,publicKey,{legacyReceipt=false}={}) {
  const {payload,signature}=document||{};
  if(typeof payload!=='string'||!/^[\w-]{1,6000}$/.test(payload)||typeof signature!=='string'||!/^[\w-]{86}$/.test(signature))throw Error('更新清单格式无效。');
  const key=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
  const sig=Buffer.from(signature,'base64url');
  if(key.asymmetricKeyType!=='ed25519'||sig.toString('base64url')!==signature||!verify(null,signingMessage(payload),key,sig)){
    throw Error('更新签名校验失败，已保留当前版本。');
  }
  let r;
  try{r=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));}catch{}
  // Only allow the former channel when removing a verified receipt after migration.
  const legacy=legacyReceipt&&r?.repository==='1658529786-lang/Pico'&&r.repositoryId===1495911875&&isVersion(r.version)&&!newer(r.version,'1.0.3');
  if(!r||r.format!==1||!legacy&&(r.repository!==repository||r.repositoryId!==repositoryId)||r.platform!=='win32-x64'||
     !isVersion(r.version)||r.file!==installerName(r.version)||!validSize(r.size)||typeof r.sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.sha256)){
    throw Error('更新清单不适用于当前应用。');
  }
  const delta=r.delta===undefined?null:checkDelta(r.delta);
  if(delta&&r.size>8*1024**2)throw Error('增量更新程序过大，已停止。');
  // Optional public notes are trusted only inside the verified payload.
  // Missing or malformed display copy must not prevent a valid update.
  const notes=readNotes(r.notes);
  return {version:r.version,file:r.file,size:r.size,sha256:r.sha256,...(delta?{delta}:{}),...(notes?{notes}:{})};
}
export function releaseInfo(doc){
  if(!doc||doc.prerelease!==false||doc.draft!==false||typeof doc.tag_name!=='string'||!doc.tag_name.startsWith('v')||!isVersion(doc.tag_name.slice(1))||
      !Array.isArray(doc.assets)||doc.html_url!=='https://github.com/'+repository+'/releases/tag/'+doc.tag_name)throw Error('发布信息无效，请稍后重试。');
  return doc.tag_name.slice(1);
}
export function asset(doc,name) {
  const items=doc.assets.filter(x=>x?.name===name);
  const item=items[0];
  if(items.length!==1||item.state!=='uploaded'||!Number.isSafeInteger(item.id)||item.id<1||!validSize(item.size))throw Error('新版本尚未发布完整，请稍后重试。');
  return {id:item.id,size:item.size,digest:item.digest};
}
export async function shaFile(path,signal){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path,{signal}))hash.update(chunk);
  return hash.digest('hex');
}
