// Display metadata only. Do not change registration IDs, queues or evidence.
// Project, site, selected document page and deployment scope are inseparable.
import {resolve} from 'node:path';
import {hash,scrub} from './config.mjs';
import {submittedDocument} from '../shared/prd-links.mjs';

const label=(s,config)=>typeof s==='string'?scrub(s,config).replace(/\s+/gu,' ').trim().slice(0,180):'';
const unsafe=/https?:\/\/|\b(?:password|claimToken|cookie|authorization|bearer)\b|[?&](?:code|token|session)=/i;
function sourceKey(config,scope,reference,title){
  if(!config?.workspace||typeof scope?.subject!=='string'||!scope.subject.trim()||
    typeof scope.environment!=='string'||!scope.environment.trim())return {};
  const doc=submittedDocument(reference);
  if(!doc)return {};
  const url=URL.parse(doc.link);
  if(!url)return {};
  let selector=doc.link;
  if(doc.type==='axure'){
    // Same id can be renamed. Visibility, zoom and TOC switches are not pages.
    url.hash='';
    selector=[url.href,doc.pageId?'id':'page',doc.pageId||doc.page];
  }else if(doc.type==='page'&&url.pathname==='/'&&!url.hash&&!url.search)return {};
  const workspace=resolve(config.workspace);
  const requirementKey=hash(JSON.stringify([process.platform==='win32'?workspace.toLowerCase():workspace,
    scope.subject.trim(),scope.environment.trim(),doc.type,selector]));
  const name=label(title,config),page=label(doc.page,config);
  const display=page&&(!name||name===page||name.startsWith(page+' · '))?page:name;
  return {requirementKey,...(display&&!unsafe.test(display)&&{requirementTitle:display})};
}

// Display-only upstream binding. Never derive this from a title or use it to authorize execution.
export function upstreamRef(value){
  if(!/^tst_[0-9a-f]{32}$/.test(value?.testId)||typeof value.requestId!=='string'||
    !/^[a-z0-9][a-z0-9._-]{0,127}$/iu.test(value.requestId)||!Number.isSafeInteger(value.round)||value.round<1)return;
  return {testId:value.testId,requestId:value.requestId,round:value.round};
}
export function upstreamRequirement(config,item){
  const ref=upstreamRef(item);
  if(!ref||!config?.workspace)return {};
  const root=resolve(config.workspace);
  const workspace=process.platform==='win32'?root.toLowerCase():root;
  return {requirementKey:hash(JSON.stringify(['pico-intake',workspace,ref.testId])),
    requirementTitle:'上游 · '+label(ref.requestId,config),upstreamRound:ref.round};
}

export function registeredRequirement(config,id,data){
  if(!/^chat-prd-[a-f0-9]{64}$/.test(id)||data?.taskId!==id||data.source?.kind!=='link'||
      data.source.sheet||data.source.range||data.source.files?.length||data.attachments?.length)return {};
  return sourceKey(config,data.scope,data.source.reference,data.title);
}

export function pendingRequirement(config,input){
  if(upstreamRef(input?.upstream))return upstreamRequirement(config,input.upstream);
  const body=input?.body;
  if(input?.id||input?.draftId||!body||typeof body.text!=='string'||body.sheet||body.range||
      input.files?.length||body.files?.length)return {};
  return sourceKey(config,body,body.text.trim(),body.title);
}
