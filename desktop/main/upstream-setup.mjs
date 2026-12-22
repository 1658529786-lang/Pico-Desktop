import {existsSync} from 'node:fs';
import {isIP} from 'node:net';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstat,writeFile,unlink} from 'node:fs/promises';

const embedded=new URL('../upstream/lib/common.mjs',import.meta.url);
const library=existsSync(fileURLToPath(embedded))?embedded:new URL('../../../04-上游接入服务/lib/common.mjs',import.meta.url);
const {checkedUrl,isId,isText}=await import(library);
const {loadConfig}=await import(new URL('./config.mjs',library));
const fresh=async path=>await lstat(path).then(()=>false,e=>{if(e.code==='ENOENT')return true;throw e;});

export function enrollProject(data,workspace,internalPort){
  if(!workspace||!isAbsolute(workspace)||data?.approved!==true)
    throw Error('请确认当前项目允许按登记的主体在 QA 后台只读测试。');
  const text=k=>typeof data[k]==='string'?data[k].trim():'';
  const id=(field,title)=>{
    const v=text(field);
    if(!isId(v))throw Error('请核对'+title+'，仅支持英文字母、数字、点、下划线和短横线。');
    return v;
  };
  const url=(key,title,prefix=false)=>{
    const v=text(key),u=checkedUrl(v);
    if(!u||prefix&&!u.pathname.endsWith('/'))throw Error('请核对'+title+'，使用 HTTPS 地址'+(prefix?'并以 / 结尾':'')+'。');
    return u.href;
  };
  const port=Number(text('port'));
  if(!/^\d{4,5}$/.test(text('port'))||port<1024||port>65535||[18766,Number(internalPort)].includes(port))throw Error('请使用未被占用的独立端口。');
  const projectKey=id('projectKey','项目编号'),name=id('component','组件名');
  const subject=text('subject');
  if(!isText(subject,120)||/[\r\n\t]/.test(subject))throw Error('请填写一个已授权的业务主体。');
  const listener={host:'127.0.0.1',port};
  const publicBaseUrl=text('address')?url('address','上游访问地址'):'';
  if(publicBaseUrl&&new URL(publicBaseUrl).pathname!=='/api/v1')throw Error('上游访问地址的路径应为 /api/v1。');
  if(text('host')){
    const host=text('host');
    if(!isIP(host)||['0.0.0.0','::','127.0.0.1','::1'].includes(host)||!publicBaseUrl)
      throw Error('直连请填写本机指定的网卡地址和 HTTPS 上游访问地址。');
    listener.host=host;
    listener.tls={key:'./tls/private.pem',cert:'./tls/fullchain.pem'};
  }
  const prefix=url('artifacts','报告目录',true);
  const documents=url('documents','文档目录',true);
  const repo=url('repository','代码仓库');
  return {listen:listener,...(publicBaseUrl&&{publicBaseUrl}),database:'./data/intake.sqlite',
    clients:[{id:id('client','上游编号'),tokenEnv:'PICO_INBOUND_TOKEN',grants:[{projectKey,environments:['qa'],subjects:[subject],
      callbackUrl:url('callback','上游回调'),callbackTokenEnv:'PICO_CALLBACK_TOKEN'}]}],
    projects:[{key:projectKey,driver:'directory',autoDispatch:true,workspace,deployments:'./data/releases.json',exchange:'./data/qa',
      documents:[{prefix:documents,...(data.docsAuth===true&&{tokenEnv:'PICO_DOCS_TOKEN'})}],
      artifacts:[{prefix,...(data.resultsAuth===true&&{tokenEnv:'PICO_RESULTS_TOKEN'})}],
      components:[{name,service:text('service')?id('service','部署服务名'):name,component:'frontend',channel:'web',repository:repo}],
      publication:{directory:'./data/reports',prefix}}]};
}

// Write credentials first. A config must never start serving while it has no credentials.
// Installation uses exclusive files. It cannot overwrite manually enrolled projects.
export async function createEnrollment(dir,cfg,values,encrypt,environment={}){
  const file=join(dir,'pico.config.json'),vault=join(dir,'credentials.bin');
  if(!await fresh(file)||!await fresh(vault))throw Error('此目录已有接入配置或令牌，已保留原文件。请在接入目录中维护。');
  await loadConfig(file,{...values,...environment},cfg).catch(()=>{throw Error('请核对接入参数、各用途的独立令牌和直连证书。');});
  const encrypted=await encrypt(Buffer.from(JSON.stringify(values)));
  await writeFile(vault,encrypted,{flag:'wx',mode:0o600,flush:true});
  try{await writeFile(file,JSON.stringify(cfg,null,2),{flag:'wx',mode:0o600,flush:true});}
  catch(error){
    const row=await lstat(vault);
    if(row.isFile()&&row.nlink===1&&await fresh(file))await unlink(vault);
    throw error;
  }
}
