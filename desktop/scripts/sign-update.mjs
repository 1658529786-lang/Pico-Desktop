// Only run this on the release machine. The private key is separate from all app files.
import {generateKeyPairSync,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {cache,desktop,dist,version} from './paths.mjs';
import {dpapi,atomic} from '../main/config.mjs';
import {checkDelta} from '../main/file-pack.mjs';
import {notesFor} from '../main/release-notes.mjs';
import {manifestName,installerName,fullInstallerName,repository,repositoryId,signingMessage,verifyManifest,shaFile} from '../main/release.mjs';

const directory=join(process.env.LOCALAPPDATA,'PicoPublisher');
const keyPath=join(directory,'release-v1.dpapi');
const trust=join(desktop,'shared','update-key.json');
const asPublic=key=>key.export({type:'spki',format:'der'}).toString('base64');
if(process.argv[2]==='init'){
  if(existsSync(keyPath)||existsSync(trust))throw Error('已有签名配置，不能覆盖。');
  const pair=generateKeyPairSync('ed25519');
  const raw=pair.privateKey.export({type:'pkcs8',format:'der'});
  await mkdir(directory,{recursive:true});
  try{await writeFile(keyPath,await dpapi('Protect',raw),{flag:'wx',mode:0o600,flush:true});}finally{raw.fill(0);}
  await writeFile(trust,JSON.stringify({publicKey:asPublic(pair.publicKey)})+'\n',{flag:'wx'});
  console.log('已建立发布公钥。签名私钥由本机 Windows 用户保管。');
}else{
  const {publicKey}=JSON.parse(await readFile(trust,'utf8'));
  const raw=await dpapi('Unprotect',await readFile(keyPath));
  let secret;
  try{secret=createPrivateKey({key:raw,format:'der',type:'pkcs8'});}finally{raw.fill(0);}
  if(secret.asymmetricKeyType!=='ed25519'||asPublic(createPublicKey(secret))!==publicKey)throw Error('签名密钥与客户端公钥不符。');
  const file=installerName(version),exe=join(dist,file),size=(await stat(exe)).size;
  const sha256=await shaFile(exe);
  if((await readFile(exe+'.sha256','utf8')).trim()!==sha256+'  '+file)throw Error('发布包与校验记录不一致。');
  const delta=checkDelta(JSON.parse(await readFile(join(cache,'Pico-'+version+'-delta.json'),'utf8')));
  const full=join(dist,fullInstallerName(version));
  if((await stat(full)).size!==delta.size||await shaFile(full)!==delta.sha256)throw Error('增量索引与安装包不一致。');
  const notes=notesFor(version);
  const payload=Buffer.from(JSON.stringify({format:1,platform:'win32-x64',repository,repositoryId,version,file,size,sha256,delta,notes})).toString('base64url');
  if(payload.length>6000)throw Error('更新清单过大，请精简更新内容以兼容旧版 Pico。');
  const signed={payload,signature:sign(null,signingMessage(payload),secret).toString('base64url')};
  if(JSON.stringify(verifyManifest(signed,publicKey).notes)!==JSON.stringify(notes))throw Error('更新内容复核失败。');
  await atomic(join(dist,manifestName),JSON.stringify(signed)+'\n');
  await atomic(join(dist,'Pico-'+version+'-update.json'),JSON.stringify(signed)+'\n');
  console.log('已签名并复验',file,size,sha256);
}
