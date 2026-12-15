// Private keys stay in the original release account's Windows DPAPI store.
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {desktop} from './paths.mjs';
import {dpapi} from '../main/config.mjs';

export const keyFile=join(process.env.LOCALAPPDATA,'PicoPublisher','release-v1.dpapi');
export const trustFile=join(desktop,'shared','update-key.json');
export const asPublic=key=>key.export({type:'spki',format:'der'}).toString('base64');
export async function signBytes(message){
  const {publicKey}=JSON.parse(await readFile(trustFile,'utf8'));
  const raw=await dpapi('Unprotect',await readFile(keyFile));
  let secret;
  try{secret=createPrivateKey({key:raw,format:'der',type:'pkcs8'});}finally{raw.fill(0);}
  if(secret.asymmetricKeyType!=='ed25519'||asPublic(createPublicKey(secret))!==publicKey)throw Error('签名密钥与客户端公钥不符。');
  return sign(null,message,secret).toString('base64url');
}
