import {webCode} from './web-accounts.mjs';

// The repository, region and environment are independent keys. A missing
// mapping must not silently select the default branch of a different region.
export function sourceRef(full,{subject,environment}={},channel=''){
  const region=webCode(subject),i=['qa','stage','product'].indexOf(environment);
  if(!region||i<0||typeof full!=='string')return '';
  const integration=['develop','release','master'][i];
  const web=['qa','stage','master'][i];
  if(full==='hospital-web/hospital-uni'){
    if(channel==='h5')return 'reg/'+web;
    if(channel==='app')return web;
    return '';
  }
  if(full==='hospital-web/hospital-bff')return web;
  if(full==='hospital-web/hospital-admin-new')
    return (region==='yc'?'':region==='hn'?'hn/':'nj-')+web;
  if(full==='healthhospital/health-marketing'&&region!=='hn')return '';
  if(!/^(?:healthhospital|hospital-web)\/[a-zA-Z0-9_.-]+$/.test(full))return '';
  if(region==='yc')return integration;
  const separator=full.startsWith('healthhospital/')?'_':
    region==='nj'&&['hospital-web/tongxin-drug','hospital-web/tongxin-manage'].includes(full)?'-':'/';
  return region+separator+integration;
}
