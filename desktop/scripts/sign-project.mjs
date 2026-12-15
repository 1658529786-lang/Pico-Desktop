// Sign the reviewed tree of a private project checkout. Never include this checkout in a desktop release.
import {join,resolve,relative} from 'node:path';
import {readdirSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {signBytes,trustFile} from './signing.mjs';
import {atomic,hash} from '../main/config.mjs';
import {projectEntry,projectMessage,receipt,verifyProject} from '../main/team-project.mjs';

const [, ,src,rev]=process.argv;
const revision=Number(rev);
if(!src||!Number.isSafeInteger(revision)||revision<1)throw Error('请指定经审阅的私有工程目录和递增的整数修订号。');
const dir=resolve(src);
if(realpathSync(dir)!==dir)throw Error('不接受链接。');
const entries=new Map();
function include(folder){
  for(const name of readdirSync(folder).sort()){
    if(folder===dir&&['.git',receipt].includes(name))continue;
    const full=join(folder,name),stat=lstatSync(full);
    if(stat.isDirectory()){include(full);continue;}
    const path=relative(dir,full).replaceAll('\\','/');
    if(!stat.isFile()||stat.size>2_000_000||!projectEntry(path))throw Error('请先移走不需要发布的内容 '+path);
    const bytes=readFileSync(full),s=bytes.toString('utf8');
    if(!Buffer.from(s).equals(bytes)||/(?:\x00|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\s*[a-zA-Z\d+/]{12,}|github_pat_[a-zA-Z0-9_]{30,}|gh[pousr]_[a-zA-Z0-9_]{25,}|glpat-[a-zA-Z0-9_-]{20,}|sk-[a-zA-Z0-9_-]{32,}|https?:\/\/[^/\s"'@]+:[^/\s"'@]+@|[a-z]:[\\/]Users[\\/][^%$])/i.test(s))throw Error('请在私有工程本机复检 '+path);
    entries.set(path,bytes);
  }
}
include(dir);
const payload=JSON.stringify({format:1,revision,files:Object.fromEntries([...entries].map(([file,bytes])=>[file,hash(bytes)]))});
const signature=await signBytes(projectMessage(payload));
const text=JSON.stringify({payload,signature})+'\n';
entries.set(receipt,Buffer.from(text));
verifyProject(entries,JSON.parse(readFileSync(trustFile,'utf8')).publicKey);
await atomic(join(dir,receipt),text);
console.log('团队项目已签名，修订号',revision,'文件数',entries.size-1,'用例数',[...entries.keys()].filter(s=>s.startsWith('cases/')&&s.endsWith('.json')).length);
