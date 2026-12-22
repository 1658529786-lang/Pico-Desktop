// Offline publishing utility. Never uploads or modifies an app. It only signs
// the Mac release manifest under the publisher's existing Windows identity.
import {readFile,writeFile,lstat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {signBytes,trustFile} from './signing.mjs';
import {repository,repositoryId,shaFile,isVersion} from '../main/release.mjs';
import {notesFor} from '../main/release-notes.mjs';
import {fileIndex,macFile,macManifest,macMessage,shaHex,verifyMac} from '../main/mac-feed.mjs';

async function prepare(file,arch,version){
  if(process.platform!=='win32'||!isVersion(version)||!['arm64','x64'].includes(arch))
    throw Error('Use the Windows release account with a reviewed, signed and notarized Mac ZIP, architecture and version.');
  const archive=resolve(file);
  if(basename(archive)!==macFile(version,arch))throw Error('Version or architecture mismatch.');
  const st=await lstat(archive);
  if(!st.isFile()||st.nlink!==1||st.size>2147483647)throw Error('Invalid archive');
  const indexPath=archive+'.blocks.json',output=join(dirname(archive),macManifest(arch));
  if([indexPath,output].some(existsSync))throw Error('Choose an empty output folder.');
  const proof=JSON.parse(await readFile(archive.replace(/\.zip$/,'.release.json'),'utf8'));
  const sha256=await shaFile(archive);
  if(!proof.notarized||proof.id!=='io.pico.qa.desktop'||proof.platform!=='darwin-'+arch||proof.version!==version||
    proof.size!==st.size||proof.sha256!==sha256)throw Error('Mac notarization receipt is missing or does not match.');
  const blocks=Buffer.from(JSON.stringify(await fileIndex(archive)));
  const info={format:1,repository,repositoryId,platform:'darwin-'+arch,version,file:basename(archive),
    size:st.size,sha256,index:shaHex(blocks),notes:notesFor(version)};
  const payload=Buffer.from(JSON.stringify(info)).toString('base64url');
  const signed={payload,signature:await signBytes(macMessage(payload))};
  const trust=JSON.parse(await readFile(trustFile,'utf8'));
  verifyMac(signed,trust.publicKey,arch);
  if(await shaFile(archive)!==sha256)throw Error('Release changed during verification.');
  await writeFile(indexPath,blocks,{flag:'wx'});
  await writeFile(output,JSON.stringify(signed)+'\n',{flag:'wx'});
  console.log('Prepared Mac update files only:',basename(archive),basename(indexPath),basename(output));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await prepare(...process.argv.slice(2));
