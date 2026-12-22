import { resolve, dirname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { checkedUrl, distinct, isText, isId, releasePattern, readJSON } from './common.mjs';

function requireConfig(ok, key) {
  if (!ok) throw new Error('配置无效或未设置 ' + key);
}
const list = value => Array.isArray(value) && value.length > 0;
function validateSources(items, secret) {
  requireConfig(list(items),'prefix');
  const rules = items.map(({prefix,tokenEnv}) => {
    const url = checkedUrl(prefix);
    requireConfig(url && url.href.endsWith('/'),'prefix');
    return {prefix:url.href, token:tokenEnv ? secret(tokenEnv,'read') : null};
  });
  requireConfig(distinct(rules.map(row=>row.prefix)),'prefix');
  return rules.sort((a,b)=>b.prefix.length - a.prefix.length);
}
function validateComponents(components) {
  requireConfig(list(components) && distinct(components.map(c=>c.name)) &&
    distinct(components.map(c=>JSON.stringify([c.service,c.component,c.channel,c.platform]))),'components');
  for (const c of components) {
    requireConfig(isId(c.name) && isText(c.service,200) && releasePattern.test(c.service) &&
      isText(c.repository,512) && (checkedUrl(c.repository) ||
      /^[a-zA-Z0-9][a-zA-Z0-9/_-]*(?:\.[a-zA-Z0-9/_-]+)*$/u.test(c.repository)) &&
      (c.deploymentRepository === undefined || isText(c.deploymentRepository,200) && releasePattern.test(c.deploymentRepository)) &&
      (c.component === 'frontend' && ['web','app','miniapp','h5'].includes(c.channel) ||
       c.component === 'backend' && c.channel === undefined) &&
      (c.channel === 'app' ? ['ios','android'].includes(c.platform) : c.platform === undefined),'components[]');
  }
  return components;
}

export async function loadConfig(file, env = process.env, provided) {
  const base = dirname(resolve(file));
  const path = v => { requireConfig(isText(v,4096),'path'); return resolve(base,v); };
  const config = provided ?? await readJSON(file);
  const {listen,clients,projects} = config;
  const seen = new Map();
  function secret(key,usage) {
    requireConfig(typeof key === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/u.test(key), 'tokenEnv');
    const token = env[key];
    requireConfig(isText(token,1024) && /^[A-Za-z0-9._~+/-]{32,}={0,2}$/u.test(token), key);
    requireConfig(!seen.has(token) || usage === 'read' && seen.get(token) === 'read' ||
      usage === 'callback' && seen.get(token) === 'callback', '凭据用途必须隔离，入站身份必须唯一');
    seen.set(token,usage);
    return token;
  }
  requireConfig(Number.isInteger(listen?.port) && listen.port > 0 && listen.port <= 65535 &&
    isText(listen.host,255),'listen');
  let tls;
  if (listen.tls) tls = {key:await readFile(path(listen.tls.key)),cert:await readFile(path(listen.tls.cert)),minVersion:'TLSv1.2'};
  else requireConfig(['127.0.0.1','::1'].includes(listen.host),'非回环监听须配置 TLS');
  requireConfig(list(clients) && distinct(clients.map(c=>c.id)) && list(projects) &&
    distinct(projects.map(p=>p.key)),'clients / projects');
  const database = path(config.database);
  const perMinute = config.perMinute ?? 240;
  requireConfig(Number.isSafeInteger(perMinute) && perMinute > 0,'perMinute');
  return {
    listen:{host:listen.host,port:listen.port,tls},database,perMinute,
    projects:projects.map(p=>{
      requireConfig(isId(p.key) && ['team4','directory'].includes(p.driver),'key / driver');
      const team = p.driver === 'team4' ? {teamRoot:path(p.teamRoot),queue:path(p.queue)} : {};
      requireConfig(team.queue !== database,'queue / database');
      let axure;
      if (p.axure) {
        requireConfig(list(p.axure.prefixes) && p.axure.prefixes.every(value=>typeof value==='string' &&
          /^https?:\/\/[a-zA-Z0-9.-]+\/(?:[A-Za-z0-9_-]+\/)+$/u.test(value)),'axure.prefixes');
        axure={prefixes:p.axure.prefixes,desktopRoot:path(p.axure.desktopRoot),cwd:path(p.axure.workspace),
          home:path(p.axure.picoHome),bin:path(p.axure.codexBin)};
      }
      return {key:p.key,driver:p.driver,axure, ...team,deployments:path(p.deployments),exchange:path(p.exchange),
        documents:validateSources(p.documents,secret),artifacts:validateSources(p.artifacts,secret),
        components:validateComponents(p.components)};
    }),
    clients:clients.map(c=>{
      requireConfig(isId(c.id) && list(c.grants) && distinct(c.grants.map(g=>g.projectKey)),'client / grants');
      return {id:c.id,token:secret(c.tokenEnv,'inbound'),grants:c.grants.map(g=>{
        requireConfig(projects.some(p=>p.key===g.projectKey) && list(g.environments) &&
          g.environments.every(e=>['qa','stage'].includes(e)) && list(g.subjects) &&
          g.subjects.every(s=>isText(s,120) && s===s.trim()) && checkedUrl(g.callbackUrl),'grants[]');
        return {projectKey:g.projectKey,environments:g.environments,subjects:g.subjects,
          callbackUrl:g.callbackUrl,callbackToken:secret(g.callbackTokenEnv,'callback')};
      })};
    })
  };
}
