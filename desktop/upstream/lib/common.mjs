import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const uid = prefix => prefix + randomUUID().replaceAll('-', '');
export const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
export const releasePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/u;
export const isText = (v, max = 4096) => typeof v === 'string' && v.length <= max &&
  v.trim().length > 0 && v.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(v);
export const isId = v => isText(v,128) && idPattern.test(v);
export const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const distinct = values => new Set(values).size === values.length;
export const iso = ms => new Date(ms).toISOString();
export const canonical = value => JSON.stringify(value, (_, item) => isObject(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
export const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
export const equal = (a,b) => canonical(a) === canonical(b);
export const readJSON = async file => JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/u,''));

export class ApiError extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.status = status;
    this.code = code;
    if (field) this.details = [{field, message}];
  }
}
export function fail(status, code, message, field) {
  throw new ApiError(status, code, message, field);
}
export const conflict = (code, message) => fail(409, code, message);
export const invalid = (field, message) => fail(422, 'INVALID_FIELD', message, field);
export const forbidden = () => fail(403, 'FORBIDDEN', '当前调用方未获该项目、主体或环境权限。');
export const missing = () => fail(404, 'NOT_FOUND', '找不到接口或任务。');

export function checkedUrl(value) {
  if (!isText(value,2048) || !value.startsWith('https://') || /[\s\\?#\x00-\x1f]|%(?:2f|5c|25|00|0a|0d|2e)/iu.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && !value.split('/').some(p => p === '.' || p === '..') &&
        !value.split('/')[2].includes('@') && url.protocol === 'https:') return url;
  } catch {}
}
export function allowedSource(rules, value) {
  const url = checkedUrl(value);
  if (!url) return;
  return rules.find(r => url.href.startsWith(r.prefix));
}
export function access(config, clientId, { projectKey, environment, subject }) {
  const client = config.clients.find(x => x.id === clientId);
  const grant = client?.grants.find(x => x.projectKey === projectKey &&
    x.environments.includes(environment) && x.subjects.includes(subject));
  const project = config.projects.find(x => x.key === projectKey);
  if (!grant || !project) forbidden();
  return {grant,project};
}
