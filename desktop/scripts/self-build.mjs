// No installer execution or publishing from "build". Only sign/release
// can call a preconfigured Windows signer, never the public release key.
import {createPrivateKey,createPublicKey,sign as signMessage} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {dist,root as repo} from './paths.mjs';
import {baseline,isMain,must,readRegular,sha} from './fix-guard.mjs';
import {platforms} from './self-release.mjs';
import {buildPair,messageFor,payloadFor,verifySigned} from './self-pair.mjs';
import {fileName,manifest,version} from './self-source.mjs';
import {github,publish,stagedName,verifyPublic} from './self-publish.mjs';

function git(...args){
  return execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true,timeout:60000,
    maxBuffer:4*1024**2,stdio:['ignore','pipe','pipe']}).trim();
}
export function cleanCommit(){
  must(relative(realpathSync(git('rev-parse','--show-toplevel')),realpathSync(repo))===''&&
    git('branch','--show-current')==='main'&&git('status','--porcelain','--untracked-files=all','--','desktop','.gitattributes')==='',
    'A clean main checkout is required for signing and publishing');
  const commit=git('rev-parse','HEAD');
  must(/^[0-9a-f]{40}$/.test(commit),'Cannot determine the main commit');
  return commit;
}
function signerPath(value){
  must(isAbsolute(value)&&!value.startsWith('\\\\')&&existsSync(value),'Use an absolute local signer path');
  const file=realpathSync(value),rel=relative(realpathSync(repo),file);
  must(rel.startsWith('..'+sep)||isAbsolute(rel),'The signing identity must stay outside the checkout');
  return file;
}
export async function windowsSignature(message){
  must(process.platform==='win32','Run signing in the original Windows publisher account');
  const tool=process.env.PICO_SELF_SIGNER,protectedFile=process.env.PICO_SELF_DPAPI;
  must(!!tool!==!!protectedFile,'Configure one existing self-v1 signer. No new identity will be created.');
  if(tool){
    const executable=signerPath(tool);
    must(/\.(?:exe|mjs)$/i.test(executable),'Use a trusted .exe or .mjs signing helper');
    const node=/\.mjs$/i.test(executable);
    try{
      // Stdin is the exact signed message, stdout is one standard Base64 signature.
      const signature=execFileSync(node?process.execPath:executable,node?[executable]:[],{
        input:message,encoding:'ascii',cwd:dirname(executable),windowsHide:true,
        stdio:['pipe','pipe','pipe'],maxBuffer:4096,timeout:120000}).trim();
      must(/^[a-zA-Z0-9+/]{86}==$/.test(signature),'Invalid signing response');
      return signature;
    }catch{throw Error('The external self-v1 signing helper did not return a valid signature');}
  }
  // Optional original Windows DPAPI format, not a key generator. The
  // public-key comparison happens before signing even with a local identity.
  const file=signerPath(protectedFile);
  must(/\.dpapi$/i.test(file),
    'Select the existing self-v1 identity, not the public installer key');
  const {dpapi}=await import('../main/config.mjs');
  let raw;
  try{
    raw=await dpapi('Unprotect',readRegular(file,65536));
    const key=createPrivateKey({key:raw,format:'der',type:'pkcs8'});
    must(key.asymmetricKeyType==='ed25519'&&
      createPublicKey(key).export({format:'der',type:'spki'}).toString('base64')===baseline.verificationKeySpki,
      'Wrong self-v1 signing identity');
    return signMessage(null,message,key).toString('base64');
  }catch{throw Error('The configured Windows identity does not match the original self channel');}
  finally{raw?.fill(0);}
}
export async function signPair(pair,commit){
  const payload=payloadFor(pair.pins,commit);
  const signature=await windowsSignature(messageFor(payload));
  const signed=Buffer.from(JSON.stringify({payload,signature})+'\n');
  verifySigned(signed,pair,commit);
  return signed;
}
export function writePair(pair,out){
  let dir;
  if(out){
    dir=resolve(out);
    must(!existsSync(dir),'Use a new output directory');
    mkdirSync(dir);
  }else{
    const parent=join(dist,'self-v1');
    mkdirSync(parent,{recursive:true});dir=mkdtempSync(join(parent,version+'-'));
  }
  const summary={version,channel:'self-v1',packages:[]};
  for(const id of platforms){
    const name=fileName(version,id),file=join(dir,name),bytes=pair.packages[id];
    writeFileSync(file,bytes,{flag:'wx',flush:true});
    must(readRegular(file,bytes.length).equals(bytes),'Package readback mismatch');
    summary.packages.push({name,bytes:bytes.length,sha256:sha(bytes),from:pair.pins[id].from});
  }
  writeFileSync(join(dir,'build-info.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  return dir;
}
function onDisk(dir,pair){
  for(const id of platforms){
    const bytes=pair.packages[id];
    must(readRegular(join(dir,fileName(version,id)),bytes.length).equals(bytes),'A package differs from this checkout');
  }
  return readRegular(join(dir,manifest),8192);
}
function options(args){
  const [operation,...values]=args,o={operation,base:'--github'};
  must(['build','sign','publish','release'].includes(operation),'Select build, sign, publish or release');
  const seen=new Set();
  for(let i=0;i<values.length;i+=2){
    const key=values[i],value=values[i+1];
    must(['--base','--out','--signed'].includes(key)&&value&&!value.startsWith('--')&&!seen.has(key),'Invalid arguments');
    seen.add(key);o[key.slice(2)]=resolve(value);
  }
  must(operation==='publish'?o.signed&&!o.out:!o.signed,'Only publish uses --signed <folder>');
  return o;
}
async function cli(args){
  const {operation,base,out,signed:existing}=options(args);
  const posting=operation==='publish'||operation==='release';
  if(operation!=='build')must(process.platform==='win32','Sign and publish on the Windows release machine');
  const commit=operation==='build'?null:cleanCommit();
  const check=()=>must(cleanCommit()===commit,'Checkout changed during the release');
  const client=posting?github():null;
  if(client)client.checkMain(commit);
  const pair=await buildPair(base);
  console.log('Mac self-v1 ad-hoc resource seals generated and checked for Pico '+version+'.');
  const dir=existing||writePair(pair,out);
  console.log('Self-v1 '+version+' packages: '+dir);
  if(!commit){
    console.log('Candidate packages only. No signed update catalog, installation or upload.');return;
  }
  check();
  if(!existing){
    const bytes=await signPair(pair,commit);
    check();writeFileSync(join(dir,manifest),bytes,{flag:'wx',flush:true});
  }
  const signed=onDisk(dir,pair);
  verifySigned(signed,pair,commit);
  console.log('Both packages and the original signing identity verified for main '+commit);
  if(!posting)return;
  // Only the fixed three release files are allowed through the publisher.
  const staged=join(dir,stagedName);
  if(!existsSync(staged))writeFileSync(staged,signed,{flag:'wx',flush:true});
  must(readRegular(staged,8192).equals(signed),'Staged release file changed');
  const outcome=publish(client,dir,pair,signed,commit,check);
  console.log('GitHub API: '+outcome+'. Checking the public client URLs.');
  await verifyPublic(pair,signed,commit);
  console.log('Pico '+version+' is available to the Windows x64 and macOS arm64 self-v1 update clients.');
}
if(isMain(import.meta)){
  cli(process.argv.slice(2)).catch(error=>{
    const reason=error?.message||'';
    const msg=reason.startsWith('Pico #1–5:')?'Protected Pico modules require review. Check the five fixes before packaging.':reason;
    // Never echo a child process command, secret, response body or download URL.
    console.error(/^[\x20-\x7e]{1,190}$/.test(msg)&&!/(?:^Command failed|[\\/:]\/|[a-z]:\\|^ENOENT)/i.test(msg)?
      msg:'Self-v1 release step failed. Check signed inputs, build directory and publisher prerequisites.');
    process.exitCode=1;
  });
}
