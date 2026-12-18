// Only the team's project contains business destinations. Treat the directory
// as data, project a single scope and never pass account or auth data to a chat.
import {lstat,readFile,realpath} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {webCode,webLabel} from '../shared/web-accounts.mjs';

const label=value=>typeof value==='string'&&/^[\p{Script=Han}a-zA-Z0-9 ·（）()/_-]{1,70}$/u.test(value);
const invalid=()=>Error('WEB_TARGET_UNAVAILABLE');
const environments=new Set(['qa','stage','product']);

function locationFor(system,entry){
  const url=typeof entry==='string'&&entry.length<=512&&URL.parse(entry);
  // Only accept the directory's single, site-relative login return path.
  // Never forward arbitrary query values, absolute redirects or URL fragments.
  if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password||
     !/^[a-zA-Z0-9.-]+(?::\d+)?$/.test(url.host)||!/^\/[a-zA-Z0-9/_-]*$/.test(url.pathname)||
     url.pathname.includes('//')||url.hash||url.href!==entry)throw invalid();
  if(entry.includes('?')){
    const route=url.searchParams.get('redirect');
    const known=system==='pharmacy'&&url.pathname==='/drug/login'&&route==='/index'||
      system==='partner'&&url.pathname==='/partner/login'&&['/welcome','/rescue'].includes(route);
    if(!known||!/^(\?redirect=)(?:\/|%2[fF])[a-z]+$/.test(url.search))throw invalid();
  }
  const root=url.pathname.split('/')[1];
  return {entry,origin:url.origin,applicationPath:root?'/'+root+'/':'/'};
}

export async function registeredWebTargets(cwd,scope){
  const code=webCode(scope?.subject),environment=scope?.environment;
  if(!cwd||!code||!environments.has(environment))throw invalid();
  const path=join(cwd,'config','web-targets.json');
  const st=await lstat(path);
  if(!st.isFile()||st.nlink!==1||st.size>1024*1024||relative(path,await realpath(path)))throw invalid();
  const data=JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
  if(data?.schemaVersion!==undefined&&data.schemaVersion!==1)throw invalid();
  const regions=data?.subjects?.filter(r=>r.id===code);
  if(regions?.length!==1||regions[0].name!==webLabel(code)||!Array.isArray(regions[0].systems))throw invalid();
  const seen=new Set(),entries=[];
  for(const system of regions[0].systems){
    const entry=system.urls?.[environment];
    if(entry===undefined)continue;
    const {id,name, navigationName}=system;
    if(typeof id!=='string'||!/^[a-z0-9-]{1,56}$/.test(id)||!label(name)||seen.has(id))throw invalid();
    seen.add(id);
    entries.push({id:code+'.'+id+'.'+environment,subject:regions[0].name,environment,site:name,
      ...(label(navigationName)&&{navigationName}),...locationFor(id,entry)});
  }
  return entries;
}

export async function registeredWebTarget(cwd,packet){
  const {scope,requiredResources}=packet||{};
  if(!['operations-web','patient-h5'].includes(scope?.scenario)||!Array.isArray(requiredResources))throw invalid();
  const ids=requiredResources.filter(key=>typeof key==='string'&&key.startsWith('browser:'));
  if(ids.length!==1)throw invalid();
  const target=(await registeredWebTargets(cwd,scope)).find(row=>'browser:'+row.id===ids[0]);
  if(!target)throw invalid();
  return target;
}

export const directoryRule='后台入口按本轮主体、平台、环境从项目 config/web-targets.json 精确匹配。禁止依赖书签、收藏夹、历史记录或地址栏联想。核对协议、域名、端口及应用路径边界，同域的其他系统不能复用。缺页时仅由已接单的 Codex 在已授权原窗口的空闲后台标签直接打开登记的完整地址，保留协议、路径及站内跳转。没有匹配时交主会话复核团队目录和环境资料，线上可按目录的 navigation.url 核对对应主体和平台卡片。绝不猜域名、跨环境替用、用公共链接替代业务后台或要求用户创建书签。';

export async function leadWebDirectory(cwd,scope){
  const rows=await registeredWebTargets(cwd,scope).catch(()=>[]);
  if(!rows.length)return directoryRule;
  const menu=rows.map(({id,site,navigationName,entry})=>['browser:'+id,site,navigationName,entry].filter(Boolean));
  return directoryRule+'\n本次范围的地址目录（仅供选择派单资源，不能扩大范围）。每行依次为资源、平台、可选导航名称和入口。每单只绑定一个匹配平台，不要把官网当作后台。\n'+JSON.stringify(menu);
}
